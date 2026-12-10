/**
 * @jest-environment node
 */

jest.mock('@/lib/db/prisma', () => {
  const tx = {
    product: {
      create: jest.fn(),
      update: jest.fn(),
      findUniqueOrThrow: jest.fn(),
    },
    productCategory: {
      createMany: jest.fn(),
    },
    productBarcode: {
      createMany: jest.fn(),
    },
    branch: {
      findFirst: jest.fn(),
    },
    rack: {
      upsert: jest.fn(),
    },
    batch: {
      create: jest.fn(),
    },
    inventory: {
      upsert: jest.fn(),
    },
    inventoryMovement: {
      create: jest.fn(),
    },
  }

  return {
    __esModule: true,
    default: {
      $transaction: jest.fn(async (cb: (client: typeof tx) => Promise<unknown>) => cb(tx)),
      __tx: tx,
    },
  }
})

import prisma from '@/lib/db/prisma'
import { createProduct } from '@/lib/products/product-service'

const mockTx = (prisma as unknown as { __tx: any }).__tx

describe('BugList.xlsx Backend Workflow: createProduct with initialBatch & rack', () => {
  beforeEach(() => {
    jest.clearAllMocks()

    mockTx.product.create.mockResolvedValue({
      id: 'prod-1',
      name: 'Amoxicillin 500mg',
      sku: 'AMX-500',
      mrp: 120,
      costPrice: 80,
      organizationId: 'org-mubeen',
      createdById: 'user-1',
    })
    mockTx.rack.upsert.mockResolvedValue({
      id: 'rack-a1-shelf-01',
      branchId: 'branch-mubeen',
      code: 'A1',
      shelfNumber: 'SHELF-01',
    })
    mockTx.product.update.mockResolvedValue({ id: 'prod-1', rackId: 'rack-a1-shelf-01' })
    mockTx.batch.create.mockResolvedValue({
      id: 'batch-1',
      batchNumber: '26D044',
      branchId: 'branch-mubeen',
    })
    mockTx.inventory.upsert.mockResolvedValue({ id: 'inv-1' })
    mockTx.inventoryMovement.create.mockResolvedValue({ id: 'mov-1' })
    mockTx.product.findUniqueOrThrow.mockResolvedValue({
      id: 'prod-1',
      name: 'Amoxicillin 500mg',
      sku: 'AMX-500',
      rackId: 'rack-a1-shelf-01',
      rack: { id: 'rack-a1-shelf-01', code: 'A1', shelfNumber: 'SHELF-01' },
      categories: [],
      barcodes: [],
      hsnCodeRef: null,
    })
  })

  it('resolves rack string "A1-SHELF-01" to rackId and ingests initial batch into active branch', async () => {
    const result = await createProduct({
      name: 'Amoxicillin 500mg',
      sku: 'AMX-500',
      mrp: 120,
      drugSchedule: 'H',
      isPrescriptionRequired: true,
      unitOfMeasure: 'Strip',
      tabsPerStrip: 10,
      packSize: '1 Strip of 10 Tabs',
      organizationId: 'org-mubeen',
      createdById: 'user-1',
      categoryIds: ['cat-antibiotic'],
      initialBatch: {
        batchNumber: '26d044',
        expiryDate: '2026-12-01',
        quantity: 10,
        purchasePrice: 80,
        mrp: 120,
        branchId: 'branch-mubeen',
        rack: 'A1-SHELF-01',
      },
    })

    // 1. Rack is upserted cleanly on (branchId, code, shelfNumber)
    expect(mockTx.rack.upsert).toHaveBeenCalledWith({
      where: {
        branchId_code_shelfNumber: {
          branchId: 'branch-mubeen',
          code: 'A1',
          shelfNumber: 'SHELF-01',
        },
      },
      create: {
        branchId: 'branch-mubeen',
        code: 'A1',
        shelfNumber: 'SHELF-01',
        description: 'A1-SHELF-01',
      },
      update: {},
    })

    // 2. Product is updated with rackId (NEVER raw string `rack`)
    expect(mockTx.product.update).toHaveBeenCalledWith({
      where: { id: 'prod-1' },
      data: { rackId: 'rack-a1-shelf-01' },
    })

    // 3. Batch, Inventory, and Movement are created in the target branch
    expect(mockTx.batch.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          productId: 'prod-1',
          batchNumber: '26D044',
          quantity: 10,
          branchId: 'branch-mubeen',
        }),
      })
    )
    expect(mockTx.inventory.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { productId_branchId: { productId: 'prod-1', branchId: 'branch-mubeen' } },
      })
    )
    expect(mockTx.inventoryMovement.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          referenceType: 'INITIAL_STOCK',
          quantity: 10,
        }),
      })
    )
    expect((result as any).rackId).toBe('rack-a1-shelf-01')
  })

  it('scopes fallback branch lookup to organizationId when initialBatch.branchId is omitted', async () => {
    mockTx.branch.findFirst.mockResolvedValue({ id: 'branch-mubeen-default' })

    await createProduct({
      name: 'Paracetamol Syrup',
      sku: 'PCM-SYR',
      mrp: 65,
      unitOfMeasure: 'Bottle',
      packSize: '60 ml',
      organizationId: 'org-mubeen',
      createdById: 'user-1',
      initialBatch: {
        batchNumber: 'SYR01',
        expiryDate: '2027-06-01',
        quantity: 5,
        rack: 'B2-S2',
      },
    })

    expect(mockTx.branch.findFirst).toHaveBeenCalledWith({
      where: { isActive: true, organizationId: 'org-mubeen' },
      select: { id: true },
    })
    expect(mockTx.batch.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ branchId: 'branch-mubeen-default' }),
      })
    )
  })
})
