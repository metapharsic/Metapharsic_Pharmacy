/**
 * @jest-environment node
 */
/**
 * Phase 5 exit gate — owner sees all apps + revenue in one view, and a tenant sees consolidated
 * profit by country / territory without mixing currencies. Real PostgreSQL; runs only when
 * TEST_DATABASE_URL is set (see tenant-rls.integration.test.ts).
 */
import prisma from '@/lib/db/prisma'
import {
  deriveStatus,
  effectiveStatus,
  getApplicationRegistry,
  getPharmacyActiveUsers,
  maintenanceActive,
  recordExternalHeartbeat,
  setMaintenance,
} from '@/lib/platform/app-heartbeat-service'
import { getSecurityCentre, getSubscriptionRevenue, getTenantsOverview, monthlyValue } from '@/lib/platform/owner-console-service'
import { getConsolidatedReport } from '@/lib/reports/consolidated-report-service'

const RUN = Boolean(process.env.TEST_DATABASE_URL)
const d = RUN ? describe : describe.skip

const ORG = 'p5t-org'
const USER = 'p5t-user'
const APP = 'P5TAPP'
const DAY1 = new Date('2026-11-10T10:00:00Z')
const DAY2 = new Date('2026-11-11T10:00:00Z')

describe('Phase 5 — pure rules', () => {
  it('status thresholds follow workbook §11.1', () => {
    expect(deriveStatus({ latencyMs: 100, errorRatePct: 0.5 })).toBe('HEALTHY')
    expect(deriveStatus({ errorRatePct: 5 })).toBe('DEGRADED')
    expect(deriveStatus({ latencyMs: 2500 })).toBe('DEGRADED')
    expect(deriveStatus({ errorRatePct: 30 })).toBe('MAJOR_INCIDENT')
    expect(deriveStatus({ reported: 'MAINTENANCE', errorRatePct: 0 })).toBe('MAINTENANCE')
  })
  it('maintenance ends when its window passes; a silent app is OFFLINE', () => {
    const now = Date.now()
    expect(maintenanceActive('MAINTENANCE', new Date(now + 60_000), now)).toBe(true)
    expect(maintenanceActive('MAINTENANCE', new Date(now - 60_000), now)).toBe(false)
    expect(effectiveStatus('MAINTENANCE', null, now, new Date(now + 60_000))).toBe('MAINTENANCE')
    expect(effectiveStatus('MAINTENANCE', null, now, new Date(now - 60_000))).toBe('OFFLINE')
    expect(effectiveStatus('HEALTHY', new Date(now - 10 * 60_000), now)).toBe('OFFLINE')
  })
  it('yearly plans count 1/12 per month', () => {
    expect(monthlyValue(120, 'YEARLY')).toBe(10)
    expect(monthlyValue(9.5, 'MONTHLY')).toBe(9.5)
  })
})

async function cleanup() {
  const branches = await prisma.branch.findMany({ where: { organizationId: ORG }, select: { id: true } })
  const ids = branches.map((b) => b.id)
  const sales = await prisma.sale.findMany({ where: { branchId: { in: ids } }, select: { id: true } })
  const saleIds = sales.map((s) => s.id)
  const rets = await prisma.saleReturn.findMany({ where: { saleId: { in: saleIds } }, select: { id: true } })
  await prisma.transactionTaxLine.deleteMany({ where: { txnId: { in: rets.map((r) => r.id) } } })
  await prisma.saleReturn.deleteMany({ where: { saleId: { in: saleIds } } })
  await prisma.saleItemBatch.deleteMany({ where: { saleItem: { saleId: { in: saleIds } } } })
  await prisma.saleItem.deleteMany({ where: { saleId: { in: saleIds } } })
  await prisma.sale.deleteMany({ where: { id: { in: saleIds } } })
  await prisma.batch.deleteMany({ where: { product: { organizationId: ORG } } })
  await prisma.product.deleteMany({ where: { organizationId: ORG } })
  await prisma.auditLog.deleteMany({ where: { userId: USER } })
  await prisma.tenantApplication.deleteMany({ where: { organizationId: ORG } })
  await prisma.plan.deleteMany({ where: { application: { code: APP } } })
  await prisma.application.deleteMany({ where: { code: APP } })
  await prisma.branch.deleteMany({ where: { organizationId: ORG } })
  await prisma.zone.deleteMany({ where: { organizationId: ORG } })
  await prisma.territory.deleteMany({ where: { organizationId: ORG } })
  await prisma.region.deleteMany({ where: { organizationId: ORG } })
  await prisma.legalEntity.deleteMany({ where: { organizationId: ORG } })
  await prisma.user.deleteMany({ where: { id: USER } })
  await prisma.organization.deleteMany({ where: { id: ORG } })
  await prisma.fxRate.deleteMany({ where: { source: 'p5-test' } })
}

d('Phase 5 owner console + consolidated report (real PostgreSQL)', () => {
  let saleN = 0
  async function sale(branchId: string, legalEntityId: string, currency: string, at: Date, gross: number, tax: number, qty: number, batchId: string, productId: string) {
    saleN++
    return prisma.sale.create({
      data: {
        invoiceNumber: `P5T-${saleN}`,
        branchId,
        legalEntityId,
        currency,
        saleDate: at,
        subtotal: gross - tax,
        taxAmount: tax,
        totalAmount: gross,
        createdById: USER,
        items: {
          create: {
            productId,
            productName: 'Test',
            productSku: 'P5T',
            quantity: qty,
            unitPrice: (gross - tax) / qty,
            totalAmount: gross,
            mrp: gross / qty,
            taxAmount: tax,
            itemBatches: { create: { batchId, quantity: qty, unitPrice: (gross - tax) / qty } },
          },
        },
      },
      include: { items: true },
    })
  }

  beforeAll(async () => {
    await cleanup()
    for (const c of [
      { code: 'IN', name: 'India', currency: 'INR', currencyDecimals: 2, timezone: 'Asia/Kolkata', taxRegime: 'GST' },
      { code: 'OM', name: 'Oman', currency: 'OMR', currencyDecimals: 3, timezone: 'Asia/Muscat', taxRegime: 'VAT' },
    ]) {
      await prisma.country.upsert({ where: { code: c.code }, update: {}, create: c })
    }
    await prisma.organization.create({ data: { id: ORG, name: 'P5 Pharma Group' } })
    await prisma.user.create({ data: { id: USER, email: 'p5t@example.invalid', name: 'P5', organizationId: ORG, lastSeenAt: new Date(), isActive: true } })
    const leIn = await prisma.legalEntity.create({ data: { id: 'p5t-le-in', organizationId: ORG, countryCode: 'IN', legalName: 'P5 India Pvt Ltd', currency: 'INR' } })
    const leOm = await prisma.legalEntity.create({ data: { id: 'p5t-le-om', organizationId: ORG, countryCode: 'OM', legalName: 'P5 Oman LLC', currency: 'OMR' } })
    const region = await prisma.region.create({ data: { organizationId: ORG, countryCode: 'IN', code: 'S', name: 'South' } })
    const terr = await prisma.territory.create({ data: { organizationId: ORG, regionId: region.id, code: 'TS', name: 'Telangana' } })
    const zone = await prisma.zone.create({ data: { organizationId: ORG, territoryId: terr.id, code: 'HYD', name: 'Hyderabad' } })
    await prisma.branch.create({ data: { id: 'p5t-b-in', organizationId: ORG, name: 'Hyd Main', legalEntityId: leIn.id, zoneId: zone.id } })
    await prisma.branch.create({ data: { id: 'p5t-b-om', organizationId: ORG, name: 'Muscat', legalEntityId: leOm.id } })
    const product = await prisma.product.create({ data: { organizationId: ORG, name: 'P5 Tab', sku: 'P5T', mrp: 10, createdById: USER } })
    const bIn = await prisma.batch.create({ data: { productId: product.id, branchId: 'p5t-b-in', batchNumber: 'B1', expiryDate: new Date('2030-01-01'), purchasePrice: 60, mrp: 100 } })
    const bOm = await prisma.batch.create({ data: { productId: product.id, branchId: 'p5t-b-om', batchNumber: 'B2', expiryDate: new Date('2030-01-01'), purchasePrice: 0.6, mrp: 1 } })
    // India: two days, 1120 INR incl. 120 tax, cost 600 each; Oman: 10.500 OMR incl. 0.500 VAT, cost 6
    const s1 = await sale('p5t-b-in', leIn.id, 'INR', DAY1, 1120, 120, 10, bIn.id, product.id)
    await sale('p5t-b-in', leIn.id, 'INR', DAY2, 1120, 120, 10, bIn.id, product.id)
    await sale('p5t-b-om', leOm.id, 'OMR', DAY1, 10.5, 0.5, 10, bOm.id, product.id)
    // Return 1 unit of the first India sale (112 incl. 12 tax), restocked
    const ret = await prisma.saleReturn.create({
      data: {
        returnNumber: 'P5T-R1',
        saleId: s1.id,
        returnDate: DAY2,
        reason: 'test',
        totalAmount: 112,
        status: 'APPROVED',
        items: { create: { saleItemId: s1.items[0].id, quantity: 1, unitPrice: 100, totalAmount: 112, restockDecision: 'RESTOCK', batchId: bIn.id } },
      },
    })
    await prisma.transactionTaxLine.create({
      data: { organizationId: ORG, txnType: 'SALE_RETURN', txnId: ret.id, txnDate: DAY2, lineNo: 1, component: 'IGST', taxableAmount: -100, rate: 12, amount: -12, currency: 'INR' },
    })
    // FX: only INR on DAY1, OMR via USD peg; INR on DAY2 missing → tested below, then added
    await prisma.fxRate.createMany({
      data: [
        { fromCurrency: 'INR', toCurrency: 'USD', rate: 0.012, rateDate: new Date('2026-11-10'), source: 'p5-test' },
        { fromCurrency: 'USD', toCurrency: 'OMR', rate: 0.3845, rateDate: new Date('2026-11-01'), source: 'p5-test' },
      ],
    })
  })

  afterAll(async () => {
    await cleanup()
    await prisma.$disconnect()
  })

  it('country view keeps INR and OMR apart and converts each day with its own rate', async () => {
    const r = await getConsolidatedReport(ORG, { from: new Date('2026-11-01'), to: new Date('2026-11-30'), level: 'country', reportingCurrency: 'USD' })
    const inr = r.rows.find((x) => x.currency === 'INR')!
    const omr = r.rows.find((x) => x.currency === 'OMR')!
    expect(inr.label).toBe('IN')
    expect(inr.bills).toBe(2)
    expect(inr.netSales).toBe(2000)
    expect(inr.taxCollected).toBe(228) // 240 − 12 returned
    expect(inr.returns).toBe(100)
    expect(inr.netRevenue).toBe(1900)
    expect(inr.cogs).toBe(1140) // 1200 − 60 restocked
    expect(inr.grossProfit).toBe(760)
    expect(omr.netRevenue).toBe(10)
    expect(omr.cogs).toBe(6)
    expect(omr.grossProfit).toBe(4)
    // INR rate exists for DAY1 and is reused for DAY2 (latest on or before), OMR via reverse USD peg
    expect(inr.converted!.netRevenue).toBeCloseTo(1900 * 0.012, 3)
    expect(omr.converted!.netRevenue).toBeCloseTo(10 / 0.3845, 2)
    expect(r.convertedTotal.complete).toBe(true)
    expect(r.totalsByCurrency.map((t) => t.currency).sort()).toEqual(['INR', 'OMR'])
    expect(r.ratesUsed.some((x) => x.source === 'p5-test')).toBe(true)
  })

  it('a currency with no rate is left out of the converted total, never added raw', async () => {
    const r = await getConsolidatedReport(ORG, { from: new Date('2026-11-01'), to: new Date('2026-11-30'), level: 'country', reportingCurrency: 'EUR' })
    expect(r.convertedTotal.complete).toBe(false)
    expect(r.notConverted.length).toBeGreaterThan(0)
    expect(r.rows.some((x) => x.converted === null)).toBe(true)
  })

  it('territory / zone / branch views and manager scope', async () => {
    const t = await getConsolidatedReport(ORG, { from: new Date('2026-11-01'), to: new Date('2026-11-30'), level: 'territory', reportingCurrency: 'USD' })
    expect(t.rows.map((x) => x.label).sort()).toEqual(['Not in a territory', 'South › Telangana'])
    const scoped = await getConsolidatedReport(ORG, { from: new Date('2026-11-01'), to: new Date('2026-11-30'), level: 'branch', reportingCurrency: 'USD', branchIds: ['p5t-b-in'] })
    expect(scoped.rows.map((x) => x.label)).toEqual(['Hyd Main'])
  })

  it('owner console: subscription MRR per app/country, converted with the rate shown', async () => {
    const app = await prisma.application.create({ data: { code: APP, name: 'P5 Test App', status: 'HEALTHY', lastHeartbeatAt: new Date() } })
    const plan = await prisma.plan.create({ data: { applicationId: app.id, countryCode: 'OM', code: 'PRO', name: 'Pro', price: 120, currency: 'OMR', billingCycle: 'YEARLY' } })
    await prisma.tenantApplication.create({ data: { organizationId: ORG, applicationId: app.id, planId: plan.id, status: 'ACTIVE', endsAt: new Date(Date.now() + 10 * 86400000) } })
    const rev = await getSubscriptionRevenue('USD')
    const row = rev.rows.find((x) => x.application === APP)!
    expect(row.country).toBe('OM')
    expect(row.mrr).toBe(10)
    const conv = rev.conversions.find((c) => c.currency === 'OMR')!
    expect(conv.rate).toBeCloseTo(1 / 0.3845, 4)
    expect(conv.source).toContain('p5-test')
    expect(rev.renewalsDue30d).toBeGreaterThanOrEqual(1)

    const tenants = await getTenantsOverview()
    const t = tenants.find((x) => x.id === ORG)!
    expect(t.countries.sort()).toEqual(['IN', 'OM'])
    expect(t.apps.find((a) => a.code === APP)!.renewalDue).toBe(true)
    expect(t.usage.onlineNow).toBe(1)
  })

  it('owner console: heartbeat metrics drive status; maintenance wins; active users by country', async () => {
    await recordExternalHeartbeat({ code: APP, activeUsers: 3, latencyMs: 120, errorRatePct: 7.5, requestsPerMin: 40, failedJobs: 1 })
    let row = (await getApplicationRegistry()).find((a) => a.code === APP)!
    expect(row.status).toBe('DEGRADED')
    expect(row.errorRatePct).toBe(7.5)
    await setMaintenance(APP, 30, 'DB upgrade')
    await recordExternalHeartbeat({ code: APP, activeUsers: 0, errorRatePct: 0 })
    row = (await getApplicationRegistry()).find((a) => a.code === APP)!
    expect(row.status).toBe('MAINTENANCE')
    expect(row.maintenanceNote).toBe('DB upgrade')
    await setMaintenance(APP, 0, null)
    const active = await getPharmacyActiveUsers()
    expect(active.byTenant.find((x) => x.organizationId === ORG)?.activeUsers).toBe(1)
    expect(active.byCountry.find((x) => x.country === 'IN+OM')?.activeUsers).toBeGreaterThanOrEqual(1)
  })

  it('security centre counts failed logins and cross-tenant denials', async () => {
    await prisma.auditLog.createMany({
      data: [
        { action: 'LOGIN_FAILED', entity: 'User', entityId: USER, userId: USER },
        { action: 'LOGIN_FAILED', entity: 'User', entityId: USER, userId: USER },
        { action: 'ACCESS_DENIED', entity: 'Branch', entityId: 'x', userId: USER },
      ],
    })
    const s = await getSecurityCentre(1)
    expect(s.summary.failedLogins).toBeGreaterThanOrEqual(2)
    expect(s.summary.accessDenied).toBeGreaterThanOrEqual(1)
    expect(s.events.some((e) => e.user === 'p5t@example.invalid' && e.tenant === 'P5 Pharma Group')).toBe(true)
  })
})
