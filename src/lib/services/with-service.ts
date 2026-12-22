import { NextResponse } from 'next/server'

import { SERVICE_OFF_CODE, serviceOffMessage, type ServiceKey } from './service-catalog'
import { getUserServices, isServiceOn } from './user-services'

/** Branch the request is about, so an owner of many branches cannot use a service where it is off. */
async function requestBranchId(req: unknown): Promise<string | null> {
  if (!(req instanceof Request)) return null
  const fromUrl = new URL(req.url).searchParams.get('branchId')
  if (fromUrl) return fromUrl
  if (req.method === 'GET' || !req.headers.get('content-type')?.includes('application/json')) return null
  try {
    const body = (await req.clone().json()) as { branchId?: unknown } | null
    return typeof body?.branchId === 'string' ? body.branchId : null
  } catch {
    return null
  }
}

/** 403 answer when any of these services is off for the signed-in user, else null. */
export async function serviceBlock(keys: ServiceKey[], req?: unknown): Promise<NextResponse | null> {
  const services = await getUserServices()
  // Not signed in: the route itself answers 401
  if (!services || services.all) return null
  const branchId = await requestBranchId(req)
  const off = keys.find((key) => !isServiceOn(services, key, branchId))
  if (!off) return null
  const message = serviceOffMessage(off)
  return NextResponse.json(
    { success: false, message, error: { code: SERVICE_OFF_CODE, service: off, message } },
    { status: 403 }
  )
}

/** Wrap an API route handler: it runs only while the service (or all of them) is on. */
export function withService<A extends unknown[], R>(key: ServiceKey | ServiceKey[], handler: (...args: A) => Promise<R> | R) {
  return async (...args: A): Promise<R | NextResponse> => (await serviceBlock([key].flat(), args[0])) ?? handler(...args)
}
