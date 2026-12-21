// ─────────────────────────────────────────────────────────────
// POS — Pure Pricing & GST Math
//
// All money is computed from SERVER-side product values (MRP + GST
// rates). Client input never carries a price, tax or discount
// amount — see `createSale` in sales-service.ts.
//
// Money rule: every computed amount is rounded to the currency's
// decimals (2; OMR/BHD 3 — Phase 4) at the LINE level before being summed. Rounding is
// applied once per line, never twice to the same value.
//
// Tax rates come from the Phase 2 tax engine (src/lib/tax): CGST+SGST
// for intra-state, IGST for inter-state, VAT for GCC. The engine falls
// back to the product's stored GST rates when no rule applies.
// ─────────────────────────────────────────────────────────────

/** Round a money value to 2 decimals. */
export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}

/**
 * Round a money value to the currency's minor unit (Phase 4): INR/SAR = 2, OMR/BHD = 3.
 * Half away from zero, same as round2 for 2 decimals.
 */
export function roundTo(n: number, decimals = 2): number {
  const f = 10 ** decimals
  return (Math.sign(n) * Math.round((Math.abs(n) + Number.EPSILON) * f)) / f
}

export interface PricingProductInput {
  mrp: number
  gstRate: number
  cgstRate: number
  sgstRate: number
  igstRate: number
  isGstExempt: boolean
  /** GCC VAT rate from the tax engine (Phase 2). India lines leave it 0. */
  vatRate?: number
}

export interface ItemPricingInput extends PricingProductInput {
  quantity: number
  /** 0..100, applied on the MRP (gross) value. Default 0. */
  discountPercent?: number
  /** `gst.tax_inclusive` — are stored prices inclusive of GST? */
  taxInclusive: boolean
  /** Optional override unit price (e.g. PTR for Retailers, Cost Price for Stockists). */
  customUnitPrice?: number
  /** Currency minor-unit decimals (Phase 4): 2 by default, 3 for OMR/BHD. */
  decimals?: number
}

export interface ItemPricingRow {
  quantity: number
  unitPrice: number
  grossAmount: number
  discountPercent: number
  discountAmount: number
  /** Price after discount, before GST. */
  lineAmount: number
  taxPercent: number
  cgstPercent: number
  sgstPercent: number
  igstPercent: number
  vatPercent: number
  /** Base value on which GST is computed. */
  taxableAmount: number
  cgstAmount: number
  sgstAmount: number
  igstAmount: number
  vatAmount: number
  taxAmount: number
  /** Final line total including GST. */
  totalAmount: number
}

export interface SaleTotalsOptions {
  taxInclusive: boolean
  /** `pos.round_off_total` — round the invoice total to the nearest rupee. */
  roundOffTotal: boolean
  /** Currency minor-unit decimals (Phase 4): 2 by default, 3 for OMR/BHD. */
  decimals?: number
}

export interface SaleTotals {
  subtotal: number
  discountAmount: number
  /** Aggregate discount percent (discountAmount / subtotal), informative. */
  discountPercent: number
  cgstAmount: number
  sgstAmount: number
  igstAmount: number
  vatAmount: number
  taxAmount: number
  /** Final invoice total (after optional round-off). */
  totalAmount: number
  /** True pre-round-off total; equals totalAmount when round-off is off. */
  rawTotalAmount: number
  /** Difference totalAmount - rawTotalAmount (negative when rounded down). */
  roundOffDifference: number
}

/**
 * Price a single cart line. Pure — no database access.
 */
export function computeItemPricing(input: ItemPricingInput): ItemPricingRow {
  const r = (n: number) => roundTo(n, input.decimals ?? 2)
  const quantity = input.quantity
  const unitPrice = r(input.customUnitPrice ?? input.mrp)
  const grossAmount = r(unitPrice * quantity)

  const discountPercent = input.discountPercent ?? 0
  const discountAmount = r((grossAmount * discountPercent) / 100)
  const lineAmount = r(grossAmount - discountAmount)

  const exempt = input.isGstExempt
  const cgstPercent = exempt ? 0 : input.cgstRate
  const sgstPercent = exempt ? 0 : input.sgstRate
  const igstPercent = exempt ? 0 : input.igstRate
  const vatPercent = exempt ? 0 : input.vatRate ?? 0
  const taxPercent = exempt ? 0 : input.cgstRate + input.sgstRate + input.igstRate + vatPercent

  if (exempt || taxPercent === 0) {
    return {
      quantity,
      unitPrice,
      grossAmount,
      discountPercent,
      discountAmount,
      lineAmount,
      taxPercent,
      cgstPercent,
      sgstPercent,
      igstPercent,
      vatPercent,
      taxableAmount: r(lineAmount),
      cgstAmount: 0,
      sgstAmount: 0,
      igstAmount: 0,
      vatAmount: 0,
      taxAmount: 0,
      totalAmount: r(lineAmount),
    }
  }

  if (input.taxInclusive) {
    // MRP includes GST. Back out the taxable base and the embedded tax.
    const taxableAmount = r(lineAmount / (1 + taxPercent / 100))
    const cgstAmount = r((taxableAmount * cgstPercent) / 100)
    const sgstAmount = r((taxableAmount * sgstPercent) / 100)
    const igstAmount = r((taxableAmount * igstPercent) / 100)
    const vatAmount = r((taxableAmount * vatPercent) / 100)
    const taxAmount = r(cgstAmount + sgstAmount + igstAmount + vatAmount)
    return {
      quantity,
      unitPrice,
      grossAmount,
      discountPercent,
      discountAmount,
      lineAmount,
      taxPercent,
      cgstPercent,
      sgstPercent,
      igstPercent,
      vatPercent,
      taxableAmount,
      cgstAmount,
      sgstAmount,
      igstAmount,
      vatAmount,
      taxAmount,
      totalAmount: r(lineAmount),
    }
  }

  // GST exclusive (default): tax is added on top of the discounted value.
  const taxableAmount = r(lineAmount)
  const cgstAmount = r((taxableAmount * cgstPercent) / 100)
  const sgstAmount = r((taxableAmount * sgstPercent) / 100)
  const igstAmount = r((taxableAmount * igstPercent) / 100)
  const vatAmount = r((taxableAmount * vatPercent) / 100)
  const taxAmount = r(cgstAmount + sgstAmount + igstAmount + vatAmount)
  return {
    quantity,
    unitPrice,
    grossAmount,
    discountPercent,
    discountAmount,
    lineAmount,
    taxPercent,
    cgstPercent,
    sgstPercent,
    igstPercent,
    vatPercent,
    taxableAmount,
    cgstAmount,
    sgstAmount,
    igstAmount,
    vatAmount,
    taxAmount,
    totalAmount: r(taxableAmount + taxAmount),
  }
}

/**
 * Aggregate priced lines into invoice totals. Pure — no database access.
 *
 * When `roundOffTotal` is enabled the FINAL `totalAmount` is rounded to
 * the nearest rupee (standard Indian retail practice). The schema has no
 * round-off column, so `totalAmount` stores the generated (rounded)
 * invoice total and `rawTotalAmount`/`roundOffDifference` make the
 * adjustment transparent.
 */
export function computeSaleTotals(lines: ItemPricingRow[], opts: SaleTotalsOptions): SaleTotals {
  const r = (n: number) => roundTo(n, opts.decimals ?? 2)
  const subtotal = r(lines.reduce((s, l) => s + l.grossAmount, 0))
  const discountAmount = r(lines.reduce((s, l) => s + l.discountAmount, 0))
  const cgstAmount = r(lines.reduce((s, l) => s + l.cgstAmount, 0))
  const sgstAmount = r(lines.reduce((s, l) => s + l.sgstAmount, 0))
  const igstAmount = r(lines.reduce((s, l) => s + l.igstAmount, 0))
  const vatAmount = r(lines.reduce((s, l) => s + (l.vatAmount ?? 0), 0))
  const taxAmount = r(lines.reduce((s, l) => s + l.taxAmount, 0))
  const rawTotalAmount = r(lines.reduce((s, l) => s + l.totalAmount, 0))

  const discountPercent = subtotal > 0 ? round2((discountAmount / subtotal) * 100) : 0

  const totalAmount = opts.roundOffTotal ? Math.round(rawTotalAmount) : rawTotalAmount
  const roundOffDifference = roundTo(totalAmount - rawTotalAmount, opts.decimals ?? 2)

  return {
    subtotal,
    discountAmount,
    discountPercent,
    cgstAmount,
    sgstAmount,
    igstAmount,
    vatAmount,
    taxAmount,
    totalAmount,
    rawTotalAmount,
    roundOffDifference,
  }
}

// ─────────────────────────────────────────────────────────────
// Commercial Economics & Profit Intelligence (Read-Time Math)
// Derived purely on-the-fly using actual purchase cost with 0 DB mutations.
// ─────────────────────────────────────────────────────────────

export interface ItemProfitInput {
  quantity: number
  totalAmount?: number | string | { toString(): string } | null
  unitPrice?: number | string | { toString(): string } | null
  unit?: string | null
  isTabletSale?: boolean | null
  tabsPerStrip?: number | null
  productName?: string | null
  itemBatches?: {
    quantity: number
    batch?: {
      purchasePrice?: number | string | { toString(): string } | null
    } | null
  }[] | null
  product?: {
    costPrice?: number | string | { toString(): string } | null
    ptr?: number | string | { toString(): string } | null
    mrp?: number | string | { toString(): string } | null
    tabsPerStrip?: number | null
    unitOfMeasure?: string | null
  } | null
}

export interface ItemProfitResult {
  lineRevenue: number
  lineCost: number
  lineProfit: number
  lineProfitPct: number | null
  effectiveCostBasis: number
  unpricedUnits: number
  isComplete: boolean
}

export interface SaleProfitResult {
  revenue: number
  purchaseCost: number
  profitAmount: number
  profitPct: number | null
  purchaseCostComplete: boolean
  purchaseUnpricedUnits: number
}

function parseMoney(val: number | string | { toString(): string } | null | undefined): number {
  if (val == null) return 0
  const n = typeof val === 'number' ? val : Number(val.toString())
  return Number.isFinite(n) ? n : 0
}

/**
 * Compute line-item revenue, purchase cost, profit earned and margin percentage.
 */
export function computeItemProfit(item: ItemProfitInput): ItemProfitResult {
  const quantity = Math.max(0, item.quantity)
  const lineRevenue =
    item.totalAmount != null
      ? round2(parseMoney(item.totalAmount))
      : round2(parseMoney(item.unitPrice) * quantity)

  const isTablet = Boolean(
    item.isTabletSale === true ||
    item.unit === 'TABLET' ||
    item.unit === 'Tablet' ||
    (item.unit !== 'STRIP' &&
      item.unit !== 'Strip' &&
      item.productName &&
      /\(\s*\d+\s*(?:tabs?|tablets?)\s*\)/i.test(item.productName))
  )
  const tabsPerStrip = item.tabsPerStrip ?? item.product?.tabsPerStrip ?? 1
  const stripDivisor = isTablet && tabsPerStrip > 1 ? tabsPerStrip : 1

  let allocatedCost = 0
  let allocatedQty = 0
  let unpricedUnits = 0

  if (item.itemBatches && item.itemBatches.length > 0) {
    for (const ib of item.itemBatches) {
      const q = Math.max(0, ib.quantity)
      let rate = parseMoney(ib.batch?.purchasePrice)
      if (rate <= 0) {
        rate = parseMoney(item.product?.costPrice)
      }
      if (rate <= 0) {
        rate = parseMoney(item.product?.ptr)
      }

      if (rate > 0) {
        allocatedCost += (rate / stripDivisor) * q
      } else {
        unpricedUnits += q
      }
      allocatedQty += q
    }

    if (allocatedQty < quantity) {
      const rem = quantity - allocatedQty
      let fallbackRate = parseMoney(item.product?.costPrice)
      if (fallbackRate <= 0) {
        fallbackRate = parseMoney(item.product?.ptr)
      }
      if (fallbackRate <= 0 && item.itemBatches[0]?.batch?.purchasePrice != null) {
        fallbackRate = parseMoney(item.itemBatches[0].batch.purchasePrice)
      }
      if (fallbackRate > 0) {
        allocatedCost += (fallbackRate / stripDivisor) * rem
      } else {
        unpricedUnits += rem
      }
    }
  } else {
    let rate = parseMoney(item.product?.costPrice)
    if (rate <= 0) {
      rate = parseMoney(item.product?.ptr)
    }
    if (rate > 0) {
      allocatedCost += (rate / stripDivisor) * quantity
    } else {
      unpricedUnits = quantity
    }
  }

  const lineCost = round2(allocatedCost)
  const lineProfit = round2(lineRevenue - lineCost)
  const lineProfitPct = lineRevenue > 0 ? round2((lineProfit / lineRevenue) * 100) : null
  const effectiveCostBasis = quantity > 0 ? round2(lineCost / quantity) : 0

  return {
    lineRevenue,
    lineCost,
    lineProfit,
    lineProfitPct,
    effectiveCostBasis,
    unpricedUnits,
    isComplete: unpricedUnits === 0,
  }
}

/**
 * Compute aggregate invoice revenue, total purchase cost, profit earned and margin percentage.
 */
export function computeSaleProfit(sale: {
  totalAmount?: number | string | { toString(): string } | null
  items?: ItemProfitInput[] | null
}): SaleProfitResult {
  const revenue = round2(parseMoney(sale.totalAmount))
  let purchaseCost = 0
  let totalUnpricedUnits = 0

  if (sale.items && sale.items.length > 0) {
    for (const it of sale.items) {
      const p = computeItemProfit(it)
      purchaseCost += p.lineCost
      totalUnpricedUnits += p.unpricedUnits
    }
  }

  purchaseCost = round2(purchaseCost)
  const profitAmount = round2(revenue - purchaseCost)
  const profitPct = revenue > 0 ? round2((profitAmount / revenue) * 100) : null
  const purchaseCostComplete = totalUnpricedUnits === 0

  return {
    revenue,
    purchaseCost,
    profitAmount,
    profitPct,
    purchaseCostComplete,
    purchaseUnpricedUnits: totalUnpricedUnits,
  }
}

/**
 * Phase 4 — what the POS screen needs to preview a bill the same way the server posts it:
 * country, regime, currency decimals, the VAT standard rate in force, and whether the
 * whole-unit round-off applies (India only).
 */
export interface BranchMoneyContext {
  countryCode: string
  regime: 'GST' | 'VAT'
  currency: string
  decimals: number
  vatStandardRate: number
  roundOff: boolean
}

/** Rates for a POS preview line. GST keeps the product's own split; GCC uses the VAT rule. */
export function previewLineRates(
  line: { gstRate: number; cgstRate: number; sgstRate: number; igstRate: number; isGstExempt: boolean; vatZeroRated?: boolean },
  ctx?: BranchMoneyContext | null
): { cgstRate: number; sgstRate: number; igstRate: number; vatRate: number } {
  if (!ctx || ctx.regime === 'GST') {
    return { cgstRate: line.cgstRate, sgstRate: line.sgstRate, igstRate: line.igstRate, vatRate: 0 }
  }
  const zero = line.isGstExempt || line.vatZeroRated || !line.gstRate
  return { cgstRate: 0, sgstRate: 0, igstRate: 0, vatRate: zero ? 0 : ctx.vatStandardRate }
}
