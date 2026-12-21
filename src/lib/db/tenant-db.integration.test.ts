/**
 * @jest-environment node
 */
/**
 * Phase 7 — dedicated tenant database. Copies one tenant into a second real
 * PostgreSQL database, checks nothing of another tenant goes with it, then
 * proves the Prisma client sends that tenant's business data to its own
 * database while identity stays on the shared one, mirrors control-plane
 * changes, and fails closed when the database URL is missing.
 * Runs only when TEST_DATABASE_URL is set.
 */
import { execSync } from 'child_process'

import { PrismaClient } from '@prisma/client'

import prisma from '@/lib/db/prisma'
import { buildTenantCopyPlan, copyTenantRows, orphanRows, verifyTenantCopy } from '@/lib/db/tenant-db-copy'
import { disconnectTenantDbClients, setTenantDbRoutesForTest, TenantDatabaseUnavailable } from '@/lib/db/tenant-db-router'
import { runWithTenant } from '@/lib/db/tenant-scope'
import { evaluateResidency } from '@/lib/platform/data-residency'

const RUN = Boolean(process.env.TEST_DATABASE_URL)
const d = RUN ? describe : describe.skip

const ORG = 'p7d-org'
const OTHER = 'p7d-other'
const USER = 'p7d-user'
const ENV = 'TENANT_DB_P7D'

function dedicatedUrl(): string {
  const u = new URL(process.env.TEST_DATABASE_URL!)
  u.pathname = `${u.pathname}_p7d`
  return u.toString()
}

describe('Phase 7 — residency + copy plan (pure)', () => {
  it('in-country countries need a dedicated database in that region', () => {
    const shared = { databaseMode: 'SHARED', dataRegion: 'SHARED', databaseUrlEnv: null }
    const ded = { databaseMode: 'DEDICATED', dataRegion: 'SA-RIYADH', databaseUrlEnv: 'TENANT_DB_X' }
    expect(evaluateResidency(shared, [{ code: 'IN', dataRegion: 'SHARED' }]).ok).toBe(true)
    expect(evaluateResidency(shared, [{ code: 'SA', dataRegion: 'SA-RIYADH' }]).problem).toContain('dedicated database in SA-RIYADH')
    expect(evaluateResidency(ded, [{ code: 'SA', dataRegion: 'SA-RIYADH' }]).ok).toBe(true)
    expect(evaluateResidency({ ...ded, dataRegion: 'OM-MUSCAT' }, [{ code: 'SA', dataRegion: 'SA-RIYADH' }]).problem).toContain('must be in SA-RIYADH')
    expect(evaluateResidency(ded, [{ code: 'SA', dataRegion: 'SA-RIYADH' }, { code: 'OM', dataRegion: 'OM-MUSCAT' }]).problem).toContain('Split')
  })
  it('copy plan covers every table, parents before children', () => {
    const plan = buildTenantCopyPlan()
    const idx = (m: string) => plan.findIndex((p) => p.model === m)
    expect(plan.length).toBeGreaterThan(80)
    expect(plan.find((p) => p.model === 'Organization')?.scope).toBe('TENANT_ROOT')
    expect(plan.find((p) => p.model === 'Product')?.scope).toBe('ORG_COLUMN')
    expect(plan.find((p) => p.model === 'SaleItem')?.scope).toBe('CHILD')
    expect(idx('Organization')).toBeLessThan(idx('Branch'))
    expect(idx('Sale')).toBeLessThan(idx('SaleItem'))
    expect(idx('Product')).toBeLessThan(idx('Batch'))
  })
})

d('Phase 7 — dedicated tenant database (real PostgreSQL)', () => {
  const url = dedicatedUrl()
  const dbName = new URL(url).pathname.slice(1)
  let shared: PrismaClient
  let dedicated: PrismaClient

  async function cleanupShared() {
    await shared.batch.deleteMany({ where: { product: { organizationId: { in: [ORG, OTHER] } } } })
    await shared.product.deleteMany({ where: { organizationId: { in: [ORG, OTHER] } } })
    await shared.customer.deleteMany({ where: { organizationId: { in: [ORG, OTHER] } } })
    await shared.branch.deleteMany({ where: { organizationId: { in: [ORG, OTHER] } } })
    await shared.legalEntity.deleteMany({ where: { organizationId: { in: [ORG, OTHER] } } })
    await shared.user.deleteMany({ where: { id: { in: [USER, `${USER}-o`] } } })
    await shared.organization.deleteMany({ where: { id: { in: [ORG, OTHER] } } })
  }

  beforeAll(async () => {
    shared = new PrismaClient({ datasourceUrl: process.env.TEST_DATABASE_URL })
    await shared.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`)
    await shared.$executeRawUnsafe(`CREATE DATABASE "${dbName}"`)
    execSync('npx prisma db push --skip-generate', { env: { ...process.env, DATABASE_URL: url }, stdio: 'pipe' })
    dedicated = new PrismaClient({ datasourceUrl: url })
    await cleanupShared()
    await shared.organization.create({ data: { id: ORG, name: 'P7D Chain' } })
    await shared.organization.create({ data: { id: OTHER, name: 'P7D Other' } })
    await shared.user.create({ data: { id: USER, email: 'p7d@example.invalid', name: 'Owner', organizationId: ORG, isActive: true } })
    await shared.user.create({ data: { id: `${USER}-o`, email: 'p7d-o@example.invalid', name: 'Other', organizationId: OTHER, isActive: true } })
    const le = await shared.legalEntity.create({ data: { organizationId: ORG, countryCode: 'SA', legalName: 'P7D KSA', currency: 'SAR' } })
    await shared.branch.create({ data: { id: 'p7d-b1', organizationId: ORG, name: 'Riyadh 1', legalEntityId: le.id } })
    await shared.branch.create({ data: { id: 'p7d-b2', organizationId: OTHER, name: 'Elsewhere' } })
    const p = await shared.product.create({ data: { organizationId: ORG, name: 'P7D Tab', sku: 'P7D-1', mrp: 5, createdById: USER } })
    await shared.batch.create({ data: { productId: p.id, branchId: 'p7d-b1', batchNumber: 'B1', expiryDate: new Date('2030-01-01'), purchasePrice: 2, mrp: 5 } })
    await shared.product.create({ data: { organizationId: OTHER, name: 'Not yours', sku: 'P7D-X', mrp: 5, createdById: `${USER}-o` } })
    await shared.customer.create({ data: { organizationId: ORG, name: 'Walk-in P7D' } })
  }, 120_000)

  afterAll(async () => {
    setTenantDbRoutesForTest({})
    await disconnectTenantDbClients()
    await dedicated?.$disconnect()
    if (shared) {
      await cleanupShared()
      await shared.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`).catch(() => null)
      await shared.$disconnect()
    }
    delete process.env[ENV]
    await prisma.$disconnect()
  })

  it('copies the tenant and only the tenant; row counts match table by table', async () => {
    const r = await copyTenantRows(shared, dedicated, ORG)
    expect(r.filter((x) => x.failed > 0)).toEqual([])
    const v = await verifyTenantCopy(shared, dedicated, ORG)
    expect(v.filter((x) => !x.ok)).toEqual([])
    expect(await dedicated.product.count({ where: { organizationId: ORG } })).toBe(1)
    expect(await dedicated.batch.count()).toBe(1)
    expect(await dedicated.product.count({ where: { organizationId: OTHER } })).toBe(0)
    expect(await dedicated.organization.count({ where: { id: OTHER } })).toBe(0)
    expect(await dedicated.user.count({ where: { id: `${USER}-o` } })).toBe(0)
    expect(await dedicated.branch.count({ where: { id: 'p7d-b2' } })).toBe(0)
    expect(Array.isArray(await orphanRows(shared))).toBe(true)
  }, 120_000)

  it('routes business data to the dedicated DB and identity to the shared DB', async () => {
    process.env[ENV] = url
    setTenantDbRoutesForTest({ [ORG]: ENV })
    await dedicated.product.create({ data: { organizationId: ORG, name: 'Only in dedicated', sku: 'P7D-2', mrp: 1, createdById: USER } })
    await shared.user.update({ where: { id: USER }, data: { name: 'Owner (shared)' } })

    const products = await runWithTenant(ORG, () => prisma.product.findMany({ where: { organizationId: ORG }, orderBy: { sku: 'asc' } }))
    expect(products.map((p) => p.name)).toEqual(['P7D Tab', 'Only in dedicated'])
    const user = await runWithTenant(ORG, () => prisma.user.findUnique({ where: { id: USER } }))
    expect(user?.name).toBe('Owner (shared)')
    const viaTx = await runWithTenant(ORG, () => prisma.$transaction(async (tx) => tx.product.count({ where: { organizationId: ORG } })))
    expect(viaTx).toBe(2)
    // Other tenants and platform code (no tenant) keep using the shared database.
    expect(await prisma.product.count({ where: { organizationId: ORG } })).toBe(1)
    expect(await runWithTenant(OTHER, () => prisma.product.count({ where: { organizationId: OTHER } }))).toBe(1)
  })

  it('control-plane writes for the tenant refresh the mirror in its database', async () => {
    await runWithTenant(ORG, () => prisma.branch.update({ where: { id: 'p7d-b1' }, data: { name: 'Riyadh Main' } }))
    expect((await shared.branch.findUnique({ where: { id: 'p7d-b1' } }))?.name).toBe('Riyadh Main')
    await new Promise((r) => setTimeout(r, 3500))
    expect((await dedicated.branch.findUnique({ where: { id: 'p7d-b1' } }))?.name).toBe('Riyadh Main')
    expect((await dedicated.user.findUnique({ where: { id: USER } }))?.name).toBe('Owner (shared)')
  }, 20_000)

  it('fails closed when the tenant database URL is missing', async () => {
    setTenantDbRoutesForTest({ [ORG]: 'TENANT_DB_NOT_SET' })
    expect(() => runWithTenant(ORG, () => prisma.product)).toThrow(TenantDatabaseUnavailable)
    setTenantDbRoutesForTest({})
  })
})
