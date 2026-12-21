import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'

import { requireAuth } from '@/lib/auth/auth-helpers'
import { listTaxRules } from '@/lib/tax/tax-rule-admin'

// GET /api/tax/rules?country=IN — versioned tax rules (read-only, any signed-in user)
export async function GET(req: NextRequest) {
  try {
    await requireAuth()
    const country = new URL(req.url).searchParams.get('country') ?? undefined
    return NextResponse.json({ success: true, data: await listTaxRules(country) })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error'
    const status = message === 'Unauthorized' ? 401 : 500
    return NextResponse.json({ success: false, error: { code: 'ERROR', message } }, { status })
  }
}
