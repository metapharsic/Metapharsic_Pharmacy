import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'

import { SSO_STATE_COOKIE, startSso } from '@/lib/auth/enterprise-sso-service'

import { appOrigin, ssoRedirectUri } from '../_redirect'

// GET /api/auth/enterprise/start?org=<company code> → company identity provider
export async function GET(req: NextRequest) {
  const org = req.nextUrl.searchParams.get('org') ?? ''
  try {
    const { url, cookie } = await startSso(org, ssoRedirectUri(req.url))
    const res = NextResponse.redirect(url, 302)
    res.cookies.set(SSO_STATE_COOKIE, cookie, {
      httpOnly: true,
      sameSite: 'lax',
      secure: appOrigin(req.url).startsWith('https://'),
      path: '/api/auth/enterprise',
      maxAge: 600,
    })
    return res
  } catch (err) {
    const back = new URL('/login/sso', appOrigin(req.url))
    back.searchParams.set('error', err instanceof Error ? err.message : 'Single sign-on failed')
    return NextResponse.redirect(back, 302)
  }
}
