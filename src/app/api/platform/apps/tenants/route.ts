import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'

import { requireSuperAdmin } from '@/lib/auth/auth-helpers'
import prisma from '@/lib/db/prisma'
import { setTenantApplication } from '@/lib/platform/app-integration-service'

import { fail } from '../_shared'

// GET /api/platform/apps/tenants?code=SMARTMART — tenants on one app; plans for the picker
export async function GET(req: NextRequest) {
  try {
    await requireSuperAdmin()
    const code = (req.nextUrl.searchParams.get('code') ?? '').toUpperCase()
    const app = await prisma.application.findUnique({ where: { code } })
    if (!app) throw new Error('Unknown application')
    const [tenants, plans, orgs] = await Promise.all([
      prisma.tenantApplication.findMany({
        where: { applicationId: app.id },
        include: { organization: { select: { id: true, name: true, status: true } }, plan: true },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.plan.findMany({ where: { applicationId: app.id, isActive: true }, orderBy: [{ countryCode: 'asc' }, { code: 'asc' }] }),
      prisma.organization.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    ])
    return NextResponse.json({ success: true, data: { application: app, tenants, plans, organizations: orgs } })
  } catch (err) {
    return fail(err)
  }
}

// POST /api/platform/apps/tenants — { organizationId, code, planId?, status?, endsAt? }
export async function POST(req: NextRequest) {
  try {
    const admin = await requireSuperAdmin()
    const b = (await req.json()) as Record<string, unknown>
    const row = await setTenantApplication({
      organizationId: String(b.organizationId ?? ''),
      applicationCode: String(b.code ?? ''),
      planId: b.planId === undefined ? undefined : b.planId ? String(b.planId) : null,
      status: typeof b.status === 'string' ? b.status : undefined,
      endsAt: b.endsAt === undefined ? undefined : b.endsAt ? new Date(String(b.endsAt)) : null,
    })
    await prisma.auditLog
      .create({
        data: {
          action: 'TENANT_APP_SET',
          entity: 'TenantApplication',
          entityId: row.id,
          userId: admin.id,
          newData: { organizationId: row.organizationId, code: String(b.code), status: row.status, planId: row.planId },
        },
      })
      .catch(() => null)
    return NextResponse.json({ success: true, data: row })
  } catch (err) {
    return fail(err)
  }
}
