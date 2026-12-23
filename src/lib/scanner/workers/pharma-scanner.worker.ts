// ─────────────────────────────────────────────────────────────
// Multi-Threaded Pharmaceutical Scanner Web Worker
// Executes heavy OCR normalization, dot-matrix glare repair,
// entity extraction, and SKU component synthesis off the main UI thread.
// ─────────────────────────────────────────────────────────────
import { processPharmaOcrText } from '@/lib/scanner/pharma-ocr-engine'
import type { PackagingSurfaceType } from '@/lib/scanner/strip-scanner-types'

export interface WorkerScanRequest {
  type: 'PROCESS_STRIP_TEXT' | 'PROCESS_IMAGE_DATA'
  requestId: string
  payload: {
    rawText?: string
    surfaceType?: 'ALU_ALU' | 'BLISTER' | 'MONO_CARTON' | 'BOX_PACK'
    imageData?: {
      width: number
      height: number
      data: ArrayBuffer
    }
  }
}

/** Text '' and number 0 mean "not read from the pack": the person fills these in. */
export interface WorkerExtractedEntity {
  name: string
  brandName: string | null
  genericName: string | null
  composition: string | null
  strength: string | null
  sku: string
  barcode: string | null
  additionalBarcodes: string[]
  manufacturer: string | null
  drugSchedule: 'NONE' | 'H' | 'H1' | 'X' | 'G' | 'J'
  isPrescriptionRequired: boolean
  unitOfMeasure: string
  tabsPerStrip: number
  packSize: string
  hsnCode: string
  gstRate: number
  cgstRate: number
  sgstRate: number
  igstRate: number
  isGstExempt: boolean
  mrp: number
  ptr: number
  costPrice: number
  minStockLevel: number
  reorderLevel: number
  rawOcrText: string
  initialBatch: {
    batchNumber: string
    expiryDate: string
    manufacturingDate: string | null
    quantity: number
    purchasePrice: number
    mrp: number
    rack: string
  }
}

export interface WorkerScanResponse {
  type: 'SCAN_SUCCESS' | 'SCAN_ERROR'
  requestId: string
  data?: {
    entity: WorkerExtractedEntity
    confidence: {
      brandName: number
      genericComposition: number
      batchNumber: number
      expiryDate: number
      mrp: number
      overall: number
    }
    threadExecutionTimeMs: number
    workerThread: string
  }
  error?: string
}

/** Our own product code, built from what was read. Empty when the name was not read. */
export function generateStripSku(
  brand: string | null,
  strength: string | null,
  unitOfMeasure: string,
  tabs: number | null
): string {
  const brandCode = (brand || '').replace(/[^a-zA-Z0-9]/g, '').slice(0, 4).toUpperCase()
  if (!brandCode) return ''
  const number = brand?.match(/\b(\d{2,4})\b/)?.[1] || strength?.match(/\d{1,4}/)?.[0] || 'GEN'
  const unit = unitOfMeasure.toUpperCase()
  const formCode = unit.includes('VIAL') ? 'INJ' : unit.includes('BOTTLE') ? 'SYR' : 'TAB'
  return `${brandCode}-${number}-${formCode}${tabs && tabs > 1 ? `-${tabs}` : ''}`
}

export function executeWorkerPharmaScan(
  rawText: string,
  surfaceType: PackagingSurfaceType = 'ALU_ALU'
): {
  entity: WorkerExtractedEntity
  confidence: {
    brandName: number
    genericComposition: number
    batchNumber: number
    expiryDate: number
    mrp: number
    overall: number
  }
} {
  const { entity: read, confidence } = processPharmaOcrText(
    (rawText || '').replace(/\r/g, ''),
    surfaceType
  )

  let unitOfMeasure = 'Strip'
  let tabsPerStrip = read.tabsPerStrip ?? 0
  let packSize = read.packSize ?? ''
  const packMatch = read.rawOcrText.match(/\b(\d{1,3})\s*(Vial|Ampoule|Bottle)s?\b/i)
  if (packMatch) {
    unitOfMeasure = /bottle/i.test(packMatch[2]) ? 'Bottle' : 'Vial'
    tabsPerStrip = parseInt(packMatch[1], 10)
    packSize = `${tabsPerStrip} ${unitOfMeasure}`
  }

  const mrp = read.mrp ?? 0
  const entity: WorkerExtractedEntity = {
    name: read.brandName ?? '',
    brandName: read.brandName,
    genericName: read.genericComposition,
    composition: read.genericComposition,
    strength: read.strength,
    sku: generateStripSku(read.brandName, read.strength, unitOfMeasure, tabsPerStrip),
    barcode: read.barcode,
    additionalBarcodes: [],
    manufacturer: read.manufacturer,
    drugSchedule: read.drugSchedule,
    isPrescriptionRequired: ['H', 'H1', 'X'].includes(read.drugSchedule),
    unitOfMeasure,
    tabsPerStrip,
    packSize,
    hsnCode: '3004',
    gstRate: 12,
    cgstRate: 6,
    sgstRate: 6,
    igstRate: 12,
    isGstExempt: false,
    mrp,
    ptr: 0,
    costPrice: 0,
    minStockLevel: 10,
    reorderLevel: 20,
    rawOcrText: read.rawOcrText,
    initialBatch: {
      batchNumber: read.batchNumber ?? '',
      expiryDate: read.expiryDate ?? '',
      manufacturingDate: read.manufacturingDate,
      quantity: 0,
      purchasePrice: 0,
      mrp,
      rack: '',
    },
  }

  return { entity, confidence }
}

// Global scope listener when executed inside a DedicatedWorkerGlobalScope
if (typeof self !== 'undefined' && typeof window === 'undefined') {
  self.addEventListener('message', (e: MessageEvent<WorkerScanRequest>) => {
    const start = performance.now()
    const { type, requestId, payload } = e.data || {}

    try {
      if (type === 'PROCESS_STRIP_TEXT') {
        const { entity, confidence } = executeWorkerPharmaScan(
          payload.rawText || '',
          payload.surfaceType || 'ALU_ALU'
        )
        const duration = Math.round((performance.now() - start) * 100) / 100

        const response: WorkerScanResponse = {
          type: 'SCAN_SUCCESS',
          requestId,
          data: {
            entity,
            confidence,
            threadExecutionTimeMs: duration,
            workerThread: 'PharmaWorkerThread#1',
          },
        }
        self.postMessage(response)
      } else {
        const response: WorkerScanResponse = {
          type: 'SCAN_ERROR',
          requestId,
          error: `Unsupported worker message type: ${type}`,
        }
        self.postMessage(response)
      }
    } catch (err: any) {
      const response: WorkerScanResponse = {
        type: 'SCAN_ERROR',
        requestId,
        error: err?.message || 'Worker thread execution error',
      }
      self.postMessage(response)
    }
  })
}
