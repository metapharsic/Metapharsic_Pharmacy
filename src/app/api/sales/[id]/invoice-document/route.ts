import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'

import { requirePermission } from '@/lib/auth/auth-helpers'
import { PERMISSIONS } from '@/lib/constants/permissions'
import { resolveBranchScope } from '@/lib/inventory/branch-access'
import { getInvoiceDocument } from '@/lib/invoice/invoice-document-service'
import { getSaleById } from '@/lib/sales/sales-service'

type RouteParams = { params: { id: string } }

export const dynamic = 'force-dynamic'

// GET /api/sales/:id/invoice-document — seller legal details, country invoice pack, e-invoice status + QR
export async function GET(_req: NextRequest, { params }: RouteParams) {
  try {
    const user = await requirePermission(PERMISSIONS.SALES_READ)
    const scope = await resolveBranchScope(user)
    const sale = await getSaleById(params.id, scope) // enforces branch scope
    if (!sale) {
      return NextResponse.json({ success: false, error: { code: 'NOT_FOUND', message: 'Sale not found' } }, { status: 404 })
    }
    const doc = await getInvoiceDocument(params.id)
    return NextResponse.json({ success: true, data: doc })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error'
    const status = message === 'Unauthorized' ? 401 : message.startsWith('Forbidden') ? 403 : message.includes('not found') ? 404 : 500
    return NextResponse.json({ success: false, error: { code: 'ERROR', message } }, { status })
  }
}
