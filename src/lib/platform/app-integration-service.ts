/**
 * Phase 6 — more applications on the shared platform (workbook §3, §13–14;
 * docs/SaaS_Design_and_Roadmap.md phase 6).
 *
 * SmartMart AI, ETP and later apps run as their own deployments with their own
 * databases. They reuse the platform for:
 *   - identity   : one-time launch code → POST /api/platform/app-gateway/sso/exchange
 *   - entitlement: GET /api/platform/app-gateway/entitlements (plan, limits, status)
 *   - audit      : POST /api/platform/app-gateway/audit (lands in the shared audit log)
 *   - monitoring : POST /api/platform/applications/heartbeat (with the app's own key)
 * Each app authenticates with its own API key (AppApiKey, only the hash is stored).
 */
import { createHash, randomBytes, timingSafeEqual } from 'crypto'

import prisma from '@/lib/db/prisma'

export const API_KEY_SCOPES = ['heartbeat', 'sso', 'entitlements', 'audit'] as const
export type ApiKeyScope = (typeof API_KEY_SCOPES)[number]
export const LAUNCH_TICKET_TTL_MS = 60 * 1000
export const APP_ROLES = ['ADMIN', 'MANAGER', 'USER', 'VIEWER'] as const
export type AppRole = (typeof APP_ROLES)[number]
const ENTITLED_STATUSES = new Set(['ACTIVE', 'TRIAL'])
const MAX_AUDIT_EVENTS = 100

export function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

function safeEqualHex(a: string, b: string): boolean {
  const x = Buffer.from(a, 'hex')
  const y = Buffer.from(b, 'hex')
  return x.length === y.length && timingSafeEqual(x, y)
}

async function appByCode(code: string) {
  const app = await prisma.application.findUnique({ where: { code: code.trim().toUpperCase() } })
  if (!app) throw new Error('Unknown application')
  return app
}

// ─── API keys ─────────────────────────────────────────────────────────────────

/** Create a key for one app. The raw key is returned once and never stored. */
export async function createApiKey(appCode: string, name: string, createdById: string | null, scopes?: string[]) {
  const app = await appByCode(appCode)
  const cleanScopes = (scopes?.length ? scopes : [...API_KEY_SCOPES]).filter((s): s is ApiKeyScope =>
    (API_KEY_SCOPES as readonly string[]).includes(s)
  )
  if (!cleanScopes.length) throw new Error('Invalid scopes')
  const raw = `mpk_${app.code.toLowerCase()}_${randomBytes(24).toString('base64url')}`
  const row = await prisma.appApiKey.create({
    data: {
      applicationId: app.id,
      name: name.trim().slice(0, 80) || 'default',
      keyPrefix: raw.slice(0, 12 + app.code.length),
      keyHash: sha256(raw),
      scopes: cleanScopes,
      createdById,
    },
  })
  return { id: row.id, key: raw, keyPrefix: row.keyPrefix, scopes: row.scopes, applicationCode: app.code }
}

export async function listApiKeys(appCode?: string) {
  const rows = await prisma.appApiKey.findMany({
    where: appCode ? { application: { code: appCode.toUpperCase() } } : {},
    include: { application: { select: { code: true, name: true } } },
    orderBy: { createdAt: 'desc' },
  })
  return rows.map((r) => ({
    id: r.id,
    applicationCode: r.application.code,
    applicationName: r.application.name,
    name: r.name,
    keyPrefix: r.keyPrefix,
    scopes: r.scopes,
    isActive: r.isActive,
    lastUsedAt: r.lastUsedAt,
    revokedAt: r.revokedAt,
    createdAt: r.createdAt,
  }))
}

export async function revokeApiKey(id: string) {
  return prisma.appApiKey.update({ where: { id }, data: { isActive: false, revokedAt: new Date() } })
}

/** Resolve a raw key (header x-app-key) to its application, or null. */
export async function authenticateAppKey(raw: string | null | undefined, scope: ApiKeyScope) {
  if (!raw || !raw.startsWith('mpk_') || raw.length > 200) return null
  const hash = sha256(raw)
  const row = await prisma.appApiKey.findUnique({ where: { keyHash: hash }, include: { application: true } })
  if (!row || !safeEqualHex(row.keyHash, hash)) return null
  if (!row.isActive || row.revokedAt || !row.application.isActive) return null
  if (!row.scopes.includes(scope)) return null
  if (!row.lastUsedAt || Date.now() - row.lastUsedAt.getTime() > 60_000) {
    await prisma.appApiKey.update({ where: { id: row.id }, data: { lastUsedAt: new Date() } }).catch(() => null)
  }
  return { keyId: row.id, applicationId: row.applicationId, applicationCode: row.application.code }
}

// ─── Entitlements (which tenant may use which app, on which plan) ────────────

export interface Entitlement {
  entitled: boolean
  reason: string | null
  status: string | null
  plan: { code: string; name: string; userLimit: number | null; branchLimit: number | null; features: unknown } | null
  limits: unknown
  endsAt: Date | null
}

export function evaluateEntitlement(
  ta: { status: string; endsAt: Date | null } | null,
  org: { status: string } | null,
  app: { isActive: boolean },
  now = new Date()
): { entitled: boolean; reason: string | null } {
  if (!app.isActive) return { entitled: false, reason: 'APP_INACTIVE' }
  if (!org) return { entitled: false, reason: 'UNKNOWN_TENANT' }
  if (org.status === 'SUSPENDED' || org.status === 'CLOSED') return { entitled: false, reason: 'TENANT_SUSPENDED' }
  if (!ta) return { entitled: false, reason: 'NOT_SUBSCRIBED' }
  if (!ENTITLED_STATUSES.has(ta.status)) return { entitled: false, reason: `SUBSCRIPTION_${ta.status}` }
  if (ta.endsAt && ta.endsAt <= now) return { entitled: false, reason: 'SUBSCRIPTION_EXPIRED' }
  return { entitled: true, reason: null }
}

export async function getEntitlement(organizationId: string, applicationId: string): Promise<Entitlement> {
  const [org, app, ta] = await Promise.all([
    prisma.organization.findUnique({ where: { id: organizationId }, select: { status: true } }),
    prisma.application.findUnique({ where: { id: applicationId }, select: { isActive: true } }),
    prisma.tenantApplication.findUnique({
      where: { organizationId_applicationId: { organizationId, applicationId } },
      include: { plan: true },
    }),
  ])
  const verdict = evaluateEntitlement(ta, org, app ?? { isActive: false })
  return {
    ...verdict,
    status: ta?.status ?? null,
    plan: ta?.plan
      ? {
          code: ta.plan.code,
          name: ta.plan.name,
          userLimit: ta.plan.userLimit,
          branchLimit: ta.plan.branchLimit,
          features: ta.plan.features,
        }
      : null,
    limits: ta?.limits ?? null,
    endsAt: ta?.endsAt ?? null,
  }
}

/** Owner console: give a tenant an app (or change plan/status). */
export async function setTenantApplication(input: {
  organizationId: string
  applicationCode: string
  planId?: string | null
  status?: string
  endsAt?: Date | null
}) {
  const app = await appByCode(input.applicationCode)
  const status = (input.status ?? 'ACTIVE').toUpperCase()
  if (!['TRIAL', 'ACTIVE', 'SUSPENDED', 'EXPIRED', 'CLOSED'].includes(status)) throw new Error('Invalid status')
  if (input.planId) {
    const plan = await prisma.plan.findUnique({ where: { id: input.planId } })
    if (!plan || plan.applicationId !== app.id) throw new Error('Invalid plan for this application')
  }
  const org = await prisma.organization.findUnique({ where: { id: input.organizationId }, select: { id: true } })
  if (!org) throw new Error('Invalid organization')
  const data = {
    status,
    planId: input.planId === undefined ? undefined : input.planId,
    endsAt: input.endsAt === undefined ? undefined : input.endsAt,
  }
  return prisma.tenantApplication.upsert({
    where: { organizationId_applicationId: { organizationId: org.id, applicationId: app.id } },
    create: { organizationId: org.id, applicationId: app.id, ...data, planId: input.planId ?? null, endsAt: input.endsAt ?? null },
    update: data,
  })
}

// ─── Per-user role inside an app ─────────────────────────────────────────────

interface LaunchUser {
  id: string
  organizationId?: string | null
  roles?: string[]
  isSuperAdmin?: boolean
}

/** owner of the tenant = ADMIN in every app it subscribes to; others need a UserApplicationAccess row. */
export async function resolveAppRole(user: LaunchUser, applicationId: string): Promise<AppRole | null> {
  const row = await prisma.userApplicationAccess.findUnique({
    where: { userId_applicationId: { userId: user.id, applicationId } },
  })
  if (row) return row.isActive ? ((APP_ROLES as readonly string[]).includes(row.role) ? (row.role as AppRole) : 'USER') : null
  if (user.roles?.includes('owner')) return 'ADMIN'
  return null
}

export async function setUserAppAccess(input: {
  userId: string
  applicationCode: string
  role: string
  isActive?: boolean
  actingOrgId: string | null // null = platform super admin
}) {
  const app = await appByCode(input.applicationCode)
  const role = input.role.toUpperCase()
  if (!(APP_ROLES as readonly string[]).includes(role)) throw new Error('Invalid role')
  const user = await prisma.user.findUnique({ where: { id: input.userId }, select: { id: true, organizationId: true } })
  if (!user) throw new Error('Invalid user')
  if (input.actingOrgId && user.organizationId !== input.actingOrgId) throw new Error('Forbidden: user belongs to another tenant')
  return prisma.userApplicationAccess.upsert({
    where: { userId_applicationId: { userId: user.id, applicationId: app.id } },
    create: { userId: user.id, applicationId: app.id, organizationId: user.organizationId, role, isActive: input.isActive ?? true },
    update: { role, isActive: input.isActive ?? true },
  })
}

// ─── Single sign-on into other apps (launch code) ───────────────────────────

/** Apps this user can open from the platform, with the reason when one is locked. */
export async function listLaunchableApps(user: LaunchUser) {
  const apps = await prisma.application.findMany({ where: { isActive: true }, orderBy: { code: 'asc' } })
  const out = []
  for (const app of apps) {
    let reason: string | null = null
    if (!user.organizationId) reason = 'NO_TENANT'
    else {
      const ent = await getEntitlement(user.organizationId, app.id)
      if (!ent.entitled) reason = ent.reason
      else if (!(await resolveAppRole(user, app.id))) reason = 'NO_APP_ROLE'
    }
    if (!reason && !app.baseUrl) reason = 'NOT_DEPLOYED'
    out.push({ code: app.code, name: app.name, baseUrl: app.baseUrl, status: app.status, canOpen: !reason, reason })
  }
  return out
}

/** Make a single-use 60 s code and the URL that carries it to the app. */
export async function createLaunchTicket(user: LaunchUser, appCode: string) {
  const app = await appByCode(appCode)
  if (!user.organizationId) throw new Error('Forbidden: platform admins open apps through support mode')
  const ent = await getEntitlement(user.organizationId, app.id)
  if (!ent.entitled) throw new Error(`Forbidden: ${ent.reason}`)
  const role = await resolveAppRole(user, app.id)
  if (!role) throw new Error('Forbidden: NO_APP_ROLE')
  if (!app.baseUrl) throw new Error('Invalid: application has no address yet')
  const code = randomBytes(32).toString('base64url')
  await prisma.appLaunchTicket.create({
    data: {
      applicationId: app.id,
      userId: user.id,
      organizationId: user.organizationId,
      codeHash: sha256(code),
      expiresAt: new Date(Date.now() + LAUNCH_TICKET_TTL_MS),
    },
  })
  const url = new URL('/sso/platform-callback', app.baseUrl)
  url.searchParams.set('code', code)
  return { url: url.toString(), applicationId: app.id, expiresInSeconds: LAUNCH_TICKET_TTL_MS / 1000 }
}

/** Called by the app's server with its key. Single use; returns who the user is in that app. */
export async function exchangeLaunchTicket(applicationId: string, code: string) {
  if (!code || code.length > 100) return null
  const hash = sha256(code)
  const now = new Date()
  const claimed = await prisma.appLaunchTicket.updateMany({
    where: { codeHash: hash, applicationId, usedAt: null, expiresAt: { gt: now } },
    data: { usedAt: now },
  })
  if (claimed.count !== 1) return null
  const ticket = await prisma.appLaunchTicket.findUnique({ where: { codeHash: hash } })
  if (!ticket) return null
  const user = await prisma.user.findUnique({
    where: { id: ticket.userId },
    include: { userRoles: { include: { role: true } }, organization: true },
  })
  if (!user || !user.isActive || !ticket.organizationId || user.organizationId !== ticket.organizationId) return null
  const roles = user.userRoles.map((ur) => ur.role.name)
  // Re-check at exchange time: access may have been removed during the 60 s.
  const ent = await getEntitlement(ticket.organizationId, applicationId)
  const appRole = await resolveAppRole({ id: user.id, organizationId: user.organizationId, roles }, applicationId)
  if (!ent.entitled || !appRole) return null
  const legalEntities = await prisma.legalEntity.findMany({
    where: { organizationId: ticket.organizationId, isActive: true },
    select: { id: true, countryCode: true, currency: true, legalName: true },
  })
  return {
    user: { id: user.id, email: user.email, name: user.name, appRole },
    tenant: {
      id: ticket.organizationId,
      name: user.organization?.name ?? null,
      status: user.organization?.status ?? null,
      legalEntities,
    },
    entitlement: { status: ent.status, plan: ent.plan, limits: ent.limits, endsAt: ent.endsAt },
    issuedAt: now.toISOString(),
  }
}

// ─── Audit ingest ────────────────────────────────────────────────────────────

export interface AppAuditEvent {
  action: string
  entity: string
  entityId?: string
  userId?: string
  organizationId?: string
  data?: unknown
  at?: string
}

export async function ingestAppAudit(app: { applicationId: string; applicationCode: string }, events: AppAuditEvent[]) {
  if (!Array.isArray(events) || events.length === 0) throw new Error('Invalid: no events')
  if (events.length > MAX_AUDIT_EVENTS) throw new Error(`Invalid: at most ${MAX_AUDIT_EVENTS} events per call`)
  const userIds = [...new Set(events.map((e) => e.userId).filter((v): v is string => typeof v === 'string'))]
  const known = new Set(
    (await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true } })).map((u) => u.id)
  )
  const rows = events.map((e) => {
    if (typeof e.action !== 'string' || typeof e.entity !== 'string' || !e.action || !e.entity) {
      throw new Error('Invalid event: action and entity are required')
    }
    const at = e.at ? new Date(e.at) : null
    return {
      action: e.action.slice(0, 80),
      entity: `${app.applicationCode}:${e.entity.slice(0, 60)}`,
      entityId: typeof e.entityId === 'string' ? e.entityId.slice(0, 120) : null,
      userId: e.userId && known.has(e.userId) ? e.userId : null,
      newData: e.data === undefined ? undefined : (JSON.parse(JSON.stringify(e.data)) as object),
      metadata: {
        applicationCode: app.applicationCode,
        organizationId: e.organizationId ?? null,
        externalUserId: e.userId && !known.has(e.userId) ? e.userId : undefined,
        occurredAt: at && !Number.isNaN(at.getTime()) ? at.toISOString() : undefined,
      },
    }
  })
  const res = await prisma.auditLog.createMany({ data: rows })
  return res.count
}

// ─── App address ─────────────────────────────────────────────────────────────

/** https only, except http://localhost for local testing. */
export function validateAppUrl(raw: string | null | undefined): string | null {
  if (!raw) return null
  let u: URL
  try {
    u = new URL(raw.trim())
  } catch {
    throw new Error('Invalid URL')
  }
  const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1'
  if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) throw new Error('Invalid URL: must be https')
  if (u.username || u.password) throw new Error('Invalid URL: no user info')
  return u.toString().replace(/\/$/, '')
}

export async function setApplicationAddress(code: string, baseUrl: string | null, healthUrl: string | null) {
  const app = await appByCode(code)
  return prisma.application.update({
    where: { id: app.id },
    data: { baseUrl: validateAppUrl(baseUrl), healthUrl: validateAppUrl(healthUrl) },
  })
}
