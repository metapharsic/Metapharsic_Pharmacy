import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'

import { requireAnyPermission } from '@/lib/auth/auth-helpers'
import { PERMISSIONS } from '@/lib/constants/permissions'
import prisma from '@/lib/db/prisma'
import { assertBranchAccess } from '@/lib/inventory/branch-access'
import { reconcileInventoryAuditDiscrepancies } from '@/lib/inventory/inventory-audit-service'
import { withService } from '@/lib/services/with-service'

// POST /api/inventory/audit/reconcile
// Body: { auditId: string, notes?: string }
async function handlePost(req: NextRequest) {
  try {
    const user = await requireAnyPermission([
      PERMISSIONS.INVENTORY_ADJUST,
      PERMISSIONS.INVENTORY_APPROVE_ADJUSTMENT,
    ])

    const body = await req.json().catch(() => ({}))
    if (!body.auditId) {
      return NextResponse.json(
        { success: false, error: { message: 'Audit ID is required' } },
        { status: 400 }
      )
    }

    // Verify audit belongs to a branch accessible by this user
    if (!user.isSuperAdmin) {
      const audits = (await prisma.$queryRawUnsafe(
        `SELECT "branchId" FROM "public"."inventory_audits" WHERE "id" = $1 LIMIT 1;`,
        body.auditId
      )) as Array<{ branchId: string }>
      if (!audits?.[0]?.branchId) {
        return NextResponse.json(
          { success: false, error: { message: 'Inventory audit not found' } },
          { status: 404 }
        )
      }
      await assertBranchAccess(user, audits[0].branchId)
    }

    const result = await reconcileInventoryAuditDiscrepancies({
      auditId: body.auditId,
      approvedById: user.id,
      notes: body.notes,
      signatureData: body.signatureData,
    })

    return NextResponse.json({
      success: true,
      message: `Successfully reconciled ${result.reconciledLinesCount} inventory discrepancies`,
      data: result,
    })
  } catch (err: any) {
    const message = err instanceof Error ? err.message : 'Unknown error'
    const status = message === 'Unauthorized' ? 401 : message.startsWith('Forbidden') ? 403 : 500
    return NextResponse.json({ success: false, error: { message } }, { status })
  }
}

export const POST = withService('stock_audit', handlePost)
