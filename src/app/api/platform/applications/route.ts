import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'

import { requireSuperAdmin } from '@/lib/auth/auth-helpers'
import prisma from '@/lib/db/prisma'
import { getApplicationRegistry, getPharmacyActiveUsers, setMaintenance } from '@/lib/platform/app-heartbeat-service'
import { setApplicationAddress } from '@/lib/platform/app-integration-service'

function fail(err: unknown) {
  const message = err instanceof Error ? err.message : 'Unknown error'
  const status =
    message === 'Unauthorized' ? 401 : message.startsWith('Forbidden') ? 403 : /^(Unknown application|Invalid)/.test(message) ? 400 : 500
  return NextResponse.json({ success: false, error: { code: 'ERROR', message } }, { status })
}

// GET /api/platform/applications — registered apps with health, live users and tenants
export async function GET() {
  try {
    await requireSuperAdmin()
    const [data, pharmacyActiveUsers] = await Promise.all([getApplicationRegistry(), getPharmacyActiveUsers()])
    return NextResponse.json({ success: true, data, pharmacyActiveUsers, generatedAt: new Date().toISOString() })
  } catch (err) {
    return fail(err)
  }
}

// POST /api/platform/applications — { code, action: 'maintenance', minutes, note } | { code, action: 'end-maintenance' }
//                                  | { code, action: 'set-address', baseUrl, healthUrl }
export async function POST(req: NextRequest) {
  try {
    const admin = await requireSuperAdmin()
    const b = (await req.json()) as Record<string, unknown>
    const code = String(b.code ?? '')
    if (b.action === 'set-address') {
      const app = await setApplicationAddress(
        code,
        typeof b.baseUrl === 'string' && b.baseUrl ? b.baseUrl : null,
        typeof b.healthUrl === 'string' && b.healthUrl ? b.healthUrl : null
      )
      await prisma.auditLog
        .create({
          data: {
            action: 'APP_ADDRESS_SET',
            entity: 'Application',
            entityId: app.id,
            userId: admin.id,
            newData: { code: app.code, baseUrl: app.baseUrl, healthUrl: app.healthUrl },
          },
        })
        .catch(() => null)
      return NextResponse.json({ success: true, data: { code: app.code, baseUrl: app.baseUrl, healthUrl: app.healthUrl } })
    }
    const minutes = b.action === 'maintenance' ? Number(b.minutes) : 0
    if (b.action === 'maintenance' && !(minutes > 0)) throw new Error('Invalid maintenance window')
    if (b.action !== 'maintenance' && b.action !== 'end-maintenance') throw new Error('Invalid action')
    const app = await setMaintenance(code, minutes, typeof b.note === 'string' ? b.note : null)
    await prisma.auditLog
      .create({
        data: {
          action: b.action === 'maintenance' ? 'APP_MAINTENANCE_START' : 'APP_MAINTENANCE_END',
          entity: 'Application',
          entityId: app.id,
          userId: admin.id,
          newData: { code: app.code, until: app.maintenanceUntil?.toISOString() ?? null, note: app.maintenanceNote },
        },
      })
      .catch(() => null)
    return NextResponse.json({ success: true, data: { code: app.code, status: app.status, maintenanceUntil: app.maintenanceUntil } })
  } catch (err) {
    return fail(err)
  }
}
