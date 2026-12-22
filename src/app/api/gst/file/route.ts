import { NextResponse, type NextRequest } from 'next/server'
import { ZodError } from 'zod'

import { requirePermission } from '@/lib/auth/auth-helpers'
import { PERMISSIONS } from '@/lib/constants/permissions'
import { fileGstReturnPeriod } from '@/lib/finance/gst-service'
import { withService } from '@/lib/services/with-service'
import { fileGstPeriodSchema } from '@/lib/validations/finance'

async function handlePost(req: NextRequest) {
  try {
    const user = await requirePermission(PERMISSIONS.GST_MANAGE)
    const body: unknown = await req.json()
    const data = fileGstPeriodSchema.parse(body)
    const result = await fileGstReturnPeriod(data, user)
    return NextResponse.json({ success: true, data: result })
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
            : 500
    return NextResponse.json({ success: false, error: { code: 'ERROR', message } }, { status })
  }
}

export const POST = withService('tax_filing', handlePost)
