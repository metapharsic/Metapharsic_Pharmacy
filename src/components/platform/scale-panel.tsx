'use client'

import { Database, Loader2, RefreshCw, ShieldCheck } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { cn } from '@/lib/utils/cn'

type Json<T> = { success?: boolean; data?: T; error?: { message?: string } }
interface Run {
  id: string
  kind: string
  status: string
  startedAt: string
  durationMs: number | null
  backupFile: string | null
  sizeBytes: number | null
  tablesChecked: number | null
  details: Record<string, unknown> | null
}
interface Scale {
  tenants: {
    organizationId: string
    name: string
    databaseMode: string
    dataRegion: string
    databaseUrlEnv: string | null
    envPresent: boolean
    ok: boolean
    problem: string | null
    requiredRegions: { country: string; region: string }[]
    sso: { issuer: string; enforceSso: boolean; isActive: boolean; lastLoginAt: string | null } | null
  }[]
  countries: { code: string; name: string; dataRegion: string; isLaunched: boolean }[]
  dr: { lastBackup: Run | null; lastRestoreTest: Run | null; lastPassedRestoreTest: Run | null; lastLoadTest: Run | null; runs: Run[] }
}

const ago = (iso?: string | null) => {
  if (!iso) return 'never'
  const h = (Date.now() - new Date(iso).getTime()) / 3600000
  return h < 1 ? `${Math.round(h * 60)}m ago` : h < 48 ? `${Math.round(h)}h ago` : `${Math.round(h / 24)}d ago`
}
const fresh = (iso?: string | null, hours = 26) => Boolean(iso && Date.now() - new Date(iso).getTime() < hours * 3600000)

function Tile({ label, run, maxHours }: { label: string; run: Run | null; maxHours: number }) {
  const ok = run?.status === 'PASSED' && fresh(run.startedAt, maxHours)
  return (
    <div className={cn('rounded-lg border p-2', ok ? 'border-emerald-400/50 bg-emerald-500/5' : 'border-rose-400/50 bg-rose-500/5')}>
      <div className="text-[10px] text-muted-foreground">{label}</div>
      <div className="font-semibold">{run ? `${run.status} · ${ago(run.startedAt)}` : 'never run'}</div>
      {run?.kind === 'LOAD_TEST' && run.details && (
        <div className="text-[10px] text-muted-foreground">
          p95 {String(run.details.p95 ?? '?')} ms · {String(run.details.rps ?? '?')} req/s · errors {String(run.details.errorRatePct ?? '?')} %
        </div>
      )}
      {run?.kind !== 'LOAD_TEST' && run?.details && (
        <div className="text-[10px] text-muted-foreground">
          {run.sizeBytes ? `${(run.sizeBytes / 1048576).toFixed(1)} MB · ` : ''}
          {run.details.restoreMs ? `restore ${Math.round(Number(run.details.restoreMs) / 1000)} s · ` : ''}
          {run.tablesChecked ? `${run.tablesChecked} tables` : ''}
        </div>
      )}
    </div>
  )
}

/** Phase 7 owner console: data placement, residency, company SSO, backups and load tests. */
export function ScalePanel() {
  const [data, setData] = useState<Scale | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)

  const load = useCallback(async () => {
    setBusy(true)
    try {
      const res = await fetch('/api/platform/scale', { cache: 'no-store' })
      const j = (await res.json()) as Json<Scale>
      if (!res.ok || !j.success) throw new Error(j.error?.message || 'Failed')
      setData(j.data!)
      setMsg(null)
    } catch (e) {
      setMsg((e as Error).message)
    } finally {
      setBusy(false)
    }
  }, [])
  useEffect(() => {
    void load()
  }, [load])

  const post = async (body: object, ok: string) => {
    setBusy(true)
    try {
      const res = await fetch('/api/platform/scale', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      const j = (await res.json()) as Json<unknown>
      if (!res.ok || !j.success) throw new Error(j.error?.message || 'Failed')
      setMsg(ok)
      await load()
    } catch (e) {
      setMsg((e as Error).message)
      setBusy(false)
    }
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <Database className="h-4 w-4" /> Scale: data placement, SSO, recovery
            </CardTitle>
            <CardDescription>Backups run with npm run dr:test (daily), load tests with npm run load:test. Results land here.</CardDescription>
          </div>
          <Button size="sm" variant="outline" onClick={() => void load()} disabled={busy}>
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4 text-xs">
        {msg && <p className="rounded-md border p-2">{msg}</p>}
        {data && (
          <>
            <div className="grid gap-2 sm:grid-cols-3">
              <Tile label="Last backup (≤ 26 h)" run={data.dr.lastBackup} maxHours={26} />
              <Tile label="Last restore test (≤ 8 days)" run={data.dr.lastRestoreTest} maxHours={24 * 8} />
              <Tile label="Last load test (≤ 35 days)" run={data.dr.lastLoadTest} maxHours={24 * 35} />
            </div>

            <section>
              <h4 className="mb-1 font-semibold">Country data region</h4>
              <div className="flex flex-wrap gap-2">
                {data.countries.map((c) => (
                  <div key={c.code} className="flex items-center gap-1 rounded-md border px-2 py-1">
                    <b>{c.code}</b>
                    <span className="font-mono">{c.dataRegion}</span>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-6 px-1"
                      disabled={busy}
                      onClick={() => {
                        const v = window.prompt(`${c.name}: SHARED, or in-country region like ${c.code}-CAPITAL`, c.dataRegion)
                        if (v) void post({ action: 'country-region', code: c.code, dataRegion: v }, 'Region saved')
                      }}
                    >
                      edit
                    </Button>
                  </div>
                ))}
              </div>
            </section>

            <section>
              <h4 className="mb-1 font-semibold">Tenants</h4>
              <table className="w-full">
                <thead className="text-left text-muted-foreground">
                  <tr>
                    <th>Tenant</th>
                    <th>Database</th>
                    <th>Region</th>
                    <th>Residency</th>
                    <th>Company SSO</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {data.tenants.map((t) => (
                    <tr key={t.organizationId} className="border-t">
                      <td className="py-1">{t.name}</td>
                      <td>
                        <Badge variant="outline">{t.databaseMode}</Badge>
                        {t.databaseMode === 'DEDICATED' && (
                          <span className={cn('ml-1 font-mono', !t.envPresent && 'text-rose-600')}>
                            {t.databaseUrlEnv}
                            {!t.envPresent && ' (missing on server)'}
                          </span>
                        )}
                      </td>
                      <td className="font-mono">{t.dataRegion}</td>
                      <td className={t.ok ? 'text-emerald-600' : 'text-rose-600'}>{t.ok ? 'OK' : t.problem}</td>
                      <td>
                        {t.sso ? (
                          <span className="flex items-center gap-1">
                            <ShieldCheck className="h-3 w-3" /> {t.sso.isActive ? (t.sso.enforceSso ? 'forced' : 'on') : 'off'} · {ago(t.sso.lastLoginAt)}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="text-right">
                        {t.databaseMode === 'DEDICATED' && (
                          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void post({ action: 'sync-mirror', organizationId: t.organizationId }, 'Mirror synced')}>
                            Sync mirror
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-1 text-muted-foreground">
                Move a tenant to its own database: put TENANT_DB_&lt;NAME&gt;=postgresql://… in .env, stop the app, then run npm run db:tenant-move -- --org &lt;code&gt; --env
                TENANT_DB_&lt;NAME&gt; --region &lt;REGION&gt;.
              </p>
            </section>
          </>
        )}
      </CardContent>
    </Card>
  )
}
