/**
 * SuperAdmin side of the service switches: read everything, change one switch, and save the
 * choices made while onboarding a shop. Callers must have checked requireSuperAdmin().
 */
import type { Prisma } from '@prisma/client'

import prisma from '@/lib/db/prisma'
import { countryCodeFromName } from '@/lib/territory/country-code'

import { loadShopServices } from './service-access'
import { isServiceKey, serviceDefinition, type ServiceKey } from './service-catalog'
import { SERVICE_LEVELS, serviceLock, type ServiceLevel, type ServicePlace, type ServiceRow } from './service-rules'

export class ServiceAdminError extends Error {
  constructor(
    message: string,
    public readonly code: 'VALIDATION' | 'NOT_FOUND' = 'VALIDATION'
  ) {
    super(message)
  }
}

const ROW = { level: true, targetId: true, serviceKey: true, enabled: true } as const

export async function getServiceDefaults() {
  const [countries, rows, shops] = await Promise.all([
    prisma.country.findMany({ orderBy: { name: 'asc' }, select: { code: true, name: true } }),
    prisma.serviceSetting.findMany({ where: { level: 'COUNTRY' }, select: ROW }),
    prisma.organization.findMany({
      orderBy: { name: 'asc' },
      select: { id: true, code: true, name: true },
    }),
  ])
  return { countries, rows: rows as ServiceRow[], shops }
}

export interface ServiceAreaNode {
  level: Exclude<ServiceLevel, 'COUNTRY'>
  id: string
  name: string
  children: ServiceAreaNode[]
}

export interface ShopServiceView {
  shop: { id: string; code: string | null; name: string }
  /** Shop, then its regions, territories, zones and branches. */
  tree: ServiceAreaNode
  places: ServicePlace[]
  rows: ServiceRow[]
}

export async function getShopServiceView(organizationId: string): Promise<ShopServiceView> {
  const [org, services] = await Promise.all([
    prisma.organization.findUnique({
      where: { id: organizationId },
      select: {
        id: true,
        code: true,
        name: true,
        branches: { where: { isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true, zoneId: true } },
        regions: {
          orderBy: { name: 'asc' },
          select: {
            id: true,
            name: true,
            territories: {
              orderBy: { name: 'asc' },
              select: { id: true, name: true, zones: { orderBy: { name: 'asc' }, select: { id: true, name: true } } },
            },
          },
        },
      },
    }),
    loadShopServices(organizationId),
  ])
  if (!org || !services) throw new ServiceAdminError('Shop not found', 'NOT_FOUND')

  const branches = (zoneId: string | null): ServiceAreaNode[] =>
    org.branches
      .filter((b) => b.zoneId === zoneId)
      .map((b) => ({ level: 'BRANCH', id: b.id, name: b.name, children: [] }))
  const tree: ServiceAreaNode = {
    level: 'SHOP',
    id: org.id,
    name: org.name,
    children: [
      ...org.regions.map((r) => ({
        level: 'REGION' as const,
        id: r.id,
        name: r.name,
        children: r.territories.map((t) => ({
          level: 'TERRITORY' as const,
          id: t.id,
          name: t.name,
          children: t.zones.map((z) => ({ level: 'ZONE' as const, id: z.id, name: z.name, children: branches(z.id) })),
        })),
      })),
      ...branches(null),
    ],
  }
  return { shop: { id: org.id, code: org.code, name: org.name }, tree, ...services }
}

/** Shop that owns the target; null for a country. Throws when the target does not exist. */
async function targetShop(level: ServiceLevel, targetId: string): Promise<string | null> {
  const select = { organizationId: true } as const
  const where = { id: targetId }
  switch (level) {
    case 'COUNTRY': {
      if (await prisma.country.findUnique({ where: { code: targetId }, select: { code: true } })) return null
      break
    }
    case 'SHOP': {
      const org = await prisma.organization.findUnique({ where, select: { id: true } })
      if (org) return org.id
      break
    }
    default: {
      const row =
        level === 'REGION'
          ? await prisma.region.findUnique({ where, select })
          : level === 'TERRITORY'
            ? await prisma.territory.findUnique({ where, select })
            : level === 'ZONE'
              ? await prisma.zone.findUnique({ where, select })
              : await prisma.branch.findUnique({ where, select })
      if (row) return row.organizationId
    }
  }
  throw new ServiceAdminError(`${level.toLowerCase()} not found`, 'NOT_FOUND')
}

/** Refuses a switch the law does not allow in any of these countries. */
function assertAllowed(key: ServiceKey, enabled: boolean, countries: (string | null)[]) {
  const label = serviceDefinition(key).label
  const locks = countries.map((c) => serviceLock(key, c))
  if (enabled && locks.length && locks.every((l) => l === 'NOT_IN_COUNTRY')) {
    throw new ServiceAdminError(`${label} is not available in this country`)
  }
  if (!enabled && locks.length && locks.every((l) => l === 'REQUIRED_BY_LAW')) {
    throw new ServiceAdminError(`${label} is required by law here and cannot be turned off`)
  }
}

const AREA_FIELD = { REGION: 'regionId', TERRITORY: 'territoryId', ZONE: 'zoneId', BRANCH: 'branchId' } as const

export interface ServiceChange {
  level: ServiceLevel
  targetId: string
  serviceKey: ServiceKey
  /** null removes the setting, so the level above decides again. */
  enabled: boolean | null
}

export function parseServiceChange(body: unknown): ServiceChange {
  const b = (body ?? {}) as Record<string, unknown>
  if (!(SERVICE_LEVELS as readonly unknown[]).includes(b.level)) throw new ServiceAdminError('Unknown level')
  if (typeof b.targetId !== 'string' || !b.targetId) throw new ServiceAdminError('Choose where to change it')
  if (!isServiceKey(b.serviceKey)) throw new ServiceAdminError('Unknown service')
  if (b.enabled !== null && typeof b.enabled !== 'boolean') throw new ServiceAdminError('enabled must be true, false or null')
  return { level: b.level as ServiceLevel, targetId: b.targetId, serviceKey: b.serviceKey, enabled: b.enabled }
}

export async function setService(change: ServiceChange, actorId: string | null): Promise<void> {
  const { level, targetId, serviceKey } = change
  const organizationId = await targetShop(level, targetId)

  if (change.enabled !== null) {
    let countries: (string | null)[] = [targetId]
    if (organizationId) {
      let places = (await loadShopServices(organizationId))?.places ?? []
      if (level !== 'SHOP' && level !== 'COUNTRY') places = places.filter((p) => p[AREA_FIELD[level]] === targetId)
      countries = places.map((p) => p.countryCode)
    }
    assertAllowed(serviceKey, change.enabled, countries)
  }

  // Below the shop only "off" means something; "on" is the same as no setting
  const inside = level !== 'COUNTRY' && level !== 'SHOP'
  const enabled = inside && change.enabled ? null : change.enabled
  const where = { level_targetId_serviceKey: { level, targetId, serviceKey } }

  await prisma.$transaction(async (tx) => {
    const before = await tx.serviceSetting.findUnique({ where, select: { enabled: true } })
    if (enabled === null) {
      await tx.serviceSetting.deleteMany({ where: { level, targetId, serviceKey } })
    } else {
      await tx.serviceSetting.upsert({
        where,
        update: { enabled, updatedById: actorId },
        create: { level, targetId, serviceKey, enabled, organizationId, updatedById: actorId },
      })
    }
    await tx.auditLog.create({
      data: {
        action: 'SERVICE_CHANGED',
        entity: 'ServiceSetting',
        entityId: targetId,
        userId: actorId,
        oldData: { enabled: before?.enabled ?? null },
        newData: { level, targetId, serviceKey, enabled, organizationId },
      },
    })
  })
}

/** Services picked while onboarding: { service: on or off }. Unpicked ones follow the country default. */
export type ServiceChoices = Partial<Record<ServiceKey, boolean>>

export function parseServiceChoices(input: unknown, countryCode: string): ServiceChoices {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new ServiceAdminError('Services must be a list of on/off choices')
  const out: ServiceChoices = {}
  for (const [key, enabled] of Object.entries(input)) {
    if (!isServiceKey(key)) throw new ServiceAdminError(`Unknown service ${key}`)
    if (typeof enabled !== 'boolean') throw new ServiceAdminError(`${key} must be on or off`)
    assertAllowed(key, enabled, [countryCodeFromName(countryCode)])
    out[key] = enabled
  }
  return out
}

/** Writes the onboarding choices as the new shop's own settings. */
export async function applyServiceChoices(organizationId: string, choices: Prisma.JsonValue | null, actorId: string | null) {
  const picked = Object.entries((choices ?? {}) as Record<string, unknown>)
  const data = picked.flatMap(([serviceKey, enabled]) =>
    isServiceKey(serviceKey) && typeof enabled === 'boolean'
      ? [{ level: 'SHOP', targetId: organizationId, organizationId, serviceKey, enabled, updatedById: actorId }]
      : []
  )
  if (!data.length) return
  await prisma.serviceSetting.createMany({ data, skipDuplicates: true })
  await prisma.auditLog.create({
    data: {
      action: 'SERVICE_CHANGED',
      entity: 'ServiceSetting',
      entityId: organizationId,
      userId: actorId,
      newData: { level: 'SHOP', fromOnboarding: true, services: Object.fromEntries(picked) as Prisma.InputJsonObject },
    },
  })
}
