import { billDoubts, BillUnreadableError, missingBillFields } from '../bill-check'
import { reconstructInvoiceFromBoxes } from '../spatial-table-reconstructor'
import { parsePharmaInvoiceText } from '../pharma-invoice-heuristics'
import { parsePurchaseBill } from '../purchase-bill-parser'
import { MultiItemDetector } from '@/lib/vision/multi-item-detector'

jest.mock('tesseract.js', () => ({
  PSM: { AUTO: '3' },
  createWorker: async () => ({ setParameters: async () => undefined, recognize: async () => ({ data: { text: '' } }) }),
}))

const noDatabase = { supplier: undefined, product: undefined } as never

/** What Gemini answers, without calling Google. */
function geminiSays(answer: object | null) {
  process.env.GEMINI_API_KEY = 'test-key'
  global.fetch = jest.fn(async () =>
    answer
      ? { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] } }] }) }
      : { ok: false }
  ) as never
}

const goodItem = {
  rawDescription: 'DOLO 650',
  batchNumber: 'DL1234',
  expiryDate: '2028-05-31',
  billedQuantity: 10,
  freeQuantity: 0,
  unitCost: 20,
  mrp: 30,
  discountPercent: 0,
  taxPercent: 5,
  taxAmount: 10,
  totalAmount: 210,
}
const goodBill = {
  supplier: { rawName: 'REAL PHARMA' },
  invoice: { invoiceNumber: 'RP-1', invoiceDate: '2026-12-01' },
  items: [goodItem],
  financials: { subtotal: 200, taxAmount: 10, discountAmount: 0, roundOff: 0, totalAmount: 210 },
}
const scan = () => parsePurchaseBill(Buffer.from('photo'), 'image/png', { filename: 'bill.png', prisma: noDatabase })
const doubtsOf = (r: Awaited<ReturnType<typeof scan>>) =>
  billDoubts(
    {
      supplierName: r.extractedData.supplier.rawName,
      ...r.extractedData.invoice,
      items: r.extractedData.items.map((it) => ({ ...it, name: it.rawDescription })),
    },
    r.extractedData.financials
  )

describe('a scanned bill never holds made-up data', () => {
  const { fetch } = global
  const key = process.env.GEMINI_API_KEY
  afterEach(() => {
    global.fetch = fetch
    if (key === undefined) delete process.env.GEMINI_API_KEY
    else process.env.GEMINI_API_KEY = key
  })

  it('refuses a bill nobody could read', async () => {
    geminiSays(null)
    await expect(scan()).rejects.toThrow(BillUnreadableError)
    geminiSays({ ...goodBill, items: [] })
    await expect(scan()).rejects.toThrow(BillUnreadableError)
  })

  it('keeps a good bill as it was read, with no doubts', async () => {
    geminiSays(goodBill)
    const result = await scan()
    expect(result.extractionMethod).toBe('GEMINI_VISION')
    expect(result.extractedData.items[0]).toMatchObject(goodItem)
    expect(doubtsOf(result)).toEqual([])
  })

  it('leaves what Gemini could not read empty, through every step', async () => {
    geminiSays({
      supplier: {},
      invoice: {},
      items: [{ ...goodItem, batchNumber: null, expiryDate: null, mrp: null, billedQuantity: null, totalAmount: null, taxAmount: null }],
      financials: {},
    })
    const result = await scan()
    expect(result.confidence).toBeLessThanOrEqual(0.6)
    expect(result.extractedData.supplier.rawName).toBe('')
    expect(result.extractedData.invoice).toMatchObject({ invoiceNumber: '', invoiceDate: '' })
    expect(result.extractedData.items[0]).toMatchObject({ batchNumber: '', expiryDate: '', mrp: 0, billedQuantity: 0 })
    expect(doubtsOf(result)).toEqual(
      expect.arrayContaining(['Not read: Item 1 (DOLO 650): batch, expiry, quantity, MRP', 'Bill total not read'])
    )
  })

  it('keeps 0% GST as 0%', async () => {
    geminiSays({
      ...goodBill,
      items: [{ ...goodItem, taxPercent: 0, taxAmount: 0, totalAmount: 200 }],
      financials: { totalAmount: 200 },
    })
    const result = await scan()
    expect(result.extractedData.items[0]).toMatchObject({ taxPercent: 0, taxAmount: 0 })
    expect(doubtsOf(result)).toEqual([])
  })

  it('reads dates from CSV and Excel, and does not take the table heading as supplier', async () => {
    const { extractedData } = await parsePurchaseBill(
      Buffer.from('name,batch,exp,qty,rate,mrp,gst\nDOLO 650,DL123,05/28,10,20,30,5\nPAN 40,PN1,46904,5,50,70,12\nTELMA 40,T1,99999,5,50,70,12\n'),
      'text/csv',
      { filename: 'bill.csv', prisma: noDatabase }
    )
    expect(extractedData.items.map((it) => it.expiryDate)).toEqual(['2028-05-31', '2028-05-31', ''])
    expect(extractedData.items.map((it) => it.rawDescription)).toEqual(['DOLO 650', 'PAN 40', 'TELMA 40'])
    expect(extractedData.supplier.rawName).toBe('')
  })

  it('doubts a bill whose lines do not add up, or whose rate is above MRP', () => {
    const bill = { supplierName: 'A', invoiceNumber: '1', invoiceDate: '2026-12-01', items: [{ ...goodItem, name: 'DOLO' }] }
    expect(billDoubts(bill, { totalAmount: 210, totalRead: true })).toEqual([])
    expect(billDoubts(bill, { totalAmount: 200, discountAmount: 10, totalRead: true })).toEqual([])
    expect(billDoubts(bill, { totalAmount: 500, totalRead: true })).toHaveLength(1)
    expect(billDoubts({ ...bill, items: [{ ...bill.items[0], unitCost: 40 }] }, { totalAmount: 210, totalRead: true })).toEqual([
      'Item 1: rate is higher than MRP',
    ])
  })

  it('free goods need no rate', () => {
    const free = { ...goodItem, name: 'DOLO', billedQuantity: 0, freeQuantity: 2, unitCost: 0 }
    expect(missingBillFields({ supplierName: 'A', invoiceNumber: '1', invoiceDate: '2026-12-01', items: [free] })).toEqual([])
  })

  it('the text and table readers leave blanks too', () => {
    expect(parsePharmaInvoiceText('').supplier.rawName).toBe('')
    expect(parsePharmaInvoiceText('hello').invoice).toMatchObject({ invoiceNumber: '', invoiceDate: '' })
    const word = (text: string, x: number, y: number) => ({ text, confidence: 1, page: 1, box: [x, y, x + 60, y + 10] as [number, number, number, number] })
    const header = ['PRODUCT', 'BATCH', 'EXP', 'QTY', 'RATE', 'MRP'].map((t, i) => word(t, i * 100, 0))
    const { items, invoice } = reconstructInvoiceFromBoxes([...header, word('DOLO', 0, 40), word('5', 300, 40), word('20.00', 400, 40)])
    expect(items[0]).toMatchObject({ productName: 'DOLO', batchNumber: '', expiryDate: '', unitCost: 20, mrp: 0 })
    expect(invoice).toMatchObject({ invoiceNumber: '', invoiceDate: '' })
  })

  it('the counter camera shows no sample medicines when it recognises nothing', async () => {
    geminiSays(null)
    expect((await MultiItemDetector.detectCounterItems(Buffer.alloc(1000))).items).toEqual([])
  })
})
