/**
 * Country tax engine — pure rules (Phase 2, workbook §5 / roadmap §3.3).
 *
 * 1. Seller legal entity → country + regime (GST or VAT).
 * 2. Place of supply: India same state → CGST+SGST, other state → IGST.
 * 3. Product tax category (India: GST slab; GCC: standard / zero-rated / exempt).
 * 4. Rule valid on the invoice date (versioned, effective-dated).
 * 5. Components + amounts, rounded to the currency's decimals.
 *
 * No database access here; see tax-rule-service.ts for loading rules and
 * writing TransactionTaxLine rows.
 */

export type TaxRegime = 'GST' | 'VAT'
export type TaxComponentCode = 'CGST' | 'SGST' | 'IGST' | 'VAT' | 'CESS'

export interface TaxComponentRate {
  code: TaxComponentCode
  rate: number
}

export interface TaxRuleComponents {
  intra: TaxComponentRate[]
  inter?: TaxComponentRate[]
}

export interface TaxRuleLike {
  id: string
  countryCode: string
  regime: string
  taxCategory: string
  rate: number
  components: TaxRuleComponents
  effectiveFrom: Date
  effectiveTo: Date | null
  version: number
}

export interface ComputedTaxComponent {
  code: TaxComponentCode
  rate: number
  amount: number
}

export interface LineTaxResult {
  taxCategory: string
  ruleId: string | null
  ruleVersion: number | null
  interState: boolean
  /** Sum of component rates. */
  taxPercent: number
  components: TaxComponentRate[]
}

/** Round to the currency's minor units (INR/SAR 2, OMR/BHD 3). */
/** Minor-unit decimals of a currency: OMR, BHD, KWD = 3; others 2. */
export function decimalsForCurrency(currency?: string | null): number {
  return ['OMR', 'BHD', 'KWD'].includes((currency || '').toUpperCase()) ? 3 : 2
}

export function roundMoney(n: number, decimals = 2): number {
  const f = 10 ** decimals
  return Math.round((n + Number.EPSILON) * f) / f
}

export function regimeForCountry(countryCode: string): TaxRegime {
  return countryCode.toUpperCase() === 'IN' ? 'GST' : 'VAT'
}

/** Category of a product line under a country's regime. */
export function taxCategoryFor(
  countryCode: string,
  product: { gstRate: number; isGstExempt?: boolean | null; vatZeroRated?: boolean | null }
): string {
  if (regimeForCountry(countryCode) === 'GST') {
    if (product.isGstExempt) return 'GST_EXEMPT'
    return `GST_${formatRate(product.gstRate)}`
  }
  if (product.isGstExempt) return 'VAT_EXEMPT'
  // GCC: medicines are zero-rated unless the product carries a standard rate.
  if (product.vatZeroRated || !product.gstRate) return 'VAT_ZERO'
  return 'VAT_STANDARD'
}

function formatRate(rate: number): string {
  const r = Math.round(Number(rate) * 1000) / 1000
  return Number.isInteger(r) ? String(r) : String(r).replace('.', '_')
}

/** The rule of this country + category valid on `date` (latest version wins). */
export function selectRule(
  rules: TaxRuleLike[],
  countryCode: string,
  taxCategory: string,
  date: Date
): TaxRuleLike | null {
  const t = date.getTime()
  let best: TaxRuleLike | null = null
  for (const r of rules) {
    if (r.countryCode !== countryCode || r.taxCategory !== taxCategory) continue
    if (r.effectiveFrom.getTime() > t) continue
    if (r.effectiveTo && r.effectiveTo.getTime() <= t) continue
    if (!best || r.effectiveFrom > best.effectiveFrom || (r.effectiveFrom.getTime() === best.effectiveFrom.getTime() && r.version > best.version)) {
      best = r
    }
  }
  return best
}

// India GST state codes (first two digits of a GSTIN), by name.
const IN_STATE_CODES: Record<string, string> = {
  'jammu and kashmir': '01', 'himachal pradesh': '02', punjab: '03', chandigarh: '04', uttarakhand: '05',
  haryana: '06', delhi: '07', rajasthan: '08', 'uttar pradesh': '09', bihar: '10', sikkim: '11',
  'arunachal pradesh': '12', nagaland: '13', manipur: '14', mizoram: '15', tripura: '16', meghalaya: '17',
  assam: '18', 'west bengal': '19', jharkhand: '20', odisha: '21', chhattisgarh: '22', 'madhya pradesh': '23',
  gujarat: '24', 'dadra and nagar haveli and daman and diu': '26', maharashtra: '27', karnataka: '29',
  goa: '30', lakshadweep: '31', kerala: '32', 'tamil nadu': '33', puducherry: '34',
  'andaman and nicobar islands': '35', telangana: '36', 'andhra pradesh': '37', ladakh: '38',
}

/** GST state code from a code, a state name or a GSTIN. Null when unknown. */
export function indiaStateCode(value?: string | null, gstin?: string | null): string | null {
  const g = (gstin ?? '').trim()
  if (/^\d{2}[A-Z0-9]{13}$/i.test(g)) return g.slice(0, 2)
  const v = (value ?? '').trim()
  if (!v) return null
  if (/^\d{1,2}$/.test(v)) return v.padStart(2, '0')
  return IN_STATE_CODES[v.toLowerCase().replace(/&/g, 'and').replace(/\s+/g, ' ')] ?? null
}

/**
 * India: inter-state only when both states are known and differ. Unknown buyer
 * state = over-the-counter supply at the shop = intra-state (place of supply is
 * where the goods are handed over).
 */
export function isInterState(sellerState: string | null, buyerState: string | null): boolean {
  return Boolean(sellerState && buyerState && sellerState !== buyerState)
}

/** Components for a rate when no stored rule exists (legacy products, odd rates). */
export function defaultComponents(regime: TaxRegime, rate: number, interState: boolean): TaxComponentRate[] {
  if (!rate) return []
  if (regime === 'VAT') return [{ code: 'VAT', rate }]
  if (interState) return [{ code: 'IGST', rate }]
  const half = Math.round((rate / 2) * 1000) / 1000
  return [
    { code: 'CGST', rate: half },
    { code: 'SGST', rate: half },
  ]
}

export function componentsForRule(rule: TaxRuleLike, interState: boolean): TaxComponentRate[] {
  const list = interState && rule.components.inter ? rule.components.inter : rule.components.intra
  return list.filter((c) => c.rate > 0).map((c) => ({ code: c.code, rate: Number(c.rate) }))
}

/** Resolve the tax of one line. Falls back to the product's own rate when no rule matches. */
export function resolveLineTax(args: {
  rules: TaxRuleLike[]
  countryCode: string
  date: Date
  product: { gstRate: number; isGstExempt?: boolean | null; vatZeroRated?: boolean | null }
  interState: boolean
  /** Override rate (purchase invoices carry the supplier's rate). */
  rate?: number
}): LineTaxResult {
  const countryCode = args.countryCode.toUpperCase()
  const regime = regimeForCountry(countryCode)
  const product = args.rate === undefined ? args.product : { ...args.product, gstRate: args.rate }
  const taxCategory = taxCategoryFor(countryCode, product)
  const rule = selectRule(args.rules, countryCode, taxCategory, args.date)
  const interState = regime === 'GST' && args.interState
  const components = rule
    ? componentsForRule(rule, interState)
    : taxCategory.endsWith('EXEMPT') || taxCategory === 'VAT_ZERO'
      ? []
      : defaultComponents(regime, Number(product.gstRate) || 0, interState)
  const taxPercent = Math.round(components.reduce((s, c) => s + c.rate, 0) * 1000) / 1000
  return {
    taxCategory,
    ruleId: rule?.id ?? null,
    ruleVersion: rule?.version ?? null,
    interState,
    taxPercent,
    components,
  }
}

/** Amounts per component on a taxable base. Component amounts sum to the line tax. */
export function computeComponentAmounts(
  taxableAmount: number,
  components: TaxComponentRate[],
  decimals = 2
): ComputedTaxComponent[] {
  return components.map((c) => ({
    code: c.code,
    rate: c.rate,
    amount: roundMoney((taxableAmount * c.rate) / 100, decimals),
  }))
}

/** Map components to the legacy GST columns (kept read-only during migration). */
export function legacyGstRates(components: TaxComponentRate[]): {
  cgstRate: number
  sgstRate: number
  igstRate: number
  vatRate: number
} {
  const pick = (code: TaxComponentCode) => components.filter((c) => c.code === code).reduce((s, c) => s + c.rate, 0)
  return { cgstRate: pick('CGST'), sgstRate: pick('SGST'), igstRate: pick('IGST'), vatRate: pick('VAT') }
}
