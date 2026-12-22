import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'

import { requirePermission } from '@/lib/auth/auth-helpers'
import { requireOrgId } from '@/lib/auth/require-org-id'
import { PERMISSIONS } from '@/lib/constants/permissions'
import { listEInvoiceSetup, saveIrpSettings, setEInvoiceEnabled, type IrpSettingsInput } from '@/lib/einvoice/einvoice-admin'
import { einvoiceFail } from '@/lib/einvoice/http'
import { withService } from '@/lib/services/with-service'

export const dynamic = 'force-dynamic'

// GET /api/einvoice/config — legal entities with their e-invoicing setup + document counts
async function handleGet() {
  try {
    const user = await requirePermission(PERMISSIONS.ORGANIZATION_READ)
    return NextResponse.json({ success: true, data: await listEInvoiceSetup(requireOrgId(user)) })
  } catch (err) {
    return einvoiceFail(err)
  }
}

// POST /api/einvoice/config — { action: 'irp', ...IrpSettingsInput } | { action: 'enable', legalEntityId, enabled }
async function handlePost(req: NextRequest) {
  try {
    const user = await requirePermission(PERMISSIONS.ORGANIZATION_UPDATE)
    const orgId = requireOrgId(user)
    const b = (await req.json()) as Record<string, unknown>
    if (b.action === 'irp') {
      return NextResponse.json({ success: true, data: await saveIrpSettings(orgId, b as unknown as IrpSettingsInput) })
    }
    if (b.action === 'enable') {
      return NextResponse.json({
        success: true,
        data: await setEInvoiceEnabled(orgId, String(b.legalEntityId ?? ''), Boolean(b.enabled)),
      })
    }
    return NextResponse.json({ success: false, error: { code: 'EINVOICE', message: 'Invalid action' } }, { status: 400 })
  } catch (err) {
    return einvoiceFail(err)
  }
}

export const GET = withService('einvoice', handleGet)
export const POST = withService('einvoice', handlePost)
