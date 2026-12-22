/**
 * @jest-environment node
 */
/**
 * The service switches on a real PostgreSQL, from SuperAdmin's change to what the shop's own
 * request gets. Runs only when TEST_DATABASE_URL is set.
 */
const session: { user: Record<string, unknown> | null } = { user: null }
jest.mock('@/lib/auth/auth-helpers', () => ({
  getSession: jest.fn(async () => (session.user ? { user: session.user } : null)),
}))

import { NextRequest, NextResponse } from 'next/server'

import { isCameraDrawerEnabled, setCameraDrawerPrivilege } from '@/lib/camera/camera-drawer-service'
import prisma from '@/lib/db/prisma'
import { runWithTenant } from '@/lib/db/tenant-scope'
import { WhatsAppService } from '@/lib/whatsapp/whatsapp-service'

import { isServiceOnForBranch, isServiceOnForShop, ServiceOffError } from './service-access'
import { applyServiceChoices, getShopServiceView, parseServiceChoices, setService } from './service-admin'
import type { ServiceKey } from './service-catalog'
import type { ServiceLevel } from './service-rules'
import { getUserServices, listEnabled } from './user-services'
import { withService } from './with-service'

const d = process.env.TEST_DATABASE_URL ? describe : describe.skip
const TAG = `SVC${Date.now().toString(36).toUpperCase()}`

d('service switches', () => {
  const ids = { shop: '', other: '', region: '', territory: '', zone: '', inZone: '', outside: '' }
  const createdCountries: string[] = []
  const set = (level: ServiceLevel, targetId: string, serviceKey: ServiceKey, enabled: boolean | null) =>
    setService({ level, targetId, serviceKey, enabled }, null)
  const asOwner = () => {
    session.user = { id: 'u', organizationId: ids.shop, roles: ['owner'] }
  }

  beforeAll(async () => {
    for (const [code, name, currency] of [['IN', 'India', 'INR'], ['SA', 'Saudi Arabia', 'SAR']] as const) {
      if (!(await prisma.country.findUnique({ where: { code } }))) {
        await prisma.country.create({ data: { code, name, currency } as never })
        createdCountries.push(code)
      }
    }
    const org = (n: string, country: string, currency: string) =>
      prisma.organization.create({
        data: { name: `${TAG}-${n}`, code: `${TAG}-${n}`, slug: `${TAG}-${n}`.toLowerCase(), country, currency },
      })
    ids.shop = (await org('A', 'India', 'INR')).id
    ids.other = (await org('B', 'Kingdom of Saudi Arabia', 'SAR')).id
    const organizationId = ids.shop
    ids.region = (await prisma.region.create({ data: { organizationId, countryCode: 'IN', code: 'R', name: 'South' } })).id
    ids.territory = (
      await prisma.territory.create({ data: { organizationId, regionId: ids.region, code: 'T', name: 'Hyderabad' } })
    ).id
    ids.zone = (
      await prisma.zone.create({ data: { organizationId, territoryId: ids.territory, code: 'Z', name: 'Old City' } })
    ).id
    ids.inZone = (await prisma.branch.create({ data: { organizationId, name: `${TAG}-1`, zoneId: ids.zone } as never })).id
    ids.outside = (await prisma.branch.create({ data: { organizationId, name: `${TAG}-2` } as never })).id
  })

  afterEach(async () => {
    session.user = null
    await prisma.serviceSetting.deleteMany({
      where: { OR: [{ organizationId: { in: [ids.shop, ids.other] } }, { level: 'COUNTRY', serviceKey: 'stock_audit' }] },
    })
  })

  afterAll(async () => {
    await prisma.auditLog.deleteMany({ where: { action: 'SERVICE_CHANGED', entityId: { in: Object.values(ids) } } })
    await prisma.branch.deleteMany({ where: { organizationId: { in: [ids.shop, ids.other] } } })
    await prisma.organization.deleteMany({ where: { id: { in: [ids.shop, ids.other] } } })
    await prisma.country.deleteMany({ where: { code: { in: createdCountries } } })
    await prisma.$disconnect()
  })

  it('off at zone, territory or region closes only the branch inside; on again opens it', async () => {
    for (const [level, id] of [['ZONE', ids.zone], ['TERRITORY', ids.territory], ['REGION', ids.region]] as const) {
      await set(level, id, 'pos2', false)
      expect(await isServiceOnForBranch(ids.inZone, 'pos2')).toBe(false)
      expect(await isServiceOnForBranch(ids.outside, 'pos2')).toBe(true)
      expect(await isServiceOnForShop(ids.shop, 'pos2')).toBe(true)
      await set(level, id, 'pos2', true)
      expect(await isServiceOnForBranch(ids.inZone, 'pos2')).toBe(true)
    }
    // "On" below the shop leaves no row behind
    expect(await prisma.serviceSetting.count({ where: { organizationId: ids.shop } })).toBe(0)
  })

  it('country default reaches shops of that country only, and the shop beats it', async () => {
    await set('COUNTRY', 'IN', 'stock_audit', false)
    expect(await isServiceOnForShop(ids.shop, 'stock_audit')).toBe(false)
    expect(await isServiceOnForShop(ids.other, 'stock_audit')).toBe(true)
    await set('SHOP', ids.shop, 'stock_audit', true)
    expect(await isServiceOnForShop(ids.shop, 'stock_audit')).toBe(true)
    await set('SHOP', ids.shop, 'stock_audit', null)
    expect(await isServiceOnForShop(ids.shop, 'stock_audit')).toBe(false)
  })

  it('the API answers 403 while off and runs while on, per branch', async () => {
    const run = withService('dead_stock', async (_req: NextRequest) => NextResponse.json({ success: true }))
    const call = async (branchId: string) =>
      (await run(new NextRequest(`http://x/api/inventory/dead-stock?branchId=${branchId}`))).status
    asOwner()
    expect(await call(ids.inZone)).toBe(200)
    await set('BRANCH', ids.inZone, 'dead_stock', false)
    expect(await call(ids.inZone)).toBe(403)
    expect(await call(ids.outside)).toBe(200)
    await set('SHOP', ids.shop, 'dead_stock', false)
    expect(await call(ids.outside)).toBe(403)

    const body = await (await run(new NextRequest('http://x/api/inventory/dead-stock'))).json()
    expect(body.error.code).toBe('SERVICE_OFF')
    await set('SHOP', ids.shop, 'dead_stock', true)
    await set('BRANCH', ids.inZone, 'dead_stock', null)
    expect(await call(ids.inZone)).toBe(200)
  })

  it('a branch user gets the menu of the own branch, the owner of any branch', async () => {
    await set('ZONE', ids.zone, 'tally', false)
    session.user = { id: 'u', organizationId: ids.shop, branchId: ids.inZone, roles: ['cashier'] }
    expect(listEnabled(await getUserServices())).not.toContain('tally')
    asOwner()
    expect(listEnabled(await getUserServices())).toContain('tally')
  })

  it('refuses what the law does not allow', async () => {
    await expect(set('SHOP', ids.other, 'einvoice', false)).rejects.toThrow('required by law')
    await expect(set('SHOP', ids.other, 'sales_returns', false)).rejects.toThrow('required by law')
    await expect(set('SHOP', 'nobody', 'pos2', false)).rejects.toThrow('not found')
    expect(() => parseServiceChoices({ einvoice: true }, 'OM')).toThrow('not available')
    expect(() => parseServiceChoices({ nonsense: true }, 'IN')).toThrow('Unknown service')
  })

  it('a shop can read its switches but the database refuses its writes', async () => {
    await set('SHOP', ids.shop, 'pos2', false)
    await set('SHOP', ids.other, 'pos2', false)
    const seen = await runWithTenant(ids.shop, async () => await prisma.serviceSetting.findMany({ where: { level: 'SHOP' } }))
    expect(seen.map((r) => r.targetId)).toEqual([ids.shop])
    await expect(
      runWithTenant(ids.shop, async () => await prisma.serviceSetting.create({
        data: { level: 'SHOP', targetId: ids.shop, organizationId: ids.shop, serviceKey: 'refills', enabled: true },
      }))
    ).rejects.toThrow()
    const changed = await runWithTenant(ids.shop, async () =>
      await prisma.serviceSetting.updateMany({ where: { targetId: ids.shop }, data: { enabled: true } })
    ).catch(() => ({ count: 0 }))
    expect(changed.count).toBe(0)
    expect(await isServiceOnForShop(ids.shop, 'pos2')).toBe(false)
  })

  it('WhatsApp stops for the shop, never for Metapharsic login codes', async () => {
    await set('SHOP', ids.shop, 'whatsapp', false)
    const msg = { toPhone: '9999999999', message: 'x', provider: 'simulation' as const }
    await expect(WhatsAppService.sendMessage({ ...msg, organizationId: ids.shop })).rejects.toThrow(ServiceOffError)
    await expect(WhatsAppService.sendMessage(msg)).resolves.toBeDefined()
  })

  it('the old camera button and the new switch are one switch', async () => {
    expect(await isCameraDrawerEnabled(ids.shop)).toBe(false)
    // Also from support mode, where the request is locked to the shop
    await runWithTenant(ids.shop, () => setCameraDrawerPrivilege(ids.shop, true))
    expect(await isCameraDrawerEnabled(ids.shop)).toBe(true)
    await set('SHOP', ids.shop, 'camera_drawer', false)
    expect(await isCameraDrawerEnabled(ids.shop)).toBe(false)
  })

  it('onboarding choices become the settings of the new shop', async () => {
    await applyServiceChoices(ids.shop, { refills: false, camera_drawer: true }, null)
    const view = await getShopServiceView(ids.shop)
    expect(view.rows.filter((r) => r.level === 'SHOP')).toHaveLength(2)
    expect(await isServiceOnForShop(ids.shop, 'refills')).toBe(false)
    expect(await isServiceOnForShop(ids.shop, 'camera_drawer')).toBe(true)
    expect(view.tree.children.map((c) => c.level)).toEqual(['REGION', 'BRANCH'])
    const change = await prisma.auditLog.findFirst({ where: { action: 'SERVICE_CHANGED', entityId: ids.shop } })
    expect(change).not.toBeNull()
  })
})
