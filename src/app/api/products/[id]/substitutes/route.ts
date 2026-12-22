import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'

import { requirePermission } from '@/lib/auth/auth-helpers'
import { PERMISSIONS } from '@/lib/constants/permissions'
import { getProductSubstitutes } from '@/lib/products/product-service'
import { withService } from '@/lib/services/with-service'

type RouteParams = { params: { id: string } }

// GET /api/products/:id/substitutes
async function handleGet(_req: NextRequest, { params }: RouteParams) {
  try {
    await requirePermission(PERMISSIONS.PRODUCTS_READ)

    const data = await getProductSubstitutes(params.id)

    return NextResponse.json({ success: true, data })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error'
    const status = message === 'Unauthorized' ? 401 : message.startsWith('Forbidden') ? 403 : 500
    return NextResponse.json({ success: false, error: { code: 'ERROR', message } }, { status })
  }
}

export const GET = withService('substitutes', handleGet)
