/**
 * Who may use the app right now. One rule for every sign-in method and for every request of a
 * signed-in user, so suspending a shop or letting a subscription lapse takes effect at once
 * instead of at the next login. Pure: no database access.
 */
export type AccessBlockCode =
  | 'AccountInactive'
  | 'OrganizationSuspended'
  | 'SubscriptionExpired'
  | 'PasswordChangeRequired'

export interface AccessBlock {
  /** Also used as /login?error=<code>. */
  code: AccessBlockCode
  message: string
}

interface AccessOrg {
  status?: string | null
  subscriptionExpiresAt?: Date | string | null
}

export interface AccessUser {
  isActive?: boolean | null
  isSuperAdmin?: boolean | null
  organization?: AccessOrg | null
  branch?: { organization?: AccessOrg | null } | null
}

/** A shop keeps working this many days after its end date, with a warning on screen. */
export const SUBSCRIPTION_GRACE_DAYS = 7
/** The warning starts this many days before the end date. */
export const SUBSCRIPTION_WARNING_DAYS = 7

const DAY_MS = 24 * 60 * 60 * 1000

/** Reason this user may not enter, or null. Platform super admins depend on their own account only. */
export function accessBlock(user: AccessUser, now = new Date()): AccessBlock | null {
  if (!user.isActive) {
    return { code: 'AccountInactive', message: 'Your account has been deactivated' }
  }
  const org = user.organization ?? user.branch?.organization
  if (user.isSuperAdmin || !org) return null
  if (org.status === 'SUSPENDED') {
    return {
      code: 'OrganizationSuspended',
      message: 'This Chemist Shop subscription has been suspended. Please contact platform support.',
    }
  }
  const end = org.subscriptionExpiresAt ? new Date(org.subscriptionExpiresAt).getTime() : null
  const lapsed = end !== null && end + SUBSCRIPTION_GRACE_DAYS * DAY_MS <= now.getTime()
  if (org.status === 'EXPIRED' || lapsed) {
    return {
      code: 'SubscriptionExpired',
      message: 'This Chemist Shop subscription has expired. Please contact platform support to renew.',
    }
  }
  return null
}

export interface SubscriptionNotice {
  expired: boolean
  /** Whole days until the end date, or until access stops when already expired. */
  daysLeft: number
}

/** Warning to show near and after the end date, or null when none is due. */
export function subscriptionNotice(
  expiresAt: Date | string | null | undefined,
  now = new Date()
): SubscriptionNotice | null {
  if (!expiresAt) return null
  const left = new Date(expiresAt).getTime() - now.getTime()
  if (left > SUBSCRIPTION_WARNING_DAYS * DAY_MS) return null
  if (left > 0) return { expired: false, daysLeft: Math.ceil(left / DAY_MS) }
  return { expired: true, daysLeft: Math.max(0, Math.ceil(left / DAY_MS + SUBSCRIPTION_GRACE_DAYS)) }
}
