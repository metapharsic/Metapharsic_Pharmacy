/**
 * Phase 5 — consolidated sales & profitability (workbook §10.1–10.3, roadmap G9).
 *
 * Groups a tenant's posted sales by country, legal entity, region, territory, zone or branch.
 * Every row keeps its own transaction currency; a converted column is added for the chosen
 * reporting currency using the FX rate of each transaction day (rate, date and source listed).
 * Values in different currencies are never added together as if they were the same unit.
 *
 * Definitions (tax-exclusive, §10.1):
 *   gross sales   = bill totals before round-off (incl. tax)
 *   tax collected = output tax on the bills (not revenue)
 *   net sales     = gross sales − tax collected
 *   returns       = approved/refunded/credited returns, tax-exclusive (their tax shown apart)
 *   net revenue   = net sales − returns
 *   COGS          = batch purchase price × quantity sold, less restocked returned quantity
 *   gross profit  = net revenue − COGS; margin = gross profit ÷ net revenue
 */
import prisma from '@/lib/db/prisma'
import { getFxRate, type FxQuote } from '@/lib/tax/fx-service'

export type ConsolidationLevel = 'country' | 'legalEntity' | 'region' | 'territory' | 'zone' | 'branch'
export const CONSOLIDATION_LEVELS: ConsolidationLevel[] = ['country', 'legalEntity', 'region', 'territory', 'zone', 'branch']

export interface ConsolidatedOptions {
  from: Date
  to: Date
  level: ConsolidationLevel
  reportingCurrency: string
  /** Restrict to these branches (territory/zone managers). Null = whole tenant. */
  branchIds?: string[] | null
}

interface Acc {
  key: string
  label: string
  currency: string
  bills: number
  grossSales: number
  tax: number
  returnsGross: number
  returnsTax: number
  cogs: number
  /** per day → net revenue / gross profit / tax, for conversion with that day's rate */
  days: Map<string, { netRevenue: number; grossProfit: number; tax: number }>
}

const r3 = (n: number) => Math.round(n * 1000) / 1000
const dayKey = (d: Date) => d.toISOString().slice(0, 10)

type BranchInfo = {
  id: string
  name: string
  legalEntity: { id: string; legalName: string; countryCode: string; currency: string } | null
  zone: { id: string; name: string; territory: { id: string; name: string; region: { id: string; name: string; countryCode: string } } } | null
}

function groupOf(level: ConsolidationLevel, b: BranchInfo, le: { id: string; legalName: string; countryCode: string } | null): { key: string; label: string } {
  const country = le?.countryCode ?? b.zone?.territory.region.countryCode ?? 'UNSET'
  switch (level) {
    case 'country':
      return { key: country, label: country }
    case 'legalEntity':
      return le ? { key: le.id, label: `${le.legalName} (${le.countryCode})` } : { key: 'none', label: 'No legal entity' }
    case 'region':
      return b.zone ? { key: b.zone.territory.region.id, label: b.zone.territory.region.name } : { key: 'none', label: 'Not in a region' }
    case 'territory':
      return b.zone ? { key: b.zone.territory.id, label: `${b.zone.territory.region.name} › ${b.zone.territory.name}` } : { key: 'none', label: 'Not in a territory' }
    case 'zone':
      return b.zone ? { key: b.zone.id, label: `${b.zone.territory.name} › ${b.zone.name}` } : { key: 'none', label: 'Not in a zone' }
    default:
      return { key: b.id, label: b.name }
  }
}

export async function getConsolidatedReport(organizationId: string, opts: ConsolidatedOptions) {
  const rc = opts.reportingCurrency.toUpperCase()
  const branchWhere = { organizationId, ...(opts.branchIds ? { id: { in: opts.branchIds } } : {}) }
  const branches: BranchInfo[] = await prisma.branch.findMany({
    where: branchWhere,
    select: {
      id: true,
      name: true,
      legalEntity: { select: { id: true, legalName: true, countryCode: true, currency: true } },
      zone: { select: { id: true, name: true, territory: { select: { id: true, name: true, region: { select: { id: true, name: true, countryCode: true } } } } } },
    },
  })
  const byBranch = new Map(branches.map((b) => [b.id, b]))
  const branchIds = branches.map((b) => b.id)
  const les = await prisma.legalEntity.findMany({ where: { organizationId }, select: { id: true, legalName: true, countryCode: true, currency: true } })
  const leById = new Map(les.map((l) => [l.id, l]))

  const sales = await prisma.sale.findMany({
    where: { branchId: { in: branchIds }, status: { not: 'CANCELLED' }, saleDate: { gte: opts.from, lte: opts.to } },
    select: {
      id: true,
      branchId: true,
      saleDate: true,
      currency: true,
      legalEntityId: true,
      totalAmount: true,
      taxAmount: true,
      roundOff: true,
      items: { select: { itemBatches: { select: { quantity: true, batch: { select: { purchasePrice: true } } } } } },
    },
  })
  const returns = await prisma.saleReturn.findMany({
    where: {
      status: { in: ['APPROVED', 'REFUNDED', 'CREDITED'] },
      returnDate: { gte: opts.from, lte: opts.to },
      sale: { branchId: { in: branchIds } },
    },
    select: {
      id: true,
      returnDate: true,
      totalAmount: true,
      sale: { select: { branchId: true, currency: true, legalEntityId: true } },
      items: { select: { quantity: true, restockDecision: true, batchId: true } },
    },
  })
  const returnTax = new Map<string, number>()
  if (returns.length) {
    const lines = await prisma.transactionTaxLine.groupBy({
      by: ['txnId'],
      where: { txnType: 'SALE_RETURN', txnId: { in: returns.map((r) => r.id) } },
      _sum: { amount: true },
    })
    for (const l of lines) returnTax.set(l.txnId, Math.abs(Number(l._sum.amount ?? 0)))
  }
  const restockBatchIds = [...new Set(returns.flatMap((r) => r.items.filter((i) => i.restockDecision === 'RESTOCK' && i.batchId).map((i) => i.batchId!)))]
  const batchCost = new Map(
    (await prisma.batch.findMany({ where: { id: { in: restockBatchIds } }, select: { id: true, purchasePrice: true } })).map((b) => [b.id, Number(b.purchasePrice)])
  )

  const accs = new Map<string, Acc>()
  const accFor = (branchId: string, legalEntityId: string | null, currency: string | null) => {
    const b = byBranch.get(branchId)!
    const le = (legalEntityId ? leById.get(legalEntityId) : null) ?? b.legalEntity ?? null
    const cur = (currency || le?.currency || 'INR').toUpperCase()
    const g = groupOf(opts.level, b, le)
    const id = `${g.key}|${cur}`
    let a = accs.get(id)
    if (!a) {
      a = { key: g.key, label: g.label, currency: cur, bills: 0, grossSales: 0, tax: 0, returnsGross: 0, returnsTax: 0, cogs: 0, days: new Map() }
      accs.set(id, a)
    }
    return a
  }
  const addDay = (a: Acc, d: Date, netRevenue: number, grossProfit: number, tax: number) => {
    const k = dayKey(d)
    const x = a.days.get(k) ?? { netRevenue: 0, grossProfit: 0, tax: 0 }
    x.netRevenue += netRevenue
    x.grossProfit += grossProfit
    x.tax += tax
    a.days.set(k, x)
  }

  for (const s of sales) {
    const a = accFor(s.branchId, s.legalEntityId, s.currency)
    const gross = Number(s.totalAmount) - Number(s.roundOff ?? 0)
    const tax = Number(s.taxAmount)
    const cogs = s.items.reduce((sum, it) => sum + it.itemBatches.reduce((t, ib) => t + ib.quantity * Number(ib.batch.purchasePrice), 0), 0)
    a.bills++
    a.grossSales += gross
    a.tax += tax
    a.cogs += cogs
    addDay(a, s.saleDate, gross - tax, gross - tax - cogs, tax)
  }
  for (const r of returns) {
    const a = accFor(r.sale.branchId, r.sale.legalEntityId, r.sale.currency)
    const gross = Number(r.totalAmount)
    const tax = returnTax.get(r.id) ?? 0
    const costBack = r.items.reduce(
      (sum, i) => sum + (i.restockDecision === 'RESTOCK' && i.batchId ? i.quantity * (batchCost.get(i.batchId) ?? 0) : 0),
      0
    )
    a.returnsGross += gross
    a.returnsTax += tax
    a.cogs -= costBack
    addDay(a, r.returnDate, -(gross - tax), -(gross - tax) + costBack, -tax)
  }

  // Conversion with the rate of each transaction day
  const rateCache = new Map<string, FxQuote | null>()
  const ratesUsed = new Map<string, { currency: string; rate: number; rateDate: string; source: string }>()
  const missing = new Set<string>()
  async function rateFor(currency: string, day: string) {
    const k = `${currency}|${day}`
    if (!rateCache.has(k)) rateCache.set(k, await getFxRate(currency, rc, new Date(`${day}T12:00:00Z`)))
    return rateCache.get(k) ?? null
  }

  const rows = []
  const totalsByCurrency = new Map<string, { netRevenue: number; tax: number; grossProfit: number; cogs: number }>()
  let convNet = 0
  let convProfit = 0
  let convTax = 0
  for (const a of [...accs.values()].sort((x, y) => x.label.localeCompare(y.label) || x.currency.localeCompare(y.currency))) {
    const netSales = a.grossSales - a.tax
    const returnsNet = a.returnsGross - a.returnsTax
    const netRevenue = netSales - returnsNet
    const taxNet = a.tax - a.returnsTax
    const grossProfit = netRevenue - a.cogs
    let cNet: number | null = 0
    let cProfit: number | null = 0
    let cTax: number | null = 0
    for (const [day, v] of a.days) {
      const q = await rateFor(a.currency, day)
      if (!q) {
        missing.add(a.currency)
        cNet = cProfit = cTax = null
        break
      }
      if (q.source !== 'identity') ratesUsed.set(`${a.currency}|${dayKey(q.rateDate)}`, { currency: a.currency, rate: q.rate, rateDate: dayKey(q.rateDate), source: q.source })
      cNet! += v.netRevenue * q.rate
      cProfit! += v.grossProfit * q.rate
      cTax! += v.tax * q.rate
    }
    if (cNet !== null) {
      convNet += cNet
      convProfit += cProfit!
      convTax += cTax!
    }
    const t = totalsByCurrency.get(a.currency) ?? { netRevenue: 0, tax: 0, grossProfit: 0, cogs: 0 }
    t.netRevenue += netRevenue
    t.tax += taxNet
    t.grossProfit += grossProfit
    t.cogs += a.cogs
    totalsByCurrency.set(a.currency, t)
    rows.push({
      key: a.key,
      label: a.label,
      currency: a.currency,
      bills: a.bills,
      grossSales: r3(a.grossSales),
      taxCollected: r3(taxNet),
      netSales: r3(netSales),
      returns: r3(returnsNet),
      netRevenue: r3(netRevenue),
      cogs: r3(a.cogs),
      grossProfit: r3(grossProfit),
      marginPct: netRevenue ? Math.round((grossProfit / netRevenue) * 10000) / 100 : 0,
      converted: cNet === null ? null : { netRevenue: r3(cNet), grossProfit: r3(cProfit!), taxCollected: r3(cTax!) },
    })
  }

  return {
    level: opts.level,
    from: opts.from.toISOString(),
    to: opts.to.toISOString(),
    reportingCurrency: rc,
    rows,
    totalsByCurrency: [...totalsByCurrency.entries()].map(([currency, t]) => ({
      currency,
      netRevenue: r3(t.netRevenue),
      taxCollected: r3(t.tax),
      cogs: r3(t.cogs),
      grossProfit: r3(t.grossProfit),
      marginPct: t.netRevenue ? Math.round((t.grossProfit / t.netRevenue) * 10000) / 100 : 0,
    })),
    convertedTotal: {
      netRevenue: r3(convNet),
      grossProfit: r3(convProfit),
      taxCollected: r3(convTax),
      marginPct: convNet ? Math.round((convProfit / convNet) * 10000) / 100 : 0,
      complete: missing.size === 0,
    },
    notConverted: [...missing],
    ratesUsed: [...ratesUsed.values()].sort((a, b) => a.currency.localeCompare(b.currency) || a.rateDate.localeCompare(b.rateDate)),
    notes: [
      'Tax collected is shown apart and is not revenue.',
      'Converted figures use the FX rate of each transaction day; rows without a rate are left out of the converted total.',
      'Operating expenses are not allocated: this is gross profit, not net profit.',
    ],
  }
}
