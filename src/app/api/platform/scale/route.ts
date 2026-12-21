import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'

import { requireSuperAdmin } from '@/lib/auth/auth-helpers'
import prisma from '@/lib/db/prisma'
import { getScaleOverview, setCountryDataRegion, syncTenantMirrorNow } from '@/lib/platform/scale-service'

function fail(err: unknown) {
  const message = err instanceof Error ? err.message : 'Unknown error'
  const status = message === 'Unauthorized' ? 401 : message.startsWith('Forbidden') ? 403 : message.startsWith('Invalid') ? 400 : 500
  return NextResponse.json({ success: false, error: { code: 'ERROR', message } }, { status })
}

// GET /api/platform/scale — data placement, residency, SSO, backup/restore/load tests
export async function GET() {
  try {
    await requireSuperAdmin()
    return NextResponse.json({ success: true, data: await getScaleOverview() })
  } catch (err) {
    return fail(err)
  }
}

// POST /api/platform/scale — { action: 'country-region', code, dataRegion } | { action: 'sync-mirror', organizationId }
export async function POST(req: NextRequest) {
  try {
    const admin = await requireSuperAdmin()
    const b = (await req.json()) as Record<string, unknown>
    if (b.action === 'country-region') {
      const c = await setCountryDataRegion(String(b.code ?? ''), String(b.dataRegion ?? ''))
      await prisma.auditLog
        .create({ data: { action: 'COUNTRY_DATA_REGION_SET', entity: 'Country', entityId: c.code, userId: admin.id, newData: { dataRegion: c.dataRegion } } })
        .catch(() => null)
      return NextResponse.json({ success: true, data: c })
    }
    if (b.action === 'sync-mirror') {
      const r = await syncTenantMirrorNow(String(b.organizationId ?? ''))
      return NextResponse.json({ success: true, data: r })
    }
    throw new Error('Invalid action')
  } catch (err) {
    return fail(err)
  }
}
