/**
 * Keeps only recent bills on live. Older ones move to a file, the file is copied to the owner's
 * drive, and only then are they deleted here (scripts/scale/shop-data.ts, scripts/backup/pull-shop-data.ps1).
 *
 * Moves:  finished bills with everything that belongs to them, stock movement history, audit log, notifications.
 * Stays:  unpaid bills, open credit notes and commissions, e-invoices not yet accepted, bills in the
 *         Schedule H1 register, purchases, customer and supplier accounts, vouchers, stock and registers.
 *         Running balances and legal registers are built on those rows.
 */
import { createHash } from 'crypto'
import { createReadStream } from 'fs'

import type { Prisma, PrismaClient } from '@prisma/client'

import {
  archiveLines,
  readTenantArchive,
  writeTenantArchive,
  type ArchiveInfo,
  type MoveSelection,
} from './tenant-archive'

export const MIN_LIVE_DAYS = 30
/** Shop setting: restored bills stay on live until this moment. */
export const HOLD_KEY = 'KEEP_OLD_DATA_UNTIL'
const DAY_MS = 24 * 60 * 60 * 1000

/** Bills not touched since the cut-off, with nothing open on them. $1 = organization, $2 = cut-off. */
const FINISHED = `s."branchId" IN (SELECT id FROM branches WHERE "organizationId" = $1)
  AND s."saleDate" < $2::text::timestamp AND s."createdAt" < $2::text::timestamp AND s."updatedAt" < $2::text::timestamp
  AND (s."balanceDue" <= 0 OR s.status = 'CANCELLED')
  AND NOT EXISTS (SELECT 1 FROM payments x WHERE x."saleId" = s.id AND x."createdAt" >= $2::text::timestamp)
  AND NOT EXISTS (SELECT 1 FROM bill_allocations x WHERE x.invoice_id = s.id)
  AND NOT EXISTS (SELECT 1 FROM schedule_h1_register x WHERE x."saleId" = s.id)
  AND NOT EXISTS (SELECT 1 FROM doctor_commissions x WHERE x."saleId" = s.id AND NOT x."isPaid")
  AND NOT EXISTS (SELECT 1 FROM sale_returns x WHERE x."saleId" = s.id
        AND (x."createdAt" >= $2::text::timestamp OR x.status IN ('PENDING', 'APPROVED')))
  AND NOT EXISTS (SELECT 1 FROM sale_returns x JOIN credit_notes n ON n."saleReturnId" = x.id
        WHERE x."saleId" = s.id AND n.status IN ('ACTIVE', 'PARTIALLY_USED') AND n.amount > n."balanceUsed")
  AND NOT EXISTS (SELECT 1 FROM einvoice_documents x WHERE x."saleId" = s.id
        AND x.status NOT IN ('NOT_REQUIRED', 'REPORTED', 'CLEARED', 'ACCEPTED_WITH_WARNINGS'))`

const SALES = 'SELECT id FROM _old_sales'
const RETURNS = `SELECT id FROM sale_returns WHERE "saleId" IN (${SALES})`

/** Rows of the old bills, children before parents (the order they are deleted in). Alias t. */
const BILL_PARTS: { model: string; table: string; where: string }[] = [
  {
    model: 'TransactionTaxLine',
    table: 'transaction_tax_lines',
    where: `(t."txnType" = 'SALE' AND t."txnId" IN (${SALES})) OR (t."txnType" = 'SALE_RETURN' AND t."txnId" IN (${RETURNS}))`,
  },
  {
    model: 'GstTransaction',
    table: 'gst_transactions',
    where: `t."referenceType" = 'SALE' AND t."referenceId" IN (${SALES})`,
  },
  { model: 'EInvoiceDocument', table: 'einvoice_documents', where: `t."saleId" IN (${SALES})` },
  { model: 'DoctorCommission', table: 'doctor_commissions', where: `t."saleId" IN (${SALES})` },
  { model: 'CreditNote', table: 'credit_notes', where: `t."saleReturnId" IN (${RETURNS})` },
  {
    model: 'SaleReturnItem',
    table: 'sale_return_items',
    where: `t."saleReturnId" IN (${RETURNS})`,
  },
  { model: 'SaleReturn', table: 'sale_returns', where: `t."saleId" IN (${SALES})` },
  { model: 'Payment', table: 'payments', where: `t."saleId" IN (${SALES})` },
  {
    model: 'SaleItemBatch',
    table: 'sale_item_batches',
    where: `t."saleItemId" IN (SELECT id FROM sale_items WHERE "saleId" IN (${SALES}))`,
  },
  { model: 'SaleItem', table: 'sale_items', where: `t."saleId" IN (${SALES})` },
  { model: 'Sale', table: 'sales', where: `t.id IN (${SALES})` },
]
const OLD = `t."createdAt" < (SELECT cutoff FROM _cutoff)`
const HISTORY: { model: string; table: string; where: string }[] = [
  { model: 'InventoryMovement', table: 'inventory_movements', where: OLD },
  { model: 'BatchStatusLog', table: 'batch_status_log', where: OLD },
  { model: 'Notification', table: 'notifications', where: OLD },
  { model: 'AuditLog', table: 'audit_logs', where: `${OLD} AND t.action NOT LIKE 'TENANT_DATA%'` },
]

const cutoffFor = (liveDays: number, now: Date) => {
  if (!Number.isInteger(liveDays) || liveDays < MIN_LIVE_DAYS)
    throw new Error(`Live days must be ${MIN_LIVE_DAYS} or more`)
  return new Date(now.getTime() - liveDays * DAY_MS)
}

export async function heldUntil(db: PrismaClient, organizationId: string): Promise<Date | null> {
  const row = await db.organizationSetting.findUnique({
    where: { organizationId_key: { organizationId, key: HOLD_KEY } },
  })
  const until = row ? new Date(row.value) : null
  return until && until > new Date() ? until : null
}

export async function holdOldData(
  db: PrismaClient,
  organizationId: string,
  days: number
): Promise<Date> {
  const value = new Date(Date.now() + days * DAY_MS).toISOString()
  await db.organizationSetting.upsert({
    where: { organizationId_key: { organizationId, key: HOLD_KEY } },
    update: { value },
    create: { organizationId, key: HOLD_KEY, value },
  })
  return new Date(value)
}

/** Step 1: write old records to a file. Live is not changed. */
export async function moveOutOldRecords(
  db: PrismaClient,
  organizationId: string,
  file: string,
  liveDays = MIN_LIVE_DAYS,
  now = new Date()
): Promise<ArchiveInfo> {
  const cutoff = cutoffFor(liveDays, now).toISOString()
  const selection: MoveSelection = {
    where: Object.fromEntries([
      ...[...BILL_PARTS, ...HISTORY].map((p) => [p.model, p.where]),
      // A customer without bills on live can be deleted; the bill needs them when it comes back.
      ['Customer', `t.id IN (SELECT "customerId" FROM sales WHERE id IN (${SALES}))`],
    ]) as Record<string, string>,
    prepare: async (tx) => {
      await tempTables(tx, cutoff)
      await tx.$executeRawUnsafe(
        `INSERT INTO _old_sales SELECT s.id FROM sales s WHERE ${FINISHED}`,
        organizationId,
        cutoff
      )
      await tx.$executeRawUnsafe('ANALYZE _old_sales')
    },
  }
  return writeTenantArchive(db, organizationId, file, selection)
}

async function tempTables(tx: Prisma.TransactionClient, cutoff: string) {
  await tx.$executeRawUnsafe('CREATE TEMP TABLE _old_sales (id text PRIMARY KEY) ON COMMIT DROP')
  await tx.$executeRawUnsafe('CREATE TEMP TABLE _cutoff (cutoff timestamp) ON COMMIT DROP')
  await tx.$executeRawUnsafe('INSERT INTO _cutoff VALUES ($1::text::timestamp)', cutoff)
}

export async function sha256(file: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

class DryRun extends Error {}

/**
 * Step 2, after the copy on the drive is confirmed: delete from live what is in the file.
 * `copiedHash` is the SHA-256 the other side measured on its own copy. Only rows that are in the
 * file and have not changed since are deleted; a bill that changed stays and moves another day.
 */
export async function deleteMovedRecords(
  db: PrismaClient,
  organizationId: string,
  file: string,
  copiedHash: string,
  opts: { liveDays?: number; apply?: boolean; now?: Date } = {}
): Promise<Record<string, number>> {
  if (copiedHash.trim().toLowerCase() !== (await sha256(file)))
    throw new Error('The copy on the drive is not the same as this file')
  const info = await readTenantArchive(file)
  if (info.kind !== 'MOVED' || info.organizationId !== organizationId)
    throw new Error('This file does not hold moved records of this shop')
  const until = await heldUntil(db, organizationId)
  if (until) throw new Error(`Old data of this shop stays on live until ${until.toISOString()}`)
  // Never later than what the file was made for.
  const latest = cutoffFor(MIN_LIVE_DAYS, new Date(info.createdAt))
  const wanted = cutoffFor(opts.liveDays ?? MIN_LIVE_DAYS, opts.now ?? new Date())
  const cutoff = (wanted < latest ? wanted : latest).toISOString()

  const deleted: Record<string, number> = {}
  const run = async (tx: Prisma.TransactionClient) => {
    await tempTables(tx, cutoff)
    await tx.$executeRawUnsafe(
      'CREATE TEMP TABLE _in_file (tab text, id text, PRIMARY KEY (tab, id)) ON COMMIT DROP'
    )
    for await (const line of archiveLines(file)) {
      const v = JSON.parse(line) as { t?: string; r?: { id: string }[] }
      if (!v.t || !v.r) continue
      await tx.$executeRawUnsafe(
        'INSERT INTO _in_file SELECT $1::text, unnest($2::text[])',
        v.t,
        v.r.map((x) => x.id)
      )
    }
    await tx.$executeRawUnsafe('ANALYZE _in_file')
    // Lock first, then check: a return or payment made right now either waits or is seen.
    await tx.$queryRawUnsafe(
      `SELECT count(*)::int FROM (SELECT s.id FROM sales s JOIN _in_file f ON f.tab = 'sales' AND f.id = s.id ORDER BY s.id FOR UPDATE OF s) x`
    )
    await tx.$executeRawUnsafe(
      `INSERT INTO _old_sales SELECT s.id FROM sales s JOIN _in_file f ON f.tab = 'sales' AND f.id = s.id WHERE ${FINISHED}`,
      organizationId,
      cutoff
    )
    await tx.$executeRawUnsafe('ANALYZE _old_sales')
    const missing = (p: { table: string; where: string }) =>
      `(${p.where}) AND NOT EXISTS (SELECT 1 FROM _in_file f WHERE f.tab = '${p.table}' AND f.id = t.id)`
    for (const p of BILL_PARTS) {
      const [r] = await tx.$queryRawUnsafe<{ n: number }[]>(
        `SELECT count(*)::int AS n FROM ${p.table} t WHERE ${missing(p)}`
      )
      if (r.n)
        throw new Error(
          `${r.n} rows of old bills in ${p.table} are not in the file; nothing was deleted`
        )
    }
    for (const p of [...BILL_PARTS, ...HISTORY]) {
      deleted[p.table] = await tx.$executeRawUnsafe(
        `DELETE FROM ${p.table} t WHERE (${p.where}) AND EXISTS (SELECT 1 FROM _in_file f WHERE f.tab = '${p.table}' AND f.id = t.id)`
      )
    }
    if (!opts.apply) throw new DryRun()
    await tx.auditLog.create({
      data: {
        action: 'TENANT_DATA_MOVED',
        entity: 'Organization',
        entityId: organizationId,
        metadata: { file: info.createdAt, sha256: copiedHash, deleted },
      },
    })
  }
  try {
    await db.$transaction(run, { maxWait: 30_000, timeout: 60 * 60_000 })
  } catch (err) {
    if (!(err instanceof DryRun)) throw err
  }
  return deleted
}
