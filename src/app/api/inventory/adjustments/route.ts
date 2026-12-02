import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'
import { ZodError } from 'zod'

import { requirePermission } from '@/lib/auth/auth-helpers'
import { getTenantContext } from '@/lib/auth/tenant-context'
import { PERMISSIONS } from '@/lib/constants/permissions'
import { prisma } from '@/lib/db/prisma'
import { assertBranchAccess, resolveBranchScope } from '@/lib/inventory/branch-access'
import { createAdjustment, getAdjustments } from '@/lib/inventory/inventory-service'
import { adjustmentListQuerySchema, createAdjustmentSchema } from '@/lib/validations/inventory'

// GET /api/inventory/adjustments?page=&limit=&search=&branchId=&productId=&status=&adjustmentType=
export async function GET(req: NextRequest) {
  try {
    const user = await requirePermission(PERMISSIONS.INVENTORY_READ)
    const tenant = await getTenantContext(req)

    const { searchParams } = new URL(req.url)
    const query = adjustmentListQuerySchema.parse(Object.fromEntries(searchParams))
    const branchId = await resolveBranchScope(user, query.branchId)

    if (!user.isSuperAdmin && (!tenant || (!tenant.organizationId && !tenant.branchId && (!tenant.orgBranchIds || tenant.orgBranchIds.length === 0)))) {
      return NextResponse.json({
        success: true,
        data: [],
        pagination: { page: query.page, limit: query.limit, total: 0, pages: 0 },
      })
    }

    const result = await getAdjustments({
      page: query.page,
      limit: query.limit,
      search: query.search,
      branchId: branchId ?? (!user.isSuperAdmin ? tenant?.branchId || tenant?.orgBranchIds?.[0] : undefined),
      productId: query.productId,
      supplierId: query.supplierId,
      status: query.status,
      adjustmentType: query.adjustmentType,
    })
    return NextResponse.json({ success: true, ...result })
  } catch (err) {
    if (err instanceof ZodError) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'VALIDATION',
            message: err.errors[0]?.message ?? 'Invalid input',
            issues: err.flatten(),
          },
        },
        { status: 400 }
      )
    }
    const message = err instanceof Error ? err.message : 'Unknown error'
    const status =
      message === 'Unauthorized'
        ? 401
        : message.startsWith('Forbidden')
          ? 403
          : message.startsWith('Not Found')
            ? 404
            : message.startsWith('Conflict')
              ? 409
              : 500
    return NextResponse.json({ success: false, error: { code: 'ERROR', message } }, { status })
  }
}

// POST /api/inventory/adjustments
export async function POST(req: NextRequest) {
  try {
    const user = await requirePermission(PERMISSIONS.INVENTORY_ADJUST)

    const body: unknown = await req.json()

    // Check if cumulative / multi-item adjustment batch
    if (
      typeof body === 'object' &&
      body !== null &&
      'items' in body &&
      Array.isArray((body as { items?: unknown }).items)
    ) {
      const { cumulativeAdjustmentSchema } = await import('@/lib/validations/inventory')
      const { createCumulativeAdjustments } = await import('@/lib/inventory/inventory-service')
      const cumulativeData = cumulativeAdjustmentSchema.parse(body)

      await assertBranchAccess(user, cumulativeData.branchId)
      const adjustments = await createCumulativeAdjustments(cumulativeData, user)

      for (const adj of adjustments) {
        await prisma.auditLog.create({
          data: {
            userId: user.id,
            action: 'CREATE',
            entity: 'StockAdjustment',
            entityId: adj.id,
            newData: {
              branchId: adj.branchId,
              productId: adj.productId,
              quantity: adj.quantity,
              adjustmentType: adj.adjustmentType,
              status: adj.status,
            },
          },
        })
      }

      return NextResponse.json(
        {
          success: true,
          data: adjustments,
          message: `${adjustments.length} adjustment(s) raised in cumulative batch`,
        },
        { status: 201 }
      )
    }

    const data = createAdjustmentSchema.parse(body)

    await assertBranchAccess(user, data.branchId)

    const adjustment = await createAdjustment(
      {
        branchId: data.branchId,
        productId: data.productId,
        batchId: data.batchId,
        adjustmentType: data.adjustmentType,
        quantity: data.quantity,
        reason: data.reason,
        notes: data.notes,
      },
      user
    )

    // Audit
    await prisma.auditLog.create({
      data: {
        userId: user.id,
        action: 'CREATE',
        entity: 'StockAdjustment',
        entityId: adjustment.id,
        newData: {
          branchId: adjustment.branchId,
          productId: adjustment.productId,
          quantity: adjustment.quantity,
          adjustmentType: adjustment.adjustmentType,
          status: adjustment.status,
        },
      },
    })

    return NextResponse.json(
      {
        success: true,
        data: adjustment,
        message:
          adjustment.status === 'APPROVED'
            ? 'Adjustment applied (auto-approved)'
            : 'Adjustment submitted for approval',
      },
      { status: 201 }
    )
  } catch (err) {
    if (err instanceof ZodError) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'VALIDATION',
            message: err.errors[0]?.message ?? 'Invalid input',
            issues: err.flatten(),
          },
        },
        { status: 400 }
      )
    }
    const message = err instanceof Error ? err.message : 'Unknown error'
    const status =
      message === 'Unauthorized'
        ? 401
        : message.startsWith('Forbidden')
          ? 403
          : message.startsWith('Not Found')
            ? 404
            : message.startsWith('Conflict')
              ? 409
              : message.startsWith('Insufficient')
                ? 400
                : 400
    return NextResponse.json({ success: false, error: { code: 'ERROR', message } }, { status })
  }
}
