import { NextResponse } from 'next/server'

import { authenticateAppKey, type ApiKeyScope } from '@/lib/platform/app-integration-service'

/** Key-authenticated routes for other apps (SmartMart AI, ETP, ...). Header: x-app-key. */
export async function appFromRequest(req: Request, scope: ApiKeyScope) {
  return authenticateAppKey(req.headers.get('x-app-key'), scope)
}

export function gatewayError(status: number, code: string, message: string) {
  return NextResponse.json({ success: false, error: { code, message } }, { status })
}

export function unauthorized() {
  return gatewayError(401, 'UNAUTHORIZED', 'Missing, revoked or out-of-scope application key')
}
