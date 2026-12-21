import {
  getCountryRequirements,
  requiredDocumentTypes,
  validateDocuments,
  validateFields,
} from '@/lib/onboarding/country-requirements'
import { actionNeedsNote, allowedActions, nextStatus } from '@/lib/onboarding/workflow'

describe('onboarding country forms (Phase 3)', () => {
  it('has a form and document list for IN, OM, BH, SA and refuses others', () => {
    for (const cc of ['IN', 'OM', 'BH', 'SA']) {
      const r = getCountryRequirements(cc)
      expect(r.fields.length).toBeGreaterThan(10)
      expect(r.documents.some((d) => d.required)).toBe(true)
      expect(r.reviewStatus).toBe('DRAFT_PENDING_LOCAL_REVIEW')
    }
    expect(() => getCountryRequirements('QA')).toThrow(/not available/)
  })

  it('checks tax number formats per country', () => {
    const base = {
      shopName: 'S', storeCode: 'S1', legalName: 'L', ownerName: 'O', contactEmail: 'a@b.co', contactPhone: '1',
      adminName: 'A', adminEmail: 'x@y.co', registeredAddress: 'R', city: 'C', state: 'St', licenceNo: 'L1',
    }
    expect(validateFields('IN', { ...base, postalCode: '500001', stateCode: '36', businessRegNo: 'ABCDE1234F', taxId: '36ABCDE1234F1Z5' })).toEqual([])
    expect(validateFields('IN', { ...base, postalCode: '500001', stateCode: '29', businessRegNo: 'ABCDE1234F', taxId: '36ABCDE1234F1Z5' })).toEqual([
      'GST state code must match the first 2 digits of the GSTIN',
    ])
    expect(validateFields('SA', { ...base, postalCode: '12211', businessRegNo: '1010123456', taxId: '300000000000003' })).toEqual([])
    expect(validateFields('SA', { ...base, postalCode: '12211', businessRegNo: '1010123456', taxId: '100000000000003' })[0]).toMatch(/ZATCA/)
    expect(validateFields('OM', { ...base, businessRegNo: '1234567', taxId: 'OM12' })[0]).toMatch(/VATIN/)
    expect(validateFields('BH', { ...base, businessRegNo: '' })).toContain('CR no. (Sijilat) is required')
  })

  it('needs the VAT/GST certificate only when a tax number is given', () => {
    expect(requiredDocumentTypes('OM', {}).map((d) => d.type)).not.toContain('VAT_CERTIFICATE')
    expect(requiredDocumentTypes('OM', { taxId: 'OM1100012345' }).map((d) => d.type)).toContain('VAT_CERTIFICATE')
  })

  it('approval needs accepted, dated, unexpired documents', () => {
    const now = new Date('2026-12-21')
    const need = requiredDocumentTypes('BH', {})
    const ok = need.map((n) => ({ docType: n.type, status: 'ACCEPTED', expiresAt: n.hasExpiry ? '2028-01-01' : null }))
    expect(validateDocuments('BH', {}, ok, 'approve', now)).toEqual([])
    expect(validateDocuments('BH', {}, ok.map((d) => ({ ...d, status: 'PENDING' })), 'submit', now)).toEqual([])
    expect(validateDocuments('BH', {}, ok.map((d) => ({ ...d, status: 'PENDING' })), 'approve', now)[0]).toMatch(/Not yet accepted/)
    const expired = ok.map((d) => (d.expiresAt ? { ...d, expiresAt: '2020-01-01' } : d))
    expect(validateDocuments('BH', {}, expired, 'approve', now).some((e) => e.startsWith('Expired'))).toBe(true)
    const undated = ok.map((d) => ({ ...d, expiresAt: null }))
    expect(validateDocuments('BH', {}, undated, 'approve', now).some((e) => e.startsWith('Expiry date missing'))).toBe(true)
  })
})

describe('onboarding workflow (Phase 3)', () => {
  it('follows the workbook status order', () => {
    expect(nextStatus('DRAFT', 'SUBMIT')).toBe('SUBMITTED')
    expect(nextStatus('SUBMITTED', 'START_REVIEW')).toBe('UNDER_REVIEW')
    expect(nextStatus('UNDER_REVIEW', 'REQUEST_CHANGES')).toBe('ACTION_REQUIRED')
    expect(nextStatus('ACTION_REQUIRED', 'SUBMIT')).toBe('SUBMITTED')
    expect(nextStatus('UNDER_REVIEW', 'APPROVE')).toBe('APPROVED')
    expect(nextStatus('APPROVED', 'PROVISION')).toBe('PROVISIONING')
    expect(nextStatus('PROVISIONING', 'ACTIVATE')).toBe('ACTIVE')
    expect(nextStatus('ACTIVE', 'SUSPEND')).toBe('SUSPENDED')
    expect(nextStatus('SUSPENDED', 'REACTIVATE')).toBe('ACTIVE')
  })

  it('blocks skipped steps and dead ends', () => {
    expect(nextStatus('DRAFT', 'APPROVE')).toBeNull()
    expect(nextStatus('SUBMITTED', 'PROVISION')).toBeNull()
    expect(nextStatus('CLOSED', 'REACTIVATE')).toBeNull()
    expect(allowedActions('CLOSED')).toEqual([])
    expect(allowedActions('nonsense')).toEqual([])
    expect(actionNeedsNote('CLOSE')).toBe(true)
    expect(actionNeedsNote('APPROVE')).toBe(false)
  })
})
