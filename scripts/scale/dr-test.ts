/**
 * Phase 7 — backup + restore test (workbook §20: "recovery tests pass").
 *
 *   Backup only:          npx tsx scripts/scale/dr-test.ts --backup
 *   Backup + restore test: npx tsx scripts/scale/dr-test.ts            (default)
 *   Restore a given file:  npx tsx scripts/scale/dr-test.ts --restore-only --file backups/x.dump
 *
 * Uses pg_dump / pg_restore (PostgreSQL bin folder in PATH, or set PG_BIN).
 * --enable-row-security: the tenant lock (FORCE RLS) would otherwise stop a
 * non-superuser dump; with no tenant set, the policies show every row.
 * The restore goes into a temporary database on the same server, row counts
 * are compared table by table, then the temporary database is dropped.
 * Every run is stored in DrTestRun and shown in /platform → Monitoring → Scale.
 * Env: BACKUP_DIR (default ./backups), BACKUP_KEEP (default 14 newest dumps).
 */
import { execFileSync } from 'child_process'
import fs from 'fs'
import path from 'path'

import { PrismaClient } from '@prisma/client'

import { arg, flag, loadEnv, redact } from './env'

loadEnv()

const bin = (name: string) => (process.env.PG_BIN ? path.join(process.env.PG_BIN, process.platform === 'win32' ? `${name}.exe` : name) : name)

function dbUrlParts(url: string) {
  const u = new URL(url)
  return { u, db: decodeURIComponent(u.pathname.replace(/^\//, '')) }
}

function withDb(url: string, db: string): string {
  const u = new URL(url)
  u.pathname = `/${encodeURIComponent(db)}`
  u.searchParams.delete('schema')
  return u.toString()
}

/** pg tools want a plain libpq URL (no Prisma-only params). */
function libpq(url: string): string {
  const u = new URL(url)
  for (const k of ['schema', 'connection_limit', 'pool_timeout', 'pgbouncer']) u.searchParams.delete(k)
  return u.toString()
}

async function tableCounts(client: PrismaClient): Promise<Record<string, number>> {
  const tables = await client.$queryRawUnsafe<{ t: string }[]>(
    `SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations' ORDER BY 1`
  )
  const out: Record<string, number> = {}
  for (const { t } of tables) {
    const [r] = await client.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) AS n FROM "${t.replace(/"/g, '""')}"`)
    out[t] = Number(r.n)
  }
  return out
}

async function main() {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error('DATABASE_URL is not set')
  const prisma = new PrismaClient()
  const dir = path.resolve(process.env.BACKUP_DIR || 'backups')
  fs.mkdirSync(dir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-')
  const restoreOnly = flag('restore-only')
  const kind = flag('backup') ? 'BACKUP' : 'RESTORE_TEST'
  const run = await prisma.drTestRun.create({ data: { kind, status: 'RUNNING', triggeredBy: process.env.USERNAME || process.env.USER || 'script' } })
  const started = Date.now()
  const details: Record<string, unknown> = { database: redact(url) }
  const file = arg('file') ? path.resolve(arg('file')!) : path.join(dir, `pharmacy-${stamp}.dump`)
  let tempDb: string | null = null
  try {
    let before: Record<string, number> | null = null
    let after: Record<string, number> | null = null
    if (!restoreOnly) {
      before = await tableCounts(prisma)
      const t0 = Date.now()
      execFileSync(bin('pg_dump'), ['--format=custom', '--no-owner', '--no-privileges', '--enable-row-security', `--file=${file}`, libpq(url)], { stdio: 'inherit' })
      details.backupMs = Date.now() - t0
      after = await tableCounts(prisma)
      const size = fs.statSync(file).size
      details.sizeBytes = size
      console.log(`Backup: ${file} (${(size / 1024 / 1024).toFixed(1)} MB, ${details.backupMs} ms)`)
      // Keep the newest BACKUP_KEEP dumps.
      const keep = Number(process.env.BACKUP_KEEP || 14)
      const dumps = fs.readdirSync(dir).filter((f) => /^pharmacy-.*\.dump$/.test(f)).sort().reverse()
      for (const old of dumps.slice(keep)) fs.unlinkSync(path.join(dir, old))
    } else if (!fs.existsSync(file)) {
      throw new Error(`Backup file not found: ${file}`)
    }

    if (kind === 'RESTORE_TEST') {
      const { db } = dbUrlParts(url)
      tempDb = `${db}_drtest_${stamp.replace('-', '_')}`.toLowerCase().replace(/[^a-z0-9_]/g, '_')
      await prisma.$executeRawUnsafe(`CREATE DATABASE "${tempDb}"`)
      const t0 = Date.now()
      execFileSync(bin('pg_restore'), ['--no-owner', '--no-privileges', '--enable-row-security', '--exit-on-error', `--dbname=${libpq(withDb(url, tempDb))}`, file], { stdio: 'inherit' })
      details.restoreMs = Date.now() - t0
      const restoredClient = new PrismaClient({ datasourceUrl: withDb(url, tempDb) })
      let restored: Record<string, number>
      try {
        restored = await tableCounts(restoredClient)
      } finally {
        await restoredClient.$disconnect()
      }
      const ref = after ?? (await tableCounts(prisma))
      const problems: { table: string; before?: number; after?: number; restored?: number }[] = []
      for (const t of Object.keys(ref)) {
        const r = restored[t]
        const lo = before ? (before[t] ?? 0) : 0
        const hi = ref[t]
        if (r === undefined) problems.push({ table: t, after: hi })
        else if (before && (r < Math.min(lo, hi) || r > Math.max(lo, hi))) problems.push({ table: t, before: lo, after: hi, restored: r })
      }
      details.tables = Object.keys(restored).length
      details.rowsRestored = Object.values(restored).reduce((a, b) => a + b, 0)
      details.problems = problems
      console.log(`Restore test: ${details.tables} tables, ${details.rowsRestored} rows, ${details.restoreMs} ms`)
      if (problems.length) {
        console.table(problems)
        throw new Error(`${problems.length} table(s) differ after restore`)
      }
    }

    await prisma.drTestRun.update({
      where: { id: run.id },
      data: {
        status: 'PASSED',
        finishedAt: new Date(),
        durationMs: Date.now() - started,
        backupFile: path.basename(file),
        sizeBytes: typeof details.sizeBytes === 'number' ? BigInt(details.sizeBytes) : null,
        tablesChecked: typeof details.tables === 'number' ? details.tables : null,
        details: details as object,
      },
    })
    console.log(`✅ ${kind} passed in ${Date.now() - started} ms`)
  } catch (e) {
    details.error = e instanceof Error ? e.message : String(e)
    await prisma.drTestRun
      .update({ where: { id: run.id }, data: { status: 'FAILED', finishedAt: new Date(), durationMs: Date.now() - started, backupFile: path.basename(file), details: details as object } })
      .catch(() => null)
    throw e
  } finally {
    if (tempDb) await prisma.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${tempDb}" WITH (FORCE)`).catch(() => null)
    await prisma.$disconnect()
  }
}

main().catch((e) => {
  console.error('❌', e instanceof Error ? e.message : e)
  process.exit(1)
})
