import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'

import { requirePermission } from '@/lib/auth/auth-helpers'
import { requireOrgId } from '@/lib/auth/require-org-id'
import { PERMISSIONS } from '@/lib/constants/permissions'
import { onboardZatcaUnit, type ZatcaOnboardInput } from '@/lib/einvoice/einvoice-admin'
import { einvoiceFail } from '@/lib/einvoice/http'
import { withService } from '@/lib/services/with-service'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

// POST /api/einvoice/zatca/onboard — run ZATCA onboarding for one Saudi legal entity (OTP from Fatoora portal)
async function handlePost(req: NextRequest) {
  try {
    const user = await requirePermission(PERMISSIONS.ORGANIZATION_UPDATE)
    const body = (await req.json()) as ZatcaOnboardInput
    return NextResponse.json({ success: true, data: await onboardZatcaUnit(requireOrgId(user), body) })
  } catch (err) {
    return einvoiceFail(err)
  }
}

export const POST = withService('einvoice', handlePost)
