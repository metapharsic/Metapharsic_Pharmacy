/**
 * Decides if a service is on for one branch. Pure, so the server, the SuperAdmin screen and
 * the tests all use the same answer.
 *
 * 1. Country law first: not available there = off, required there = on.
 * 2. Shop setting, else country default, else the catalog default.
 * 3. Off in the branch's region, territory, zone or the branch itself = off there. These levels
 *    can only narrow: nothing below the shop turns on a service the shop does not have.
 * 4. A service that needs another one is off while that one is off.
 */
import { SERVICES, serviceDefinition, type ServiceKey } from './service-catalog'

export const SERVICE_LEVELS = ['COUNTRY', 'SHOP', 'REGION', 'TERRITORY', 'ZONE', 'BRANCH'] as const
export type ServiceLevel = (typeof SERVICE_LEVELS)[number]

export interface ServiceRow {
  level: string
  targetId: string
  serviceKey: string
  enabled: boolean
}

export interface ServicePlace {
  organizationId: string
  countryCode: string | null
  regionId?: string | null
  territoryId?: string | null
  zoneId?: string | null
  branchId?: string | null
}

export type ServiceReason =
  | 'NOT_IN_COUNTRY'
  | 'REQUIRED_BY_LAW'
  | 'NEEDS_OTHER'
  | 'DEFAULT'
  | ServiceLevel

export interface ServiceState {
  enabled: boolean
  /** The level that decided. */
  reason: ServiceReason
}

export function serviceLock(key: ServiceKey, countryCode: string | null): 'NOT_IN_COUNTRY' | 'REQUIRED_BY_LAW' | null {
  const def = serviceDefinition(key)
  const listed = (list?: string[]) => Boolean(countryCode && list?.includes(countryCode))
  if (def.countries && !listed(def.countries)) return 'NOT_IN_COUNTRY'
  if (listed(def.requiredIn)) return 'REQUIRED_BY_LAW'
  return null
}

export function evaluateService(key: ServiceKey, place: ServicePlace, rows: ServiceRow[]): ServiceState {
  const lock = serviceLock(key, place.countryCode)
  if (lock) return { enabled: lock === 'REQUIRED_BY_LAW', reason: lock }

  const def = serviceDefinition(key)
  const at = (level: ServiceLevel, targetId?: string | null) =>
    targetId ? rows.find((r) => r.serviceKey === key && r.level === level && r.targetId === targetId) : undefined

  const shop = at('SHOP', place.organizationId)
  const country = at('COUNTRY', place.countryCode)
  const state: ServiceState = shop
    ? { enabled: shop.enabled, reason: 'SHOP' }
    : country
      ? { enabled: country.enabled, reason: 'COUNTRY' }
      : { enabled: def.defaultOn !== false, reason: 'DEFAULT' }
  if (!state.enabled) return state

  const inside: [ServiceLevel, string | null | undefined][] = [
    ['REGION', place.regionId],
    ['TERRITORY', place.territoryId],
    ['ZONE', place.zoneId],
    ['BRANCH', place.branchId],
  ]
  for (const [level, id] of inside) {
    if (at(level, id)?.enabled === false) return { enabled: false, reason: level }
  }
  if (def.needs?.some((n) => !evaluateService(n, place, rows).enabled)) {
    return { enabled: false, reason: 'NEEDS_OTHER' }
  }
  return state
}

/** Services on in at least one of these places. */
export function enabledServices(places: ServicePlace[], rows: ServiceRow[]): ServiceKey[] {
  return SERVICES.map((s) => s.key).filter((key) => places.some((p) => evaluateService(key, p, rows).enabled))
}
