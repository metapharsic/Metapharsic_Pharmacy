/**
 * @jest-environment node
 */

jest.mock('@/lib/db/prisma', () => ({
  __esModule: true,
  default: {
    product: {
      findMany: jest.fn(),
      count: jest.fn(),
    },
  },
}))

import prisma from '@/lib/db/prisma'
import { getProducts } from '@/lib/products/product-service'
import { parsePharmaInvoiceText } from '@/lib/scanner/pharma-invoice-heuristics'
import { executeWorkerPharmaScan } from '@/lib/scanner/workers/pharma-scanner.worker'

const mockedFindMany = prisma.product.findMany as jest.Mock

describe('BugList2.xlsx Regression Guards', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('R216: listProducts({ stockStatus: "low_stock" }) excludes healthy products like Cough (30 units)', async () => {
    mockedFindMany.mockResolvedValueOnce([
      {
        id: 'p-antibiotic',
        name: 'Antibiotic',
        sku: 'ANT-1',
        minStockLevel: 10,
        rack: null,
        batches: [{ quantity: 10, reservedQuantity: 0, soldQuantity: 0 }],
      },
      {
        id: 'p-cough',
        name: 'Cough',
        sku: 'CGH-1',
        minStockLevel: 10,
        rack: null,
        batches: [{ quantity: 30, reservedQuantity: 0, soldQuantity: 0 }],
      },
      {
        id: 'p-zero',
        name: 'Out Item',
        sku: 'OUT-1',
        minStockLevel: 10,
        rack: null,
        batches: [],
      },
    ])

    const res = await getProducts({ stockStatus: 'low_stock', page: 1, limit: 20 })
    expect(res.pagination.total).toBe(1)
    expect(res.data).toHaveLength(1)
    expect(res.data[0].name).toBe('Antibiotic')
  })

  it('R143: parsePharmaInvoiceText extracts all rows including wrapped descriptions and non-300x HSN codes', () => {
    const sampleInvoice = `
MAHAAVEER PHARMA DISTRIBUTORS
GSTIN: 27AABCM1234F1Z5
ITEM NAME   HSN   BATCH   EXP   QTY   RATE   DISC   GST   AMOUNT
1 Augmentin 625 Duo 3004 26D044 08/28 2 147.24 2.0 12.0 329.82
2 Cough Syrup 100ml 3004 C5678 10/25 1. 80.00 5 12.00 84.00
3 Face Mask (pack of 6307 M9087 11/27 1. 100.00 0 5.00 105.00
10)
GRAND TOTAL 518.82
`
    const parsed = parsePharmaInvoiceText(sampleInvoice)
    expect(parsed.items.length).toBe(3)
    expect(parsed.items[1].rawDescription).toContain('Cough Syrup')
    expect(parsed.items[2].rawDescription).toContain('Face Mask')
    expect(parsed.items[2].rawDescription).toContain('10)')
    expect(parsed.items[2].hsnCode).toBe('6307')
  })

  it('R163: executeWorkerPharmaScan extracts valid name and SKU for sample strips', () => {
    const samples = [
      'AUGMENTIN 625 DUO\nAmoxicillin and Potassium Clavulanate Tablets IP\nB.No. 26D044\nEXP. 08/28\nM.R.P. Rs. 204.50\n10 Tablets',
      'MEROMAC 1G INJECTION\nMeropenem Injection IP 1000 mg\nB.No. MRC-26X99\nEXP. 12/28\nM.R.P. Rs. 1450.00\n1 Vial',
      'CALPOL 650\nParacetamol Tablets IP 650 mg\nB.No. CP-9921\nEXP. 03/28\nM.R.P. Rs. 34.00\n15 Tablets',
    ]
    for (const txt of samples) {
      const result = executeWorkerPharmaScan(txt, 'ALU_ALU')
      expect(result.entity.name.length).toBeGreaterThan(2)
      expect(result.entity.sku.length).toBeGreaterThan(2)
    }
  })
})
