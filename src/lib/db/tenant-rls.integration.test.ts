/**
 * @jest-environment node
 */
/**
 * Phase 1 exit gate — cross-tenant isolation against a real PostgreSQL.
 *
 * Applies prisma/rls/tenant-rls.sql, then proves that once a transaction is
 * pinned to organization A (setTenantDbContext) it can neither read, insert
 * nor update rows of organization B.
 *
 * Runs only when TEST_DATABASE_URL points at a database that already has the
 * current schema (`npx prisma db push`) and connects as a NON-superuser role
 * (superusers and BYPASSRLS roles ignore row-level security).
 */
import fs from 'fs'
import path from 'path'

import prisma from '@/lib/db/prisma'
import { setTenantDbContext } from '@/lib/db/tenant-db-context'
import { runWithTenant } from '@/lib/db/tenant-scope'

const RUN = Boolean(process.env.TEST_DATABASE_URL)
const d = RUN ? describe : describe.skip

const ORG_A = 'rls-test-org-a'
const ORG_B = 'rls-test-org-b'
const USER = 'rls-test-user'

function rlsStatements(): string[] {
  const sql = fs.readFileSync(path.resolve(process.cwd(), 'prisma/rls/tenant-rls.sql'), 'utf8')
  const body = sql
    .split(/\r?\n/)
    .filter((l) => !l.trim().startsWith('--'))
    .join('\n')
  return body
    .split(/\$\$;\s*\n/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => (s.endsWith('$$') || s.endsWith('$$;') ? s : `${s}$$`))
}

async function cleanup() {
  await prisma.rack.deleteMany({ where: { branchId: { in: ['rls-branch-a', 'rls-branch-b'] } } })
  await prisma.branch.deleteMany({ where: { organizationId: { in: [ORG_A, ORG_B] } } })
  await prisma.product.deleteMany({ where: { organizationId: { in: [ORG_A, ORG_B] } } })
  await prisma.customer.deleteMany({ where: { organizationId: { in: [ORG_A, ORG_B] } } })
  await prisma.user.deleteMany({ where: { id: USER } })
  await prisma.organization.deleteMany({ where: { id: { in: [ORG_A, ORG_B] } } })
}

d('tenant row-level security (Phase 1 exit gate)', () => {
  let bypass = false

  beforeAll(async () => {
    const [role] = await prisma.$queryRaw<{ rolsuper: boolean; rolbypassrls: boolean }[]>`
      SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`
    bypass = Boolean(role?.rolsuper || role?.rolbypassrls)
    for (const stmt of rlsStatements()) {
      await prisma.$executeRawUnsafe(stmt)
    }
    await cleanup()
    await prisma.organization.createMany({
      data: [
        { id: ORG_A, name: 'RLS Org A (India)' },
        { id: ORG_B, name: 'RLS Org B (Oman)', country: 'Oman', currency: 'OMR' },
      ],
    })
    await prisma.user.create({ data: { id: USER, email: 'rls-test@example.invalid', name: 'RLS' } })
    await prisma.product.createMany({
      data: [
        { id: 'rls-prod-a', name: 'A med', sku: 'RLS-A', mrp: 10, createdById: USER, organizationId: ORG_A },
        { id: 'rls-prod-b', name: 'B med', sku: 'RLS-B', mrp: 10, createdById: USER, organizationId: ORG_B },
      ],
    })
    await prisma.customer.create({
      data: { id: 'rls-cust-b', name: 'B customer', phone: '+96890000000', organizationId: ORG_B },
    })
    await prisma.branch.createMany({
      data: [
        { id: 'rls-branch-a', name: 'A main', code: 'RLS-A', organizationId: ORG_A },
        { id: 'rls-branch-b', name: 'B main', code: 'RLS-B', organizationId: ORG_B },
      ],
    })
    await prisma.rack.createMany({
      data: [
        { id: 'rls-rack-a', code: 'RA', shelfNumber: '1', branchId: 'rls-branch-a' },
        { id: 'rls-rack-b', code: 'RB', shelfNumber: '1', branchId: 'rls-branch-b' },
      ],
    })
  })

  afterAll(async () => {
    await cleanup()
    await prisma.$disconnect()
  })

  it('connects as a role that RLS applies to', () => {
    expect(bypass).toBe(false)
  })

  it('org A sees only its own products and none of org B customers', async () => {
    const seen = await prisma.$transaction(async (tx) => {
      await setTenantDbContext(tx, ORG_A)
      const products = await tx.product.findMany({
        where: { id: { in: ['rls-prod-a', 'rls-prod-b'] } },
        select: { id: true },
      })
      const customers = await tx.customer.count({ where: { id: 'rls-cust-b' } })
      return { products: products.map((p) => p.id), customers }
    })
    expect(seen.products).toEqual(['rls-prod-a'])
    expect(seen.customers).toBe(0)
  })

  it('org A cannot insert a row owned by org B', async () => {
    await expect(
      prisma.$transaction(async (tx) => {
        await setTenantDbContext(tx, ORG_A)
        await tx.product.create({
          data: { name: 'smuggled', sku: 'RLS-SMUGGLE', mrp: 1, createdById: USER, organizationId: ORG_B },
        })
      })
    ).rejects.toThrow(/row-level security/i)
  })

  it('org A cannot update org B rows', async () => {
    const res = await prisma.$transaction(async (tx) => {
      await setTenantDbContext(tx, ORG_A)
      return tx.product.updateMany({ where: { id: 'rls-prod-b' }, data: { name: 'pwned' } })
    })
    expect(res.count).toBe(0)
    const b = await prisma.product.findUnique({ where: { id: 'rls-prod-b' }, select: { name: true } })
    expect(b?.name).toBe('B med')
  })

  it('context is transaction-local and does not leak to the next query', async () => {
    await prisma.$transaction(async (tx) => setTenantDbContext(tx, ORG_A))
    const both = await prisma.product.count({ where: { id: { in: ['rls-prod-a', 'rls-prod-b'] } } })
    expect(both).toBe(2)
  })

  // Automatic scope: every query of a request bound to an organization
  // (getSession -> bindRequestTenant) runs with app.current_org set.
  describe('automatic scope from the shared Prisma client', () => {
    const ids = { in: ['rls-prod-a', 'rls-prod-b'] }

    it('plain queries see only the bound organization', async () => {
      // Prisma queries are lazy: await inside the scope, as route code does.
      const found = await runWithTenant(ORG_A, async () =>
        await prisma.product.findMany({ where: { id: ids }, select: { id: true } })
      )
      expect(found.map((p) => p.id)).toEqual(['rls-prod-a'])
    })

    it('interactive transactions are scoped and stay atomic', async () => {
      const count = await runWithTenant(ORG_A, () =>
        prisma.$transaction(async (tx) => tx.product.count({ where: { id: ids } }))
      )
      expect(count).toBe(1)
    })

    it('batch transactions are scoped', async () => {
      const [a, b] = await runWithTenant(ORG_B, () =>
        prisma.$transaction([
          prisma.product.count({ where: { id: 'rls-prod-a' } }),
          prisma.product.count({ where: { id: 'rls-prod-b' } }),
        ])
      )
      expect([a, b]).toEqual([0, 1])
    })

    it('branch-owned tables follow the branch organization', async () => {
      const racks = await runWithTenant(ORG_A, async () =>
        await prisma.rack.findMany({ where: { id: { in: ['rls-rack-a', 'rls-rack-b'] } }, select: { id: true } })
      )
      expect(racks.map((r) => r.id)).toEqual(['rls-rack-a'])
      await expect(
        runWithTenant(ORG_A, async () =>
          await prisma.rack.create({ data: { code: 'RX', shelfNumber: '1', branchId: 'rls-branch-b' } })
        )
      ).rejects.toThrow(/row-level security/i)
    })

    it('unbound code (super admin, jobs) is unchanged', async () => {
      expect(await prisma.product.count({ where: { id: ids } })).toBe(2)
    })
  })
})
