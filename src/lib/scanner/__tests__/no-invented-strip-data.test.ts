import { processPharmaOcrText } from '@/lib/scanner/pharma-ocr-engine'
import { isSameMedicine, missingStripFields } from '@/lib/scanner/strip-check'
import type { MatchedCatalogProduct } from '@/lib/scanner/strip-scanner-types'
import { executeWorkerPharmaScan } from '@/lib/scanner/workers/pharma-scanner.worker'

const read = (text: string) => processPharmaOcrText(text, 'ALU_ALU').entity

describe('strip scan never makes up values', () => {
  it('leaves everything empty when only the name is printed', () => {
    const { entity, confidence } = executeWorkerPharmaScan('DROTIN')
    expect(entity.name).toBe('DROTIN')
    expect(entity.initialBatch).toMatchObject({ batchNumber: '', expiryDate: '', quantity: 0, purchasePrice: 0, mrp: 0, rack: '' })
    expect(entity).toMatchObject({ mrp: 0, ptr: 0, costPrice: 0, tabsPerStrip: 0, packSize: '', genericName: null, manufacturer: null, strength: null })
    expect(confidence.overall).toBeLessThan(50)
  })

  it('gives no name and no code for a blank or barcode-only scan', () => {
    expect(executeWorkerPharmaScan('').entity).toMatchObject({ name: '', sku: '', barcode: null })
    const { entity } = executeWorkerPharmaScan('BARCODE: 8901012345678')
    expect(entity).toMatchObject({ name: '', sku: '', barcode: '8901012345678' })
    expect(entity.initialBatch.batchNumber).toBe('')
  })

  it('does not take the manufacturing date as expiry', () => {
    const entity = read('DROTIN DS\nMFD. 09/2025\nB.No. DR123')
    expect(entity.manufacturingDate).toBe('2025-09-30')
    expect(entity.expiryDate).toBeNull()
  })

  it('does not cut a batch number out of other text', () => {
    expect(read('Betamox-CV\nB.No. 1020-0108').batchNumber).toBe('1020-0108')
    expect(read('CLOTRIMAZOLE CREAM\n10TABLETS').batchNumber).toBeNull()
    expect(read('ABC FORTE\nBatch No. ILLEGIBLE').batchNumber).toBeNull()
  })

  it('does not swap in the salt or strength of another brand', () => {
    expect(read('PANADOL EXTRA').genericComposition).toBeNull()
    expect(read('DOLOKIND PLUS\nAceclofenac & Paracetamol Tablets').genericComposition).toContain('Aceclofenac')
    expect(read('CALPOL 120 SYRUP')).toMatchObject({ genericComposition: null, strength: null, drugSchedule: 'NONE' })
  })

  it('reads prices with commas, dates with the year first, and dates after words with "ed"', () => {
    const entity = read('MEROMAC 1G\nFilm coated tablets\nEXP 2028-08\nM.R.P. Rs. 1,450.00')
    expect(entity.mrp).toBe(1450)
    expect(entity.expiryDate).toBe('2028-08-31')
  })

  it('reads GS1 codes, also without brackets and with day 00', () => {
    expect(read('010890123456789017280800')).toMatchObject({ barcode: '08901234567890', expiryDate: '2028-08-31' })
    expect(read('(01)08901234567890(17)271231(10)AZ-5012')).toMatchObject({ batchNumber: 'AZ-5012', expiryDate: '2027-12-31' })
  })
})

describe('strip checks', () => {
  const full = { productName: 'DOLO 650', batchNumber: 'DL1', expiryDate: '2028-02-29', mrp: 33.6, purchasePrice: 24, tabsPerStrip: 15, quantityToAdd: 5 }
  const match = (over: Partial<MatchedCatalogProduct>) =>
    ({ name: 'DOLO 500', matchReason: 'BRAND_NAME', existingBatches: [{ id: 'b', batchNumber: 'DL-5', expiryDate: '', quantity: 1 }], ...over }) as MatchedCatalogProduct

  it('lists every gap', () => {
    expect(missingStripFields(full)).toEqual([])
    expect(missingStripFields({})).toHaveLength(7)
    expect(missingStripFields({ ...full, expiryDate: '2028-99-99', mrp: NaN })).toEqual(['expiry date', 'MRP'])
  })

  it('does not add stock to another strength or another brand', () => {
    expect(isSameMedicine(match({}), { name: 'DOLO 650', batchNumber: 'X1' })).toBe(false)
    expect(isSameMedicine(match({ matchReason: 'GENERIC_SALT' }), { name: 'Betamox', batchNumber: 'DL-5' })).toBe(false)
    expect(isSameMedicine(match({}), { name: 'Dolo-500', batchNumber: null })).toBe(true)
    expect(isSameMedicine(match({ name: 'Dolo 500 Tablet' }), { name: 'DOLO 500' })).toBe(true)
    expect(isSameMedicine(match({ name: 'Dolo 500 Syrup' }), { name: 'DOLO 500' })).toBe(false)
    expect(isSameMedicine(match({}), { name: 'DOLO', batchNumber: 'DL5' })).toBe(true)
    expect(isSameMedicine(match({ matchReason: 'EXACT_BARCODE' }), {})).toBe(true)
  })
})
