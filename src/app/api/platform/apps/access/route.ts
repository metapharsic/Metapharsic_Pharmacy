import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'

import { requireAuth } from '@/lib/auth/auth-helpers'
import prisma from '@/lib/db/prisma'
import { listLaunchableApps, setUserAppAccess } from '@/lib/platform/app-integration-service'

import { fail } from '../_shared'

/**
 * GET /api/platform/apps/access — tenant owner: own apps + each staff member's role per app.
 */
export async function GET() {
  try {
    const user = await requireAuth()
    if (!user.organizationId) throw new Error('Forbidden: no tenant')
    if (!user.roles?.includes('owner')) throw new Error('Forbidden: only the tenant owner sets app roles')
    const [apps, staff, access] = await Promise.all([
      listLaunchableApps(user),
      prisma.user.findMany({
        where: { organizationId: user.organizationId, isActive: true },
        select: { id: true, name: true, email: true, userRoles: { select: { role: { select: { name: true } } } } },
        orderBy: { name: 'asc' },
      }),
      prisma.userApplicationAccess.findMany({ where: { organizationId: user.organizationId } }),
    ])
    const appIds = new Map((await prisma.application.findMany({ select: { id: true, code: true } })).map((a) => [a.id, a.code]))
    return NextResponse.json({
      success: true,
      data: {
        apps: apps.filter((a) => a.code !== 'PHARMACY'),
        staff: staff.map((s) => ({
          id: s.id,
          name: s.name,
          email: s.email,
          isOwner: s.userRoles.some((r) => r.role.name === 'owner'),
          access: Object.fromEntries(access.filter((a) => a.userId === s.id && a.isActive).map((a) => [appIds.get(a.applicationId) ?? a.applicationId, a.role])),
        })),
      },
    })
  } catch (err) {
    return fail(err)
  }
}

/**
 * POST /api/platform/apps/access — { userId, code, role: ADMIN|MANAGER|USER|VIEWER, isActive? }
 * Tenant owner sets roles for own staff; platform super admin for anyone.
 */
export async function POST(req: NextRequest) {
  try {
    const user = await requireAuth()
    const isPlatform = Boolean(user.isSuperAdmin)
    if (!isPlatform && !user.roles?.includes('owner')) throw new Error('Forbidden: only the tenant owner sets app roles')
    const b = (await req.json()) as Record<string, unknown>
    const row = await setUserAppAccess({
      userId: String(b.userId ?? ''),
      applicationCode: String(b.code ?? ''),
      role: String(b.role ?? ''),
      isActive: typeof b.isActive === 'boolean' ? b.isActive : undefined,
      actingOrgId: isPlatform ? null : (user.organizationId ?? '__none__'),
    })
    await prisma.auditLog
      .create({
        data: {
          action: 'APP_ACCESS_SET',
          entity: 'UserApplicationAccess',
          entityId: row.id,
          userId: user.id,
          newData: { userId: row.userId, code: String(b.code), role: row.role, isActive: row.isActive },
        },
      })
      .catch(() => null)
    return NextResponse.json({ success: true, data: row })
  } catch (err) {
    return fail(err)
  }
}
