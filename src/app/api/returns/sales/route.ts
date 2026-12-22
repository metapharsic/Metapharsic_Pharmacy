import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'
import { ZodError } from 'zod'

import { requirePermission } from '@/lib/auth/auth-helpers'
import { PERMISSIONS } from '@/lib/constants/permissions'
import { createSaleReturn, listSaleReturns } from '@/lib/returns/sale-return-service'
import { withService } from '@/lib/services/with-service'
import { createSaleReturnSchema, saleReturnQuerySchema } from '@/lib/validations/sale-return'

function errStatus(msg: string) {
  if (msg === 'Unauthorized') return 401
  if (msg.startsWith('Forbidden')) return 403
  if (msg.startsWith('Not Found')) return 404
  if (msg.startsWith('Conflict')) return 409
  return 400
}

async function handleGet(req: NextRequest) {
  try {
    const user = await requirePermission(PERMISSIONS.RETURNS_READ)
    const query = saleReturnQuerySchema.parse(Object.fromEntries(req.nextUrl.searchParams))
    const result = await listSaleReturns(query, user)
    return NextResponse.json({
      success: true,
      data: result.data,
      pagination: result.pagination,
    })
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
    return NextResponse.json(
      { success: false, error: { code: 'ERROR', message } },
      { status: errStatus(message) }
    )
  }
}

async function handlePost(req: NextRequest) {
  try {
    const user = await requirePermission(PERMISSIONS.RETURNS_CREATE)
    const body: unknown = await req.json()
    const data = createSaleReturnSchema.parse(body)
    const saleReturn = await createSaleReturn(data, user)
    return NextResponse.json({ success: true, data: saleReturn }, { status: 201 })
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
    return NextResponse.json(
      { success: false, error: { code: 'ERROR', message } },
      { status: errStatus(message) }
    )
  }
}

export const GET = withService('sales_returns', handleGet)
export const POST = withService('sales_returns', handlePost)
