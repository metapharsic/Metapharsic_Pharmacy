/**
 * @jest-environment node
 *
 * Authenticator setup from the login page: password → email code → QR → code from the phone.
 */
import bcrypt from 'bcryptjs'

import { generateTotp } from '../totp-service'

const mockUser = { findFirst: jest.fn(), update: jest.fn() }
const mockAudit = jest.fn()
const mockSendEmail = jest.fn()
let mockRow: { id: string; value: string } | null = null

jest.mock('@/lib/db/prisma', () => ({
  __esModule: true,
  default: {
    get user() {
      return mockUser
    },
    auditLog: { create: (...a: unknown[]) => mockAudit(...a) },
    systemSetting: {
      findUnique: async () => (mockRow ? { ...mockRow } : null),
      upsert: async ({ create }: { create: { value: string } }) => {
        mockRow = { id: 's1', value: create.value }
      },
      updateMany: async ({ where, data }: { where: { value: string }; data: { value: string } }) => {
        if (!mockRow || mockRow.value !== where.value) return { count: 0 }
        mockRow = { ...mockRow, value: data.value }
        return { count: 1 }
      },
      deleteMany: async ({ where }: { where: { value: string } }) => {
        if (!mockRow || mockRow.value !== where.value) return { count: 0 }
        mockRow = null
        return { count: 1 }
      },
    },
  },
}))
jest.mock('@/lib/auth/email-service', () => ({ sendEmail: (...a: unknown[]) => mockSendEmail(...a) }))
jest.mock('@/lib/auth/enterprise-sso-service', () => ({ passwordLoginBlocked: jest.fn().mockResolvedValue(false) }))
jest.mock('@/lib/platform/iam-service', () => ({
  getPlatformIAMPolicy: jest.fn().mockResolvedValue({ maxFailedAttempts: 5, lockoutDurationMinutes: 15 }),
}))

import { confirmMfaEnroll, startMfaEnroll, verifyMfaEnrollEmail } from '../mfa-enroll-service'

const EMAIL = 'user@example.test'
const PASSWORD = 'unit-test-password'
const hash = bcrypt.hashSync(PASSWORD, 4)
const dbUser = {
  id: 'u1', email: EMAIL, password: hash, isActive: true, isSuperAdmin: false, mfaEnabled: true,
  totpSecret: 'OLDSECRET', failedLoginCount: 0, lockedUntil: null, organization: null, branch: null,
}

const emailedCode = () => /(\d{6})<\/p>/.exec(mockSendEmail.mock.calls.at(-1)[0].html)![1]
const otherCode = (c: string) => (c === '000000' ? '111111' : '000000')
const secretWasReplaced = () => mockUser.update.mock.calls.some(([a]) => 'totpSecret' in a.data)
const toQr = async () => {
  await startMfaEnroll(EMAIL, PASSWORD)
  return verifyMfaEnrollEmail(EMAIL, PASSWORD, emailedCode())
}

describe('authenticator setup from the login page', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockRow = null
    process.env.NEXTAUTH_SECRET = 'unit-test-secret'
    mockUser.findFirst.mockResolvedValue(dbUser)
    mockUser.update.mockResolvedValue({})
    mockSendEmail.mockResolvedValue({ success: true })
  })
  afterEach(() => jest.useRealTimers())

  it('sends nothing for a wrong password and counts the failure', async () => {
    await expect(startMfaEnroll(EMAIL, 'wrong')).rejects.toThrow('Invalid email or password')
    expect(mockSendEmail).not.toHaveBeenCalled()
    expect(mockUser.update.mock.calls[0][0].data.failedLoginCount).toEqual({ increment: 1 })
  })

  it('mails only the address of the account and hides it in the reply', async () => {
    await expect(startMfaEnroll(EMAIL, PASSWORD)).resolves.toEqual({ maskedEmail: 'us***@example.test' })
    expect(mockSendEmail.mock.calls[0][0].to).toBe(EMAIL)
    expect(mockRow!.value).not.toContain(emailedCode())
  })

  it('gives no QR code without an email code', async () => {
    await expect(verifyMfaEnrollEmail(EMAIL, PASSWORD, '123456')).rejects.toThrow('expired')
  })

  it('gives no QR code for a wrong email code and stops after 5 attempts', async () => {
    await startMfaEnroll(EMAIL, PASSWORD)
    const good = emailedCode()
    for (let i = 0; i < 5; i++) {
      await expect(verifyMfaEnrollEmail(EMAIL, PASSWORD, otherCode(good))).rejects.toThrow('Wrong email code')
    }
    await expect(verifyMfaEnrollEmail(EMAIL, PASSWORD, good)).rejects.toThrow('Too many')
  })

  it('limits how often a code can be requested', async () => {
    await startMfaEnroll(EMAIL, PASSWORD)
    await expect(startMfaEnroll(EMAIL, PASSWORD)).rejects.toThrow('wait one minute')
  })

  it('rejects an expired email code and an expired setup', async () => {
    const start = Date.now()
    const now = jest.spyOn(Date, 'now')
    await startMfaEnroll(EMAIL, PASSWORD)
    now.mockReturnValue(start + 11 * 60_000)
    await expect(verifyMfaEnrollEmail(EMAIL, PASSWORD, emailedCode())).rejects.toThrow('expired')

    const { token, secret } = await toQr()
    now.mockReturnValue(start + 22 * 60_000)
    await expect(confirmMfaEnroll(EMAIL, PASSWORD, token, generateTotp(secret))).rejects.toThrow('expired')
    now.mockRestore()
    expect(secretWasReplaced()).toBe(false)
  })

  it('keeps the old secret until the phone gives a valid code, then replaces it once', async () => {
    const { token, secret, uri } = await toQr()
    expect(uri).toContain(`secret=${secret}`)
    expect(mockRow!.value).not.toContain(secret)
    expect(mockRow!.value).not.toContain(token)

    const good = generateTotp(secret)
    await expect(confirmMfaEnroll(EMAIL, PASSWORD, token, otherCode(good))).rejects.toThrow('Wrong code')
    await expect(confirmMfaEnroll(EMAIL, PASSWORD, 'f'.repeat(64), good)).rejects.toThrow('expired')
    expect(secretWasReplaced()).toBe(false)

    await confirmMfaEnroll(EMAIL, PASSWORD, token, good)
    expect(mockUser.update).toHaveBeenLastCalledWith({
      where: { id: 'u1' },
      data: { totpSecret: secret, mfaEnabled: true },
    })
    expect(mockAudit.mock.calls[0][0].data.action).toBe('MFA_RESET')
    await expect(confirmMfaEnroll(EMAIL, PASSWORD, token, good)).rejects.toThrow('expired')
  })

  it('refuses locked accounts', async () => {
    mockUser.findFirst.mockResolvedValue({ ...dbUser, lockedUntil: new Date(Date.now() + 60_000) })
    await expect(startMfaEnroll(EMAIL, PASSWORD)).rejects.toThrow('locked')
  })
})
