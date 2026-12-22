import { accessBlock, SUBSCRIPTION_GRACE_DAYS, subscriptionNotice } from '../account-access'

const NOW = new Date('2026-12-22T00:00:00Z')
const inDays = (n: number) => new Date(NOW.getTime() + n * 86_400_000)
const code = (org: object | null, user: object = {}) =>
  accessBlock({ isActive: true, organization: org, ...user }, NOW)?.code ?? null

describe('account access', () => {
  it('lets an active user of an active shop in', () => {
    expect(code({ status: 'ACTIVE', subscriptionExpiresAt: inDays(30) })).toBeNull()
    expect(code({ status: 'ACTIVE', subscriptionExpiresAt: null })).toBeNull()
    expect(code(null)).toBeNull()
  })

  it('blocks closed accounts, suspended shops and expired subscriptions', () => {
    expect(code(null, { isActive: false })).toBe('AccountInactive')
    expect(code({ status: 'SUSPENDED' })).toBe('OrganizationSuspended')
    expect(code({ status: 'EXPIRED', subscriptionExpiresAt: inDays(30) })).toBe('SubscriptionExpired')
  })

  it('keeps an expired shop open for the grace days only', () => {
    expect(code({ status: 'ACTIVE', subscriptionExpiresAt: inDays(-SUBSCRIPTION_GRACE_DAYS + 0.1) })).toBeNull()
    expect(code({ status: 'ACTIVE', subscriptionExpiresAt: inDays(-SUBSCRIPTION_GRACE_DAYS) })).toBe('SubscriptionExpired')
  })

  it('uses the shop of the branch when the user has none', () => {
    expect(code(null, { branch: { organization: { status: 'SUSPENDED' } } })).toBe('OrganizationSuspended')
  })

  it('never locks out a super admin because of a shop, only because of their own account', () => {
    expect(code({ status: 'SUSPENDED' }, { isSuperAdmin: true })).toBeNull()
    expect(code(null, { isSuperAdmin: true, isActive: false })).toBe('AccountInactive')
  })

  it('warns near and after the end date', () => {
    expect(subscriptionNotice(null, NOW)).toBeNull()
    expect(subscriptionNotice(inDays(8), NOW)).toBeNull()
    expect(subscriptionNotice(inDays(2.5), NOW)).toEqual({ expired: false, daysLeft: 3 })
    expect(subscriptionNotice(inDays(-2), NOW)).toEqual({ expired: true, daysLeft: 5 })
  })
})
