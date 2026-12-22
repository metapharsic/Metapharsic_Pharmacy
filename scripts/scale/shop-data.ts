/**
 * Shop data: 30 days on live, older bills on the owner's drive, back on request.
 *
 *   Every night on the server:   npx tsx scripts/scale/shop-data.ts nightly [--apply]
 *   Bills back for a customer:   npx tsx scripts/scale/shop-data.ts restore --org <code> --from 2026-03-01 --to 2026-03-31 [--keep-days 30] [--apply]
 *   Something deleted by mistake: npx tsx scripts/scale/shop-data.ts restore --org <code> --file <full-....gz> [--with-setup] [--apply]
 *   Is a file good:              npx tsx scripts/scale/shop-data.ts check --file <file>
 *
 * Without --apply nothing is deleted from or added to the database; it only shows what would happen.
 *
 * nightly, for each shop (--org <code> for one):
 *   1. Files the drive has confirmed (<file>.copied holds the SHA-256 of the copy): delete those old rows from live.
 *   2. Write old finished bills to moved-<time>.gz. Waits while an earlier file is not confirmed yet.
 *   3. Write the whole shop to full-<time>.gz and keep the newest SHOP_FULL_KEEP (default 7).
 * The PC fetches and confirms the files with scripts/backup/pull-shop-data.ps1.
 * moved-*.gz files are the only copy of old bills: never delete them, here or on the drive.
 *
 * Env: SHOP_DATA_DIR (default ./backups/shops), SHOP_LIVE_DAYS (default and minimum 30).
 */
import fs from 'fs'
import path from 'path'

import { PrismaClient, type Organization } from '@prisma/client'

import {
  deleteMovedRecords,
  heldUntil,
  holdOldData,
  MIN_LIVE_DAYS,
  moveOutOldRecords,
  sha256,
} from '../../src/lib/backup/live-window'
import {
  readTenantArchive,
  restoreTenantArchive,
  writeTenantArchive,
} from '../../src/lib/backup/tenant-archive'

import { arg, flag, loadEnv } from './env'

loadEnv()

const ROOT = path.resolve(process.env.SHOP_DATA_DIR || 'backups/shops')
const LIVE_DAYS = Number(process.env.SHOP_LIVE_DAYS || MIN_LIVE_DAYS)
const apply = flag('apply')

const shopDir = (org: Organization) =>
  path.join(ROOT, (org.code || org.id).replace(/[^A-Za-z0-9_-]/g, '_'))
const files = (dir: string, kind: 'moved' | 'full') =>
  fs.existsSync(dir)
    ? fs
        .readdirSync(dir)
        .filter((f) => f.startsWith(`${kind}-`) && f.endsWith('.gz'))
        .sort()
    : []
const stamp = () =>
  new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-')
const total = (rows: Record<string, number>) => Object.values(rows).reduce((a, b) => a + b, 0)
const mb = (file: string) => `${(fs.statSync(file).size / 1024 / 1024).toFixed(2)} MB`

async function writeHash(file: string) {
  fs.writeFileSync(`${file}.sha256`, `${await sha256(file)}\n`)
}

async function nightly(db: PrismaClient, org: Organization) {
  const dir = shopDir(org)
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const hold = await heldUntil(db, org.id)
  if (hold)
    console.log(`${org.name}: old bills were restored, nothing moves until ${hold.toISOString()}`)

  let waiting = false
  for (const name of hold ? [] : files(dir, 'moved')) {
    const file = path.join(dir, name)
    if (fs.existsSync(`${file}.cleaned`)) continue
    if (!fs.existsSync(`${file}.copied`)) {
      waiting = true
      console.log(`${org.name}: ${name} is not on the drive yet; live keeps its old bills`)
      continue
    }
    const deleted = await deleteMovedRecords(
      db,
      org.id,
      file,
      fs.readFileSync(`${file}.copied`, 'utf8'),
      { liveDays: LIVE_DAYS, apply }
    )
    console.log(
      `${org.name}: ${name} is on the drive; ${apply ? 'deleted' : 'would delete'} ${deleted.sales} bills, ${total(deleted)} rows`
    )
    if (apply) fs.writeFileSync(`${file}.cleaned`, new Date().toISOString())
    else waiting = true
  }

  if (!hold && !waiting) {
    const file = path.join(dir, `moved-${stamp()}.gz`)
    const info = await moveOutOldRecords(db, org.id, file, LIVE_DAYS)
    if (total(info.rows) === 0) fs.unlinkSync(file)
    else {
      await writeHash(file)
      console.log(
        `${org.name}: ${info.rows.sales} old bills, ${total(info.rows)} rows written to ${path.basename(file)} (${mb(file)})`
      )
    }
  }

  const full = path.join(dir, `full-${stamp()}.gz`)
  const info = await writeTenantArchive(db, org.id, full)
  await writeHash(full)
  console.log(`${org.name}: whole shop, ${total(info.rows)} rows (${mb(full)})`)
  for (const old of files(dir, 'full')
    .reverse()
    .slice(Number(process.env.SHOP_FULL_KEEP || 7))) {
    for (const end of ['', '.sha256', '.copied'])
      fs.rmSync(path.join(dir, `${old}${end}`), { force: true })
  }
}

/** Midnight at the start of a calendar day in the shop's time zone. */
async function dayStart(
  db: PrismaClient,
  day: string,
  timezone: string,
  addDays = 0
): Promise<Date> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day))
    throw new Error(`Write the date like 2026-03-31, not ${day}`)
  const [r] = await db.$queryRaw<{ at: Date }[]>`
    SELECT ((${day}::date + ${addDays}::int)::timestamp AT TIME ZONE ${timezone}) AS at`
  return r.at
}

async function restore(db: PrismaClient, org: Organization) {
  const one = arg('file')
  const from = arg('from') ? await dayStart(db, arg('from')!, org.timezone) : undefined
  const to = arg('to') ? await dayStart(db, arg('to')!, org.timezone, 1) : undefined
  if (!one && !(from && to)) throw new Error('Give --from and --to, or --file')
  if (from && to && from >= to) throw new Error('--from must be before --to')
  const dir = path.resolve(arg('dir') ?? shopDir(org))
  const list: string[] = []
  // Newest first: a bill that changed after it was first written is taken as it was last.
  for (const f of one
    ? [path.resolve(one)]
    : files(dir, 'moved')
        .reverse()
        .map((x) => path.join(dir, x))) {
    const info = await readTenantArchive(f)
    if (!from || new Date(info.createdAt) > from) list.push(f)
  }
  if (!list.length)
    throw new Error(`No files with those dates in ${dir}. Copy them there from the drive first.`)

  if (apply) {
    const until = await holdOldData(db, org.id, Number(arg('keep-days') ?? 30))
    console.log(`Restored data stays on live until ${until.toISOString()}`)
  }
  const sum = new Map<string, { restored: number; notRestored: number }>()
  for (const f of list) {
    for (const r of await restoreTenantArchive(db, f, {
      organizationId: org.id,
      from,
      to,
      withSetup: flag('with-setup'),
      apply,
    })) {
      const s = sum.get(r.table) ?? { restored: 0, notRestored: 0 }
      sum.set(r.table, {
        restored: s.restored + r.restored,
        notRestored: s.notRestored + r.notRestored,
      })
    }
  }
  console.table(Object.fromEntries([...sum].filter(([, s]) => s.restored || s.notRestored)))
  console.log(
    `${org.name}: ${apply ? 'restored' : 'would restore'} ${sum.get('sales')?.restored ?? 0} bills from ${list.length} file(s)`
  )
}

async function main() {
  const command = process.argv[2]
  if (command === 'check') {
    const info = await readTenantArchive(path.resolve(arg('file') ?? ''))
    console.log(
      `Good file: ${info.name}, ${info.kind}, written ${info.createdAt}, ${total(info.rows)} rows, ${info.rows.sales ?? 0} bills`
    )
    return
  }
  const db = new PrismaClient()
  try {
    const ref = arg('org')
    const orgs = await db.organization.findMany({
      where: ref
        ? { OR: [{ id: ref }, { code: { equals: ref, mode: 'insensitive' } }] }
        : { databaseMode: 'SHARED' },
      orderBy: { createdAt: 'asc' },
    })
    if (ref && orgs.length !== 1) throw new Error(`Shop not found: ${ref}`)
    if (command === 'nightly') {
      let failed = 0
      for (const org of orgs) {
        try {
          await nightly(db, org)
        } catch (e) {
          failed++
          console.error(`❌ ${org.name}:`, e instanceof Error ? e.message : e)
        }
      }
      if (failed) throw new Error(`${failed} shop(s) failed`)
    } else if (command === 'restore') {
      if (!ref) throw new Error('--org is required')
      await restore(db, orgs[0])
    } else throw new Error('Use nightly, restore or check')
    if (!apply) console.log('Trial run. Add --apply to change the database.')
  } finally {
    await db.$disconnect()
  }
}

main().catch((e) => {
  console.error('❌', e instanceof Error ? e.message : e)
  process.exit(1)
})
