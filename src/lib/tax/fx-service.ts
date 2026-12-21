/**
 * Exchange rates for consolidated reporting (Phase 2, workbook §2: "consolidated
 * reporting uses explicit exchange-rate sources and dates"). Transactions keep
 * their own currency; conversion happens only in reports, with the rate of the
 * transaction date (latest rate on or before it) and its source shown.
 */
import { Prisma } from '@prisma/client'

import prisma from '@/lib/db/prisma'

export interface FxQuote {
  from: string
  to: string
  rate: number
  rateDate: Date
  source: string
  /** True when computed through the reverse or a USD cross rate. */
  derived: boolean
}

function day(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
}

async function direct(from: string, to: string, on: Date) {
  return prisma.fxRate.findFirst({
    where: { fromCurrency: from, toCurrency: to, rateDate: { lte: day(on) } },
    orderBy: { rateDate: 'desc' },
  })
}

async function pair(from: string, to: string, on: Date): Promise<FxQuote | null> {
  const d = await direct(from, to, on)
  if (d) return { from, to, rate: Number(d.rate), rateDate: d.rateDate, source: d.source, derived: false }
  const r = await direct(to, from, on)
  if (r && Number(r.rate) > 0) {
    return { from, to, rate: 1 / Number(r.rate), rateDate: r.rateDate, source: r.source, derived: true }
  }
  return null
}

/** Rate to convert 1 `from` into `to` on a date. Tries direct, reverse, then via USD. */
export async function getFxRate(from: string, to: string, on: Date = new Date()): Promise<FxQuote | null> {
  const f = from.toUpperCase()
  const t = to.toUpperCase()
  if (f === t) return { from: f, to: t, rate: 1, rateDate: day(on), source: 'identity', derived: false }
  const p = await pair(f, t, on)
  if (p) return p
  if (f !== 'USD' && t !== 'USD') {
    const a = await pair(f, 'USD', on)
    const b = await pair('USD', t, on)
    if (a && b) {
      return {
        from: f,
        to: t,
        rate: a.rate * b.rate,
        rateDate: a.rateDate < b.rateDate ? a.rateDate : b.rateDate,
        source: `${a.source} × ${b.source}`,
        derived: true,
      }
    }
  }
  return null
}

export async function convertAmount(amount: number, from: string, to: string, on: Date = new Date()) {
  const quote = await getFxRate(from, to, on)
  if (!quote) return null
  return { amount: Math.round(amount * quote.rate * 1000) / 1000, quote }
}

export async function listFxRates(limit = 200) {
  return prisma.fxRate.findMany({ orderBy: [{ rateDate: 'desc' }, { fromCurrency: 'asc' }], take: limit })
}

export async function upsertFxRate(input: { from: string; to: string; rate: number; rateDate: Date; source: string }) {
  const from = input.from.trim().toUpperCase()
  const to = input.to.trim().toUpperCase()
  if (!/^[A-Z]{3}$/.test(from) || !/^[A-Z]{3}$/.test(to) || from === to) throw new Error('Invalid currency pair')
  if (!(input.rate > 0) || !Number.isFinite(input.rate)) throw new Error('Invalid rate')
  if (!input.source?.trim()) throw new Error('Source is required')
  const rateDate = day(input.rateDate)
  return prisma.fxRate.upsert({
    where: { fromCurrency_toCurrency_rateDate: { fromCurrency: from, toCurrency: to, rateDate } },
    update: { rate: new Prisma.Decimal(input.rate), source: input.source.trim() },
    create: { fromCurrency: from, toCurrency: to, rateDate, rate: new Prisma.Decimal(input.rate), source: input.source.trim() },
  })
}
