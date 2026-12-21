import { timingSafeEqual } from 'crypto'

import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'

import { recordExternalHeartbeat } from '@/lib/platform/app-heartbeat-service'
import { authenticateAppKey } from '@/lib/platform/app-integration-service'

function keyMatches(given: string | null): boolean {
  const expected = process.env.PLATFORM_HEARTBEAT_KEY
  if (!expected || !given) return false
  const a = Buffer.from(given)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

/**
 * POST /api/platform/applications/heartbeat
 * Header: x-app-key: <the app's own key from /platform> (preferred; can only report its own app)
 *     or  x-heartbeat-key: <PLATFORM_HEARTBEAT_KEY> (legacy shared key)
 * Body:   { code: "SMARTMART", status?: "HEALTHY", activeUsers?: 12, version?: "1.4.0",
 *           latencyMs?: 180, errorRatePct?: 0.4, requestsPerMin?: 320, failedJobs?: 0 }
 * Error rate ≥ 5 % or latency > 2 s shows DEGRADED; error rate ≥ 25 % shows MAJOR_INCIDENT.
 * Sent every minute by each registered application (SmartMart AI, ETP, ...).
 */
export async function POST(req: NextRequest) {
  const appKey = await authenticateAppKey(req.headers.get('x-app-key'), 'heartbeat')
  if (!appKey && !keyMatches(req.headers.get('x-heartbeat-key'))) {
    return NextResponse.json({ success: false, error: { code: 'UNAUTHORIZED', message: 'Unauthorized' } }, { status: 401 })
  }
  try {
    const body = (await req.json()) as Record<string, unknown>
    if (appKey) body.code = appKey.applicationCode // a per-app key can only report its own app
    if (typeof body.code !== 'string' || !body.code) throw new Error('Invalid code')
    const ok = await recordExternalHeartbeat({
      code: body.code,
      status: typeof body.status === 'string' ? body.status : undefined,
      activeUsers: typeof body.activeUsers === 'number' ? body.activeUsers : undefined,
      version: typeof body.version === 'string' ? body.version : undefined,
      latencyMs: typeof body.latencyMs === 'number' ? body.latencyMs : undefined,
      errorRatePct: typeof body.errorRatePct === 'number' ? body.errorRatePct : undefined,
      requestsPerMin: typeof body.requestsPerMin === 'number' ? body.requestsPerMin : undefined,
      failedJobs: typeof body.failedJobs === 'number' ? body.failedJobs : undefined,
    })
    if (!ok) {
      return NextResponse.json({ success: false, error: { code: 'NOT_FOUND', message: 'Unknown application' } }, { status: 404 })
    }
    return NextResponse.json({ success: true })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Bad request'
    return NextResponse.json({ success: false, error: { code: 'BAD_REQUEST', message } }, { status: 400 })
  }
}
