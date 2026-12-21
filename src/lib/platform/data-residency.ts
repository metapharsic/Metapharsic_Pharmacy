/**
 * Phase 7 — data residency (D20). Country.dataRegion = SHARED means data may
 * live on the shared platform server. Any other value (e.g. "SA-RIYADH") means
 * tenants with a legal entity in that country must keep their business data in
 * a DEDICATED database in that region (Organization.dataRegion).
 */
import prisma from '@/lib/db/prisma'

export interface ResidencyStatus {
  organizationId: string
  name: string
  databaseMode: string
  dataRegion: string
  requiredRegions: { country: string; region: string }[]
  ok: boolean
  problem: string | null
}

export function evaluateResidency(
  org: { databaseMode: string; dataRegion: string; databaseUrlEnv: string | null },
  countries: { code: string; dataRegion: string }[]
): { ok: boolean; problem: string | null; required: { country: string; region: string }[] } {
  const required = countries.filter((c) => c.dataRegion && c.dataRegion !== 'SHARED').map((c) => ({ country: c.code, region: c.dataRegion }))
  if (!required.length) return { ok: true, problem: null, required }
  const regions = [...new Set(required.map((r) => r.region))]
  if (regions.length > 1) {
    return { ok: false, problem: `Legal entities need different regions (${regions.join(', ')}). Split into one tenant per region.`, required }
  }
  if (org.databaseMode !== 'DEDICATED' || !org.databaseUrlEnv) {
    return { ok: false, problem: `Needs a dedicated database in ${regions[0]}`, required }
  }
  if (org.dataRegion !== regions[0]) {
    return { ok: false, problem: `Database is in ${org.dataRegion}, must be in ${regions[0]}`, required }
  }
  return { ok: true, problem: null, required }
}

export async function residencyForOrgs(where: { countryCode?: string } = {}): Promise<ResidencyStatus[]> {
  const orgs = await prisma.organization.findMany({
    where: where.countryCode ? { legalEntities: { some: { countryCode: where.countryCode } } } : {},
    select: {
      id: true,
      name: true,
      databaseMode: true,
      dataRegion: true,
      databaseUrlEnv: true,
      legalEntities: { where: { isActive: true }, select: { country: { select: { code: true, dataRegion: true } } } },
    },
    orderBy: { name: 'asc' },
  })
  return orgs.map((o) => {
    const countries = [...new Map(o.legalEntities.map((le) => [le.country.code, le.country])).values()]
    const r = evaluateResidency(o, countries)
    return {
      organizationId: o.id,
      name: o.name,
      databaseMode: o.databaseMode,
      dataRegion: o.dataRegion,
      requiredRegions: r.required,
      ok: r.ok,
      problem: r.problem,
    }
  })
}
