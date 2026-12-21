/**
 * Tenant scope for database row-level security (Phase 1, IMPLEMENTATION_BASELINE §15 D11).
 *
 * Every request that resolves a signed-in tenant user binds that user's
 * organization here (see getSession in src/lib/auth/auth-helpers.ts). The Prisma
 * client in src/lib/db/prisma.ts reads it and runs each query with
 * `app.current_org` set, so the policies in prisma/rls/tenant-rls.sql hide and
 * reject other organizations' rows across ALL routes, not only the ones that
 * call setTenantDbContext themselves.
 *
 * No binding (platform super admin outside support mode, seeds, scripts, public
 * routes) means no context: access is unchanged.
 */
import type { AsyncLocalStorage } from 'node:async_hooks'

interface TenantScope {
  organizationId: string | null
  /** Set while an interactive/batch transaction already pinned the context. */
  inTransaction?: boolean
}

type RequestStoreLike = object

const globalForTenant = globalThis as unknown as {
  __tenantScopeStorage?: AsyncLocalStorage<TenantScope>
  __tenantByRequest?: WeakMap<RequestStoreLike, string>
}

type AlsCtor = new <T>() => AsyncLocalStorage<T>

/**
 * Node's AsyncLocalStorage without a static import, so client bundles that
 * reach this file through shared imports still build (they never use it).
 * Next.js exposes it on globalThis; tests and scripts load it from Node.
 */
function loadAls(): AlsCtor | null {
  const fromGlobal = (globalThis as unknown as { AsyncLocalStorage?: AlsCtor }).AsyncLocalStorage
  if (fromGlobal) return fromGlobal
  if (typeof window !== 'undefined') return null
  try {
    // eslint-disable-next-line no-eval, @typescript-eslint/no-unsafe-call
    return (eval('require') as NodeRequire)('async_hooks').AsyncLocalStorage as AlsCtor
  } catch {
    return null
  }
}

const Als = loadAls()
const scopeStorage: AsyncLocalStorage<TenantScope> | null =
  globalForTenant.__tenantScopeStorage ?? (Als ? (globalForTenant.__tenantScopeStorage = new Als<TenantScope>()) : null)
const tenantByRequest = (globalForTenant.__tenantByRequest ??= new WeakMap<RequestStoreLike, string>())

/** Next.js per-request store (cookies/headers use the same one). Null outside a request. */
function currentRequestStore(): RequestStoreLike | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const mod = require('next/dist/client/components/request-async-storage.external') as {
      requestAsyncStorage?: { getStore(): RequestStoreLike | undefined }
    }
    return mod.requestAsyncStorage?.getStore() ?? null
  } catch {
    return null
  }
}

/** Bind the organization of the signed-in user to the current HTTP request. */
export function bindRequestTenant(organizationId: string | null | undefined): void {
  const store = currentRequestStore()
  if (!store) return
  if (organizationId) tenantByRequest.set(store, organizationId)
  else tenantByRequest.delete(store)
}

/** Run `fn` with an explicit tenant (jobs, scripts, tests). */
export function runWithTenant<T>(organizationId: string | null, fn: () => T): T {
  return scopeStorage ? scopeStorage.run({ organizationId }, fn) : fn()
}

/** Organization the current code path is acting for, or null when unscoped. */
export function currentTenantOrgId(): string | null {
  const scoped = scopeStorage?.getStore()
  if (scoped) return scoped.organizationId
  const store = currentRequestStore()
  return store ? tenantByRequest.get(store) ?? null : null
}

export function isInTenantTransaction(): boolean {
  return Boolean(scopeStorage?.getStore()?.inTransaction)
}

/** Run `fn` marked as inside a transaction that already set app.current_org. */
export function runInTenantTransaction<T>(organizationId: string, fn: () => T): T {
  return scopeStorage ? scopeStorage.run({ organizationId, inTransaction: true }, fn) : fn()
}
