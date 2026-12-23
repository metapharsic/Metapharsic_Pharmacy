/**
 * Phase 1 — tenant isolation unit tests (no database).
 * Covers the guards added when organizationId became NOT NULL on
 * Product, Customer, Supplier, Doctor and Category.
 */
jest.mock('@/lib/db/prisma', () => ({
  __esModule: true,
  default: { $transaction: jest.fn(), branch: { findFirst: jest.fn() } },
}))

import prisma from '@/lib/db/prisma'
import { setTenantDbContext } from '@/lib/db/tenant-db-context'
import { requireOrgId } from '@/lib/auth/require-org-id'
import { commitScannedInventory } from '@/lib/scanner/auto-inventory-service'

const mockedPrisma = prisma as unknown as {
  $transaction: jest.Mock
  branch: { findFirst: jest.Mock }
}

describe('requireOrgId', () => {
  it('returns the organization id', () => {
    expect(requireOrgId({ organizationId: 'org-a' })).toBe('org-a')
  })

  it.each([null, undefined, {}, { organizationId: null }, { organizationId: '' }])(
    'throws Forbidden when organization is missing (%p)',
    (user) => {
      expect(() => requireOrgId(user as never)).toThrow(/^Forbidden/)
    }
  )
})

describe('setTenantDbContext', () => {
  it('pins app.current_org for the transaction', async () => {
    const $executeRaw = jest.fn().mockResolvedValue(1)
    await setTenantDbContext({ $executeRaw }, 'org-a')
    expect($executeRaw).toHaveBeenCalledTimes(1)
    const [strings, value] = $executeRaw.mock.calls[0]
    expect((strings as string[]).join('?')).toContain("set_config('app.current_org'")
    expect(value).toBe('org-a')
  })

  it('refuses an empty organization', async () => {
    await expect(setTenantDbContext({ $executeRaw: jest.fn() }, '')).rejects.toThrow(/^Forbidden/)
  })

  it('is a no-op on clients without raw SQL (test fakes)', async () => {
    await expect(setTenantDbContext({}, 'org-a')).resolves.toBeUndefined()
  })
})

describe('commitScannedInventory tenant scope', () => {
  const input = {
    branchId: 'branch-of-org-b',
    productName: 'Paracetamol 500',
    batchNumber: 'B1',
    expiryDate: '2028-08-31',
    mrp: 20,
    purchasePrice: 14,
    tabsPerStrip: 10,
    quantityToAdd: 10,
  } as never

  beforeEach(() => jest.clearAllMocks())

  it('only looks up the branch inside the caller organization', async () => {
    mockedPrisma.branch.findFirst.mockResolvedValue(null)
    await expect(commitScannedInventory(input, 'user-1', 'org-a')).rejects.toThrow(
      /^Forbidden: branch not found in your organization/
    )
    expect(mockedPrisma.branch.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'branch-of-org-b', organizationId: 'org-a' } })
    )
    expect(mockedPrisma.$transaction).not.toHaveBeenCalled()
  })

  it('rejects an existing product id from another organization', async () => {
    mockedPrisma.branch.findFirst.mockResolvedValue({ id: 'branch-a' })
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      product: { findFirst: jest.fn().mockResolvedValue(null) },
    }
    mockedPrisma.$transaction.mockImplementation((fn: (t: typeof tx) => unknown) => fn(tx))
    await expect(
      commitScannedInventory(
        { ...(input as object), branchId: 'branch-a', productId: 'prod-of-org-b' } as never,
        'user-1',
        'org-a'
      )
    ).rejects.toThrow(/^Forbidden: product not found in your organization/)
    expect(tx.$executeRaw).toHaveBeenCalled()
    expect(tx.product.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'prod-of-org-b', organizationId: 'org-a' } })
    )
  })
})
