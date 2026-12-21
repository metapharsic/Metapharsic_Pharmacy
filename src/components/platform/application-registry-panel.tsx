'use client'

import { AppWindow, Loader2, RefreshCw, Users, Wrench } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import type { ApplicationRegistryRow } from '@/lib/platform/app-heartbeat-service'
import { cn } from '@/lib/utils/cn'

const STATUS_STYLE: Record<string, string> = {
  HEALTHY: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
  DEGRADED: 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400',
  MAJOR_INCIDENT: 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-400',
  OFFLINE: 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-400',
  MAINTENANCE: 'border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-400',
  NOT_DEPLOYED: 'border-slate-400/40 bg-slate-500/10 text-slate-600 dark:text-slate-400',
}

function ago(iso: string | null): string {
  if (!iso) return 'never'
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000))
  if (s < 60) return `${s}s ago`
  if (s < 3600) return `${Math.round(s / 60)}m ago`
  if (s < 86400) return `${Math.round(s / 3600)}h ago`
  return `${Math.round(s / 86400)}d ago`
}

/** Owner console: every registered application with health, live users and tenants. */
interface ActiveUsers {
  windowMinutes: number
  measuredAt: string
  byTenant: { organizationId: string | null; name: string; countries: string[]; activeUsers: number }[]
  byCountry: { country: string; activeUsers: number }[]
}

export function ApplicationRegistryPanel() {
  const [apps, setApps] = useState<ApplicationRegistryRow[] | null>(null)
  const [active, setActive] = useState<ActiveUsers | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/platform/applications', { cache: 'no-store' })
      const json = (await res.json()) as { success?: boolean; data?: unknown; pharmacyActiveUsers?: ActiveUsers; error?: { message?: string } }
      if (!res.ok || !json.success) throw new Error(json.error?.message || 'Failed to load applications')
      setApps(json.data as ApplicationRegistryRow[])
      setActive(json.pharmacyActiveUsers ?? null)
      setError(null)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
    const t = setInterval(() => void load(), 30_000)
    return () => clearInterval(t)
  }, [load])

  const totalUsers = apps?.reduce((sum, a) => sum + a.activeUsers, 0) ?? 0

  async function maintenance(code: string, start: boolean) {
    let body: Record<string, unknown> = { code, action: 'end-maintenance' }
    if (start) {
      const minutes = Number(window.prompt('Maintenance window in minutes', '60'))
      if (!(minutes > 0)) return
      const note = window.prompt('Notice shown to the owner console (optional)', '') ?? ''
      body = { code, action: 'maintenance', minutes, note }
    }
    setBusy(code)
    try {
      const res = await fetch('/api/platform/applications', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const json = (await res.json()) as { success?: boolean; error?: { message?: string } }
      if (!res.ok || !json.success) throw new Error(json.error?.message || 'Failed')
      await load()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  return (
    <Card className="border-border/70">
      <CardHeader className="flex flex-row items-start justify-between gap-2 pb-2">
        <div>
          <CardTitle className="flex items-center gap-2 text-sm">
            <AppWindow className="h-4 w-4 text-primary" /> Application registry
          </CardTitle>
          <CardDescription className="text-xs">
            Health (status, latency, error rate) and logged-in users per app. Active user = signed in with a request in the last 15 min. Refreshes every 30 s.
          </CardDescription>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="outline" className="gap-1 text-xs">
            <Users className="h-3 w-3" /> {totalUsers} online
          </Badge>
          <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => void load()} aria-label="Refresh">
            {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        {error && <p className="text-xs text-destructive">{error}</p>}
        {!apps && !error && <p className="text-xs text-muted-foreground">Loading…</p>}
        {apps && apps.length === 0 && (
          <p className="text-xs text-muted-foreground">No applications registered. Run the database seed.</p>
        )}
        {apps && apps.length > 0 && (
          <div className="grid gap-2 sm:grid-cols-3">
            {apps.map((a) => (
              <div key={a.id} className="rounded-lg border p-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold">{a.name}</span>
                  <span className={cn('rounded border px-1.5 py-0.5 text-[10px] font-semibold', STATUS_STYLE[a.status] ?? STATUS_STYLE.NOT_DEPLOYED)}>
                    {a.status.replace('_', ' ')}
                  </span>
                </div>
                <div className="mt-2 grid grid-cols-3 gap-1 text-center">
                  <div>
                    <div className="font-mono text-lg font-bold">{a.activeUsers}</div>
                    <div className="text-[10px] text-muted-foreground">online</div>
                  </div>
                  <div>
                    <div className="font-mono text-lg font-bold">{a.activeTenants}</div>
                    <div className="text-[10px] text-muted-foreground">active tenants</div>
                  </div>
                  <div>
                    <div className="font-mono text-lg font-bold">{a.plans}</div>
                    <div className="text-[10px] text-muted-foreground">plans</div>
                  </div>
                </div>
                <div className="mt-2 grid grid-cols-3 gap-1 text-center text-[10px] text-muted-foreground">
                  <span>latency {a.latencyMs ?? '—'}{a.latencyMs !== null ? ' ms' : ''}</span>
                  <span>errors {a.errorRatePct !== null ? `${a.errorRatePct}%` : '—'}</span>
                  <span>jobs failed {a.failedJobs ?? '—'}</span>
                </div>
                {a.status === 'MAINTENANCE' && (
                  <p className="mt-1 text-[10px] text-sky-700 dark:text-sky-400">
                    Maintenance until {a.maintenanceUntil ? new Date(a.maintenanceUntil).toLocaleString() : '—'}
                    {a.maintenanceNote ? ` · ${a.maintenanceNote}` : ''}
                  </p>
                )}
                <div className="mt-2 flex items-center justify-between text-[10px] text-muted-foreground">
                  <span>{a.code}{a.version ? ` · v${a.version}` : ''}</span>
                  <span className="flex items-center gap-1">
                    beat {ago(a.lastHeartbeatAt)}
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-5 gap-1 px-1 text-[10px]"
                      disabled={busy === a.code || a.status === 'NOT_DEPLOYED'}
                      onClick={() => void maintenance(a.code, a.status !== 'MAINTENANCE')}
                    >
                      <Wrench className="h-3 w-3" /> {a.status === 'MAINTENANCE' ? 'End' : 'Maintenance'}
                    </Button>
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
        {active && (
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            <div className="rounded-lg border p-2 text-xs">
              <div className="mb-1 font-semibold">Pharmacy users online by country</div>
              {active.byCountry.length === 0 && <span className="text-muted-foreground">Nobody online</span>}
              {active.byCountry.map((c) => (
                <div key={c.country} className="flex justify-between">
                  <span>{c.country}</span>
                  <span className="font-mono">{c.activeUsers}</span>
                </div>
              ))}
            </div>
            <div className="rounded-lg border p-2 text-xs">
              <div className="mb-1 font-semibold">Pharmacy users online by tenant</div>
              {active.byTenant.length === 0 && <span className="text-muted-foreground">Nobody online</span>}
              {active.byTenant.slice(0, 8).map((t) => (
                <div key={t.organizationId ?? 'platform'} className="flex justify-between">
                  <span className="truncate">{t.name}{t.countries.length ? ` (${t.countries.join(', ')})` : ''}</span>
                  <span className="font-mono">{t.activeUsers}</span>
                </div>
              ))}
              <div className="mt-1 text-[10px] text-muted-foreground">
                Window {active.windowMinutes} min · measured {new Date(active.measuredAt).toLocaleTimeString()}
              </div>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
