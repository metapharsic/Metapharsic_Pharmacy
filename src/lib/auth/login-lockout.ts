/**
 * Failed-password counting and account lockout, shared by every password check
 * (the login page's /api/login-threads and next-auth's credentials callback).
 */
import prisma from '@/lib/db/prisma'
import { getPlatformIAMPolicy } from '@/lib/platform/iam-service'

export interface LockoutUser {
  id: string
  failedLoginCount?: number | null
  lockedUntil?: Date | null
}

/** Message to show while the account is locked, or null when it is not locked. */
export function lockoutMessage(user: LockoutUser): string | null {
  if (!user.lockedUntil || user.lockedUntil <= new Date()) return null
  const minutes = Math.max(1, Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60_000))
  return `Account temporarily locked due to failed attempts. Try again in ${minutes} minute(s).`
}

/** Count one wrong password, lock the account at the policy limit, and return the message to show. */
export async function recordFailedPassword(user: LockoutUser): Promise<string> {
  const policy = await getPlatformIAMPolicy()
  // A lock that has run out starts a fresh count, so one typo does not lock the user again.
  const lockExpired = Boolean(user.lockedUntil && user.lockedUntil <= new Date())
  const updated = await prisma.user.update({
    where: { id: user.id },
    data: lockExpired
      ? { failedLoginCount: 1, lockedUntil: null }
      : { failedLoginCount: { increment: 1 } },
    select: { failedLoginCount: true },
  })
  const attempt = updated.failedLoginCount
  const locked = attempt >= policy.maxFailedAttempts
  if (locked) {
    await prisma.user.update({
      where: { id: user.id },
      data: { lockedUntil: new Date(Date.now() + policy.lockoutDurationMinutes * 60_000) },
    })
  }

  try {
    await prisma.auditLog.create({
      data: {
        action: locked ? 'ACCOUNT_LOCKED' : 'LOGIN_FAILED',
        entity: 'User',
        entityId: user.id,
        userId: user.id,
        newData: locked
          ? { reason: `Exceeded ${policy.maxFailedAttempts} failed login attempts.` }
          : { attempt },
      },
    })
  } catch (err) {
    console.error('[login-lockout] audit log failed:', err)
  }

  return locked
    ? `Account locked for ${policy.lockoutDurationMinutes} minutes due to excessive failed attempts.`
    : 'Invalid email or password'
}
