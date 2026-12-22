'use client'

import { usePathname, useRouter } from 'next/navigation'
import { useEffect } from 'react'

import type { ServiceKey } from '@/lib/services/service-catalog'


const CHECK_MS = 60_000

/**
 * Moving between dashboard pages does not run the layout again, and a counter screen can stay open
 * all day. This sends the user out when their shop is suspended, expired or their account is closed,
 * and redraws the menu and buttons when SuperAdmin turns a service on or off.
 */
export function AccessWatcher({ services }: { services: ServiceKey[] }) {
  const pathname = usePathname()
  const router = useRouter()
  const shown = services.join(',')

  useEffect(() => {
    let stopped = false
    const check = async () => {
      try {
        const res = await fetch('/api/auth/access', { cache: 'no-store' })
        if (!res.ok) return
        const { redirect, services: now } = (await res.json()) as { redirect: string | null; services?: ServiceKey[] }
        if (stopped) return
        if (redirect) window.location.href = redirect
        // refresh() keeps what the cashier has typed; only the server parts are drawn again
        else if (now && now.join(',') !== shown) router.refresh()
      } catch {
        // Offline: keep the page, the server refuses requests on its own
      }
    }
    void check()
    const timer = setInterval(() => void check(), CHECK_MS)
    return () => {
      stopped = true
      clearInterval(timer)
    }
  }, [pathname, router, shown])

  return null
}
