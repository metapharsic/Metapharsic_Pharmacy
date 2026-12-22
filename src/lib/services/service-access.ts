/**
 * Which services a shop has right now. Read from the database every time, so a switch in
 * /platform works at once. For the signed-in user see user-services.ts.
 */
import prisma from '@/lib/db/prisma'
import { organizationCountryCode } from '@/lib/territory/country-code'

import { SERVICE_OFF_CODE, serviceOffMessage, type ServiceKey } from './service-catalog'
import { evaluateService, type ServicePlace, type ServiceRow } from './service-rules'

export class ServiceOffError extends Error {
  readonly code = SERVICE_OFF_CODE
  constructor(key: ServiceKey) {
    super(serviceOffMessage(key))
    this.name = 'ServiceOffError'
  }
}

export interface ShopServices {
  /** One per active branch; a shop with no branch yet has one place for the shop itself. */
  places: ServicePlace[]
  rows: ServiceRow[]
}

export async function loadShopServices(organizationId: string): Promise<ShopServices | null> {
  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: {
      country: true,
      currency: true,
      branches: {
        where: { isActive: true },
        select: {
          id: true,
          zoneId: true,
          legalEntity: { select: { countryCode: true } },
          zone: { select: { territoryId: true, territory: { select: { regionId: true } } } },
        },
      },
    },
  })
  if (!org) return null
  const home = organizationCountryCode(org)
  const places: ServicePlace[] = org.branches.map((b) => ({
    organizationId,
    countryCode: b.legalEntity?.countryCode ?? home,
    branchId: b.id,
    zoneId: b.zoneId,
    territoryId: b.zone?.territoryId ?? null,
    regionId: b.zone?.territory.regionId ?? null,
  }))
  if (places.length === 0) places.push({ organizationId, countryCode: home })
  const countries = [...new Set(places.map((p) => p.countryCode).filter((c): c is string => Boolean(c)))]
  const rows = await prisma.serviceSetting.findMany({
    where: { OR: [{ organizationId }, { level: 'COUNTRY', targetId: { in: countries } }] },
    select: { level: true, targetId: true, serviceKey: true, enabled: true },
  })
  return { places, rows }
}

export function isOnAnywhere(places: ServicePlace[], rows: ServiceRow[], key: ServiceKey): boolean {
  return places.some((p) => evaluateService(key, p, rows).enabled)
}

/** For work without a signed-in user: on in this branch, or in any branch of the shop. */
export async function isServiceOnForShop(organizationId: string, key: ServiceKey, branchId?: string | null): Promise<boolean> {
  const shop = await loadShopServices(organizationId)
  // Not a shop id (platform messages): no switch to follow
  if (!shop) return true
  const branch = branchId ? shop.places.find((p) => p.branchId === branchId) : undefined
  return isOnAnywhere(branch ? [branch] : shop.places, shop.rows, key)
}

/** Same, when only the branch is known. */
export async function isServiceOnForBranch(branchId: string, key: ServiceKey): Promise<boolean> {
  const branch = await prisma.branch.findUnique({ where: { id: branchId }, select: { organizationId: true } })
  return branch ? isServiceOnForShop(branch.organizationId, key, branchId) : true
}

export async function isServiceOnForSale(saleId: string, key: ServiceKey): Promise<boolean> {
  const sale = await prisma.sale.findUnique({ where: { id: saleId }, select: { branchId: true } })
  return sale ? isServiceOnForBranch(sale.branchId, key) : true
}

export async function isServiceOnForPurchase(purchaseId: string, key: ServiceKey): Promise<boolean> {
  const purchase = await prisma.purchase.findUnique({ where: { id: purchaseId }, select: { branchId: true } })
  return purchase ? isServiceOnForBranch(purchase.branchId, key) : true
}
