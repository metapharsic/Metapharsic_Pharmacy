import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'

import { requireAnyPermission } from '@/lib/auth/auth-helpers'
import { PERMISSIONS } from '@/lib/constants/permissions'
import prisma from '@/lib/db/prisma'
import { resolveBranchScope } from '@/lib/inventory/branch-access'
import {
  runMultiThreadedInventoryAudit,
  getLatestInventoryAudit,
} from '@/lib/inventory/inventory-audit-service'
import { withService } from '@/lib/services/with-service'

async function resolveAuditBranchAndOrg(user: any, requestedBranchId?: string) {
  let branchId = await resolveBranchScope(user, requestedBranchId)
  let orgId: string | undefined = user.organizationId || undefined

  if (!branchId) {
    if (orgId) {
      const orgBranch = await prisma.branch.findFirst({
        where: { organizationId: orgId, isActive: true },
        orderBy: [{ isHeadOffice: 'desc' }, { createdAt: 'asc' }],
        select: { id: true, organizationId: true },
      })
      branchId = orgBranch?.id || null
    } else if (user.isSuperAdmin) {
      const firstBranch = await prisma.branch.findFirst({
        where: { isActive: true },
        orderBy: [{ isHeadOffice: 'desc' }, { createdAt: 'asc' }],
        select: { id: true, organizationId: true },
      })
      branchId = firstBranch?.id || null
      orgId = firstBranch?.organizationId || undefined
    }
  } else if (!orgId) {
    const b = await prisma.branch.findUnique({
      where: { id: branchId },
      select: { organizationId: true },
    })
    orgId = b?.organizationId || undefined
  }

  return { branchId, orgId }
}

// GET /api/inventory/audit?branchId=
async function handleGet(req: NextRequest) {
  try {
    const user = await requireAnyPermission([
      PERMISSIONS.INVENTORY_READ,
      PERMISSIONS.INVENTORY_ADJUST,
      PERMISSIONS.AUDIT_READ,
    ])

    const { searchParams } = new URL(req.url)
    const branchQuery = searchParams.get('branchId') || undefined
    const { branchId, orgId } = await resolveAuditBranchAndOrg(user, branchQuery)

    if (!branchId) {
      return NextResponse.json(
        {
          success: false,
          error: { message: 'No active dispensary branch found for this account to audit.' },
        },
        { status: 400 }
      )
    }

    let audit = await getLatestInventoryAudit(branchId)

    // If no audit has been run yet for this branch, execute the initial baseline audit strictly scoped to this tenant
    if (!audit) {
      audit = await runMultiThreadedInventoryAudit({
        branchId,
        organizationId: orgId,
        conductedById: user.id,
        title: 'Initial Baseline Inventory & Compliance Audit',
      })
    }

    return NextResponse.json({ success: true, data: audit })
  } catch (err: any) {
    console.error('[GET /api/inventory/audit] failed:', err)
    const message = err instanceof Error ? err.message : 'Unknown error'
    const status = message === 'Unauthorized' ? 401 : message.startsWith('Forbidden') ? 403 : 500
    return NextResponse.json({ success: false, error: { message } }, { status })
  }
}

// POST /api/inventory/audit
// Body: { branchId?: string, title?: string, auditType?: string, physicalCounts?: Record<string, number> }
async function handlePost(req: NextRequest) {
  try {
    const user = await requireAnyPermission([
      PERMISSIONS.INVENTORY_ADJUST,
      PERMISSIONS.AUDIT_READ,
    ])

    const body = await req.json().catch(() => ({}))
    const { branchId, orgId } = await resolveAuditBranchAndOrg(user, body.branchId)

    if (!branchId) {
      return NextResponse.json(
        {
          success: false,
          error: { message: 'No active dispensary branch found for this account to audit.' },
        },
        { status: 400 }
      )
    }

    const auditResult = await runMultiThreadedInventoryAudit({
      branchId,
      organizationId: orgId,
      conductedById: user.id,
      title: body.title,
      auditType: body.auditType,
      auditScope: body.auditScope,
      physicalCounts: body.physicalCounts,
      discrepancyReasons: body.discrepancyReasons,
    })

    return NextResponse.json({
      success: true,
      message: 'Multi-threaded inventory audit completed successfully',
      data: auditResult,
    })
  } catch (err: any) {
    console.error('[POST /api/inventory/audit] failed:', err)
    const message = err instanceof Error ? err.message : 'Unknown error'
    const status = message === 'Unauthorized' ? 401 : message.startsWith('Forbidden') ? 403 : 500
    return NextResponse.json({ success: false, error: { message } }, { status })
  }
}

export const GET = withService('stock_audit', handleGet)
export const POST = withService('stock_audit', handlePost)
