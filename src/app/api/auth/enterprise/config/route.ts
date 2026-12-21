import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'

import { requireAuth } from '@/lib/auth/auth-helpers'
import { discover, getSsoConfig, normaliseIssuer, saveSsoConfig } from '@/lib/auth/enterprise-sso-service'
import prisma from '@/lib/db/prisma'

import { ssoRedirectUri } from '../_redirect'

function fail(err: unknown) {
  const message = err instanceof Error ? err.message : 'Unknown error'
  const status = message === 'Unauthorized' ? 401 : message.startsWith('Forbidden') ? 403 : message.startsWith('Invalid') || message.startsWith('SSO') ? 400 : 500
  return NextResponse.json({ success: false, error: { code: 'ERROR', message } }, { status })
}

/** Tenant owner, or platform admin with ?organizationId=. */
async function scope(req: NextRequest) {
  const user = await requireAuth()
  if (user.isSuperAdmin) {
    const orgId = req.nextUrl.searchParams.get('organizationId')
    if (!orgId) throw new Error('Invalid: organizationId is required')
    return { user, orgId }
  }
  if (!user.organizationId || !user.roles?.includes('owner')) throw new Error('Forbidden: only the tenant owner sets up SSO')
  return { user, orgId: user.organizationId }
}

// GET /api/auth/enterprise/config — current SSO setup (secret never returned)
export async function GET(req: NextRequest) {
  try {
    const { orgId } = await scope(req)
    const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { code: true, slug: true, id: true } })
    return NextResponse.json({
      success: true,
      data: { config: await getSsoConfig(orgId), redirectUri: ssoRedirectUri(req.url), companyCode: org?.code || org?.slug || org?.id },
    })
  } catch (err) {
    return fail(err)
  }
}

// POST /api/auth/enterprise/config — { issuer, clientId, clientSecret?, allowedDomains[], enforceSso, isActive } | { action: 'test', issuer }
export async function POST(req: NextRequest) {
  try {
    const { user, orgId } = await scope(req)
    const b = (await req.json()) as Record<string, unknown>
    if (b.action === 'test') {
      const d = await discover(normaliseIssuer(String(b.issuer ?? '')))
      return NextResponse.json({ success: true, data: { ok: true, authorization_endpoint: d.authorization_endpoint } })
    }
    const saved = await saveSsoConfig(orgId, {
      issuer: String(b.issuer ?? ''),
      clientId: String(b.clientId ?? ''),
      clientSecret: typeof b.clientSecret === 'string' ? b.clientSecret : undefined,
      allowedDomains: Array.isArray(b.allowedDomains) ? b.allowedDomains.map(String) : String(b.allowedDomains ?? '').split(/[\s,]+/),
      enforceSso: Boolean(b.enforceSso),
      isActive: b.isActive === undefined ? true : Boolean(b.isActive),
    })
    await prisma.auditLog
      .create({
        data: {
          action: 'SSO_CONFIG_SAVED',
          entity: 'TenantSsoConfig',
          entityId: saved?.id,
          userId: user.id,
          newData: { organizationId: orgId, issuer: saved?.issuer, enforceSso: saved?.enforceSso, isActive: saved?.isActive, domains: saved?.allowedDomains },
        },
      })
      .catch(() => null)
    return NextResponse.json({ success: true, data: saved })
  } catch (err) {
    return fail(err)
  }
}
