'use client'

import { LayoutGrid, Lock } from 'lucide-react'
import { useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'

interface LaunchableApp {
  code: string
  name: string
  canOpen: boolean
  reason: string | null
}

const REASON_TEXT: Record<string, string> = {
  NOT_SUBSCRIBED: 'Not in your plan',
  NO_APP_ROLE: 'Ask your owner for access',
  NOT_DEPLOYED: 'Coming soon',
  TENANT_SUSPENDED: 'Account suspended',
  SUBSCRIPTION_EXPIRED: 'Subscription expired',
  NO_TENANT: 'Use support mode',
}

/** Phase 6: open the other Metapharsic apps with the same login (one-time launch code). */
export function AppSwitcher() {
  const [apps, setApps] = useState<LaunchableApp[] | null>(null)

  useEffect(() => {
    let alive = true
    fetch('/api/platform/apps/mine')
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { data?: LaunchableApp[] } | null) => alive && setApps(j?.data ?? []))
      .catch(() => alive && setApps([]))
    return () => {
      alive = false
    }
  }, [])

  // Only Pharmacy registered for this tenant → nothing to switch to.
  const others = (apps ?? []).filter((a) => a.code !== 'PHARMACY')
  if (others.length === 0) return null

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" size="icon" className="h-8.5 w-8.5 rounded-lg border-border/70" aria-label="Open other apps" title="Other Metapharsic apps">
          <LayoutGrid className="h-4 w-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 p-2">
        <p className="px-2 pb-2 text-xs font-medium text-muted-foreground">Metapharsic apps</p>
        {others.map((a) =>
          a.canOpen ? (
            <a
              key={a.code}
              href={`/api/platform/apps/launch?code=${encodeURIComponent(a.code)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="block rounded-md px-2 py-2 text-sm hover:bg-muted"
            >
              {a.name}
            </a>
          ) : (
            <div key={a.code} className="flex items-center justify-between rounded-md px-2 py-2 text-sm text-muted-foreground">
              <span>{a.name}</span>
              <span className="flex items-center gap-1 text-xs">
                <Lock className="h-3 w-3" />
                {REASON_TEXT[a.reason ?? ''] ?? a.reason}
              </span>
            </div>
          )
        )}
      </PopoverContent>
    </Popover>
  )
}
