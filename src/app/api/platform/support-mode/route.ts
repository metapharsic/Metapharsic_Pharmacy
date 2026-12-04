import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'
import { z } from 'zod'

import { getSession, requireSuperAdmin } from '@/lib/auth/auth-helpers'
import {
  signSupportContext,
  SUPPORT_MODE_COOKIE,
  SUPPORT_MODE_TTL_MS,
  type SupportSessionContext,
} from '@/lib/auth/support-session'
import prisma from '@/lib/db/prisma'

const enterSupportSchema = z.object({
  organizationId: z.string().min(1, 'Organization ID is required'),
  branchId: z.string().optional().nullable(),
  mode: z.enum(['READ_ONLY', 'TROUBLESHOOT']).default('READ_ONLY'),
  reason: z.string().trim().min(5, 'Please enter a brief support reason (at least 5 characters)').max(300),
})

const updateSupportSchema = z.object({
  branchId: z.string().optional(),
  extendMinutes: z.number().int().min(5).max(30).optional(),
  mode: z.enum(['READ_ONLY', 'TROUBLESHOOT']).optional(),
})

function resolveTerritoryCodeFromOrg(org: { country?: string | null; currency?: string | null }): string {
  const cur = (org.currency || '').toUpperCase()
  const ctry = (org.country || '').toLowerCase()
  if (cur === 'OMR' || ctry.includes('oman')) return 'OM'
  if (cur === 'SAR' || ctry.includes('saudi')) return 'SA'
  if (cur === 'BHD' || ctry.includes('bahrain')) return 'BH'
  if (cur === 'QAR' || ctry.includes('qatar')) return 'QA'
  if (cur === 'MVR' || ctry.includes('maldives')) return 'MV'
  if (cur === 'INR' || ctry.includes('india')) return 'IN'
  return 'SA'
}

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  try {
    const session = await getSession()
    if (!session?.user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
    }
    const ctx = session.user.supportContext ?? null
    const branches = ctx?.organizationId
      ? await prisma.branch.findMany({
          where: { organizationId: ctx.organizationId, isActive: true },
          orderBy: [{ isHeadOffice: 'desc' }, { name: 'asc' }],
          select: { id: true, name: true, code: true },
        })
      : []

    let history: Array<{
      id: string
      action: string
      entityId: string | null
      createdAt: string
      userName: string
      userEmail: string
      newData: unknown
    }> = []

    if (req.nextUrl.searchParams.get('history') === 'true') {
      const superAdmin = await requireSuperAdmin()
      if (superAdmin) {
        const logs = await prisma.auditLog.findMany({
          where: {
            action: {
              in: [
                'SUPERADMIN_SUPPORT_VIEW_START',
                'SUPERADMIN_SUPPORT_VIEW_BRANCH_SWITCH',
                'SUPERADMIN_SUPPORT_VIEW_EXTEND',
                'SUPERADMIN_SUPPORT_VIEW_MODE_CHANGE',
                'SUPERADMIN_SUPPORT_VIEW_END',
              ],
            },
          },
          orderBy: { createdAt: 'desc' },
          take: 25,
          include: {
            user: { select: { name: true, email: true } },
          },
        })
        history = logs.map((l) => ({
          id: l.id,
          action: l.action,
          entityId: l.entityId,
          createdAt: l.createdAt.toISOString(),
          userName: l.user?.name || 'SuperAdmin',
          userEmail: l.user?.email || '',
          newData: l.newData,
        }))
      }
    }

    return NextResponse.json({
      success: true,
      active: Boolean(ctx?.active),
      context: ctx,
      branches,
      history,
    })
  } catch {
    return NextResponse.json({ success: false, error: 'Failed to inspect support mode' }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  try {
    const superAdmin = await requireSuperAdmin()
    const body: unknown = await req.json()
    const input = enterSupportSchema.parse(body)

    const org = await prisma.organization.findUnique({
      where: { id: input.organizationId },
      select: {
        id: true,
        name: true,
        country: true,
        currency: true,
        branches: {
          where: { isActive: true },
          orderBy: [{ isHeadOffice: 'desc' }, { createdAt: 'asc' }],
          select: { id: true, name: true },
        },
      },
    })

    if (!org) {
      return NextResponse.json({ success: false, error: 'Organization not found' }, { status: 404 })
    }

    let resolvedBranchId: string | null = org.branches[0]?.id ?? null
    if (input.branchId) {
      const matched = org.branches.find((b) => b.id === input.branchId)
      if (!matched) {
        return NextResponse.json({ success: false, error: 'Branch does not belong to target organization' }, { status: 400 })
      }
      resolvedBranchId = matched.id
    }

    const territoryCode = resolveTerritoryCodeFromOrg(org)
    const now = Date.now()
    const context: SupportSessionContext = {
      active: true,
      originalSuperAdminId: superAdmin.id,
      organizationId: org.id,
      organizationName: org.name,
      branchId: resolvedBranchId,
      territoryCode,
      mode: input.mode,
      reason: input.reason,
      startedAt: now,
      expiresAt: now + SUPPORT_MODE_TTL_MS,
    }

    try {
      await prisma.auditLog.create({
        data: {
          userId: superAdmin.id,
          action: 'SUPERADMIN_SUPPORT_VIEW_START',
          entity: 'Organization',
          entityId: org.id,
          newData: {
            organizationId: org.id,
            organizationName: org.name,
            branchId: resolvedBranchId,
            reason: input.reason,
            expiresAt: new Date(context.expiresAt).toISOString(),
          },
          metadata: {
            source: 'PLATFORM_SUPPORT_MODE',
            territoryCode,
          },
        },
      })
    } catch {
      // Non-blocking audit write
    }

    const token = signSupportContext(context)
    const res = NextResponse.json({ success: true, context })
    res.cookies.set(SUPPORT_MODE_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      secure: process.env.NODE_ENV === 'production',
      maxAge: Math.floor(SUPPORT_MODE_TTL_MS / 1000),
    })
    return res
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { success: false, error: err.errors[0]?.message || 'Invalid support mode payload' },
        { status: 400 }
      )
    }
    const message = err instanceof Error ? err.message : 'Failed to start support mode'
    const status = message === 'Unauthorized' ? 401 : message.startsWith('Forbidden') ? 403 : 500
    return NextResponse.json({ success: false, error: message }, { status })
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const superAdmin = await requireSuperAdmin()
    const current = superAdmin.supportContext
    if (!current?.active) {
      return NextResponse.json({ success: false, error: 'No active Support View session' }, { status: 400 })
    }

    const body: unknown = await req.json()
    const input = updateSupportSchema.parse(body)

    let nextBranchId = current.branchId
    if (input.branchId) {
      const branch = await prisma.branch.findFirst({
        where: { id: input.branchId, organizationId: current.organizationId, isActive: true },
        select: { id: true },
      })
      if (!branch) {
        return NextResponse.json({ success: false, error: 'Branch not found in supported organization' }, { status: 400 })
      }
      nextBranchId = branch.id
    }

    const nextExpiresAt = input.extendMinutes
      ? Math.min(Date.now() + SUPPORT_MODE_TTL_MS, current.expiresAt + input.extendMinutes * 60 * 1000)
      : current.expiresAt

    const nextMode = input.mode ?? current.mode ?? 'READ_ONLY'

    const updated: SupportSessionContext = {
      ...current,
      branchId: nextBranchId,
      mode: nextMode,
      expiresAt: nextExpiresAt,
    }

    const actionName = input.mode
      ? 'SUPERADMIN_SUPPORT_VIEW_MODE_CHANGE'
      : input.branchId
        ? 'SUPERADMIN_SUPPORT_VIEW_BRANCH_SWITCH'
        : 'SUPERADMIN_SUPPORT_VIEW_EXTEND'

    try {
      await prisma.auditLog.create({
        data: {
          userId: superAdmin.id,
          action: actionName,
          entity: 'Organization',
          entityId: current.organizationId,
          newData: {
            branchId: nextBranchId,
            mode: nextMode,
            expiresAt: new Date(nextExpiresAt).toISOString(),
          },
          metadata: { source: 'PLATFORM_SUPPORT_MODE' },
        },
      })
    } catch {
      // Non-blocking audit write
    }

    const token = signSupportContext(updated)
    const ttlSec = Math.max(60, Math.floor((nextExpiresAt - Date.now()) / 1000))
    const res = NextResponse.json({ success: true, context: updated })
    res.cookies.set(SUPPORT_MODE_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      secure: process.env.NODE_ENV === 'production',
      maxAge: ttlSec,
    })
    return res
  } catch (err) {
    if (err instanceof z.ZodError) {
      return NextResponse.json({ success: false, error: err.errors[0]?.message || 'Invalid update' }, { status: 400 })
    }
    const message = err instanceof Error ? err.message : 'Failed to update support view'
    const status = message === 'Unauthorized' ? 401 : message.startsWith('Forbidden') ? 403 : 500
    return NextResponse.json({ success: false, error: message }, { status })
  }
}

export async function DELETE() {
  try {
    const superAdmin = await requireSuperAdmin()
    const prev = superAdmin.supportContext

    try {
      await prisma.auditLog.create({
        data: {
          userId: superAdmin.id,
          action: 'SUPERADMIN_SUPPORT_VIEW_END',
          entity: 'Organization',
          entityId: prev?.organizationId || superAdmin.id,
          metadata: {
            source: 'PLATFORM_SUPPORT_MODE',
            organizationName: prev?.organizationName ?? null,
          },
        },
      })
    } catch {
      // Non-blocking audit write
    }

    const res = NextResponse.json({ success: true })
    res.cookies.delete(SUPPORT_MODE_COOKIE)
    return res
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to exit support mode'
    const status = message === 'Unauthorized' ? 401 : message.startsWith('Forbidden') ? 403 : 500
    return NextResponse.json({ success: false, error: message }, { status })
  }
}
