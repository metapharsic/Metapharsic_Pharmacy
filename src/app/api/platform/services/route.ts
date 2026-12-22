import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'

import { requireOnboardingAdmin } from '@/lib/onboarding/http'
import {
  getServiceDefaults,
  getShopServiceView,
  parseServiceChange,
  ServiceAdminError,
  setService,
} from '@/lib/services/service-admin'

export const dynamic = 'force-dynamic'

function fail(err: unknown) {
  if (err instanceof ServiceAdminError) {
    const status = err.code === 'NOT_FOUND' ? 404 : 400
    return NextResponse.json({ success: false, error: { code: err.code, message: err.message } }, { status })
  }
  const message = err instanceof Error ? err.message : 'Unknown error'
  const status = message === 'Unauthorized' ? 401 : message.startsWith('Forbidden') ? 403 : 500
  if (status === 500) console.error('[services]', err)
  return NextResponse.json(
    { success: false, error: { code: 'ERROR', message: status === 500 ? 'Server error' : message } },
    { status }
  )
}

// GET /api/platform/services: countries, their defaults and the shop list
// GET /api/platform/services?shop=ID: one shop with its regions, territories, zones and branches
export async function GET(req: NextRequest) {
  try {
    await requireOnboardingAdmin()
    const shop = new URL(req.url).searchParams.get('shop')
    return NextResponse.json({ success: true, data: shop ? await getShopServiceView(shop) : await getServiceDefaults() })
  } catch (err) {
    return fail(err)
  }
}

// PUT /api/platform/services: { level, targetId, serviceKey, enabled: true | false | null }
export async function PUT(req: NextRequest) {
  try {
    const admin = await requireOnboardingAdmin()
    await setService(parseServiceChange(await req.json().catch(() => null)), admin.id)
    return NextResponse.json({ success: true })
  } catch (err) {
    return fail(err)
  }
}
