import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'

import { ingestAppAudit, type AppAuditEvent } from '@/lib/platform/app-integration-service'

import { appFromRequest, gatewayError, unauthorized } from '../_shared'

/**
 * POST /api/platform/app-gateway/audit
 * Header: x-app-key (scope "audit").
 * Body: { events: [{ action, entity, entityId?, userId?, organizationId?, data?, at? }] } (max 100)
 * Stored in the shared audit log as entity "<APPCODE>:<entity>".
 */
export async function POST(req: NextRequest) {
  const app = await appFromRequest(req, 'audit')
  if (!app) return unauthorized()
  try {
    const body = (await req.json()) as { events?: AppAuditEvent[] }
    const count = await ingestAppAudit(app, body.events ?? [])
    return NextResponse.json({ success: true, data: { stored: count } })
  } catch (err) {
    return gatewayError(400, 'BAD_REQUEST', err instanceof Error ? err.message : 'Bad request')
  }
}
