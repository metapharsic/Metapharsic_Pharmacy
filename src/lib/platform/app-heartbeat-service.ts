/**
 * Application registry health and live users (Phase 1, workbook §1 "Reliability",
 * owner console requirement: health and logged-in users per application).
 *
 * - This Pharmacy app beats for itself while it serves signed-in users
 *   (noteUserActivity, called from getSession) and when the registry is read.
 * - Other apps (SmartMart AI, ETP) POST /api/platform/applications/heartbeat
 *   with the shared PLATFORM_HEARTBEAT_KEY.
 * - An app with no beat for HEARTBEAT_STALE_MS shows as OFFLINE.
 */
import prisma from '@/lib/db/prisma'

export const PHARMACY_APP_CODE = 'PHARMACY'
export const ACTIVE_USER_WINDOW_MS = 15 * 60 * 1000
export const HEARTBEAT_STALE_MS = 3 * 60 * 1000
const USER_TOUCH_INTERVAL_MS = 60 * 1000
const SELF_BEAT_INTERVAL_MS = 60 * 1000

export const APP_STATUSES = ['HEALTHY', 'DEGRADED', 'MAJOR_INCIDENT', 'OFFLINE', 'MAINTENANCE', 'NOT_DEPLOYED'] as const
export type AppStatus = (typeof APP_STATUSES)[number]

const globalForBeat = globalThis as unknown as {
  __userSeenAt?: Map<string, number>
  __selfBeatAt?: number
}
const userSeenAt = (globalForBeat.__userSeenAt ??= new Map<string, number>())

function appVersion(): string | null {
  return process.env.APP_VERSION || process.env.npm_package_version || null
}

/** Record that a user is active. Throttled to one write per user per minute. Never throws. */
export async function noteUserActivity(userId: string): Promise<void> {
  const now = Date.now()
  const last = userSeenAt.get(userId) ?? 0
  if (now - last < USER_TOUCH_INTERVAL_MS) return
  userSeenAt.set(userId, now)
  if (userSeenAt.size > 50_000) userSeenAt.clear()
  try {
    await prisma.user.updateMany({ where: { id: userId }, data: { lastSeenAt: new Date(now) } })
    await recordSelfHeartbeat()
  } catch {
    // Activity tracking must never break a request
  }
}

/** Heartbeat of this Pharmacy app. Throttled to once a minute per process unless forced. */
export async function recordSelfHeartbeat(force = false): Promise<void> {
  const now = Date.now()
  if (!force && now - (globalForBeat.__selfBeatAt ?? 0) < SELF_BEAT_INTERVAL_MS) return
  globalForBeat.__selfBeatAt = now
  const started = Date.now()
  const activeUsers = await prisma.user.count({
    where: { isActive: true, lastSeenAt: { gte: new Date(now - ACTIVE_USER_WINDOW_MS) } },
  })
  const dbLatencyMs = Date.now() - started
  const current = await prisma.application.findUnique({
    where: { code: PHARMACY_APP_CODE },
    select: { status: true, maintenanceUntil: true },
  })
  const inMaintenance = maintenanceActive(current?.status ?? '', current?.maintenanceUntil ?? null, now)
  await prisma.application.updateMany({
    where: { code: PHARMACY_APP_CODE },
    data: {
      status: inMaintenance ? 'MAINTENANCE' : deriveStatus({ latencyMs: dbLatencyMs }),
      lastHeartbeatAt: new Date(now),
      activeUsers,
      latencyMs: dbLatencyMs,
      version: appVersion() ?? undefined,
      ...(inMaintenance ? {} : { maintenanceUntil: null, maintenanceNote: null }),
    },
  })
}

/** Thresholds (workbook §11.1): error rate ≥ 25 % = major incident; ≥ 5 % or latency > 2 s = degraded. */
export const DEGRADED_ERROR_RATE = 5
export const MAJOR_ERROR_RATE = 25
export const DEGRADED_LATENCY_MS = 2000

export function deriveStatus(m: { reported?: string; latencyMs?: number | null; errorRatePct?: number | null }): AppStatus {
  const reported = (m.reported ?? 'HEALTHY').toUpperCase() as AppStatus
  if (reported === 'MAJOR_INCIDENT' || reported === 'OFFLINE' || reported === 'MAINTENANCE' || reported === 'NOT_DEPLOYED') return reported
  const err = m.errorRatePct ?? 0
  if (err >= MAJOR_ERROR_RATE) return 'MAJOR_INCIDENT'
  if (err >= DEGRADED_ERROR_RATE || (m.latencyMs ?? 0) > DEGRADED_LATENCY_MS || reported === 'DEGRADED') return 'DEGRADED'
  return 'HEALTHY'
}

/** Planned maintenance is active while the status is MAINTENANCE and the window has not ended. */
export function maintenanceActive(status: string, until: Date | null, now = Date.now()): boolean {
  return status === 'MAINTENANCE' && (!until || until.getTime() > now)
}

export interface HeartbeatInput {
  code: string
  status?: string
  activeUsers?: number
  version?: string | null
  latencyMs?: number
  errorRatePct?: number
  requestsPerMin?: number
  failedJobs?: number
}

const intOrNull = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : null)

/** Heartbeat sent by another registered application. */
export async function recordExternalHeartbeat(input: HeartbeatInput): Promise<boolean> {
  const status = (input.status ?? 'HEALTHY').toUpperCase()
  if (!(APP_STATUSES as readonly string[]).includes(status)) throw new Error('Invalid status')
  const activeUsers = Math.max(0, Math.floor(Number(input.activeUsers ?? 0)) || 0)
  const code = input.code.toUpperCase()
  const app = await prisma.application.findFirst({ where: { code, isActive: true }, select: { id: true, status: true, maintenanceUntil: true } })
  if (!app) return false
  const errorRatePct =
    typeof input.errorRatePct === 'number' && Number.isFinite(input.errorRatePct) ? Math.min(100, Math.max(0, input.errorRatePct)) : null
  const latencyMs = intOrNull(input.latencyMs)
  const inMaintenance = maintenanceActive(app.status, app.maintenanceUntil)
  await prisma.application.update({
    where: { id: app.id },
    data: {
      status: inMaintenance ? 'MAINTENANCE' : deriveStatus({ reported: status, latencyMs, errorRatePct }),
      activeUsers,
      lastHeartbeatAt: new Date(),
      latencyMs,
      errorRatePct,
      requestsPerMin: intOrNull(input.requestsPerMin),
      failedJobs: intOrNull(input.failedJobs),
      ...(input.version ? { version: String(input.version).slice(0, 40) } : {}),
    },
  })
  return true
}

export interface ApplicationRegistryRow {
  id: string
  code: string
  name: string
  description: string | null
  status: string
  version: string | null
  lastHeartbeatAt: string | null
  activeUsers: number
  tenants: number
  activeTenants: number
  plans: number
  latencyMs: number | null
  errorRatePct: number | null
  requestsPerMin: number | null
  failedJobs: number | null
  maintenanceNote: string | null
  maintenanceUntil: string | null
}

/** Effective status: a deployed app that stopped beating is OFFLINE. */
export function effectiveStatus(
  status: string,
  lastHeartbeatAt: Date | null,
  now = Date.now(),
  maintenanceUntil: Date | null = null
): string {
  if (status === 'NOT_DEPLOYED') return status
  if (status === 'MAINTENANCE' && maintenanceActive(status, maintenanceUntil, now)) return status
  if (!lastHeartbeatAt || now - lastHeartbeatAt.getTime() > HEARTBEAT_STALE_MS) return 'OFFLINE'
  return status
}

export async function getApplicationRegistry(): Promise<ApplicationRegistryRow[]> {
  try {
    await recordSelfHeartbeat(true)
  } catch {
    // Registry still renders if the self beat fails
  }
  const apps = await prisma.application.findMany({
    orderBy: { createdAt: 'asc' },
    include: {
      _count: { select: { plans: true, tenantApplications: true } },
      tenantApplications: { where: { status: 'ACTIVE' }, select: { id: true } },
    },
  })
  const now = Date.now()
  return apps.map((a) => {
    const status = effectiveStatus(a.status, a.lastHeartbeatAt, now, a.maintenanceUntil)
    return {
      id: a.id,
      code: a.code,
      name: a.name,
      description: a.description,
      status,
      version: a.version,
      lastHeartbeatAt: a.lastHeartbeatAt?.toISOString() ?? null,
      activeUsers: status === 'OFFLINE' || status === 'NOT_DEPLOYED' ? 0 : a.activeUsers,
      tenants: a._count.tenantApplications,
      activeTenants: a.tenantApplications.length,
      plans: a._count.plans,
      latencyMs: a.latencyMs,
      errorRatePct: a.errorRatePct === null ? null : Number(a.errorRatePct),
      requestsPerMin: a.requestsPerMin,
      failedJobs: a.failedJobs,
      maintenanceNote: a.maintenanceNote,
      maintenanceUntil: a.maintenanceUntil?.toISOString() ?? null,
    }
  })
}

/** Owner puts an app into planned maintenance for `minutes` (or ends it with minutes = 0). */
export async function setMaintenance(code: string, minutes: number, note: string | null) {
  const app = await prisma.application.findUnique({ where: { code: code.toUpperCase() } })
  if (!app) throw new Error('Unknown application')
  if (minutes > 0) {
    if (minutes > 7 * 24 * 60) throw new Error('Invalid maintenance window (max 7 days)')
    return prisma.application.update({
      where: { id: app.id },
      data: { status: 'MAINTENANCE', maintenanceUntil: new Date(Date.now() + minutes * 60_000), maintenanceNote: note?.slice(0, 300) || null },
    })
  }
  return prisma.application.update({
    where: { id: app.id },
    data: { status: app.lastHeartbeatAt ? 'HEALTHY' : 'NOT_DEPLOYED', maintenanceUntil: null, maintenanceNote: null },
  })
}

/**
 * Active users of this Pharmacy app (authenticated, request in the last ACTIVE_USER_WINDOW_MS)
 * by tenant and by country (workbook §11.2). Country = the tenant's legal-entity countries.
 */
export async function getPharmacyActiveUsers() {
  const since = new Date(Date.now() - ACTIVE_USER_WINDOW_MS)
  const rows = await prisma.user.groupBy({
    by: ['organizationId'],
    where: { isActive: true, lastSeenAt: { gte: since } },
    _count: { _all: true },
  })
  const orgIds = rows.map((r) => r.organizationId).filter((x): x is string => Boolean(x))
  const orgs = await prisma.organization.findMany({
    where: { id: { in: orgIds } },
    select: { id: true, name: true, country: true, legalEntities: { select: { countryCode: true } } },
  })
  const byOrg = new Map(orgs.map((o) => [o.id, o]))
  const byCountry = new Map<string, number>()
  const byTenant = rows.map((r) => {
    const o = r.organizationId ? byOrg.get(r.organizationId) : undefined
    const countries = o ? [...new Set(o.legalEntities.map((l) => l.countryCode))] : []
    const key = r.organizationId ? (countries.length ? countries.join('+') : 'UNSET') : 'PLATFORM'
    byCountry.set(key, (byCountry.get(key) ?? 0) + r._count._all)
    return { organizationId: r.organizationId, name: o?.name ?? 'Platform staff', countries, activeUsers: r._count._all }
  })
  byTenant.sort((a, b) => b.activeUsers - a.activeUsers)
  return {
    windowMinutes: ACTIVE_USER_WINDOW_MS / 60_000,
    measuredAt: new Date().toISOString(),
    byTenant,
    byCountry: [...byCountry.entries()].map(([country, activeUsers]) => ({ country, activeUsers })).sort((a, b) => b.activeUsers - a.activeUsers),
  }
}
