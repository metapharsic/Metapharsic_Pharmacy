// ─────────────────────────────────────────────────────────────
// Checks for a scanned medicine strip.
// What the scanner cannot read stays empty, and a strip with gaps is never saved to stock.
// ─────────────────────────────────────────────────────────────
import type { MatchedCatalogProduct } from '@/lib/scanner/strip-scanner-types'

export const STRIP_UNREADABLE_MESSAGE =
  'Could not read this strip. Nothing was filled in. Try a clearer photo, or type the details from the pack.'

export interface StripStockFields {
  productName?: string | null
  batchNumber?: string | null
  /** YYYY-MM-DD */
  expiryDate?: string | null
  mrp?: number | null
  purchasePrice?: number | null
  tabsPerStrip?: number | null
  quantityToAdd?: number | null
}

/** Names of the fields that still have to be filled in from the pack or the bill. */
export function missingStripFields(strip: StripStockFields): string[] {
  const positive = (value?: number | null) => typeof value === 'number' && value > 0
  const missing: string[] = []
  if (!strip.productName?.trim()) missing.push('medicine name')
  if (!strip.batchNumber?.trim()) missing.push('batch number')
  if (!strip.expiryDate || Number.isNaN(new Date(strip.expiryDate).getTime())) {
    missing.push('expiry date')
  }
  if (!positive(strip.mrp)) missing.push('MRP')
  if (!positive(strip.purchasePrice)) missing.push('purchase price')
  if (!positive(strip.tabsPerStrip)) missing.push('tablets per strip')
  if (!positive(strip.quantityToAdd)) missing.push('quantity')
  return missing
}

/**
 * True when the catalogue match is this very medicine: same barcode, same name, or same brand with
 * this batch already in stock. A same-salt or same-brand match alone is another medicine or strength
 * (DOLO 500 for DOLO 650), so its stock must not be touched.
 */
export function isSameMedicine(
  match: MatchedCatalogProduct | null | undefined,
  scanned: { name?: string | null; batchNumber?: string | null }
): boolean {
  if (!match) return false
  if (match.matchReason === 'EXACT_BARCODE' || match.matchReason === 'EXACT_SKU') return true
  // "Dolo 650 Tablet" and "DOLO-650" are the same name
  const clean = (value?: string | null) =>
    (value || '')
      .toLowerCase()
      .replace(/\b(?:tablets?|tabs?|capsules?|caps?|strips?|ip)\b/g, '')
      .replace(/[^a-z0-9]/g, '')
  if (clean(scanned.name) && clean(scanned.name) === clean(match.name)) return true
  return (
    match.matchReason === 'BRAND_NAME' &&
    !!clean(scanned.batchNumber) &&
    match.existingBatches.some((batch) => clean(batch.batchNumber) === clean(scanned.batchNumber))
  )
}
