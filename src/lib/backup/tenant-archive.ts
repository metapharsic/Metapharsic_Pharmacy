/**
 * One shop's data as one file, and back.
 *
 * Backup:  every row that belongs to the shop, gzip JSON lines, read in one snapshot.
 * Restore: puts back rows that are missing. A row that is on live is never changed, so stock,
 *          prices and edited bills stay as they are. One transaction: all or nothing.
 *
 * Not in the file: other shops, shared reference tables, and anything that lets someone sign in
 * (passwords, authenticator secrets, sessions, tokens, e-invoice keys). The full database dump
 * (npm run dr:backup) stays the way to recover the whole server.
 */
import { once } from 'events'
import { createReadStream, createWriteStream } from 'fs'
import { rename, rm } from 'fs/promises'
import { createInterface } from 'readline'
import { PassThrough } from 'stream'
import { pipeline } from 'stream/promises'
import { createGunzip, createGzip } from 'zlib'

import type { Prisma, PrismaClient } from '@prisma/client'

import {
  buildTenantCopyPlan,
  col,
  CONTROL_PLANE_MODELS,
  fksOf,
  models,
  tableOf,
} from '@/lib/db/tenant-db-copy'

const VERSION = 1
const CHUNK = 1000
const LONG = { maxWait: 30_000, timeout: 60 * 60_000 }

/** Sign-in data, keys, and short-lived rows. Drawer photos are kept 48 hours only, so they are not archived. */
const NEVER_ARCHIVED = new Set([
  'Account',
  'Session',
  'VerificationToken',
  'PasswordResetToken',
  'PasswordHistory',
  'AppLaunchTicket',
  'SsoLoginTicket',
  'TenantSsoConfig',
  'EInvoiceConfig',
  'HeldBill',
  'CashDrawerEvent',
])
const HIDDEN_COLUMNS: Record<string, string[]> = { User: ['password', 'totpSecret'] }

/** Tenant tables whose link to the shop is a plain id column without a foreign key. */
const LINKED_BY_ID: Record<string, { field: string; parent: string }> = {
  GstTransaction: { field: 'branchId', parent: 'Branch' },
  InventoryAudit: { field: 'branchId', parent: 'Branch' },
  PurchaseRequisition: { field: 'branchId', parent: 'Branch' },
  SupplierQuotation: { field: 'supplierId', parent: 'Supplier' },
  NotificationPreference: { field: 'userId', parent: 'User' },
  File: { field: 'uploadedById', parent: 'User' },
}

/** Lists the shop works with, not dated records: a date range does not limit them. */
const MASTER_DATA = new Set([
  'Product',
  'ProductBarcode',
  'ProductCategory',
  'Category',
  'HsnCode',
  'Batch',
  'Inventory',
  'Rack',
  'StorageLocation',
  'Customer',
  'Supplier',
  'Doctor',
  'Ledger',
  'StoreCameraMapping',
  'File',
])
/** The day a record is about, where that is not createdAt. */
const DATE_FIELD: Record<string, string> = { Sale: 'saleDate' }
/** Parts of a bill follow the bill, whatever their own date: a later return belongs to it too. */
const PART_OF_BILL = new Set([
  'SaleItem',
  'SaleItemBatch',
  'Payment',
  'SaleReturn',
  'SaleReturnItem',
  'CreditNote',
  'DoctorCommission',
])
const onLive = (table: string, column: string) =>
  `EXISTS (SELECT 1 FROM ${table} x WHERE x.id = r."${column}")`
const inRange = (column: string) =>
  `($3::text::timestamp IS NULL OR r."${column}" >= $3::text::timestamp) AND ($4::text::timestamp IS NULL OR r."${column}" < $4::text::timestamp)`
/** The same for parts that point at the bill without a foreign key. */
const BILL_LINK: Record<string, string> = {
  EInvoiceDocument: onLive('sales', 'saleId'),
  GstTransaction: `CASE WHEN r."referenceType" = 'SALE' THEN ${onLive('sales', 'referenceId')} ELSE ${inRange('invoiceDate')} END`,
  TransactionTaxLine: `CASE r."txnType" WHEN 'SALE' THEN ${onLive('sales', 'txnId')}
    WHEN 'SALE_RETURN' THEN ${onLive('sale_returns', 'txnId')} ELSE ${inRange('txnDate')} END`,
}

const q = (id: string) => `"${id.replace(/"/g, '""')}"`

interface ArchiveTable {
  model: string
  table: string
  /** SQL condition on alias t; $1 = organization id. */
  where: string
  pk: string
  columns: string[]
  orgColumn: string | null
  /** SQL condition on alias r that limits a restore to the asked dates; null = no limit. */
  dated: string | null
  parents: { column: string; table: string; key: string }[]
}

/** Every table that holds rows of one shop, parents first. Unlike a tenant move, shared rows (no organization) are left out. */
export function archivePlan(): ArchiveTable[] {
  const all = models()
  const byName = new Map(all.map((m) => [m.name, m]))
  const column = (model: string, field: string) => {
    const f = byName.get(model)?.fields.find((x) => x.name === field && x.kind !== 'object')
    return f ? col(f) : null
  }
  const where = new Map<string, string>([['Organization', 't."id" = $1']])
  for (const m of all) {
    const org = column(m.name, 'organizationId')
    if (org) where.set(m.name, `t.${q(org)} = $1`)
  }
  const inParent = (field: string, parent: string, key: string) =>
    `t.${q(field)} IN (SELECT t.${q(key)} FROM ${q(tableOf(byName.get(parent)!))} t WHERE ${where.get(parent)!})`
  for (let changed = true; changed;) {
    changed = false
    for (const m of all) {
      if (where.has(m.name)) continue
      const linked = LINKED_BY_ID[m.name]
      const conds = fksOf(m)
        .filter((fk) => !fk.self && where.has(fk.parent))
        .map((fk) => inParent(fk.from[0], fk.parent, fk.to[0]))
      if (linked && where.has(linked.parent))
        conds.push(inParent(column(m.name, linked.field)!, linked.parent, 'id'))
      if (!conds.length) continue
      where.set(m.name, `(${conds.join(' OR ')})`)
      changed = true
    }
  }
  // Licence and organization changes are logged with the shop as entity and may have no shop user.
  where.set('AuditLog', `(${where.get('AuditLog')!} OR t."entityId" = $1)`)

  const dated = (model: string) => {
    if (BILL_LINK[model]) return BILL_LINK[model]
    const own =
      MASTER_DATA.has(model) || PART_OF_BILL.has(model)
        ? null
        : column(model, DATE_FIELD[model] ?? 'createdAt')
    return own && inRange(own)
  }

  return buildTenantCopyPlan()
    .filter((p) => where.has(p.model) && !NEVER_ARCHIVED.has(p.model))
    .map((p) => ({
      model: p.model,
      table: p.table,
      where: where.get(p.model)!,
      pk: p.pk[0],
      columns: p.columns.filter((c) => !HIDDEN_COLUMNS[p.model]?.includes(c)),
      orgColumn: p.model === 'Organization' ? 'id' : column(p.model, 'organizationId'),
      dated: dated(p.model),
      parents: fksOf(byName.get(p.model)!).map((fk) => ({
        column: fk.from[0],
        table: tableOf(byName.get(fk.parent)!),
        key: fk.to[0],
      })),
    }))
}

export interface ArchiveHeader {
  version: number
  /** FULL: the whole shop. MOVED: old records on their way out of the live database. */
  kind: 'FULL' | 'MOVED'
  organizationId: string
  code: string | null
  name: string
  createdAt: string
}
export interface ArchiveInfo extends ArchiveHeader {
  rows: Record<string, number>
}

// ─── Backup ─────────────────────────────────────────────────────────────────

/** Which rows go into a MOVED file: SQL conditions on alias t per model, over what `prepare` sets up. */
export interface MoveSelection {
  where: Record<string, string>
  prepare: (tx: Prisma.TransactionClient) => Promise<void>
}

/** Write the shop's rows to `file`. The file appears under its name only when it is complete. */
export async function writeTenantArchive(
  db: PrismaClient,
  organizationId: string,
  file: string,
  move?: MoveSelection
): Promise<ArchiveInfo> {
  const org = await db.organization.findUnique({ where: { id: organizationId } })
  if (!org) throw new Error('Organization not found')
  if (org.databaseMode === 'DEDICATED')
    throw new Error(`${org.name} has its own database; back that one up with pg_dump`)

  const header: ArchiveHeader = {
    version: VERSION,
    kind: move ? 'MOVED' : 'FULL',
    organizationId,
    code: org.code,
    name: org.name,
    createdAt: new Date().toISOString(),
  }
  const rows: Record<string, number> = {}
  const part = `${file}.part`
  const input = new PassThrough()
  const writing = pipeline(input, createGzip(), createWriteStream(part, { mode: 0o600 }))
  writing.catch(() => null) // reported by the await below
  const write = async (line: string) => {
    if (!input.write(`${line}\n`)) await Promise.race([once(input, 'drain'), writing])
  }
  try {
    await write(JSON.stringify(header))
    await db.$transaction(
      async (tx) => {
        await move?.prepare(tx)
        for (const t of archivePlan()) {
          if (move && !move.where[t.model]) continue
          rows[t.table] = 0
          for (let last = ''; ;) {
            // Rows stay text all the way, so money keeps every decimal.
            const [r] = await tx.$queryRawUnsafe<
              { j: string | null; last: string | null; n: number }[]
            >(
              `WITH p AS (SELECT ${t.columns.map((c) => `t.${q(c)}`).join(', ')} FROM ${q(t.table)} t
                 WHERE ${t.where}${move ? ` AND (${move.where[t.model]})` : ''} AND t.${q(t.pk)} > $2 ORDER BY t.${q(t.pk)} LIMIT ${CHUNK})
               SELECT json_agg(row_to_json(p) ORDER BY p.${q(t.pk)})::text AS j,
                      (SELECT ${q(t.pk)} FROM p ORDER BY ${q(t.pk)} DESC LIMIT 1) AS last, count(*)::int AS n FROM p`,
              organizationId,
              last
            )
            if (!r.n) break
            await write(`{"t":${JSON.stringify(t.table)},"r":${r.j!.replace(/\n/g, ' ')}}`)
            rows[t.table] += r.n
            last = r.last!
            if (r.n < CHUNK) break
          }
        }
      },
      { ...LONG, isolationLevel: 'RepeatableRead' }
    )
    await write(JSON.stringify({ end: true, rows }))
    input.end()
    await writing
    await rename(part, file)
  } catch (err) {
    input.destroy()
    await writing.catch(() => null)
    await rm(part, { force: true })
    throw err
  }
  return { ...header, rows }
}

// ─── Read ───────────────────────────────────────────────────────────────────

export async function* archiveLines(file: string): AsyncGenerator<string> {
  const source = createReadStream(file)
  const gunzip = createGunzip()
  source.on('error', (e) => gunzip.destroy(e))
  source.pipe(gunzip)
  for await (const line of createInterface({ input: gunzip, crlfDelay: Infinity })) yield line
}

/** Read the whole file and check it is complete. */
export async function readTenantArchive(file: string): Promise<ArchiveInfo> {
  let header: ArchiveHeader | null = null
  let end: { rows: Record<string, number> } | null = null
  const seen: Record<string, number> = {}
  for await (const line of archiveLines(file)) {
    const v = JSON.parse(line) as ArchiveHeader & {
      t?: string
      r?: unknown[]
      end?: boolean
      rows: Record<string, number>
    }
    if (!header) {
      if (v.version !== VERSION || !v.organizationId) throw new Error('Not a shop backup file')
      header = v
    } else if (v.end) end = v
    else if (v.t && v.r) seen[v.t] = (seen[v.t] ?? 0) + v.r.length
  }
  if (!header || !end) throw new Error('Backup file is cut short')
  for (const [table, n] of Object.entries(end.rows)) {
    if ((seen[table] ?? 0) !== n)
      throw new Error(`Backup file is damaged: ${table} has ${seen[table] ?? 0} of ${n} rows`)
  }
  return { ...header, rows: end.rows }
}

// ─── Restore ────────────────────────────────────────────────────────────────

export interface RestoreOptions {
  /** The shop the caller means; the file must be of this shop. */
  organizationId: string
  /** Only records dated from this moment, and before `to`. Products, customers and other lists are not limited. */
  from?: Date
  to?: Date
  /** Also bring back missing users, branches and settings. Off by default: it could return access that was removed. */
  withSetup?: boolean
  /** Without this, everything is tried and then undone. */
  apply?: boolean
}
export interface RestoreRow {
  table: string
  inFile: number
  restored: number
  /** Asked for, but not possible: the record it belongs to is missing, or its number is used by another record. */
  notRestored: number
}

class DryRun extends Error {}

export async function restoreTenantArchive(
  db: PrismaClient,
  file: string,
  opts: RestoreOptions
): Promise<RestoreRow[]> {
  const info = await readTenantArchive(file)
  if (info.organizationId !== opts.organizationId)
    throw new Error(`This file is of ${info.name}, not of the chosen shop`)
  const org = await db.organization.findUnique({ where: { id: opts.organizationId } })
  if (!org) throw new Error('Organization not found')
  if (org.databaseMode === 'DEDICATED')
    throw new Error(`${org.name} has its own database; restore is not supported there`)

  const setup = new Set<string>(CONTROL_PLANE_MODELS.filter((m) => m !== 'AuditLog'))
  const plan = new Map(
    archivePlan()
      .filter((t) => t.model !== 'Organization' && (opts.withSetup || !setup.has(t.model)))
      .map((t) => [t.table, t])
  )
  const result = new Map<string, RestoreRow>()

  /** Rows of a chunk that were asked for and are not on live. */
  const wanted = (t: ArchiveTable) =>
    [
      `NOT EXISTS (SELECT 1 FROM ${q(t.table)} x WHERE x.${q(t.pk)} = r.${q(t.pk)})`,
      ...(t.orgColumn ? [`r.${q(t.orgColumn)} = $2`] : ['$2::text IS NOT NULL']),
      '($3::text IS NULL OR $4::text IS NULL OR TRUE)', // every parameter must be used
      ...(t.dated ? [t.dated] : []),
    ].join(' AND ')
  const parentsLive = (t: ArchiveTable) =>
    t.parents
      .map(
        (p) =>
          ` AND (r.${q(p.column)} IS NULL OR EXISTS (SELECT 1 FROM ${q(p.table)} x WHERE x.${q(p.key)} = r.${q(p.column)}))`
      )
      .join('')

  /** Parts of a bill count as not restored only when their bill is on live: other days were not asked for. */
  const billLive = (t: ArchiveTable) =>
    PART_OF_BILL.has(t.model)
      ? parentsLive({
          ...t,
          parents: t.parents.filter((p) =>
            ['sales', 'sale_items', 'sale_returns'].includes(p.table)
          ),
        })
      : ''

  const run = async (tx: Prisma.TransactionClient) => {
    const bounds = [opts.from?.toISOString() ?? null, opts.to?.toISOString() ?? null]
    const eachChunk = async (
      fn: (t: ArchiveTable, rows: string, first: object, n: number) => Promise<void>
    ) => {
      for await (const line of archiveLines(file)) {
        const v = JSON.parse(line) as { t?: string; r?: object[] }
        const t = v.t ? plan.get(v.t) : undefined
        // The row text is passed on as written, not re-made from parsed numbers.
        if (t && v.r?.length)
          await fn(t, line.slice(line.indexOf('"r":') + 4, -1), v.r[0], v.r.length)
      }
    }
    // Records can point at each other in any order, so go through the file until nothing new fits.
    for (let pass = 0, added = 1; added > 0; pass++) {
      added = 0
      await eachChunk(async (t, rows, first, n) => {
        // Only columns the file has: a column added to the app later gets its default.
        const cols = t.columns.filter((c) => c in first).map(q)
        const count = await tx.$executeRawUnsafe(
          `INSERT INTO ${q(t.table)} (${cols.join(', ')})
           SELECT ${cols.map((c) => `r.${c}`).join(', ')} FROM json_populate_recordset(NULL::${q(t.table)}, $1::json) r
           WHERE ${wanted(t)}${parentsLive(t)} ON CONFLICT DO NOTHING`,
          rows,
          opts.organizationId,
          ...bounds
        )
        const line = result.get(t.table) ?? {
          table: t.table,
          inFile: 0,
          restored: 0,
          notRestored: 0,
        }
        if (pass === 0) line.inFile += n
        line.restored += count
        added += count
        result.set(t.table, line)
      })
    }
    await eachChunk(async (t, rows) => {
      const [r] = await tx.$queryRawUnsafe<{ n: number }[]>(
        `SELECT count(*)::int AS n FROM json_populate_recordset(NULL::${q(t.table)}, $1::json) r WHERE ${wanted(t)}${billLive(t)}`,
        rows,
        opts.organizationId,
        ...bounds
      )
      result.get(t.table)!.notRestored += r.n
    })
    if (!opts.apply) throw new DryRun()
    await tx.auditLog.create({
      data: {
        action: 'TENANT_DATA_RESTORED',
        entity: 'Organization',
        entityId: opts.organizationId,
        metadata: {
          backupOf: info.createdAt,
          from: bounds[0],
          to: bounds[1],
          restored: Object.fromEntries(
            [...result.values()].filter((x) => x.restored).map((x) => [x.table, x.restored])
          ),
        },
      },
    })
  }
  try {
    await db.$transaction(run, LONG)
  } catch (err) {
    if (!(err instanceof DryRun)) throw err
  }
  return [...result.values()]
}
