/**
 * Set up (or replace) the authenticator app from the login page.
 *
 * A password alone must never reveal a QR code, otherwise two-factor login would be
 * worthless. The order is therefore: password → code sent to the account's own email →
 * QR code → a valid code from the phone. Only the last step replaces the stored secret,
 * so an unfinished setup leaves the old authenticator working.
 *
 * State lives in system_settings (category MFA_ENROLL, one row per user) and holds hashes
 * only. The new secret is derived from the one-time token, so it is never stored pending.
 */
import crypto from 'crypto'

import bcrypt from 'bcryptjs'
import QRCode from 'qrcode'

import { sendEmail } from '@/lib/auth/email-service'
import { passwordLoginBlocked } from '@/lib/auth/enterprise-sso-service'
import { base32Encode, getTotpUri, verifyTotp } from '@/lib/auth/totp-service'
import prisma from '@/lib/db/prisma'
import { getPlatformIAMPolicy } from '@/lib/platform/iam-service'

const CATEGORY = 'MFA_ENROLL'
const TTL_MS = 10 * 60 * 1000
const RESEND_MS = 60 * 1000
const SEND_WINDOW_MS = 60 * 60 * 1000
const MAX_SENDS = 5
const MAX_ATTEMPTS = 5

interface EnrollState {
  stage: 'EMAIL' | 'QR'
  /** sha256 of the emailed code (EMAIL) or of the enrollment token (QR). */
  hash: string
  expiresAt: number
  attempts: number
  /** Times of recent emails, for the resend limit. */
  sends: number[]
}

export class MfaEnrollError extends Error {
  constructor(
    message: string,
    public status = 400
  ) {
    super(message)
  }
}

const sha256 = (v: string) => crypto.createHash('sha256').update(v).digest('hex')
const sameHash = (a: string, b: string) =>
  a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b))

function deriveSecret(userId: string, token: string): string {
  const key = process.env.NEXTAUTH_SECRET
  if (!key) throw new Error('NEXTAUTH_SECRET is not configured')
  const mac = crypto.createHmac('sha256', key).update(`mfa-enroll:${userId}:${token}`).digest()
  return base32Encode(mac.subarray(0, 20))
}

/** Same account lookup and password rules as the password login. */
async function checkPassword(identifier: string, password: string) {
  const id = identifier.trim().toLowerCase()
  const include = { organization: true, branch: { include: { organization: true } } } as const
  const user =
    (await prisma.user.findFirst({ where: { email: { equals: id, mode: 'insensitive' } }, include })) ??
    (await prisma.user.findFirst({
      where: { OR: [{ email: { startsWith: `${id}@`, mode: 'insensitive' } }, { phone: { contains: id } }] },
      orderBy: { createdAt: 'desc' },
      include,
    }))

  if (!user?.password) throw new MfaEnrollError('Invalid email or password', 401)
  if (user.lockedUntil && user.lockedUntil > new Date()) {
    throw new MfaEnrollError('Account temporarily locked due to failed attempts', 423)
  }
  if (!(await bcrypt.compare(password, user.password))) {
    const policy = await getPlatformIAMPolicy()
    const lock = (user.failedLoginCount || 0) + 1 >= policy.maxFailedAttempts
    await prisma.user.update({
      where: { id: user.id },
      data: {
        failedLoginCount: { increment: 1 },
        ...(lock ? { lockedUntil: new Date(Date.now() + policy.lockoutDurationMinutes * 60 * 1000) } : {}),
      },
    })
    throw new MfaEnrollError('Invalid email or password', 401)
  }
  if (!user.isActive) throw new MfaEnrollError('Your account has been deactivated', 403)
  const org = user.organization || user.branch?.organization || null
  if (org?.status === 'SUSPENDED' && !user.isSuperAdmin) {
    throw new MfaEnrollError('This Chemist Shop subscription has been suspended.', 403)
  }
  if (await passwordLoginBlocked(user)) {
    throw new MfaEnrollError('Your company uses single sign-on. Use "Sign in with company SSO".', 403)
  }
  if (!user.mfaEnabled) {
    throw new MfaEnrollError('Two-factor authentication is off for this account. Sign in, then turn it on in Settings.')
  }
  return user
}

async function loadState(userId: string) {
  const row = await prisma.systemSetting.findUnique({
    where: { category_key: { category: CATEGORY, key: userId } },
  })
  return row ? { row, state: JSON.parse(row.value) as EnrollState } : null
}

/**
 * Count one attempt before checking it. The update only succeeds on the exact value that
 * was read, so parallel guesses cannot share an attempt.
 */
async function claimAttempt(userId: string, stage: EnrollState['stage']) {
  const found = await loadState(userId)
  if (!found || found.state.stage !== stage || found.state.expiresAt < Date.now()) {
    throw new MfaEnrollError('This setup has expired. Please request a new email code.', 410)
  }
  if (found.state.attempts >= MAX_ATTEMPTS) {
    throw new MfaEnrollError('Too many wrong attempts. Please request a new email code.', 429)
  }
  const next: EnrollState = { ...found.state, attempts: found.state.attempts + 1 }
  const value = JSON.stringify(next)
  const claimed = await prisma.systemSetting.updateMany({
    where: { id: found.row.id, value: found.row.value },
    data: { value },
  })
  if (claimed.count !== 1) throw new MfaEnrollError('Please try again.', 409)
  return { id: found.row.id, value, state: next }
}

/** Step 1: password is right → email a 6-digit code to the account's own address. */
export async function startMfaEnroll(identifier: string, password: string): Promise<{ maskedEmail: string }> {
  const user = await checkPassword(identifier, password)
  const now = Date.now()
  const sends = ((await loadState(user.id))?.state.sends ?? []).filter((t) => now - t < SEND_WINDOW_MS)
  if (sends.some((t) => now - t < RESEND_MS)) {
    throw new MfaEnrollError('A code was just sent. Please wait one minute before asking again.', 429)
  }
  if (sends.length >= MAX_SENDS) {
    throw new MfaEnrollError('Too many codes requested. Please try again in one hour.', 429)
  }

  const code = crypto.randomInt(0, 1_000_000).toString().padStart(6, '0')
  const state: EnrollState = {
    stage: 'EMAIL',
    hash: sha256(`${user.id}:${code}`),
    expiresAt: now + TTL_MS,
    attempts: 0,
    sends: [...sends, now],
  }
  const value = JSON.stringify(state)
  await prisma.systemSetting.upsert({
    where: { category_key: { category: CATEGORY, key: user.id } },
    create: { category: CATEGORY, key: user.id, value, label: 'Authenticator setup' },
    update: { value },
  })

  const mail = await sendEmail({
    to: user.email,
    subject: 'Your code to set up the authenticator app',
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 500px; margin: 0 auto; padding: 20px; border: 1px solid #e2e8f0; border-radius: 8px;">
        <h2 style="color: #0f766e; margin-top: 0;">Set up your authenticator app</h2>
        <p>Enter this code on the login page to see the QR code for your phone:</p>
        <p style="font-size: 32px; font-weight: bold; letter-spacing: 6px; color: #0f766e; text-align: center;">${code}</p>
        <p style="font-size: 13px; color: #64748b;">This code expires in 10 minutes. If you did not ask for it, someone knows your password: change it now and do not share this code.</p>
      </div>
    `,
  })
  if (!mail.success) {
    throw new MfaEnrollError('Could not send the email code. Please contact your administrator.', 503)
  }

  const [name, domain] = user.email.split('@')
  return { maskedEmail: `${name.slice(0, 2)}***@${domain}` }
}

/** Step 2: email code is right → one-time token and the QR code for the phone. */
export async function verifyMfaEnrollEmail(identifier: string, password: string, code: string) {
  const user = await checkPassword(identifier, password)
  const { id, value, state } = await claimAttempt(user.id, 'EMAIL')
  if (!sameHash(sha256(`${user.id}:${code.trim()}`), state.hash)) {
    throw new MfaEnrollError('Wrong email code. Please check and try again.')
  }

  const token = crypto.randomBytes(32).toString('hex')
  const next: EnrollState = {
    stage: 'QR',
    hash: sha256(token),
    expiresAt: Date.now() + TTL_MS,
    attempts: 0,
    sends: state.sends,
  }
  const moved = await prisma.systemSetting.updateMany({ where: { id, value }, data: { value: JSON.stringify(next) } })
  if (moved.count !== 1) throw new MfaEnrollError('Please try again.', 409)

  const secret = deriveSecret(user.id, token)
  const uri = getTotpUri(user.email, secret, 'Metapharsic')
  const qrCodeDataUrl = await QRCode.toDataURL(uri, { width: 220, margin: 2 })
  return { token, secret, uri, qrCodeDataUrl }
}

/** Step 3: a valid code from the phone → replace the stored secret. */
export async function confirmMfaEnroll(identifier: string, password: string, token: string, totp: string) {
  const user = await checkPassword(identifier, password)
  const { id, value, state } = await claimAttempt(user.id, 'QR')
  if (!sameHash(sha256(token), state.hash)) {
    throw new MfaEnrollError('This setup has expired. Please request a new email code.', 410)
  }
  const secret = deriveSecret(user.id, token)
  if (!verifyTotp(totp, secret)) {
    throw new MfaEnrollError('Wrong code. Check that the phone time is automatic, then type the newest code.')
  }

  // Single use: only one request can remove the row
  const used = await prisma.systemSetting.deleteMany({ where: { id, value } })
  if (used.count !== 1) throw new MfaEnrollError('Please try again.', 409)

  await prisma.user.update({ where: { id: user.id }, data: { totpSecret: secret, mfaEnabled: true } })
  await prisma.auditLog.create({
    data: {
      userId: user.id,
      action: 'MFA_RESET',
      entity: 'User',
      entityId: user.id,
      newData: { method: 'LOGIN_PAGE_EMAIL_CODE' },
    },
  })
}
