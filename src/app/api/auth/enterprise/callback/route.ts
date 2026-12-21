import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'

import { finishSso, SSO_STATE_COOKIE } from '@/lib/auth/enterprise-sso-service'
import prisma from '@/lib/db/prisma'

import { appOrigin, ssoRedirectUri } from '../_redirect'

// GET /api/auth/enterprise/callback — identity provider returns here
export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams
  const back = new URL('/login/sso', appOrigin(req.url))
  try {
    const out = await finishSso(
      { code: p.get('code'), state: p.get('state'), error: p.get('error_description') || p.get('error') },
      req.cookies.get(SSO_STATE_COOKIE)?.value,
      ssoRedirectUri(req.url)
    )
    await prisma.auditLog
      .create({ data: { action: 'SSO_LOGIN', entity: 'User', entityId: out.userId, userId: out.userId, metadata: { organizationId: out.organizationId, subject: out.subject } } })
      .catch(() => null)
    back.searchParams.set('ticket', out.ticket)
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Single sign-on failed'
    await prisma.auditLog.create({ data: { action: 'SSO_LOGIN_FAILED', entity: 'TenantSsoConfig', metadata: { message } } }).catch(() => null)
    back.searchParams.set('error', message)
  }
  const res = NextResponse.redirect(back, 302)
  res.cookies.set(SSO_STATE_COOKIE, '', { path: '/api/auth/enterprise', maxAge: 0 })
  return res
}
