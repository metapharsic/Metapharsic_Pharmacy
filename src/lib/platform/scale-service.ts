/**
 * Phase 7 owner console data: where each tenant's data lives, residency,
 * enterprise SSO, and backup / restore / load test results.
 */
import { PrismaClient } from '@prisma/client'

import prisma from '@/lib/db/prisma'
import { syncControlPlaneMirror } from '@/lib/db/tenant-db-router'
import { residencyForOrgs } from '@/lib/platform/data-residency'

const REGION_RE = /^(SHARED|[A-Z]{2}-[A-Z0-9-]{2,30})$/

export async function getScaleOverview() {
  const [residency, orgs, sso, runs, countries] = await Promise.all([
    residencyForOrgs(),
    prisma.organization.findMany({ select: { id: true, databaseUrlEnv: true, dbMovedAt: true } }),
    prisma.tenantSsoConfig.findMany({ select: { organizationId: true, issuer: true, enforceSso: true, isActive: true, lastLoginAt: true } }),
    prisma.drTestRun.findMany({ orderBy: { startedAt: 'desc' }, take: 30 }),
    prisma.country.findMany({ select: { code: true, name: true, dataRegion: true, isLaunched: true }, orderBy: [{ launchOrder: 'asc' }, { code: 'asc' }] }),
  ])
  const orgById = new Map(orgs.map((o) => [o.id, o]))
  const ssoById = new Map(sso.map((s) => [s.organizationId, s]))
  const last = (kind: string) => runs.find((r) => r.kind === kind) ?? null
  const lastPassed = (kind: string) => runs.find((r) => r.kind === kind && r.status === 'PASSED') ?? null
  const ser = (r: (typeof runs)[number] | null) =>
    r && { ...r, sizeBytes: r.sizeBytes === null ? null : Number(r.sizeBytes) }
  return {
    tenants: residency.map((r) => ({
      ...r,
      databaseUrlEnv: orgById.get(r.organizationId)?.databaseUrlEnv ?? null,
      envPresent: Boolean(orgById.get(r.organizationId)?.databaseUrlEnv && process.env[orgById.get(r.organizationId)!.databaseUrlEnv!]),
      dbMovedAt: orgById.get(r.organizationId)?.dbMovedAt ?? null,
      sso: ssoById.get(r.organizationId) ?? null,
    })),
    countries,
    dr: {
      lastBackup: ser(last('BACKUP') ?? last('RESTORE_TEST')),
      lastRestoreTest: ser(last('RESTORE_TEST')),
      lastPassedRestoreTest: ser(lastPassed('RESTORE_TEST')),
      lastLoadTest: ser(last('LOAD_TEST')),
      runs: runs.map(ser),
    },
  }
}

export async function setCountryDataRegion(code: string, dataRegion: string) {
  const region = dataRegion.trim().toUpperCase()
  if (!REGION_RE.test(region)) throw new Error('Invalid region: use SHARED or e.g. SA-RIYADH')
  return prisma.country.update({ where: { code: code.toUpperCase() }, data: { dataRegion: region } })
}

/** Refresh the read-only identity/structure mirror in one dedicated tenant database now. */
export async function syncTenantMirrorNow(organizationId: string) {
  const org = await prisma.organization.findUnique({ where: { id: organizationId } })
  if (!org) throw new Error('Invalid organization')
  if (org.databaseMode !== 'DEDICATED' || !org.databaseUrlEnv) throw new Error('Invalid: tenant uses the shared database')
  const url = process.env[org.databaseUrlEnv]
  if (!url) throw new Error(`Invalid: ${org.databaseUrlEnv} is not set on this server`)
  const dedicated = new PrismaClient({ datasourceUrl: url })
  const shared = new PrismaClient()
  try {
    const r = await syncControlPlaneMirror(shared, dedicated, org.id)
    return { tables: r.length, rows: r.reduce((a, b) => a + b.copied, 0), failed: r.reduce((a, b) => a + b.failed, 0) }
  } finally {
    await Promise.all([dedicated.$disconnect(), shared.$disconnect()])
  }
}
