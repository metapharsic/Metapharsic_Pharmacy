'use client'

import { Clock, GitBranch, Lock, LogOut, ShieldAlert, Unlock } from 'lucide-react'
import { useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import type { SupportSessionContext } from '@/lib/auth/support-session'
import { useI18n } from '@/lib/i18n/i18n-context'
import type { TerritoryCode } from '@/lib/territory/territory-config'

interface SupportModeBannerProps {
  supportContext?: SupportSessionContext | null
}

interface BranchOption {
  id: string
  name: string
  code: string | null
}

export function SupportModeBanner({ supportContext }: SupportModeBannerProps) {
  const { setTerritory } = useI18n()
  const [exiting, setExiting] = useState(false)
  const [extending, setExtending] = useState(false)
  const [togglingMode, setTogglingMode] = useState(false)
  const [switchingBranch, setSwitchingBranch] = useState(false)
  const [mode, setMode] = useState<'READ_ONLY' | 'TROUBLESHOOT'>(supportContext?.mode ?? 'READ_ONLY')
  const [expiresAt, setExpiresAt] = useState<number>(supportContext?.expiresAt ?? 0)
  const [branches, setBranches] = useState<BranchOption[]>([])
  const [remainingText, setRemainingText] = useState<string>('')

  useEffect(() => {
    if (supportContext?.expiresAt) {
      setExpiresAt(supportContext.expiresAt)
    }
    if (supportContext?.mode) {
      setMode(supportContext.mode)
    }
  }, [supportContext?.expiresAt, supportContext?.mode])

  useEffect(() => {
    if (!supportContext?.active) return
    if (
      supportContext.territoryCode &&
      ['SA', 'OM', 'BH', 'QA', 'MV', 'IN'].includes(supportContext.territoryCode)
    ) {
      setTerritory(supportContext.territoryCode as TerritoryCode)
    }

    fetch('/api/platform/support-mode')
      .then((r) => r.json())
      .then((json: { branches?: BranchOption[] }) => {
        if (Array.isArray(json.branches)) {
          setBranches(json.branches)
        }
      })
      .catch(() => {})
  }, [supportContext?.active, supportContext?.territoryCode, setTerritory])

  useEffect(() => {
    if (!supportContext?.active || !expiresAt) return

    const updateCountdown = () => {
      const ms = Math.max(0, expiresAt - Date.now())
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
  }, [supportContext?.active, expiresAt])

  const handleExtend = async () => {
    setExtending(true)
    try {
      const res = await fetch('/api/platform/support-mode', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ extendMinutes: 15 }),
      })
      const json = (await res.json()) as { success?: boolean; context?: SupportSessionContext }
      if (res.ok && json.success && json.context?.expiresAt) {
        setExpiresAt(json.context.expiresAt)
      }
    } finally {
      setExtending(false)
    }
  }

  const handleBranchSwitch = async (nextBranchId: string) => {
    if (!nextBranchId || nextBranchId === supportContext?.branchId) return
    setSwitchingBranch(true)
    try {
      const res = await fetch('/api/platform/support-mode', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ branchId: nextBranchId }),
      })
      if (res.ok) {
        window.location.reload()
      }
    } finally {
      setSwitchingBranch(false)
    }
  }

  const handleToggleMode = async () => {
    const nextMode = mode === 'READ_ONLY' ? 'TROUBLESHOOT' : 'READ_ONLY'
    setTogglingMode(true)
    try {
      const res = await fetch('/api/platform/support-mode', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: nextMode }),
      })
      const json = (await res.json()) as { success?: boolean; context?: SupportSessionContext }
      if (res.ok && json.success) {
        setMode(json.context?.mode ?? nextMode)
      }
    } finally {
      setTogglingMode(false)
    }
  }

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
        <span
          className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase ${
            mode === 'READ_ONLY'
              ? 'bg-sky-500/20 text-sky-900 dark:text-sky-200'
              : 'bg-rose-500/20 text-rose-900 dark:text-rose-200'
          }`}
        >
          {mode === 'READ_ONLY' ? 'READ-ONLY' : 'TROUBLESHOOT'}
        </span>
        <span className="text-border">|</span>
        <span className="font-semibold truncate">
          Entity: {supportContext.organizationName}
        </span>
        <span className="hidden lg:inline text-muted-foreground">
          (Reason: &ldquo;{supportContext.reason}&rdquo;)
        </span>
        {remainingText && (
          <span className="rounded bg-amber-600/20 px-1.5 py-0.5 font-mono text-[11px] font-semibold">
            Expires {remainingText}
          </span>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {branches.length > 1 && (
          <div className="flex items-center gap-1">
            <GitBranch className="h-3.5 w-3.5 text-amber-700 dark:text-amber-300" />
            <Select
              value={supportContext.branchId || undefined}
              onValueChange={(v) => void handleBranchSwitch(v)}
              disabled={switchingBranch}
            >
              <SelectTrigger className="h-7 w-[180px] border-amber-600/40 bg-background/80 text-xs">
                <SelectValue placeholder="Select branch" />
              </SelectTrigger>
              <SelectContent>
                {branches.map((b) => (
                  <SelectItem key={b.id} value={b.id} className="text-xs">
                    {b.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
        <Button
          size="sm"
          variant="outline"
          disabled={togglingMode}
          onClick={() => void handleToggleMode()}
          className="h-7 gap-1 border-amber-600/40 bg-background/80 text-xs font-semibold hover:bg-amber-500/20"
          title={
            mode === 'READ_ONLY'
              ? 'Switch to Troubleshoot mode to allow write operations (audited)'
              : 'Lock to Read-Only safe observation mode (audited)'
          }
        >
          {mode === 'READ_ONLY' ? <Unlock className="h-3 w-3" /> : <Lock className="h-3 w-3" />}
          {togglingMode ? 'Updating...' : mode === 'READ_ONLY' ? 'Enable Writes' : 'Lock Read-Only'}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={extending}
          onClick={() => void handleExtend()}
          className="h-7 gap-1 border-amber-600/40 bg-background/80 text-xs font-semibold hover:bg-amber-500/20"
          title="Extend Support View by 15 minutes (audited)"
        >
          <Clock className="h-3 w-3" />
          {extending ? 'Extending...' : '+15m'}
        </Button>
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
    </div>
  )
}
