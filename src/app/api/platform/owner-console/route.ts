import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'

import { requireSuperAdmin } from '@/lib/auth/auth-helpers'
import { getSecurityCentre, getSubscriptionRevenue, getTenantsOverview } from '@/lib/platform/owner-console-service'

export const dynamic = 'force-dynamic'

// GET /api/platform/owner-console?view=tenants | revenue&currency=USD | security&days=7
export async function GET(req: NextRequest) {
  try {
    await requireSuperAdmin()
    const p = new URL(req.url).searchParams
    const view = p.get('view') ?? 'tenants'
    let data: unknown
    if (view === 'tenants') data = await getTenantsOverview()
    else if (view === 'revenue') {
      const currency = (p.get('currency') ?? 'USD').toUpperCase()
      if (!/^[A-Z]{3}$/.test(currency)) throw new Error('Invalid currency')
      data = await getSubscriptionRevenue(currency)
    } else if (view === 'security') data = await getSecurityCentre(Number(p.get('days') ?? 7) || 7)
    else throw new Error('Invalid view')
    return NextResponse.json({ success: true, data, generatedAt: new Date().toISOString() })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error'
    const status = message === 'Unauthorized' ? 401 : message.startsWith('Forbidden') ? 403 : message.startsWith('Invalid') ? 400 : 500
    return NextResponse.json({ success: false, error: { code: 'ERROR', message } }, { status })
  }
}
