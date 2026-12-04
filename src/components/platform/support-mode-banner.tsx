'use client'

import { LogOut, ShieldAlert } from 'lucide-react'
import { useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import type { SupportSessionContext } from '@/lib/auth/support-session'
import { useI18n } from '@/lib/i18n/i18n-context'
import type { TerritoryCode } from '@/lib/territory/territory-config'

interface SupportModeBannerProps {
  supportContext?: SupportSessionContext | null
}

export function SupportModeBanner({ supportContext }: SupportModeBannerProps) {
  const { setTerritory } = useI18n()
  const [exiting, setExiting] = useState(false)
  const [remainingText, setRemainingText] = useState<string>('')

  useEffect(() => {
    if (!supportContext?.active) return
    if (
      supportContext.territoryCode &&
      ['SA', 'OM', 'BH', 'QA', 'MV', 'IN'].includes(supportContext.territoryCode)
    ) {
      setTerritory(supportContext.territoryCode as TerritoryCode)
    }

    const updateCountdown = () => {
      const ms = Math.max(0, supportContext.expiresAt - Date.now())
      const totalSec = Math.floor(ms / 1000)
      const mins = Math.floor(totalSec / 60)
      const secs = totalSec % 60
      setRemainingText(`${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`)
      if (ms === 0) {
        void handleExit()
      }
    }

    updateCountdown()
    const timer = setInterval(updateCountdown, 1000)
    return () => clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supportContext?.active, supportContext?.expiresAt, supportContext?.territoryCode])

  const handleExit = async () => {
    setExiting(true)
    try {
      await fetch('/api/platform/support-mode', { method: 'DELETE' })
    } catch {
      // Proceed to platform regardless
    } finally {
      window.location.href = '/platform'
    }
  }

  if (!supportContext?.active) return null

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/40 bg-amber-500/15 px-4 py-2 text-xs text-amber-950 dark:text-amber-100">
      <div className="flex flex-wrap items-center gap-2 min-w-0">
        <ShieldAlert className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
        <span className="font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300">
          Audited Support View
        </span>
        <span className="text-border">|</span>
        <span className="font-semibold truncate">
          Entity: {supportContext.organizationName}
        </span>
        <span className="hidden sm:inline text-muted-foreground">
          (Reason: &ldquo;{supportContext.reason}&rdquo;)
        </span>
        {remainingText && (
          <span className="rounded bg-amber-600/20 px-1.5 py-0.5 font-mono text-[11px] font-semibold">
            Expires {remainingText}
          </span>
        )}
      </div>
      <Button
        size="sm"
        variant="outline"
        disabled={exiting}
        onClick={() => void handleExit()}
        className="h-7 gap-1.5 border-amber-600/40 bg-background/80 text-xs font-semibold hover:bg-amber-500/20"
      >
        <LogOut className="h-3.5 w-3.5" />
        {exiting ? 'Exiting...' : 'Exit Support View'}
      </Button>
    </div>
  )
}
