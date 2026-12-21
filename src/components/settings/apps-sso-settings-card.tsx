'use client'

import { AppWindow, KeyRound, Loader2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'

type Json<T> = { success?: boolean; data?: T; error?: { message?: string } }
async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { cache: 'no-store', ...init, headers: { 'content-type': 'application/json' } })
  const json = (await res.json()) as Json<T>
  if (!res.ok || !json.success) throw new Error(json.error?.message || 'Request failed')
  return json.data as T
}

interface AccessData {
  apps: { code: string; name: string; canOpen: boolean; reason: string | null }[]
  staff: { id: string; name: string; email: string; isOwner: boolean; access: Record<string, string> }[]
}
interface SsoData {
  config: { issuer: string; clientId: string; allowedDomains: string[]; enforceSso: boolean; isActive: boolean; hasSecret: boolean; lastLoginAt: string | null } | null
  redirectUri: string
  companyCode: string
}

const ROLES = ['NONE', 'VIEWER', 'USER', 'MANAGER', 'ADMIN']

/** Phase 6: staff roles in other apps. Phase 7: company single sign-on. Tenant owner only. */
export function AppsSsoSettingsCard() {
  const [access, setAccess] = useState<AccessData | null>(null)
  const [sso, setSso] = useState<SsoData | null>(null)
  const [form, setForm] = useState({ issuer: '', clientId: '', clientSecret: '', allowedDomains: '', enforceSso: false, isActive: true })
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const [a, s] = await Promise.all([call<AccessData>('/api/platform/apps/access'), call<SsoData>('/api/auth/enterprise/config')])
      setAccess(a)
      setSso(s)
      if (s.config) {
        setForm({
          issuer: s.config.issuer,
          clientId: s.config.clientId,
          clientSecret: '',
          allowedDomains: s.config.allowedDomains.join(', '),
          enforceSso: s.config.enforceSso,
          isActive: s.config.isActive,
        })
      }
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message })
    }
  }, [])
  useEffect(() => {
    void load()
  }, [load])

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true)
    try {
      await fn()
      setMsg({ ok: true, text: ok })
      await load()
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      {msg && <p className={`rounded-md border p-2 text-xs ${msg.ok ? 'border-emerald-400/50 bg-emerald-500/5 text-emerald-700' : 'border-rose-400/50 bg-rose-500/5 text-rose-600'}`}>{msg.text}</p>}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <AppWindow className="h-4 w-4" /> Other Metapharsic apps
          </CardTitle>
          <CardDescription>Your staff open these from the grid button in the top bar with the same login. The owner is ADMIN everywhere.</CardDescription>
        </CardHeader>
        <CardContent className="text-xs">
          {!access ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : access.apps.length === 0 ? (
            <p className="text-muted-foreground">No other apps registered yet.</p>
          ) : (
            <table className="w-full">
              <thead className="text-left text-muted-foreground">
                <tr>
                  <th className="py-1">Staff</th>
                  {access.apps.map((a) => (
                    <th key={a.code}>
                      {a.name} {!a.canOpen && a.reason !== 'NO_APP_ROLE' && <Badge variant="outline">{a.reason}</Badge>}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {access.staff.map((s) => (
                  <tr key={s.id} className="border-t">
                    <td className="py-1">
                      {s.name} <span className="text-muted-foreground">{s.email}</span>
                    </td>
                    {access.apps.map((a) => (
                      <td key={a.code}>
                        {s.isOwner ? (
                          <Badge variant="outline">ADMIN (owner)</Badge>
                        ) : (
                          <select
                            className="h-7 rounded-md border bg-background px-1"
                            disabled={busy}
                            value={s.access[a.code] ?? 'NONE'}
                            onChange={(e) =>
                              void act(
                                () =>
                                  call('/api/platform/apps/access', {
                                    method: 'POST',
                                    body: JSON.stringify({
                                      userId: s.id,
                                      code: a.code,
                                      role: e.target.value === 'NONE' ? 'USER' : e.target.value,
                                      isActive: e.target.value !== 'NONE',
                                    }),
                                  }),
                                'Saved'
                              )
                            }
                          >
                            {ROLES.map((r) => (
                              <option key={r}>{r}</option>
                            ))}
                          </select>
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <KeyRound className="h-4 w-4" /> Company single sign-on (OIDC)
          </CardTitle>
          <CardDescription>
            Staff sign in with your company account (Microsoft Entra ID, Google Workspace, Okta, …). Register this callback address at your provider:{' '}
            <code className="break-all">{sso?.redirectUri ?? '…'}</code>. Staff use company code <b>{sso?.companyCode ?? '…'}</b>.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 text-xs sm:grid-cols-2">
          <div className="space-y-1 sm:col-span-2">
            <Label>Issuer URL</Label>
            <Input placeholder="https://login.microsoftonline.com/<tenant-id>/v2.0" value={form.issuer} onChange={(e) => setForm({ ...form, issuer: e.target.value })} />
          </div>
          <div className="space-y-1">
            <Label>Client ID</Label>
            <Input value={form.clientId} onChange={(e) => setForm({ ...form, clientId: e.target.value })} />
          </div>
          <div className="space-y-1">
            <Label>Client secret {sso?.config?.hasSecret && <span className="text-muted-foreground">(saved; leave empty to keep)</span>}</Label>
            <Input type="password" value={form.clientSecret} onChange={(e) => setForm({ ...form, clientSecret: e.target.value })} />
          </div>
          <div className="space-y-1 sm:col-span-2">
            <Label>Allowed e-mail domains</Label>
            <Input placeholder="mychemist.com, mychemist.om" value={form.allowedDomains} onChange={(e) => setForm({ ...form, allowedDomains: e.target.value })} />
          </div>
          <label className="flex items-center gap-2">
            <Switch checked={form.isActive} onCheckedChange={(v) => setForm({ ...form, isActive: v })} /> SSO on
          </label>
          <label className="flex items-center gap-2">
            <Switch checked={form.enforceSso} onCheckedChange={(v) => setForm({ ...form, enforceSso: v })} /> Force SSO (turn off password login for staff)
          </label>
          <div className="flex gap-2 sm:col-span-2">
            <Button
              size="sm"
              variant="outline"
              disabled={busy || !form.issuer}
              onClick={() => void act(() => call('/api/auth/enterprise/config', { method: 'POST', body: JSON.stringify({ action: 'test', issuer: form.issuer }) }), 'Provider reachable')}
            >
              Test provider
            </Button>
            <Button
              size="sm"
              disabled={busy}
              onClick={() =>
                void act(
                  () =>
                    call('/api/auth/enterprise/config', {
                      method: 'POST',
                      body: JSON.stringify({ ...form, clientSecret: form.clientSecret || undefined }),
                    }),
                  'SSO saved'
                )
              }
            >
              Save
            </Button>
          </div>
          {sso?.config?.lastLoginAt && <p className="text-muted-foreground sm:col-span-2">Last SSO login: {new Date(sso.config.lastLoginAt).toLocaleString()}</p>}
        </CardContent>
      </Card>
    </div>
  )
}
