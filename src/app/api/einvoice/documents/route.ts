import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'

import { requirePermission } from '@/lib/auth/auth-helpers'
import { requireOrgId } from '@/lib/auth/require-org-id'
import { PERMISSIONS } from '@/lib/constants/permissions'
import { listEInvoiceDocuments, retryEInvoice } from '@/lib/einvoice/einvoice-admin'
import { einvoiceFail } from '@/lib/einvoice/http'
import { withService } from '@/lib/services/with-service'

export const dynamic = 'force-dynamic'

// GET /api/einvoice/documents?status=FAILED — recent e-invoice documents
async function handleGet(req: NextRequest) {
  try {
    const user = await requirePermission(PERMISSIONS.ORGANIZATION_READ)
    const status = new URL(req.url).searchParams.get('status') || undefined
    return NextResponse.json({ success: true, data: await listEInvoiceDocuments(requireOrgId(user), status) })
  } catch (err) {
    return einvoiceFail(err)
  }
}

// POST /api/einvoice/documents — { id } retry one document
async function handlePost(req: NextRequest) {
  try {
    const user = await requirePermission(PERMISSIONS.ORGANIZATION_UPDATE)
    const b = (await req.json()) as { id?: string }
    return NextResponse.json({ success: true, data: await retryEInvoice(requireOrgId(user), String(b.id ?? '')) })
  } catch (err) {
    return einvoiceFail(err)
  }
}

export const GET = withService('einvoice', handleGet)
export const POST = withService('einvoice', handlePost)
