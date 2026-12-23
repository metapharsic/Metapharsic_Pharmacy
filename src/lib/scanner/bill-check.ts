/**
 * Checks on a scanned purchase bill. The scanner leaves a value empty when it cannot read it;
 * these checks say what the chemist must fill in, and whether the bill may be saved unseen.
 */

export interface BillToCheck {
  supplierName?: string | null
  invoiceNumber?: string | null
  invoiceDate?: string | null
  items: Array<{
    name?: string | null
    batchNumber?: string | null
    expiryDate?: string | null
    billedQuantity?: number | null
    freeQuantity?: number | null
    unitCost?: number | null
    mrp?: number | null
    totalAmount?: number | null
  }>
}

export interface BillTotals {
  totalAmount?: number | null
  discountAmount?: number | null
  roundOff?: number | null
  /** False when no total was printed or read, so there is nothing to compare the lines with. */
  totalRead?: boolean
}

const TOTAL_TOLERANCE = 2

export const BILL_UNREADABLE_MESSAGE =
  'Could not read any medicine from this bill. Nothing was saved. Try a clearer photo or PDF, or enter the bill by hand.'

/** The document has no readable medicine line. Never answered with sample data. */
export class BillUnreadableError extends Error {
  constructor() {
    super(BILL_UNREADABLE_MESSAGE)
    this.name = 'BillUnreadableError'
  }
}

const isDate = (value?: string | null) =>
  Boolean(value && /^\d{4}-\d{2}-\d{2}/.test(value) && !isNaN(new Date(value).getTime()))

/** What the scanner could not read and a person has to fill in before the bill is saved. */
export function missingBillFields(bill: BillToCheck): string[] {
  const missing: string[] = []
  if (!bill.supplierName?.trim()) missing.push('Supplier name')
  if (!bill.invoiceNumber?.trim()) missing.push('Invoice number')
  if (!isDate(bill.invoiceDate)) missing.push('Invoice date')

  bill.items.forEach((item, index) => {
    const name = item.name?.trim()
    const billed = item.billedQuantity ?? 0
    const fields = [
      !name && 'name',
      !item.batchNumber?.trim() && 'batch',
      !isDate(item.expiryDate) && 'expiry',
      billed + (item.freeQuantity ?? 0) <= 0 && 'quantity',
      // Free goods have no rate
      billed > 0 && !((item.unitCost ?? 0) > 0) && 'rate',
      !((item.mrp ?? 0) > 0) && 'MRP',
    ].filter(Boolean)
    if (fields.length > 0) missing.push(`Item ${index + 1}${name ? ` (${name})` : ''}: ${fields.join(', ')}`)
  })
  return missing
}

/** Every reason not to save the bill without a person looking at it. Empty = safe to auto-save. */
export function billDoubts(bill: BillToCheck, totals: BillTotals): string[] {
  const doubts = missingBillFields(bill).map((field) => `Not read: ${field}`)

  bill.items.forEach((item, index) => {
    if ((item.mrp ?? 0) > 0 && (item.unitCost ?? 0) > (item.mrp ?? 0)) {
      doubts.push(`Item ${index + 1}: rate is higher than MRP`)
    }
  })

  const total = totals.totalAmount ?? 0
  if (totals.totalRead !== true || total <= 0) {
    doubts.push('Bill total not read')
  } else {
    const lines = bill.items.reduce((sum, item) => sum + (item.totalAmount ?? 0), 0) + (totals.roundOff ?? 0)
    // The printed discount is either already inside the lines or taken off the whole bill
    const matches = [lines, lines - (totals.discountAmount ?? 0)].some(
      (sum) => Math.abs(sum - total) <= TOTAL_TOLERANCE
    )
    if (!matches) doubts.push(`Lines add up to ${lines.toFixed(2)}, bill total is ${total.toFixed(2)}`)
  }
  return doubts
}
