import { SERVICE_KEYS, servicesForPage } from './service-catalog'
import { enabledServices, evaluateService, type ServicePlace, type ServiceRow } from './service-rules'

const place = (over: Partial<ServicePlace> = {}): ServicePlace => ({
  organizationId: 'shop',
  countryCode: 'IN',
  regionId: 'r1',
  territoryId: 't1',
  zoneId: 'z1',
  branchId: 'b1',
  ...over,
})
const row = (level: string, targetId: string, serviceKey: string, enabled: boolean): ServiceRow => ({
  level,
  targetId,
  serviceKey,
  enabled,
})

describe('service rules', () => {
  it('changes nothing for a shop without settings: all on, except the camera drawer', () => {
    expect(enabledServices([place()], [])).toEqual(SERVICE_KEYS.filter((k) => k !== 'camera_drawer'))
  })

  it('lets the shop beat the country, both ways', () => {
    const off = [row('COUNTRY', 'IN', 'refills', false)]
    expect(evaluateService('refills', place(), off)).toEqual({ enabled: false, reason: 'COUNTRY' })
    expect(evaluateService('refills', place(), [...off, row('SHOP', 'shop', 'refills', true)])).toEqual({
      enabled: true,
      reason: 'SHOP',
    })
    expect(evaluateService('refills', place({ countryCode: 'OM' }), off).enabled).toBe(true)
  })

  it.each([
    ['REGION', 'r1'],
    ['TERRITORY', 't1'],
    ['ZONE', 'z1'],
    ['BRANCH', 'b1'],
  ])('turns off below the shop at %s, only there', (level, id) => {
    const rows = [row(level, id, 'pos2', false)]
    expect(evaluateService('pos2', place(), rows)).toEqual({ enabled: false, reason: level })
    const elsewhere = place({ regionId: 'r2', territoryId: 't2', zoneId: 'z2', branchId: 'b2' })
    expect(evaluateService('pos2', elsewhere, rows).enabled).toBe(true)
  })

  it('never turns on below the shop what the shop does not have', () => {
    const rows = [row('SHOP', 'shop', 'pos2', false), row('BRANCH', 'b1', 'pos2', true)]
    expect(evaluateService('pos2', place(), rows).enabled).toBe(false)
  })

  it('puts the law of the country first', () => {
    const sa = place({ countryCode: 'SA' })
    expect(evaluateService('einvoice', sa, [row('SHOP', 'shop', 'einvoice', false)])).toEqual({
      enabled: true,
      reason: 'REQUIRED_BY_LAW',
    })
    const om = place({ countryCode: 'OM' })
    expect(evaluateService('einvoice', om, [row('SHOP', 'shop', 'einvoice', true)])).toEqual({
      enabled: false,
      reason: 'NOT_IN_COUNTRY',
    })
  })

  it('turns off what needs a service that is off, and keeps its own setting', () => {
    const rows = [row('SHOP', 'shop', 'accounts', false), row('SHOP', 'shop', 'tally', true)]
    expect(evaluateService('tally', place(), rows)).toEqual({ enabled: false, reason: 'NEEDS_OTHER' })
    expect(evaluateService('tally', place(), [rows[1]]).enabled).toBe(true)
  })

  it('finds the services of a page and its sub-pages', () => {
    expect(servicesForPage('/finance/tally?x=1')).toEqual(['accounts', 'tally'])
    expect(servicesForPage('/finance/receivables/abc')).toEqual(['accounts'])
    expect(servicesForPage('/financeX')).toEqual([])
    expect(servicesForPage('/pos')).toEqual([])
  })
})
