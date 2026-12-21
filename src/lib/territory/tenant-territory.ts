/**
 * Which country/currency a tenant's figures are in.
 *
 * Source of truth is the LEGAL ENTITY (Phase 1/2): the branch's legal entity first,
 * then the tenant's only legal-entity country. Organization.country / .currency are
 * old free-text fields that default to "India" / "INR", so they are only the last
 * fallback. A tenant with legal entities in several currencies is MIXED.
 */
import prisma from '@/lib/db/prisma'

import type { TerritoryCode } from './territory-config'

const CURRENCY_TO_TERRITORY: Record<string, TerritoryCode> = { INR: 'IN', OMR: 'OM', BHD: 'BH', SAR: 'SA', QAR: 'QA', MVR: 'MV' }
const KNOWN: TerritoryCode[] = ['IN', 'OM', 'BH', 'SA', 'QA', 'MV']

/** ISO-2 code, currency code or free-text country name → territory. */
export function toTerritoryCode(value?: string | null): TerritoryCode | null {
  if (!value) return null
  const v = value.trim().toUpperCase()
  if ((KNOWN as string[]).includes(v)) return v as TerritoryCode
  if (CURRENCY_TO_TERRITORY[v]) return CURRENCY_TO_TERRITORY[v]
  const l = v.toLowerCase()
  if (l.includes('oman')) return 'OM'
  if (l.includes('bahrain')) return 'BH'
  if (l.includes('saudi') || l === 'ksa') return 'SA'
  if (l.includes('qatar')) return 'QA'
  if (l.includes('maldives')) return 'MV'
  if (l.includes('india') || l === 'bharat') return 'IN'
  return null
}

export async function resolveTenantTerritory(input: { organizationId: string; branchId?: string | null }): Promise<TerritoryCode> {
  if (input.branchId) {
    const b = await prisma.branch.findFirst({
      where: { id: input.branchId, organizationId: input.organizationId },
      select: { legalEntity: { select: { countryCode: true } } },
    })
    const t = toTerritoryCode(b?.legalEntity?.countryCode)
    if (t) return t
  }
  const les = await prisma.legalEntity.findMany({
    where: { organizationId: input.organizationId, isActive: true },
    select: { countryCode: true },
    distinct: ['countryCode'],
  })
  if (les.length === 1) {
    const t = toTerritoryCode(les[0].countryCode)
    if (t) return t
  }
  const org = await prisma.organization.findUnique({ where: { id: input.organizationId }, select: { country: true, currency: true } })
  return toTerritoryCode(org?.currency) ?? toTerritoryCode(org?.country) ?? 'IN'
}

/** Currency of each tenant's legal entities: one code, 'MIXED', or the old org.currency when it has none. */
export async function tenantCurrencies(orgs: { id: string; currency?: string | null }[]): Promise<Map<string, string>> {
  const rows = await prisma.legalEntity.findMany({
    where: { organizationId: { in: orgs.map((o) => o.id) }, isActive: true },
    select: { organizationId: true, currency: true },
  })
  const byOrg = new Map<string, Set<string>>()
  for (const r of rows) {
    const set = byOrg.get(r.organizationId) ?? new Set<string>()
    set.add(r.currency.toUpperCase())
    byOrg.set(r.organizationId, set)
  }
  const out = new Map<string, string>()
  for (const o of orgs) {
    const set = byOrg.get(o.id)
    out.set(o.id, !set || set.size === 0 ? (o.currency || 'INR').toUpperCase() : set.size === 1 ? [...set][0] : 'MIXED')
  }
  return out
}
