import {
  signSupportContext,
  verifySupportContext,
  type SupportSessionContext,
} from '../support-session'

describe('Support Session Token', () => {
  const sample: SupportSessionContext = {
    active: true,
    originalSuperAdminId: 'sa-1',
    organizationId: 'org-1',
    organizationName: 'Belqees Pharmacy Muscat',
    branchId: 'br-1',
    territoryCode: 'OM',
    reason: 'Testing VAT setup',
    startedAt: Date.now(),
    expiresAt: Date.now() + 60_000,
  }

  it('verifies a valid signed context for the owning SuperAdmin', () => {
    const token = signSupportContext(sample)
    const verified = verifySupportContext(token, 'sa-1')
    expect(verified).toEqual(sample)
  })

  it('rejects a token for a different user ID', () => {
    const token = signSupportContext(sample)
    expect(verifySupportContext(token, 'other-user')).toBeNull()
  })

  it('rejects a tampered token', () => {
    const token = signSupportContext(sample)
    const tampered = token.slice(0, -4) + 'AAAA'
    expect(verifySupportContext(tampered, 'sa-1')).toBeNull()
  })

  it('rejects an expired token', () => {
    const expired = signSupportContext({ ...sample, expiresAt: Date.now() - 1000 })
    expect(verifySupportContext(expired, 'sa-1')).toBeNull()
  })
})
