import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'

import { requireAuth } from '@/lib/auth/auth-helpers'
import prisma from '@/lib/db/prisma'
import { createLaunchTicket } from '@/lib/platform/app-integration-service'

import { fail } from '../_shared'

/**
 * GET /api/platform/apps/launch?code=SMARTMART
 * Signed-in user → 302 to <app baseUrl>/sso/platform-callback?code=<one-time code>.
 * Add &format=json to get { url } instead of a redirect.
 */
export async function GET(req: NextRequest) {
  try {
    const user = await requireAuth()
    const code = req.nextUrl.searchParams.get('code') ?? ''
    const ticket = await createLaunchTicket(user, code)
    await prisma.auditLog
      .create({
        data: {
          action: 'APP_LAUNCH',
          entity: 'Application',
          entityId: ticket.applicationId,
          userId: user.id,
          metadata: { code: code.toUpperCase(), organizationId: user.organizationId ?? null },
        },
      })
      .catch(() => null)
    if (req.nextUrl.searchParams.get('format') === 'json') {
      return NextResponse.json({ success: true, data: { url: ticket.url, expiresInSeconds: ticket.expiresInSeconds } })
    }
    return NextResponse.redirect(ticket.url, 302)
  } catch (err) {
    return fail(err)
  }
}
