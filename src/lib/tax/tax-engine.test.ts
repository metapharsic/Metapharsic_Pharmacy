/**
 * Phase 2 exit gate (roadmap App. A): India intra/inter-state GST and GCC VAT
 * scenarios on the pure tax engine, using the same rules the seed installs.
 */
import { TAX_RULE_SEEDS } from '../../../prisma/seeds/tax-rules'

import {
  computeComponentAmounts,
  indiaStateCode,
  isInterState,
  legacyGstRates,
  resolveLineTax,
  roundMoney,
  selectRule,
  taxCategoryFor,
  type TaxRuleLike,
} from './tax-engine'

const RULES: TaxRuleLike[] = TAX_RULE_SEEDS.map((r, i) => ({
  id: `rule-${i}`,
  countryCode: r.countryCode,
  regime: r.regime,
  taxCategory: r.taxCategory,
  rate: r.rate,
  components: { intra: r.intra, ...(r.inter ? { inter: r.inter } : {}) },
  effectiveFrom: new Date(`${r.effectiveFrom}T00:00:00Z`),
  effectiveTo: r.effectiveTo ? new Date(`${r.effectiveTo}T00:00:00Z`) : null,
  version: r.version,
}))

const D = (s: string) => new Date(`${s}T10:00:00Z`)

describe('India GST', () => {
  it('intra-state 12% splits into CGST 6% + SGST 6%', () => {
    const t = resolveLineTax({ rules: RULES, countryCode: 'IN', date: D('2026-12-21'), product: { gstRate: 12 }, interState: false })
    expect(t.taxCategory).toBe('GST_12')
    expect(t.ruleId).not.toBeNull()
    expect(t.components).toEqual([{ code: 'CGST', rate: 6 }, { code: 'SGST', rate: 6 }])
    expect(computeComponentAmounts(100, t.components)).toEqual([
      { code: 'CGST', rate: 6, amount: 6 },
      { code: 'SGST', rate: 6, amount: 6 },
    ])
  })

  it('inter-state 5% is IGST 5%', () => {
    const t = resolveLineTax({ rules: RULES, countryCode: 'IN', date: D('2026-12-21'), product: { gstRate: 5 }, interState: true })
    expect(t.components).toEqual([{ code: 'IGST', rate: 5 }])
    expect(legacyGstRates(t.components)).toEqual({ cgstRate: 0, sgstRate: 0, igstRate: 5, vatRate: 0 })
  })

  it('place of supply: state from GSTIN, name or code; unknown buyer = intra-state', () => {
    expect(indiaStateCode(null, '27AAPFU0939F1ZV')).toBe('27')
    expect(indiaStateCode('Telangana')).toBe('36')
    expect(indiaStateCode('9')).toBe('09')
    expect(isInterState('36', '27')).toBe(true)
    expect(isInterState('36', '36')).toBe(false)
    expect(isInterState('36', null)).toBe(false)
  })

  it('exempt and 0% products carry no tax', () => {
    const ex = resolveLineTax({ rules: RULES, countryCode: 'IN', date: D('2026-12-21'), product: { gstRate: 12, isGstExempt: true }, interState: false })
    expect(ex.taxCategory).toBe('GST_EXEMPT')
    expect(ex.components).toEqual([])
    const zero = resolveLineTax({ rules: RULES, countryCode: 'IN', date: D('2026-12-21'), product: { gstRate: 0 }, interState: true })
    expect(zero.taxPercent).toBe(0)
  })

  it('a rule is used only from its effective date (GST 40% from 22 Sep 2025)', () => {
    expect(selectRule(RULES, 'IN', 'GST_40', D('2025-09-21'))).toBeNull()
    expect(selectRule(RULES, 'IN', 'GST_40', D('2025-09-22'))?.rate).toBe(40)
  })

  it('a rate with no stored rule still splits correctly (legacy products)', () => {
    const t = resolveLineTax({ rules: [], countryCode: 'IN', date: D('2026-12-21'), product: { gstRate: 18 }, interState: false })
    expect(t.ruleId).toBeNull()
    expect(t.components).toEqual([{ code: 'CGST', rate: 9 }, { code: 'SGST', rate: 9 }])
  })
})

describe('GCC VAT', () => {
  it('Oman: medicines zero-rated, other goods 5%', () => {
    expect(taxCategoryFor('OM', { gstRate: 0 })).toBe('VAT_ZERO')
    const med = resolveLineTax({ rules: RULES, countryCode: 'OM', date: D('2026-12-21'), product: { gstRate: 0 }, interState: false })
    expect(med.components).toEqual([])
    const std = resolveLineTax({ rules: RULES, countryCode: 'OM', date: D('2026-12-21'), product: { gstRate: 5 }, interState: true })
    expect(std.components).toEqual([{ code: 'VAT', rate: 5 }])
    expect(std.interState).toBe(false) // no inter-state concept under VAT
  })

  it('Bahrain: 5% until 31 Dec 2021, 10% from 1 Jan 2022 (versioned rule)', () => {
    const before = resolveLineTax({ rules: RULES, countryCode: 'BH', date: D('2021-12-31'), product: { gstRate: 10 }, interState: false })
    const after = resolveLineTax({ rules: RULES, countryCode: 'BH', date: D('2022-01-01'), product: { gstRate: 10 }, interState: false })
    expect(before.taxPercent).toBe(5)
    expect(before.ruleVersion).toBe(1)
    expect(after.taxPercent).toBe(10)
    expect(after.ruleVersion).toBe(2)
  })

  it('Saudi Arabia: 15% standard rate from 1 Jul 2020', () => {
    expect(resolveLineTax({ rules: RULES, countryCode: 'SA', date: D('2020-06-30'), product: { gstRate: 15 }, interState: false }).taxPercent).toBe(5)
    expect(resolveLineTax({ rules: RULES, countryCode: 'SA', date: D('2026-12-21'), product: { gstRate: 15 }, interState: false }).taxPercent).toBe(15)
  })

  it('OMR and BHD amounts round to 3 decimals', () => {
    expect(computeComponentAmounts(1.2345, [{ code: 'VAT', rate: 5 }], 3)).toEqual([{ code: 'VAT', rate: 5, amount: 0.062 }])
    expect(roundMoney(0.0625, 3)).toBe(0.063)
  })
})
