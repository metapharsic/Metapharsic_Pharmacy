import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'

import { requireSuperAdmin } from '@/lib/auth/auth-helpers'
import { CountryLaunchError, listCountryLaunches, setCountryLaunched, signOffCountry } from '@/lib/platform/country-launch'

export const dynamic = 'force-dynamic'

function fail(err: unknown) {
  const message = err instanceof Error ? err.message : 'Unknown error'
  const status =
    message === 'Unauthorized' ? 401 : message.startsWith('Forbidden') ? 403 : err instanceof CountryLaunchError ? 400 : 500
  return NextResponse.json({ success: false, error: { code: 'COUNTRY', message } }, { status })
}

// GET /api/platform/countries — launch checklist per country
export async function GET() {
  try {
    await requireSuperAdmin()
    return NextResponse.json({ success: true, data: await listCountryLaunches() })
  } catch (err) {
    return fail(err)
  }
}

// POST /api/platform/countries — { code, action: 'signoff', reviewerName, reviewerEmail } | { code, action: 'launch' | 'pause' }
export async function POST(req: NextRequest) {
  try {
    const admin = await requireSuperAdmin()
    const b = (await req.json()) as Record<string, unknown>
    const code = String(b.code ?? '').toUpperCase()
    if (b.action === 'signoff') {
      return NextResponse.json({ success: true, data: await signOffCountry(code, String(b.reviewerName ?? ''), String(b.reviewerEmail ?? '')) })
    }
    if (b.action === 'launch' || b.action === 'pause') {
      return NextResponse.json({ success: true, data: await setCountryLaunched(code, b.action === 'launch', admin.email ?? admin.id) })
    }
    throw new CountryLaunchError('Invalid action')
  } catch (err) {
    return fail(err)
  }
}
