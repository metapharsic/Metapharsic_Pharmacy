'use client'

import { usePathname } from 'next/navigation'
import { useEffect } from 'react'

const CHECK_MS = 60_000

/**
 * Moving between dashboard pages does not run the layout again, and a counter screen can stay open
 * all day. This sends the user out when their shop is suspended, expired or their account is closed.
 */
export function AccessWatcher() {
  const pathname = usePathname()

  useEffect(() => {
    let stopped = false
    const check = async () => {
      try {
        const res = await fetch('/api/auth/access', { cache: 'no-store' })
        if (!res.ok) return
        const { redirect } = (await res.json()) as { redirect: string | null }
        if (redirect && !stopped) window.location.href = redirect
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
  }, [pathname])

  return null
}
