import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'

import { exchangeLaunchTicket } from '@/lib/platform/app-integration-service'

import { appFromRequest, gatewayError, unauthorized } from '../../_shared'

/**
 * POST /api/platform/app-gateway/sso/exchange
 * Header: x-app-key (scope "sso").  Body: { code }
 * The app's server swaps the one-time launch code for the user, tenant and plan.
 * Codes live 60 s, work once, and only for the app they were made for.
 */
export async function POST(req: NextRequest) {
  const app = await appFromRequest(req, 'sso')
  if (!app) return unauthorized()
  let code = ''
  try {
    const body = (await req.json()) as { code?: unknown }
    code = typeof body.code === 'string' ? body.code : ''
  } catch {
    return gatewayError(400, 'BAD_REQUEST', 'Body must be JSON { code }')
  }
  const identity = await exchangeLaunchTicket(app.applicationId, code)
  if (!identity) return gatewayError(400, 'INVALID_CODE', 'Code is unknown, expired, already used or access was removed')
  return NextResponse.json({ success: true, data: identity })
}
