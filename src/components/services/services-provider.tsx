'use client'

import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react'

import { servicesForPage, type ServiceKey } from '@/lib/services/service-catalog'

/** Services on for this user. Null outside the dashboard: nothing is hidden there. */
const ServicesContext = createContext<ReadonlySet<ServiceKey> | null>(null)

export function ServicesProvider({ enabled, children }: { enabled: ServiceKey[]; children: ReactNode }) {
  const key = enabled.join(',')
  // eslint-disable-next-line react-hooks/exhaustive-deps -- same keys, same set
  const value = useMemo(() => new Set(enabled), [key])
  return <ServicesContext.Provider value={value}>{children}</ServicesContext.Provider>
}

/** `const isOn = useServices()`, then `isOn('tally')`. */
export function useServices(): (key: ServiceKey) => boolean {
  const enabled = useContext(ServicesContext)
  return useCallback((key: ServiceKey) => enabled?.has(key) ?? true, [enabled])
}

/** False when the page behind this link belongs to a service that is off. */
export function usePageOn(): (href?: string) => boolean {
  const isOn = useServices()
  return useCallback((href?: string) => !href || servicesForPage(href).every(isOn), [isOn])
}

/** Shows its children only while the service is on. */
export function ServiceGate({ service, children }: { service: ServiceKey; children: ReactNode }) {
  return useServices()(service) ? <>{children}</> : null
}

/** A link or button to another page, hidden when that page's service is off. */
export function PageGate({ href, children }: { href: string; children: ReactNode }) {
  return usePageOn()(href) ? <>{children}</> : null
}
