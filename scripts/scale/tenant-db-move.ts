/**
 * Phase 7 — move one tenant to its own database (or back).
 *
 *   Move:   npx tsx scripts/scale/tenant-db-move.ts --org <id|code> --env TENANT_DB_ACME [--region SA-RIYADH] [--dry-run]
 *   Back:   npx tsx scripts/scale/tenant-db-move.ts --org <id|code> --back
 *   Mirror: npx tsx scripts/scale/tenant-db-move.ts --org <id|code> --sync-mirror
 *   Check:  npx tsx scripts/scale/tenant-db-move.ts --orphans
 *
 * 1. Put the new database URL in .env as TENANT_DB_ACME=postgresql://... (an empty database).
 * 2. Run with --dry-run first: shows how many rows per table would move.
 * 3. Run without --dry-run: creates the schema there, copies the tenant, checks row
 *    counts table by table, and only then switches the tenant to DEDICATED.
 *    Stop the app first (MPharm-Stop.bat) so nobody writes during the copy.
 * The tenant's rows stay in the shared database as a fallback copy (not deleted).
 * --back copies the business data back (tenant rows upserted, missing reference rows added)
 * and switches to SHARED. Users, branches, plans etc. always lived in the shared DB.
 */
import { execSync } from 'child_process'

import { PrismaClient } from '@prisma/client'

import {
  buildTenantCopyPlan,
  CONTROL_PLANE_MODELS,
  copyTenantRows,
  MIRROR_MODELS,
  orphanRows,
  verifyTenantCopy,
} from '../../src/lib/db/tenant-db-copy'

import { arg, flag, loadEnv, redact } from './env'

loadEnv()

async function main() {
  const shared = new PrismaClient()
  try {
    if (flag('orphans')) {
      const o = await orphanRows(shared)
      console.log(o.length ? o : 'No orphan rows: every child row belongs to a tenant.')
      return
    }
    const ref = arg('org')
    if (!ref) throw new Error('--org is required')
    const org = await shared.organization.findFirst({
      where: { OR: [{ id: ref }, { code: { equals: ref, mode: 'insensitive' } }, { slug: { equals: ref, mode: 'insensitive' } }] },
    })
    if (!org) throw new Error(`Organization not found: ${ref}`)
    console.log(`Tenant: ${org.name} (${org.id}) mode=${org.databaseMode} region=${org.dataRegion}`)

    const envName = flag('back') || flag('sync-mirror') ? org.databaseUrlEnv : arg('env')
    if (!envName || !/^[A-Z][A-Z0-9_]*$/.test(envName)) throw new Error('--env must name an environment variable like TENANT_DB_ACME')
    const url = process.env[envName]
    if (!url) throw new Error(`${envName} is not set in .env`)
    if (url === process.env.DATABASE_URL) throw new Error('Dedicated database must differ from DATABASE_URL')
    console.log(`Dedicated DB: ${envName} = ${redact(url)}`)
    const dedicated = new PrismaClient({ datasourceUrl: url })

    try {
      if (flag('sync-mirror')) {
        const r = await copyTenantRows(shared, dedicated, org.id, { models: MIRROR_MODELS, mode: 'upsert' })
        console.table(r)
        return
      }

      if (flag('back')) {
        if (org.databaseMode !== 'DEDICATED') throw new Error('Tenant is not DEDICATED')
        // Control-plane tables were always live in the shared DB: never copy their mirror back.
        // Tenant business rows: upsert (dedicated is newer). Global reference rows: add missing only.
        const control = new Set<string>(CONTROL_PLANE_MODELS)
        const businessPlan = buildTenantCopyPlan().filter((p) => !control.has(p.model))
        const tenantModels = businessPlan.filter((p) => p.scope !== 'GLOBAL').map((p) => p.model)
        const globalModels = businessPlan.filter((p) => p.scope === 'GLOBAL').map((p) => p.model)
        console.log('Copying dedicated data back to the shared database...')
        const r = [
          ...(await copyTenantRows(dedicated, shared, org.id, { models: globalModels, mode: 'insert' })),
          ...(await copyTenantRows(dedicated, shared, org.id, { models: tenantModels, mode: 'upsert' })),
        ]
        const failed = r.filter((x) => x.failed > 0)
        if (failed.length) {
          console.table(failed)
          throw new Error('Some rows could not be copied back; tenant left on DEDICATED')
        }
        await shared.organization.update({ where: { id: org.id }, data: { databaseMode: 'SHARED', dbMovedAt: new Date() } })
        await shared.auditLog.create({ data: { action: 'TENANT_DB_BACK_TO_SHARED', entity: 'Organization', entityId: org.id, metadata: { env: envName } } })
        console.log('✅ Tenant is back on the shared database.')
        return
      }

      const plan = buildTenantCopyPlan()
      if (flag('dry-run')) {
        const v = await verifyTenantCopy(shared, shared, org.id)
        console.table(v.filter((x) => x.source > 0).map((x) => ({ table: x.table, scope: x.scope, rows: x.source })))
        console.log(`${plan.length} tables in plan. Dry run: nothing written.`)
        return
      }
      if (org.databaseMode === 'DEDICATED') throw new Error('Tenant is already DEDICATED (use --sync-mirror or --back)')

      console.log('1/4 Creating schema in the dedicated database...')
      execSync('npx prisma db push --skip-generate', {
        stdio: 'inherit',
        env: { ...process.env, DATABASE_URL: url },
      })
      const existing = await dedicated.organization.count()
      if (existing > 0) throw new Error('Dedicated database is not empty. Use a fresh database.')

      console.log('2/4 Copying rows...')
      const copied = await copyTenantRows(shared, dedicated, org.id, {
        onTable: (r) => r.copied + r.failed > 0 && console.log(`   ${r.table}: ${r.copied}${r.failed ? ` (FAILED ${r.failed})` : ''}`),
      })
      const failed = copied.filter((r) => r.failed > 0)
      if (failed.length) throw new Error(`Rows failed in: ${failed.map((f) => f.table).join(', ')}. Tenant NOT switched.`)

      console.log('3/4 Verifying row counts...')
      const v = await verifyTenantCopy(shared, dedicated, org.id)
      const bad = v.filter((x) => !x.ok)
      if (bad.length) {
        console.table(bad)
        throw new Error('Row counts differ. Tenant NOT switched.')
      }
      console.log(`   ${v.length} tables match.`)
      try {
        execSync('npx prisma db execute --file prisma/rls/tenant-rls.sql --schema prisma/schema.prisma', {
          stdio: 'inherit',
          env: { ...process.env, DATABASE_URL: url },
        })
      } catch {
        console.warn('   Tenant lock (RLS) not applied on the dedicated DB; apply prisma/rls/tenant-rls.sql there.')
      }

      console.log('4/4 Switching tenant to DEDICATED...')
      const region = arg('region') ?? org.dataRegion
      await shared.organization.update({
        where: { id: org.id },
        data: { databaseMode: 'DEDICATED', databaseUrlEnv: envName, dataRegion: region, dbMovedAt: new Date() },
      })
      await shared.auditLog.create({
        data: { action: 'TENANT_DB_MOVED', entity: 'Organization', entityId: org.id, metadata: { env: envName, region, tables: v.length } },
      })
      console.log(`✅ ${org.name} now uses ${envName} (region ${region}). Restart the app so every worker picks it up.`)
    } finally {
      await dedicated.$disconnect()
    }
  } finally {
    await shared.$disconnect()
  }
}

main().catch((e) => {
  console.error('❌', e instanceof Error ? e.message : e)
  process.exit(1)
})
