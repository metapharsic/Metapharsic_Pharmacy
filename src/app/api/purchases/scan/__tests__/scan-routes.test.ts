/** @jest-environment node */

import { NextRequest } from 'next/server'

import { POST as scanPOST } from '@/app/api/purchases/scan/route'
import { requirePermission } from '@/lib/auth/auth-helpers'
import { generateMockPdfBuffer } from '@/lib/scanner/mock-bill-fixtures'
import { provisionPurchaseBill } from '@/lib/purchases/purchase-provisioning-service'

jest.mock('@/lib/auth/auth-helpers', () => ({
  requirePermission: jest.fn(),
}))

jest.mock('@/lib/inventory/branch-access', () => ({ assertBranchAccess: jest.fn() }))

jest.mock('@/lib/purchases/purchase-provisioning-service', () => ({
  provisionPurchaseBill: jest.fn(),
}))

const mockedPermission = requirePermission as jest.Mock
const mockedProvision = provisionPurchaseBill as jest.Mock

describe('POST /api/purchases/scan Route Tests', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockedPermission.mockResolvedValue({
      id: 'usr-admin-1',
      username: 'admin',
      roles: ['ADMIN'],
    })
  })

  it('rejects unauthenticated requests with 401', async () => {
    mockedPermission.mockRejectedValue(new Error('Unauthorized'))

    const formData = new FormData()
    formData.append('file', new Blob(['test'], { type: 'application/pdf' }), 'invoice.pdf')

    const req = new NextRequest('http://localhost:3000/api/purchases/scan', {
      method: 'POST',
      body: formData,
    })

    const res = await scanPOST(req)
    expect(res.status).toBe(401)
    const json = await res.json()
    expect(json.success).toBe(false)
    expect(json.error.code).toBe('UNAUTHORIZED')
  })

  it('rejects unauthorized requests lacking PURCHASES_CREATE permission with 403', async () => {
    mockedPermission.mockRejectedValue(new Error('Forbidden: Insufficient privileges'))

    const formData = new FormData()
    formData.append('file', new Blob(['test'], { type: 'application/pdf' }), 'invoice.pdf')

    const req = new NextRequest('http://localhost:3000/api/purchases/scan', {
      method: 'POST',
      body: formData,
    })

    const res = await scanPOST(req)
    expect(res.status).toBe(403)
    const json = await res.json()
    expect(json.success).toBe(false)
    expect(json.error.code).toBe('FORBIDDEN')
  })

  it('returns 400 when file is missing in multipart form data', async () => {
    const formData = new FormData()
    formData.append('branchId', 'branch-1')

    const req = new NextRequest('http://localhost:3000/api/purchases/scan', {
      method: 'POST',
      body: formData,
    })

    const res = await scanPOST(req)
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.success).toBe(false)
    expect(json.error.code).toBe('FILE_MISSING')
  })

  it('returns 400 when an unsupported file type is uploaded', async () => {
    const formData = new FormData()
    formData.append(
      'file',
      new Blob(['malicious payload'], { type: 'application/x-msdownload' }),
      'invoice.exe'
    )

    const req = new NextRequest('http://localhost:3000/api/purchases/scan', {
      method: 'POST',
      body: formData,
    })

    const res = await scanPOST(req)
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.success).toBe(false)
    expect(json.error.code).toBe('UNSUPPORTED_MIME_TYPE')
  })

  it('returns 400 when uploaded file exceeds 15MB limit', async () => {
    const formData = new FormData()
    // Provide a genuine oversized buffer (> 15MB)
    const oversizedBytes = new Uint8Array(15 * 1024 * 1024 + 1024)
    const oversizedBlob = new Blob([oversizedBytes], { type: 'application/pdf' })
    formData.append('file', oversizedBlob, 'large-scan.pdf')

    const req = new NextRequest('http://localhost:3000/api/purchases/scan', {
      method: 'POST',
      body: formData,
    })

    const res = await scanPOST(req)
    expect(res.status).toBe(400)
    const json = await res.json()
    expect(json.success).toBe(false)
    expect(json.error.code).toBe('FILE_TOO_LARGE')
  })

  it('successfully processes valid PDF purchase bill with x-mock-scan header', async () => {
    const formData = new FormData()
    formData.append(
      'file',
      new Blob([new Uint8Array([1, 2, 3])], { type: 'application/pdf' }),
      'wholesale-bill.pdf'
    )
    formData.append('branchId', 'branch-main')

    const req = new NextRequest('http://localhost:3000/api/purchases/scan', {
      method: 'POST',
      headers: {
        'x-mock-scan': 'true',
      },
      body: formData,
    })

    const res = await scanPOST(req)
    expect(res.status).toBe(200)
    const json = await res.json()

    expect(json.success).toBe(true)
    expect(json.confidence).toBeGreaterThanOrEqual(0.9)
    expect(json.extractionMethod).toBe('DETERMINISTIC_MOCK')
    expect(json.document.filename).toBe('wholesale-bill.pdf')
    expect(json.document.mimeType).toBe('application/pdf')

    // Extracted Data Contracts
    expect(json.extractedData).toBeDefined()
    expect(json.extractedData.supplier.rawName).toContain('MAHAVEER PHARMA')
    expect(json.extractedData.supplier.gstin).toBe('29AABCM8921F1ZT')
    expect(json.extractedData.invoice.invoiceNumber).toBe('MP/24-25/08492')
    expect(json.extractedData.items.length).toBeGreaterThanOrEqual(2)

    const firstItem = json.extractedData.items[0]
    expect(firstItem.batchNumber).toBeDefined()
    expect(firstItem.expiryDate).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(firstItem.billedQuantity).toBeGreaterThan(0)
    expect(firstItem.unitCost).toBeGreaterThan(0)

    expect(json.extractedData.financials.isReconciled).toBe(true)
    expect(json.extractedData.financials.totalAmount).toBe(26136.0)
  })

  it('successfully processes uploaded digital vector PDF and parses genuine content', async () => {
    const pdfBuffer = generateMockPdfBuffer('mahaveer')
    const formData = new FormData()
    formData.append(
      'file',
      new Blob([new Uint8Array(pdfBuffer)], { type: 'application/pdf' }),
      'mahaveer-vector.pdf'
    )

    const req = new NextRequest('http://localhost:3000/api/purchases/scan', {
      method: 'POST',
      body: formData,
    })

    const res = await scanPOST(req)
    expect(res.status).toBe(200)
    const json = await res.json()

    expect(json.success).toBe(true)
    expect(json.document.filename).toBe('mahaveer-vector.pdf')
    expect(json.extractedData.supplier.gstin).toBe('29AABCM8921F1ZT')
    expect(json.extractedData.items.length).toBe(3)
    expect(json.extractedData.financials.isReconciled).toBe(true)
  })

  it('successfully accepts image upload (PNG/JPEG) format', async () => {
    const formData = new FormData()
    formData.append(
      'file',
      new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' }),
      'invoice-photo.png'
    )

    const req = new NextRequest('http://localhost:3000/api/purchases/scan?mock=true', {
      method: 'POST',
      body: formData,
    })

    const res = await scanPOST(req)
    expect(res.status).toBe(200)
    const json = await res.json()

    expect(json.success).toBe(true)
    expect(json.document.mimeType).toBe('image/png')
    expect(json.extractedData.supplier.gstin).toBeDefined()
  })

  describe('auto-save to stock', () => {
    const { fetch } = global
    const key = process.env.GEMINI_API_KEY
    afterEach(() => {
      global.fetch = fetch
      if (key === undefined) delete process.env.GEMINI_API_KEY
      else process.env.GEMINI_API_KEY = key
    })

    const item = {
      rawDescription: 'DOLO 650',
      batchNumber: 'DL1234',
      expiryDate: '2028-05-31',
      billedQuantity: 10,
      freeQuantity: 0,
      unitCost: 20,
      mrp: 30,
      taxPercent: 5,
      taxAmount: 10,
      totalAmount: 210,
    }

    async function scan(items: object[], total: number | null, headers: Record<string, string> = {}) {
      process.env.GEMINI_API_KEY = 'test-key'
      const answer = {
        supplier: { rawName: 'REAL PHARMA' },
        invoice: { invoiceNumber: 'RP-1', invoiceDate: '2026-12-01' },
        items,
        financials: { totalAmount: total },
      }
      global.fetch = jest.fn(async () => ({
        ok: true,
        json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] } }] }),
      })) as never
      const body = new FormData()
      body.append('file', new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }), 'bill.png')
      body.append('branchId', 'branch-main')
      body.append('autoProvision', 'true')
      const res = await scanPOST(new NextRequest('http://localhost:3000/api/purchases/scan', { method: 'POST', headers, body }))
      return { status: res.status, json: await res.json() }
    }

    it('saves a bill that was read in full and adds up', async () => {
      mockedProvision.mockResolvedValueOnce({ success: true, purchaseId: 'pur-auto-001' })
      const { json } = await scan([item], 210)
      expect(json).toMatchObject({ autoProvisioned: true, provisionResult: { purchaseId: 'pur-auto-001' } })
      expect(mockedProvision).toHaveBeenCalledTimes(1)
      expect(mockedProvision.mock.calls[0][0]).toMatchObject({
        branchId: 'branch-main',
        invoiceNumber: 'RP-1',
        totalAmount: 210,
        items: [{ productName: 'DOLO 650', batchNumber: 'DL1234', expiryDate: '2028-05-31', billedQuantity: 10, unitCost: 20, mrp: 30 }],
      })
    })

    it.each([
      ['a missing batch', [{ ...item, batchNumber: null }], 210],
      ['a missing expiry', [{ ...item, expiryDate: null }], 210],
      ['a missing MRP', [{ ...item, mrp: null }], 210],
      ['lines that do not add up', [item], 900],
      ['no total', [item], null],
    ])('does not save a bill with %s', async (_reason, items, total) => {
      const { status, json } = await scan(items, total)
      expect(status).toBe(200)
      expect(json).toMatchObject({ success: true, autoProvisioned: false })
      expect(json.needsReview).toHaveLength(1)
      expect(mockedProvision).not.toHaveBeenCalled()
    })

    it('never saves the sample bill', async () => {
      const { json } = await scan([item], 210, { 'x-mock-scan': 'true' })
      expect(json.autoProvisioned).toBe(false)
      expect(mockedProvision).not.toHaveBeenCalled()
    })
  })
})
