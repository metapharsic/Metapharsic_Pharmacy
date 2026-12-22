/**
 * Phase 7 — copy one tenant's rows between two databases with the same schema
 * (shared platform DB ⇄ the tenant's dedicated DB). Used by
 * scripts/tenant-db-move.ts and by the control-plane mirror sync.
 *
 * Which rows belong to a tenant is worked out from the Prisma schema:
 *   - Organization: id = tenant
 *   - models with organizationId: that tenant, plus NULL (shared reference rows)
 *   - models with a foreign key to a tenant model: rows whose parent was copied
 *   - everything else (HSN codes, tax rates, ...): all rows (global reference data)
 * Rows move as JSON (row_to_json → json_populate_recordset), so every column
 * type round-trips exactly. Tables are written parents first.
 */
import { Prisma, type PrismaClient } from '@prisma/client'

type Field = Prisma.DMMF.Field
type Model = Prisma.DMMF.Model

export type TableScope = 'TENANT_ROOT' | 'ORG_COLUMN' | 'CHILD' | 'GLOBAL'

export interface TablePlan {
  model: string
  table: string
  scope: TableScope
  /** SQL condition on alias t, run on the SOURCE database; '$1' = organization id. */
  where: string
  pk: string[]
  columns: string[]
}

const q = (id: string) => `"${id.replace(/"/g, '""')}"`

export function models(): readonly Model[] {
  return Prisma.dmmf.datamodel.models
}

export function col(f: Field): string {
  return (f as Field & { dbName?: string | null }).dbName ?? f.name
}

export function tableOf(m: Model): string {
  return m.dbName ?? m.name
}

function pkOf(m: Model): string[] {
  const id = m.fields.filter((f) => f.isId).map(col)
  if (id.length) return id
  const byName = new Map(m.fields.map((f) => [f.name, col(f)]))
  if (m.primaryKey?.fields?.length) return m.primaryKey.fields.map((n) => byName.get(n) ?? n)
  const uniq = m.uniqueFields?.[0]
  return uniq ? uniq.map((n) => byName.get(n) ?? n) : []
}

/** Foreign keys held by this model: [fk column(s)] → parent model + referenced column(s). */
export function fksOf(m: Model) {
  const byName = new Map(m.fields.map((f) => [f.name, f]))
  return m.fields
    .filter((f) => f.kind === 'object' && (f.relationFromFields?.length ?? 0) > 0)
    .map((f) => ({
      parent: f.type,
      from: f.relationFromFields!.map((n) => col(byName.get(n)!)),
      to: f.relationToFields!.map((n) => {
        const parent = models().find((x) => x.name === f.type)!
        const pf = parent.fields.find((x) => x.name === n)!
        return col(pf)
      }),
      required: f.isRequired,
      self: f.type === m.name,
    }))
}

/** Build the copy plan for every table, parents before children. */
export function buildTenantCopyPlan(): TablePlan[] {
  const all = models()
  const byName = new Map(all.map((m) => [m.name, m]))
  const where = new Map<string, { scope: TableScope; where: string }>()

  const org = byName.get('Organization')!
  where.set('Organization', { scope: 'TENANT_ROOT', where: `t.${q(pkOf(org)[0])} = $1` })
  for (const m of all) {
    if (m.name === 'Organization') continue
    const f = m.fields.find((x) => x.name === 'organizationId' && x.kind === 'scalar')
    if (f)
      where.set(m.name, {
        scope: 'ORG_COLUMN',
        where: `(t.${q(col(f))} = $1 OR t.${q(col(f))} IS NULL)`,
      })
  }
  // Children: any model with a foreign key to a tenant model (fixed point).
  let changed = true
  while (changed) {
    changed = false
    for (const m of all) {
      if (where.has(m.name)) continue
      const parents = fksOf(m).filter((fk) => !fk.self && where.has(fk.parent))
      if (!parents.length) continue
      const conds = parents.map((fk) => {
        const p = byName.get(fk.parent)!
        const sub = `SELECT ${fk.to.map((c) => `t.${q(c)}`).join(', ')} FROM ${q(tableOf(p))} t WHERE ${where.get(fk.parent)!.where}`
        const lhs =
          fk.from.length === 1
            ? `c.${q(fk.from[0])}`
            : `(${fk.from.map((c) => `c.${q(c)}`).join(', ')})`
        return `${lhs} IN (${sub})`
      })
      // Rename the outer alias to c so nested subqueries can reuse t.
      where.set(m.name, {
        scope: 'CHILD',
        where: `EXISTS (SELECT 1 FROM ${q(tableOf(m))} c WHERE c.ctid = t.ctid AND (${conds.join(' OR ')}))`,
      })
      changed = true
    }
  }

  // Parents first (ignore self-relations and optional cycles).
  const order: Model[] = []
  const seen = new Set<string>()
  const visiting = new Set<string>()
  const visit = (m: Model) => {
    if (seen.has(m.name) || visiting.has(m.name)) return
    visiting.add(m.name)
    for (const fk of fksOf(m)) if (!fk.self) visit(byName.get(fk.parent)!)
    visiting.delete(m.name)
    seen.add(m.name)
    order.push(m)
  }
  for (const m of all) visit(m)

  return order.map((m) => {
    const w = where.get(m.name) ?? { scope: 'GLOBAL' as const, where: 'TRUE' }
    return {
      model: m.name,
      table: tableOf(m),
      scope: w.scope,
      where: w.where,
      pk: pkOf(m),
      columns: m.fields.filter((f) => f.kind === 'scalar' || f.kind === 'enum').map(col),
    }
  })
}

/**
 * Control-plane tables kept in the SHARED database even for a dedicated tenant
 * (identity, organisation structure, plans, tax rules, platform records).
 * The dedicated DB keeps a read-only mirror of the ones business rows point to.
 */
export const CONTROL_PLANE_MODELS = [
  'User',
  'Account',
  'Session',
  'VerificationToken',
  'PasswordResetToken',
  'PasswordHistory',
  'Role',
  'Permission',
  'RolePermission',
  'UserRole',
  'Organization',
  'OrganizationSetting',
  'ServiceSetting',
  'Branch',
  'LegalEntity',
  'Region',
  'Territory',
  'Zone',
  'AuditLog',
  'SystemSetting',
  'Notification',
  'NotificationPreference',
  'Application',
  'Country',
  'Plan',
  'TenantApplication',
  'TaxRule',
  'FxRate',
  'OnboardingCase',
  'OnboardingDocument',
  'OnboardingEvent',
  'AppApiKey',
  'AppLaunchTicket',
  'UserApplicationAccess',
  'TenantSsoConfig',
  'SsoLoginTicket',
  'DrTestRun',
] as const

/** Mirror into the dedicated DB (shared → dedicated, parents first) so business foreign keys resolve. */
export const MIRROR_MODELS = [
  'Country',
  'Organization',
  'LegalEntity',
  'Region',
  'Territory',
  'Zone',
  'Branch',
  'Role',
  'Permission',
  'RolePermission',
  'User',
  'UserRole',
  'OrganizationSetting',
  'TaxRule',
] as const

export const delegateName = (model: string) => model.charAt(0).toLowerCase() + model.slice(1)

// ─── Row transfer ───────────────────────────────────────────────────────────

const BATCH = 500

async function readRows(
  src: PrismaClient,
  plan: TablePlan,
  orgId: string,
  offset: number
): Promise<unknown[]> {
  const orderBy = plan.pk.length ? plan.pk.map((c) => `t.${q(c)}`).join(', ') : 't.ctid'
  const rows = await src.$queryRawUnsafe<{ j: unknown }[]>(
    `SELECT row_to_json(t) AS j FROM ${q(plan.table)} t WHERE ${plan.where.includes('$1') ? plan.where : `${plan.where} AND $1::text IS NOT NULL`} ORDER BY ${orderBy} LIMIT ${BATCH} OFFSET ${offset}`,
    orgId
  )
  return rows.map((r) => r.j)
}

function insertSql(plan: TablePlan, mode: 'insert' | 'upsert'): string {
  const base = `INSERT INTO ${q(plan.table)} SELECT * FROM json_populate_recordset(NULL::${q(plan.table)}, $1::json)`
  if (!plan.pk.length) return `${base} ON CONFLICT DO NOTHING`
  if (mode === 'insert') return `${base} ON CONFLICT DO NOTHING`
  const updatable = plan.columns.filter((c) => !plan.pk.includes(c))
  if (!updatable.length) return `${base} ON CONFLICT DO NOTHING`
  return `${base} ON CONFLICT (${plan.pk.map(q).join(', ')}) DO UPDATE SET ${updatable.map((c) => `${q(c)} = EXCLUDED.${q(c)}`).join(', ')}`
}

async function writeRows(
  dst: PrismaClient,
  plan: TablePlan,
  rows: unknown[],
  mode: 'insert' | 'upsert'
): Promise<unknown[]> {
  const sql = insertSql(plan, mode)
  try {
    await dst.$executeRawUnsafe(sql, JSON.stringify(rows))
    return []
  } catch {
    // Self-references inside the batch: write row by row, hand failures back for a later pass.
    const failed: unknown[] = []
    for (const r of rows) {
      try {
        await dst.$executeRawUnsafe(sql, JSON.stringify([r]))
      } catch {
        failed.push(r)
      }
    }
    return failed
  }
}

export interface CopyResult {
  table: string
  scope: TableScope
  copied: number
  failed: number
}

/** Copy the tenant's rows of the given tables (in plan order). */
export async function copyTenantRows(
  src: PrismaClient,
  dst: PrismaClient,
  orgId: string,
  opts: {
    models?: readonly string[]
    mode?: 'insert' | 'upsert'
    onTable?: (r: CopyResult) => void
  } = {}
): Promise<CopyResult[]> {
  const only = opts.models ? new Set(opts.models) : null
  const plan = buildTenantCopyPlan().filter((p) => !only || only.has(p.model))
  const results: CopyResult[] = []
  for (const p of plan) {
    let copied = 0
    let pending: unknown[] = []
    for (let offset = 0; ; offset += BATCH) {
      const rows = await readRows(src, p, orgId, offset)
      if (!rows.length) break
      const failed = await writeRows(dst, p, rows, opts.mode ?? 'insert')
      copied += rows.length - failed.length
      pending = pending.concat(failed)
      if (rows.length < BATCH) break
    }
    for (let pass = 0; pass < 3 && pending.length; pass++) {
      const before = pending.length
      pending = await writeRows(dst, p, pending, opts.mode ?? 'insert')
      copied += before - pending.length
    }
    const r = { table: p.table, scope: p.scope, copied, failed: pending.length }
    results.push(r)
    opts.onTable?.(r)
  }
  return results
}

export interface VerifyRow {
  table: string
  scope: TableScope
  source: number
  target: number
  ok: boolean
}

/** Row counts: tenant rows in the source vs all rows in the target. */
export async function verifyTenantCopy(
  src: PrismaClient,
  dst: PrismaClient,
  orgId: string,
  models?: readonly string[]
): Promise<VerifyRow[]> {
  const only = models ? new Set(models) : null
  const out: VerifyRow[] = []
  for (const p of buildTenantCopyPlan().filter((x) => !only || only.has(x.model))) {
    const w = p.where.includes('$1') ? p.where : `${p.where} AND $1::text IS NOT NULL`
    const [s] = await src.$queryRawUnsafe<{ n: bigint }[]>(
      `SELECT count(*) AS n FROM ${q(p.table)} t WHERE ${w}`,
      orgId
    )
    const [d] = await dst.$queryRawUnsafe<{ n: bigint }[]>(
      `SELECT count(*) AS n FROM ${q(p.table)} t WHERE ${w}`,
      orgId
    )
    out.push({
      table: p.table,
      scope: p.scope,
      source: Number(s.n),
      target: Number(d.n),
      ok: Number(s.n) === Number(d.n),
    })
  }
  return out
}

/** Child rows that point to no tenant at all (they would be left behind by a move). */
export async function orphanRows(src: PrismaClient): Promise<{ table: string; rows: number }[]> {
  const out: { table: string; rows: number }[] = []
  const plans = buildTenantCopyPlan()
  for (const p of plans.filter((x) => x.scope === 'CHILD')) {
    const cond = p.where.replace(/\$1/g, 'o.id')
    const [r] = await src.$queryRawUnsafe<{ n: bigint }[]>(
      `SELECT count(*) AS n FROM ${q(p.table)} t WHERE NOT EXISTS (SELECT 1 FROM "organizations" o WHERE ${cond})`
    )
    if (Number(r.n) > 0) out.push({ table: p.table, rows: Number(r.n) })
  }
  return out
}
