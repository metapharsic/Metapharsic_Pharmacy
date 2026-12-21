/**
 * Tax engine — database side (Phase 2). Loads versioned TaxRule rows, resolves the
 * seller context of a branch and writes TransactionTaxLine rows at posting time.
 *
 * Every function takes a Prisma client or transaction (`db`) so it can run
 * inside the caller's transaction. Clients without the Phase 2 tables (unit-test
 * fakes, a database not yet synced) get the legacy behaviour: no rules, no lines.
 */
import { Prisma } from '@prisma/client'

import {
  computeComponentAmounts,
  defaultComponents,
  indiaStateCode,
  isInterState,
  regimeForCountry,
  selectRule,
  type LineTaxResult,
  type TaxRegime,
  type TaxRuleComponents,
  type TaxRuleLike,
} from './tax-engine'

/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-return */
// `db` is a Prisma client or transaction; kept untyped so test fakes and older clients work.
type Db = any

export interface SellerTaxContext {
  organizationId: string
  branchId: string
  legalEntityId: string | null
  countryCode: string
  regime: TaxRegime
  currency: string
  currencyDecimals: number
  /** India GST state code of the seller, when known. */
  stateCode: string | null
}

const COUNTRY_BY_NAME: Record<string, string> = {
  india: 'IN', oman: 'OM', bahrain: 'BH', 'saudi arabia': 'SA', ksa: 'SA', qatar: 'QA', maldives: 'MV',
}
const DECIMALS: Record<string, number> = { OMR: 3, BHD: 3, KWD: 3 }

/** Seller side of a branch: legal entity → country, currency, GST state. */
export async function resolveSellerContext(db: Db, branchId: string): Promise<SellerTaxContext | null> {
  if (!db?.branch?.findUnique) return null
  const branch = await db.branch.findUnique({
    where: { id: branchId },
    select: {
      id: true,
      organizationId: true,
      state: true,
      gstin: true,
      legalEntity: {
        select: {
          id: true,
          countryCode: true,
          currency: true,
          stateCode: true,
          taxId: true,
          country: { select: { currencyDecimals: true } },
        },
      },
      organization: { select: { country: true, currency: true, state: true } },
    },
  })
  if (!branch) return null
  const le = branch.legalEntity
  const countryCode: string =
    le?.countryCode ?? COUNTRY_BY_NAME[(branch.organization?.country ?? 'India').toLowerCase()] ?? 'IN'
  const currency: string = le?.currency ?? branch.organization?.currency ?? 'INR'
  const stateCode =
    countryCode === 'IN'
      ? indiaStateCode(le?.stateCode ?? branch.state ?? branch.organization?.state, branch.gstin ?? le?.taxId)
      : null
  return {
    organizationId: branch.organizationId,
    branchId: branch.id,
    legalEntityId: le?.id ?? null,
    countryCode,
    regime: regimeForCountry(countryCode),
    currency,
    currencyDecimals: le?.country?.currencyDecimals ?? DECIMALS[currency] ?? 2,
    stateCode,
  }
}

const ruleCache = new Map<string, { at: number; rules: TaxRuleLike[] }>()
const RULE_CACHE_MS = 60_000

export function clearTaxRuleCache(): void {
  ruleCache.clear()
}

function toRule(r: any): TaxRuleLike {
  return {
    id: r.id,
    countryCode: r.countryCode,
    regime: r.regime,
    taxCategory: r.taxCategory,
    rate: Number(r.rate),
    components: r.components as TaxRuleComponents,
    effectiveFrom: new Date(r.effectiveFrom),
    effectiveTo: r.effectiveTo ? new Date(r.effectiveTo) : null,
    version: r.version,
  }
}

/** All rules of a country (all versions), cached for a minute. */
export async function loadTaxRules(db: Db, countryCode: string): Promise<TaxRuleLike[]> {
  if (!db?.taxRule?.findMany) return []
  const key = countryCode.toUpperCase()
  const hit = ruleCache.get(key)
  if (hit && Date.now() - hit.at < RULE_CACHE_MS) return hit.rules
  try {
    const rows = await db.taxRule.findMany({ where: { countryCode: key } })
    const rules = (rows as any[]).map(toRule)
    ruleCache.set(key, { at: Date.now(), rules })
    return rules
  } catch {
    // Database not yet synced with Phase 2 tables: legacy rates apply.
    return []
  }
}

export interface TaxLineInput {
  lineNo: number
  productId?: string | null
  taxableAmount: number
  tax: LineTaxResult
}

/**
 * Write the tax actually charged, one row per line and component. Called once,
 * inside the posting transaction. Returns the number of rows written.
 */
export async function recordTransactionTaxLines(
  db: Db,
  ctx: SellerTaxContext,
  txn: { type: 'SALE' | 'SALE_RETURN' | 'PURCHASE' | 'PURCHASE_RETURN'; id: string; date: Date },
  lines: TaxLineInput[]
): Promise<number> {
  if (!db?.transactionTaxLine?.createMany) return 0
  const sign = txn.type.endsWith('RETURN') ? -1 : 1
  const data: Prisma.TransactionTaxLineCreateManyInput[] = []
  for (const line of lines) {
    for (const c of computeComponentAmounts(line.taxableAmount, line.tax.components, ctx.currencyDecimals)) {
      data.push({
        organizationId: ctx.organizationId,
        branchId: ctx.branchId,
        legalEntityId: ctx.legalEntityId,
        txnType: txn.type,
        txnId: txn.id,
        txnDate: txn.date,
        lineNo: line.lineNo,
        productId: line.productId ?? null,
        component: c.code,
        taxableAmount: new Prisma.Decimal(sign * line.taxableAmount),
        rate: new Prisma.Decimal(c.rate),
        amount: new Prisma.Decimal(sign * c.amount),
        currency: ctx.currency,
        taxRuleId: line.tax.ruleId,
        taxCategory: line.tax.taxCategory,
      })
    }
  }
  if (data.length === 0) return 0
  const res = await db.transactionTaxLine.createMany({ data })
  return res?.count ?? data.length
}

export interface TaxSummaryRow {
  component: string
  rate: number
  currency: string
  taxableAmount: number
  amount: number
}

/** Tax by component and rate for a period (GST/VAT return basis). */
export async function getTaxSummary(
  db: Db,
  filter: { organizationId: string; from: Date; to: Date; txnTypes?: string[]; branchIds?: string[] }
): Promise<TaxSummaryRow[]> {
  const rows = await db.transactionTaxLine.groupBy({
    by: ['component', 'rate', 'currency'],
    where: {
      organizationId: filter.organizationId,
      txnDate: { gte: filter.from, lt: filter.to },
      ...(filter.txnTypes ? { txnType: { in: filter.txnTypes } } : {}),
      ...(filter.branchIds ? { branchId: { in: filter.branchIds } } : {}),
    },
    _sum: { taxableAmount: true, amount: true },
    orderBy: [{ component: 'asc' }, { rate: 'asc' }],
  })
  return (rows as any[]).map((r) => ({
    component: r.component,
    rate: Number(r.rate),
    currency: r.currency,
    taxableAmount: Number(r._sum.taxableAmount ?? 0),
    amount: Number(r._sum.amount ?? 0),
  }))
}

/**
 * Re-write the SALE tax lines of an edited invoice from its current items
 * (item tax percents are the ones charged). Keeps the rule id per product.
 */
export async function rebuildSaleTaxLines(db: Db, saleId: string): Promise<number> {
  if (!db?.transactionTaxLine?.deleteMany || !db?.sale?.findUnique) return 0
  const sale = await db.sale.findUnique({
    where: { id: saleId },
    select: {
      id: true,
      branchId: true,
      saleDate: true,
      items: {
        orderBy: { createdAt: 'asc' },
        select: {
          productId: true, taxPercent: true, cgstPercent: true, sgstPercent: true, igstPercent: true,
          taxAmount: true, totalAmount: true,
        },
      },
    },
  })
  if (!sale) return 0
  const ctx = await resolveSellerContext(db, sale.branchId)
  if (!ctx) return 0
  const previous = await db.transactionTaxLine.findMany({
    where: { txnType: 'SALE', txnId: saleId },
    select: { productId: true, taxRuleId: true, taxCategory: true },
  })
  const ruleByProduct = new Map<string, { id: string | null; cat: string | null }>()
  for (const p of previous as any[]) {
    if (p.productId) ruleByProduct.set(p.productId, { id: p.taxRuleId, cat: p.taxCategory })
  }
  await db.transactionTaxLine.deleteMany({ where: { txnType: 'SALE', txnId: saleId } })
  const rules = await loadTaxRules(db, ctx.countryCode)
  const saleDate = new Date(sale.saleDate)
  await stampDocument(db, 'sale', saleId, ctx)

  const lines: TaxLineInput[] = (sale.items as any[]).map((it, i) => {
    const cg = Number(it.cgstPercent), sg = Number(it.sgstPercent), ig = Number(it.igstPercent)
    const total = Number(it.taxPercent)
    const components =
      ctx.regime === 'VAT'
        ? total ? [{ code: 'VAT' as const, rate: total }] : []
        : [
            ...(cg ? [{ code: 'CGST' as const, rate: cg }] : []),
            ...(sg ? [{ code: 'SGST' as const, rate: sg }] : []),
            ...(ig ? [{ code: 'IGST' as const, rate: ig }] : []),
          ]
    const category = ctx.regime === 'GST' ? `GST_${total}` : total ? 'VAT_STANDARD' : 'VAT_ZERO'
    const matched = selectRule(rules, ctx.countryCode, category, saleDate)
    const prev = ruleByProduct.get(it.productId) ?? (matched && Number(matched.rate) === total ? { id: matched.id, cat: category } : undefined)
    return {
      lineNo: i + 1,
      productId: it.productId,
      taxableAmount: Number(it.totalAmount) - Number(it.taxAmount),
      tax: {
        taxCategory: prev?.cat ?? (ctx.regime === 'GST' ? `GST_${total}` : total ? 'VAT_STANDARD' : 'VAT_ZERO'),
        ruleId: prev?.id ?? null,
        ruleVersion: null,
        interState: ig > 0,
        taxPercent: total,
        components,
      },
    }
  })
  return recordTransactionTaxLines(db, ctx, { type: 'SALE', id: saleId, date: new Date(sale.saleDate) }, lines)
}

/**
 * Reverse tax for a return: each returned item takes the components charged on
 * the original document (same product), else the item's rate split by regime.
 * Amounts are written negative (see recordTransactionTaxLines).
 */
export async function recordReturnTaxLines(
  db: Db,
  args: {
    branchId: string
    original: { type: 'SALE' | 'PURCHASE'; id: string }
    returnDoc: { type: 'SALE_RETURN' | 'PURCHASE_RETURN'; id: string; date: Date }
    items: { productId: string; taxableAmount: number; ratePercent: number }[]
  }
): Promise<number> {
  if (!db?.transactionTaxLine?.findMany) return 0
  const ctx = await resolveSellerContext(db, args.branchId)
  if (!ctx) return 0
  const originalLines = (await db.transactionTaxLine.findMany({
    where: { txnType: args.original.type, txnId: args.original.id },
    select: { productId: true, component: true, rate: true, taxRuleId: true, taxCategory: true },
  })) as any[]
  const byProduct = new Map<string, any[]>()
  for (const l of originalLines) {
    if (!l.productId) continue
    const list = byProduct.get(l.productId) ?? []
    list.push(l)
    byProduct.set(l.productId, list)
  }
  const lines: TaxLineInput[] = args.items.map((it, i) => {
    const orig = byProduct.get(it.productId)
    const components = orig?.length
      ? orig.map((l) => ({ code: l.component, rate: Number(l.rate) }))
      : defaultComponents(ctx.regime, it.ratePercent, false)
    return {
      lineNo: i + 1,
      productId: it.productId,
      taxableAmount: Math.round(it.taxableAmount * 1000) / 1000,
      tax: {
        taxCategory: orig?.[0]?.taxCategory ?? null,
        ruleId: orig?.[0]?.taxRuleId ?? null,
        ruleVersion: null,
        interState: components.some((c: { code: string }) => c.code === 'IGST'),
        taxPercent: components.reduce((s: number, c: { rate: number }) => s + c.rate, 0),
        components,
      },
    }
  })
  return recordTransactionTaxLines(db, ctx, args.returnDoc, lines)
}

async function stampDocument(db: Db, model: 'sale' | 'purchase', id: string, ctx: SellerTaxContext) {
  if (!db?.[model]?.updateMany) return
  try {
    await db[model].updateMany({
      where: { id, legalEntityId: null },
      data: { legalEntityId: ctx.legalEntityId, currency: ctx.currency },
    })
  } catch {
    // Column not yet synced: ignore, lines still carry the currency.
  }
}

/**
 * Write the PURCHASE tax lines of a purchase from its items (supplier invoice
 * rates), splitting by supplier state. Used by every purchase entry path
 * (manual, OCR bill scan, auto-PO, lifecycle). Replaces earlier lines.
 */
export async function rebuildPurchaseTaxLines(db: Db, purchaseId: string): Promise<number> {
  if (!db?.transactionTaxLine?.deleteMany || !db?.purchase?.findUnique) return 0
  const purchase = await db.purchase.findUnique({
    where: { id: purchaseId },
    select: {
      id: true,
      branchId: true,
      createdAt: true,
      supplier: { select: { state: true, gstin: true } },
      items: {
        select: { productId: true, orderedQuantity: true, unitCost: true, discountPercent: true, taxPercent: true },
      },
    },
  })
  if (!purchase) return 0
  const ctx = await resolveSellerContext(db, purchase.branchId)
  if (!ctx) return 0
  const rules = await loadTaxRules(db, ctx.countryCode)
  const date = new Date(purchase.createdAt)
  const inter =
    ctx.regime === 'GST'
      ? isInterState(ctx.stateCode, indiaStateCode(purchase.supplier?.state, purchase.supplier?.gstin))
      : false
  await db.transactionTaxLine.deleteMany({ where: { txnType: 'PURCHASE', txnId: purchaseId } })
  await stampDocument(db, 'purchase', purchaseId, ctx)

  const lines: TaxLineInput[] = (purchase.items as any[]).map((it, i) => {
    const rate = Number(it.taxPercent ?? 0)
    const gross = Number(it.orderedQuantity) * Number(it.unitCost)
    const taxable = gross * (1 - Number(it.discountPercent ?? 0) / 100)
    const category = ctx.regime === 'GST' ? `GST_${rate}` : rate ? 'VAT_STANDARD' : 'VAT_ZERO'
    const rule = selectRule(rules, ctx.countryCode, category, date)
    const ruleFits = rule && Number(rule.rate) === rate
    const components = ruleFits ? (inter && rule.components.inter ? rule.components.inter : rule.components.intra) : defaultComponents(ctx.regime, rate, inter)
    return {
      lineNo: i + 1,
      productId: it.productId,
      taxableAmount: Math.round(taxable * 100) / 100,
      tax: {
        taxCategory: category,
        ruleId: ruleFits ? rule.id : null,
        ruleVersion: ruleFits ? rule.version : null,
        interState: inter,
        taxPercent: rate,
        components: components.filter((c) => c.rate > 0),
      },
    }
  })
  return recordTransactionTaxLines(db, ctx, { type: 'PURCHASE', id: purchaseId, date }, lines)
}

/**
 * Phase 4 — money context per branch for the POS preview (see BranchMoneyContext in
 * src/lib/sales/pricing.ts). Branches without a seller context preview as India GST.
 */
export async function getBranchMoneyContexts(
  db: Db,
  branchIds: string[]
): Promise<Record<string, { countryCode: string; regime: TaxRegime; currency: string; decimals: number; vatStandardRate: number; roundOff: boolean }>> {
  const out: Record<string, { countryCode: string; regime: TaxRegime; currency: string; decimals: number; vatStandardRate: number; roundOff: boolean }> = {}
  const now = new Date()
  for (const id of branchIds) {
    const ctx = await resolveSellerContext(db, id).catch(() => null)
    if (!ctx) continue
    let vatStandardRate = 0
    if (ctx.regime === 'VAT') {
      const rule = selectRule(await loadTaxRules(db, ctx.countryCode), ctx.countryCode, 'VAT_STANDARD', now)
      vatStandardRate = rule ? Number(rule.rate) : 0
    }
    out[id] = {
      countryCode: ctx.countryCode,
      regime: ctx.regime,
      currency: ctx.currency,
      decimals: ctx.currencyDecimals,
      vatStandardRate,
      roundOff: ctx.countryCode === 'IN',
    }
  }
  return out
}
