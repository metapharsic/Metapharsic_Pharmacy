/**
 * Phase 7 — dedicated database per tenant (workbook §19; D20 dataRegion slot).
 *
 * Organization.databaseMode = 'DEDICATED' sends that tenant's BUSINESS data
 * (products, stock, sales, purchases, accounts, ...) to its own PostgreSQL
 * database, read from the environment variable named in databaseUrlEnv.
 * Identity, organisation structure, plans, tax rules and platform records stay
 * in the shared database (CONTROL_PLANE_MODELS) and are mirrored one way
 * (shared → dedicated) so foreign keys in the dedicated DB resolve.
 *
 * Fails closed: a DEDICATED tenant whose URL variable is missing gets an error,
 * never the old copy in the shared database.
 */
import { PrismaClient } from '@prisma/client'

import { CONTROL_PLANE_MODELS, MIRROR_MODELS, copyTenantRows, delegateName } from './tenant-db-copy'

const CONTROL = new Set<string>(CONTROL_PLANE_MODELS.map(delegateName))
const WRITE_OPS = new Set(['create', 'createMany', 'createManyAndReturn', 'update', 'updateMany', 'upsert', 'delete', 'deleteMany'])
const ROUTES_TTL_MS = 30_000

interface RouterState {
  routes: Map<string, string> // orgId → env var name
  loadedAt: number
  loading: Promise<void> | null
  clients: Map<string, PrismaClient> // env var name → client
  mirrorTimers: Map<string, ReturnType<typeof setTimeout>>
}

const g = globalThis as unknown as { __tenantDbRouter?: RouterState }
const state: RouterState = (g.__tenantDbRouter ??= {
  routes: new Map(),
  loadedAt: 0,
  loading: null,
  clients: new Map(),
  mirrorTimers: new Map(),
})

export class TenantDatabaseUnavailable extends Error {
  constructor(envName: string) {
    super(`Tenant database not configured: set ${envName} on this server`)
  }
}

/** Load which tenants are DEDICATED (cached 30 s). Call before tenant work (getSession does). */
export async function refreshTenantDbRoutes(shared: PrismaClient, force = false): Promise<void> {
  if (!force && Date.now() - state.loadedAt < ROUTES_TTL_MS) return
  if (state.loading) return state.loading
  state.loading = (async () => {
    try {
      if (typeof shared?.$queryRawUnsafe !== 'function') throw new Error('no raw access')
      const rows = await shared.$queryRawUnsafe<{ id: string; env: string | null }[]>(
        `SELECT id, "databaseUrlEnv" AS env FROM "organizations" WHERE "databaseMode" = 'DEDICATED'`
      )
      state.routes = new Map(rows.filter((r) => r.env).map((r) => [r.id, r.env as string]))
      state.loadedAt = Date.now()
    } catch {
      // Column missing (schema not synced yet) → everything stays shared.
      state.routes = new Map()
      state.loadedAt = Date.now()
    } finally {
      state.loading = null
    }
  })()
  return state.loading
}

export function dedicatedEnvFor(orgId: string | null): string | null {
  return orgId ? state.routes.get(orgId) ?? null : null
}

/** For tests: set routes directly. */
export function setTenantDbRoutesForTest(routes: Record<string, string>): void {
  state.routes = new Map(Object.entries(routes))
  state.loadedAt = Date.now()
}

export function dedicatedClient(envName: string, wrap: (c: PrismaClient) => PrismaClient): PrismaClient {
  const existing = state.clients.get(envName)
  if (existing) return existing
  const url = process.env[envName]
  if (!url) throw new TenantDatabaseUnavailable(envName)
  const client = wrap(new PrismaClient({ datasourceUrl: url, log: ['error'] }))
  state.clients.set(envName, client)
  return client
}

export function isControlPlaneDelegate(prop: string | symbol): boolean {
  return typeof prop === 'string' && CONTROL.has(prop)
}

/** After the shared control plane changes for a dedicated tenant, refresh its mirror (debounced 2 s). */
export function scheduleMirrorSync(orgId: string, shared: PrismaClient, dedicated: PrismaClient): void {
  const prev = state.mirrorTimers.get(orgId)
  if (prev) clearTimeout(prev)
  const t = setTimeout(() => {
    state.mirrorTimers.delete(orgId)
    void syncControlPlaneMirror(shared, dedicated, orgId).catch((err) =>
      console.error('[tenant-db] mirror sync failed', orgId, err instanceof Error ? err.message : err)
    )
  }, 2000)
  ;(t as { unref?: () => void }).unref?.()
  state.mirrorTimers.set(orgId, t)
}

/** Copy (upsert) the tenant's identity/structure rows from the shared DB into its dedicated DB. */
export async function syncControlPlaneMirror(shared: PrismaClient, dedicated: PrismaClient, orgId: string) {
  return copyTenantRows(shared, dedicated, orgId, { models: MIRROR_MODELS, mode: 'upsert' })
}

/** Wrap a control-plane delegate so writes trigger a mirror refresh. */
export function watchWrites<T extends object>(delegate: T, onWrite: () => void): T {
  return new Proxy(delegate, {
    get(target, prop, receiver) {
      const v = Reflect.get(target, prop, receiver) as unknown
      if (typeof prop !== 'string' || !WRITE_OPS.has(prop) || typeof v !== 'function') return v
      return (...args: unknown[]) => {
        const out = (v as (...a: unknown[]) => unknown).apply(target, args)
        // Prisma returns a lazy thenable; chain so the sync runs after the write commits.
        if (out && typeof (out as Promise<unknown>).then === 'function') {
          return (out as Promise<unknown>).then((r) => {
            onWrite()
            return r
          })
        }
        onWrite()
        return out
      }
    },
  })
}

/** Close every dedicated-tenant connection (shutdown, tests). */
export async function disconnectTenantDbClients(): Promise<void> {
  const clients = [...state.clients.values()]
  state.clients.clear()
  await Promise.all(clients.map((c) => c.$disconnect().catch(() => null)))
}
