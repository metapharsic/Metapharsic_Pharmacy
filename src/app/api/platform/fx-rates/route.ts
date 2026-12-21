import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'

import { requireSuperAdmin } from '@/lib/auth/auth-helpers'
import { getFxRate, listFxRates, upsertFxRate } from '@/lib/tax/fx-service'

function fail(err: unknown) {
  const message = err instanceof Error ? err.message : 'Unknown error'
  const status = message === 'Unauthorized' ? 401 : message.startsWith('Forbidden') ? 403 : /^(Invalid|Source)/.test(message) ? 400 : 500
  return NextResponse.json({ success: false, error: { code: 'ERROR', message } }, { status })
}

// GET /api/platform/fx-rates            → latest rates
// GET /api/platform/fx-rates?from=OMR&to=INR&date=2026-12-21 → one quote (direct, reverse or via USD)
export async function GET(req: NextRequest) {
  try {
    await requireSuperAdmin()
    const sp = new URL(req.url).searchParams
    if (sp.get('from') && sp.get('to')) {
      const on = sp.get('date') ? new Date(`${sp.get('date')}T00:00:00Z`) : new Date()
      return NextResponse.json({ success: true, data: await getFxRate(sp.get('from')!, sp.get('to')!, on) })
    }
    const rows = await listFxRates()
    return NextResponse.json({ success: true, data: rows.map((r) => ({ ...r, rate: Number(r.rate) })) })
  } catch (err) {
    return fail(err)
  }
}

// POST /api/platform/fx-rates { from, to, rate, rateDate: 'YYYY-MM-DD', source }
export async function POST(req: NextRequest) {
  try {
    await requireSuperAdmin()
    const b = (await req.json()) as Record<string, unknown>
    const row = await upsertFxRate({
      from: String(b.from ?? ''),
      to: String(b.to ?? ''),
      rate: Number(b.rate),
      rateDate: new Date(`${String(b.rateDate ?? '')}T00:00:00Z`),
      source: String(b.source ?? ''),
    })
    return NextResponse.json({ success: true, data: { ...row, rate: Number(row.rate) } }, { status: 201 })
  } catch (err) {
    return fail(err)
  }
}
