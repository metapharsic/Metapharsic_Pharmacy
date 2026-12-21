import { PrismaClient } from '@prisma/client'

import {
  dedicatedClient,
  dedicatedEnvFor,
  isControlPlaneDelegate,
  refreshTenantDbRoutes,
  scheduleMirrorSync,
  watchWrites,
} from './tenant-db-router'
import { currentTenantOrgId, isInTenantTransaction, runInTenantTransaction } from './tenant-scope'

// Prevent multiple instances of Prisma Client in development
const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
}

function createBaseClient() {
  return new PrismaClient({
    log: process.env.NODE_ENV === 'development' ? ['query', 'error', 'warn'] : ['error'],
  })
}

/**
 * Tenant row-level security for every query (Phase 1, IMPLEMENTATION_BASELINE §15 D11).
 * When the request is bound to an organization (src/lib/db/tenant-scope.ts), each
 * query runs in a short transaction that first sets app.current_org, so the
 * policies in prisma/rls/tenant-rls.sql apply to all routes. Interactive and
 * batch transactions set it once at the start instead.
 * Unbound code paths (super admin, seeds, scripts) run exactly as before.
 */
function withTenantRls(base: PrismaClient): PrismaClient {
  const setOrg = (orgId: string) =>
    base.$executeRaw`SELECT set_config('app.current_org', ${orgId}, true)`

  let extended: ReturnType<typeof extend>
  try {
    extended = extend()
  } catch {
    // Browser/jsdom builds of Prisma (unit tests) cannot be extended; nothing to scope there.
    return base
  }

  function extend() {
    return base.$extends({
      query: {
        $allModels: {
          async $allOperations({ args, query }) {
            const orgId = currentTenantOrgId()
            if (!orgId || isInTenantTransaction()) return query(args)
            const [, result] = await base.$transaction([setOrg(orgId), query(args)])
            return result
          },
        },
      },
    })
  }

  type RawTx = { $executeRaw: (q: TemplateStringsArray, ...v: unknown[]) => Promise<number> }
  type TxRunner = (arg: unknown, options?: unknown) => Promise<unknown>

  return new Proxy(extended, {
    get(target, prop, receiver): unknown {
      if (prop !== '$transaction') return Reflect.get(target, prop, receiver)
      const run = (target.$transaction as unknown as TxRunner).bind(target)
      return (arg: unknown, options?: unknown): Promise<unknown> => {
        const orgId = currentTenantOrgId()
        if (!orgId) return run(arg, options)
        if (typeof arg === 'function') {
          const fn = arg as (tx: unknown) => Promise<unknown>
          return runInTenantTransaction(orgId, () =>
            run(async (tx: RawTx) => {
              await tx.$executeRaw`SELECT set_config('app.current_org', ${orgId}, true)`
              return fn(tx)
            }, options)
          )
        }
        return runInTenantTransaction(orgId, async () => {
          const results = (await run([setOrg(orgId), ...(arg as unknown[])], options)) as unknown[]
          return results.slice(1)
        })
      }
    },
  }) as unknown as PrismaClient
}

/**
 * Dedicated tenant databases (Phase 7, src/lib/db/tenant-db-router.ts).
 * For a tenant with databaseMode DEDICATED, business models, raw SQL and
 * transactions go to its own database; control-plane models (users, branches,
 * plans, ...) stay on the shared one. Everyone else is untouched.
 */
function withTenantDbRouting(shared: PrismaClient): PrismaClient {
  void refreshTenantDbRoutes(shared).catch(() => null)
  return new Proxy(shared, {
    get(target, prop, receiver): unknown {
      const orgId = currentTenantOrgId()
      const envName = dedicatedEnvFor(orgId)
      if (!envName || prop === 'then' || prop === '$connect' || prop === '$disconnect' || prop === '$on') {
        return Reflect.get(target, prop, receiver)
      }
      const dedicated = dedicatedClient(envName, (c) => withTenantRls(c))
      if (isControlPlaneDelegate(prop)) {
        const delegate = Reflect.get(target, prop, receiver) as object
        return watchWrites(delegate, () => scheduleMirrorSync(orgId!, target, dedicated))
      }
      const v = Reflect.get(dedicated, prop) as unknown
      return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(dedicated) : v
    },
  })
}

export const prisma = globalForPrisma.prisma ?? withTenantDbRouting(withTenantRls(createBaseClient()))

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma

export default prisma
