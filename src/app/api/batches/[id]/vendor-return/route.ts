import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'
import { ZodError } from 'zod'

import { requirePermission } from '@/lib/auth/auth-helpers'
import { processBatchVendorReturn } from '@/lib/batches/batch-service'
import { PERMISSIONS } from '@/lib/constants/permissions'
import prisma from '@/lib/db/prisma'
import { withService } from '@/lib/services/with-service'
import { vendorReturnBatchSchema } from '@/lib/validations/batch'

type RouteParams = { params: { id: string } }

// POST /api/batches/:id/vendor-return — Return batch units to supplier/vendor (RTV)
async function handlePost(req: NextRequest, { params }: RouteParams) {
  try {
    const user = await requirePermission(PERMISSIONS.BATCHES_DISPOSE)

    const body = await req.json()
    const data = vendorReturnBatchSchema.parse({
      ...body,
      batchId: params.id,
    })

    const result = await processBatchVendorReturn(data, user)

    await prisma.auditLog.create({
      data: {
        userId: user.id,
        action: 'VENDOR_RETURN',
        entity: 'Batch',
        entityId: params.id,
        metadata: {
          quantity: data.quantity,
          reason: data.reason,
          debitNoteNumber: data.debitNoteNumber,
        },
      },
    }).catch(() => {
      // Ignore if audit log table fails in mock
    })

    return NextResponse.json(result)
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
            : message.startsWith('Insufficient')
              ? 400
              : message.startsWith('Conflict')
                ? 409
                : 500
    return NextResponse.json({ success: false, error: { code: 'ERROR', message } }, { status })
  }
}

export const POST = withService('purchase_returns', handlePost)
