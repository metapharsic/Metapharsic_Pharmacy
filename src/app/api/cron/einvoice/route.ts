import { timingSafeEqual } from 'crypto'

import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'

import { requireSuperAdmin } from '@/lib/auth/auth-helpers'
import { processPendingEInvoices } from '@/lib/einvoice/einvoice-service'
import { einvoiceFail } from '@/lib/einvoice/http'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

function cronAllowed(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET
  const given = req.headers.get('x-cron-secret') ?? req.headers.get('authorization')?.replace(/^Bearer /, '')
  if (!secret || !given) return false
  const a = Buffer.from(secret)
  const b = Buffer.from(given)
  return a.length === b.length && timingSafeEqual(a, b)
}

// POST /api/cron/einvoice — send queued/failed e-invoices (cron with CRON_SECRET, or super admin)
export async function POST(req: NextRequest) {
  try {
    if (!cronAllowed(req)) await requireSuperAdmin()
    return NextResponse.json({ success: true, data: await processPendingEInvoices(100) })
  } catch (err) {
    return einvoiceFail(err)
  }
}
