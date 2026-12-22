/**
 * Which services the signed-in user has right now, without a new login after a change.
 */
import { cache as reactCache } from 'react'

import { getSession } from '@/lib/auth/auth-helpers'
import prisma from '@/lib/db/prisma'
import { getManagedBranchIds } from '@/lib/organization/territory-structure-service'

import { isOnAnywhere, loadShopServices, type ShopServices } from './service-access'
import { SERVICE_KEYS, type ServiceKey } from './service-catalog'
import { enabledServices } from './service-rules'

const cache = typeof reactCache === 'function' ? reactCache : <T,>(fn: T): T => fn

export interface UserServices extends ShopServices {
  /** Platform SuperAdmin outside support view: nothing is closed. */
  all: boolean
}

const NONE: UserServices = { all: false, places: [], rows: [] }

/** Services of the signed-in user; null when nobody is signed in. */
export const getUserServices = cache(async (): Promise<UserServices | null> => {
  const user = (await getSession())?.user
  if (!user) return null
  if (user.isSuperAdmin) return { ...NONE, all: true }

  let organizationId = user.organizationId ?? null
  if (!organizationId && user.branchId) {
    const branch = await prisma.branch.findUnique({ where: { id: user.branchId }, select: { organizationId: true } })
    organizationId = branch?.organizationId ?? null
  }
  if (!organizationId) return NONE
  const shop = await loadShopServices(organizationId)
  if (!shop) return NONE

  let places = shop.places
  if (user.branchId) {
    const own = places.filter((p) => p.branchId === user.branchId)
    if (own.length) places = own
  } else if (!user.roles?.some((r) => r === 'owner' || r === 'admin')) {
    // Territory and zone managers follow the branches they manage
    const managed = await getManagedBranchIds(user.id, organizationId)
    if (managed) places = places.filter((p) => p.branchId && managed.includes(p.branchId))
  }
  return { all: false, places, rows: shop.rows }
})

export function listEnabled(services: UserServices | null): ServiceKey[] {
  if (!services) return []
  return services.all ? [...SERVICE_KEYS] : enabledServices(services.places, services.rows)
}

/** On for this user. With a branch id of their shop, on in that branch. */
export function isServiceOn(services: UserServices, key: ServiceKey, branchId?: string | null): boolean {
  if (services.all) return true
  const branch = branchId ? services.places.find((p) => p.branchId === branchId) : undefined
  return isOnAnywhere(branch ? [branch] : services.places, services.rows, key)
}
