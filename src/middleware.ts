import { NextResponse } from 'next/server'
import { withAuth } from 'next-auth/middleware'

const SUPPORT_MODE_COOKIE = 'mpharm_support_ctx'

async function getSupportCookieStatus(
  rawCookie: string | undefined,
  superAdminId: string | undefined
): Promise<{ valid: boolean; mode?: 'READ_ONLY' | 'TROUBLESHOOT' }> {
  if (!rawCookie || !superAdminId) return { valid: false }
  const parts = rawCookie.split('.')
  if (parts.length !== 2) return { valid: false }
  const [data, sig] = parts
  if (!data || !sig) return { valid: false }

  try {
    const secret =
      process.env.NEXTAUTH_SECRET || process.env.AUTH_SECRET || 'metapharsic-support-fallback-secret'
    const enc = new TextEncoder()
    const key = await crypto.subtle.importKey(
      'raw',
      enc.encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    )
    const mac = await crypto.subtle.sign('HMAC', key, enc.encode(data))
    const bytes = new Uint8Array(mac)
    let bin = ''
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i])
    const expectedSig = btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    if (sig !== expectedSig) return { valid: false }

    const padded = data.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((data.length + 3) % 4)
    const payload = JSON.parse(atob(padded)) as {
      active?: boolean
      originalSuperAdminId?: string
      expiresAt?: number
      mode?: 'READ_ONLY' | 'TROUBLESHOOT'
    }
    const valid = Boolean(
      payload?.active &&
        payload.originalSuperAdminId === superAdminId &&
        typeof payload.expiresAt === 'number' &&
        payload.expiresAt > Date.now()
    )
    return { valid, mode: payload.mode || 'READ_ONLY' }
  } catch {
    return { valid: false }
  }
}

export default withAuth(
  async function middleware(req) {
    const { pathname } = req.nextUrl
    const token = req.nextauth.token

    // Strict platform super-admin route protection:
    // 1. Block non-super-admins from accessing /platform and any subroutes
    const isSuperAdmin = Boolean(
      token?.isSuperAdmin || token?.roles?.includes('super_admin')
    )

    if (pathname.startsWith('/platform')) {
      if (!isSuperAdmin) {
        return NextResponse.redirect(new URL('/', req.url))
      }
    }

    // 2. Prevent SuperAdmin from being routed to retail chemist POS pages unless in audited Support View;
    // Otherwise SuperAdmin belongs strictly in the Platform Control Plane
    const supportStatus = isSuperAdmin
      ? await getSupportCookieStatus(
          req.cookies.get(SUPPORT_MODE_COOKIE)?.value,
          token?.id as string | undefined
        )
      : { valid: false }

    if (
      isSuperAdmin &&
      supportStatus.valid &&
      supportStatus.mode === 'READ_ONLY' &&
      ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) &&
      pathname.startsWith('/api/') &&
      !pathname.startsWith('/api/platform/support-mode') &&
      !pathname.startsWith('/api/auth')
    ) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'SUPPORT_READ_ONLY',
            message: 'Blocked: Support View is in Read-Only mode. Switch to Troubleshoot mode to make changes.',
          },
        },
        { status: 403 }
      )
    }

    if (isSuperAdmin && (pathname.startsWith('/pos') || pathname === '/')) {
      if (!supportStatus.valid) {
        return NextResponse.redirect(new URL('/platform', req.url))
      }
    }

    // If accessing /pos route group, verify POS permission
    if (pathname.startsWith('/pos') && !token?.permissions?.includes('sales:create')) {
      return NextResponse.redirect(new URL('/', req.url))
    }

    return NextResponse.next()
  },
  {
    pages: {
      signIn: '/login',
      error: '/login',
    },
    callbacks: {
      authorized({ token }) {
        // Token exists = authenticated
        return !!token
      },
    },
  }
)

export const config = {
  matcher: [
    /*
     * Match all request paths EXCEPT:
     * - /login, /register, /reset-password (auth pages)
     * - /api/auth (NextAuth API)
     * - /api/reports/daily-closing, /api/cron (automated EOD report and cron triggers)
     * - /_next/static, /_next/image, /favicon.ico (static files)
     * - root-level images from /public, e.g. /logo.png (shown on the login page)
     */
    '/((?!login|register|reset-password|pos-camera|api/pos2/strip-camera-bridge|api/auth|api/login-threads|api/territory|api/tax|api/serialization|api/narcotics|api/platform/cloud|api/platform/applications/heartbeat|api/platform/app-gateway|api/reset-password|api/reports/daily-closing|api/cron|_next/static|_next/image|favicon.ico|[^/]+\\.(?:png|jpg|jpeg|svg|webp)$|public).*)',
  ],
}
