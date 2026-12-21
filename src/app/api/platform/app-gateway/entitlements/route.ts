import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'

import { getEntitlement } from '@/lib/platform/app-integration-service'

import { appFromRequest, gatewayError, unauthorized } from '../_shared'

/**
 * GET /api/platform/app-gateway/entitlements?organizationId=...
 * Header: x-app-key (scope "entitlements").
 * Plan, limits and status of one tenant for the calling app only.
 */
export async function GET(req: NextRequest) {
  const app = await appFromRequest(req, 'entitlements')
  if (!app) return unauthorized()
  const organizationId = req.nextUrl.searchParams.get('organizationId')
  if (!organizationId) return gatewayError(400, 'BAD_REQUEST', 'organizationId is required')
  const data = await getEntitlement(organizationId, app.applicationId)
  return NextResponse.json({ success: true, data: { applicationCode: app.applicationCode, organizationId, ...data } })
}
