'use client'

import { KeyRound, Link2, Loader2, Plug, RefreshCw, Users } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'

type Json<T> = { success?: boolean; data?: T; error?: { message?: string } }

interface ApiKeyRow {
  id: string
  applicationCode: string
  name: string
  keyPrefix: string
  scopes: string[]
  isActive: boolean
  lastUsedAt: string | null
  createdAt: string
}
interface TenantsData {
  application: { id: string; code: string; name: string; baseUrl: string | null; healthUrl: string | null }
  tenants: {
    id: string
    status: string
    endsAt: string | null
    organization: { id: string; name: string; status: string }
    plan: { id: string; name: string; code: string; countryCode: string | null } | null
  }[]
  plans: { id: string; code: string; name: string; countryCode: string | null; price: string; currency: string }[]
  organizations: { id: string; name: string }[]
}

const input = 'h-8 rounded-md border bg-background px-2 text-xs'

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { cache: 'no-store', ...init, headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) } })
  const json = (await res.json()) as Json<T>
  if (!res.ok || !json.success) throw new Error(json.error?.message || 'Request failed')
  return json.data as T
}

/**
 * Phase 6 owner console: connect SmartMart AI, ETP and later apps to the shared
 * platform — address, API keys, which tenants have the app and on which plan.
 */
export function AppIntegrationPanel() {
  const [codes, setCodes] = useState<string[]>([])
  const [code, setCode] = useState('SMARTMART')
  const [data, setData] = useState<TenantsData | null>(null)
  const [keys, setKeys] = useState<ApiKeyRow[]>([])
  const [newKey, setNewKey] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [addr, setAddr] = useState({ baseUrl: '', healthUrl: '' })
  const [grant, setGrant] = useState({ organizationId: '', planId: '', status: 'TRIAL', endsAt: '' })

  const load = useCallback(async () => {
    setBusy(true)
    try {
      const [t, k] = await Promise.all([
        call<TenantsData>(`/api/platform/apps/tenants?code=${code}`),
        call<ApiKeyRow[]>(`/api/platform/apps/keys?code=${code}`),
      ])
      setData(t)
      setKeys(k)
      setAddr({ baseUrl: t.application.baseUrl ?? '', healthUrl: t.application.healthUrl ?? '' })
      setError(null)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }, [code])

  useEffect(() => {
    call<{ code: string }[]>('/api/platform/applications')
      .then((apps) => setCodes(apps.map((a) => a.code)))
      .catch(() => setCodes(['PHARMACY', 'SMARTMART', 'ETP']))
  }, [])
  useEffect(() => {
    setNewKey(null)
    void load()
  }, [load])

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await fn()
      await load()
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <Plug className="h-4 w-4" /> Connect apps (shared login, plans, audit)
            </CardTitle>
            <CardDescription>
              Each app runs on its own server and database, and uses this platform for login, plans, audit and health.
            </CardDescription>
          </div>
          <div className="flex items-center gap-2">
            <select className={input} value={code} onChange={(e) => setCode(e.target.value)}>
              {(codes.length ? codes : [code]).map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
            <Button size="sm" variant="outline" onClick={() => void load()} disabled={busy}>
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-5 text-xs">
        {error && <p className="rounded-md border border-rose-400/50 bg-rose-500/5 p-2 text-rose-600">{error}</p>}

        <section className="space-y-2">
          <h4 className="flex items-center gap-1 font-semibold">
            <Link2 className="h-3.5 w-3.5" /> Address
          </h4>
          <div className="flex flex-wrap gap-2">
            <input className={`${input} w-72`} placeholder="https://smartmart.metapharsic.cloud" value={addr.baseUrl} onChange={(e) => setAddr({ ...addr, baseUrl: e.target.value })} />
            <input className={`${input} w-72`} placeholder="Health URL (optional)" value={addr.healthUrl} onChange={(e) => setAddr({ ...addr, healthUrl: e.target.value })} />
            <Button
              size="sm"
              disabled={busy}
              onClick={() =>
                void run(() => call('/api/platform/applications', { method: 'POST', body: JSON.stringify({ code, action: 'set-address', ...addr }) }))
              }
            >
              Save
            </Button>
          </div>
          <p className="text-muted-foreground">
            Users open the app from the grid button in the top bar. The app receives them at <code>{'<address>'}/sso/platform-callback?code=…</code> and swaps the code at{' '}
            <code>POST /api/platform/app-gateway/sso/exchange</code>.
          </p>
        </section>

        <section className="space-y-2">
          <h4 className="flex items-center gap-1 font-semibold">
            <KeyRound className="h-3.5 w-3.5" /> API keys
          </h4>
          {newKey && (
            <div className="rounded-md border border-amber-400/60 bg-amber-500/10 p-2">
              <p className="font-semibold">Copy this key now. It is not shown again.</p>
              <code className="break-all">{newKey}</code>
            </div>
          )}
          <table className="w-full">
            <thead className="text-left text-muted-foreground">
              <tr>
                <th>Name</th>
                <th>Key</th>
                <th>Scopes</th>
                <th>Last used</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {keys.map((k) => (
                <tr key={k.id} className="border-t">
                  <td>{k.name}</td>
                  <td className="font-mono">{k.keyPrefix}…</td>
                  <td>{k.scopes.join(', ')}</td>
                  <td>{k.lastUsedAt ? new Date(k.lastUsedAt).toLocaleString() : 'never'}</td>
                  <td className="text-right">
                    {k.isActive ? (
                      <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(() => call(`/api/platform/apps/keys?id=${k.id}`, { method: 'DELETE' }))}>
                        Revoke
                      </Button>
                    ) : (
                      <Badge variant="outline">revoked</Badge>
                    )}
                  </td>
                </tr>
              ))}
              {keys.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-2 text-muted-foreground">
                    No keys yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const name = window.prompt('Key name (e.g. production server)', 'production') ?? ''
                if (!name) return
                const created = await call<{ key: string }>('/api/platform/apps/keys', { method: 'POST', body: JSON.stringify({ code, name }) })
                setNewKey(created.key)
              })
            }
          >
            New key
          </Button>
        </section>

        <section className="space-y-2">
          <h4 className="flex items-center gap-1 font-semibold">
            <Users className="h-3.5 w-3.5" /> Tenants on {data?.application.name ?? code}
          </h4>
          <table className="w-full">
            <thead className="text-left text-muted-foreground">
              <tr>
                <th>Tenant</th>
                <th>Status</th>
                <th>Plan</th>
                <th>Ends</th>
              </tr>
            </thead>
            <tbody>
              {(data?.tenants ?? []).map((t) => (
                <tr key={t.id} className="border-t">
                  <td>{t.organization.name}</td>
                  <td>
                    <Badge variant="outline">{t.status}</Badge>
                  </td>
                  <td>{t.plan ? `${t.plan.name}${t.plan.countryCode ? ` (${t.plan.countryCode})` : ''}` : '—'}</td>
                  <td>{t.endsAt ? new Date(t.endsAt).toLocaleDateString() : '—'}</td>
                </tr>
              ))}
              {data && data.tenants.length === 0 && (
                <tr>
                  <td colSpan={4} className="py-2 text-muted-foreground">
                    No tenant has this app yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          <div className="flex flex-wrap items-center gap-2">
            <select className={input} value={grant.organizationId} onChange={(e) => setGrant({ ...grant, organizationId: e.target.value })}>
              <option value="">Tenant…</option>
              {(data?.organizations ?? []).map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
            <select className={input} value={grant.planId} onChange={(e) => setGrant({ ...grant, planId: e.target.value })}>
              <option value="">No plan</option>
              {(data?.plans ?? []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} {p.countryCode ?? ''} · {p.price} {p.currency}
                </option>
              ))}
            </select>
            <select className={input} value={grant.status} onChange={(e) => setGrant({ ...grant, status: e.target.value })}>
              {['TRIAL', 'ACTIVE', 'SUSPENDED', 'EXPIRED', 'CLOSED'].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
            <input type="date" className={input} value={grant.endsAt} onChange={(e) => setGrant({ ...grant, endsAt: e.target.value })} />
            <Button
              size="sm"
              disabled={busy || !grant.organizationId}
              onClick={() =>
                void run(() =>
                  call('/api/platform/apps/tenants', {
                    method: 'POST',
                    body: JSON.stringify({ code, organizationId: grant.organizationId, planId: grant.planId || null, status: grant.status, endsAt: grant.endsAt || null }),
                  })
                )
              }
            >
              Save tenant
            </Button>
          </div>
          <p className="text-muted-foreground">The tenant owner gets ADMIN in the app. Other staff need a role from the owner (Settings → Users).</p>
        </section>
      </CardContent>
    </Card>
  )
}
