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
  reason: z.string().trim().min(5, 'Please enter a brief support reason (at least 5 characters)').max(300),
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

export async function GET() {
  try {
    const session = await getSession()
    if (!session?.user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({
      success: true,
      active: Boolean(session.user.supportContext?.active),
      context: session.user.supportContext ?? null,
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
