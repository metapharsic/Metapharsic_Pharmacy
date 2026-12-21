'use client'

import { Building2, Coins, Loader2, RefreshCw, ShieldAlert } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { cn } from '@/lib/utils/cn'

type View = 'tenants' | 'revenue' | 'security'
type Json = { success?: boolean; data?: unknown; error?: { message?: string } }

interface TenantRow {
  id: string
  name: string
  status: string
  onboardingStatus: string
  countries: string[]
  apps: { code: string; status: string; plan: { name: string; price: number; currency: string; billingCycle: string } | null; endsAt: string | null; daysLeft: number | null; renewalDue: boolean }[]
  onboarding: { caseNo: string; status: string; isPilot: boolean } | null
  usage: { users: number; branches: number; onlineNow: number; userLimit: number | null; branchLimit: number | null; overUserLimit: boolean; overBranchLimit: boolean }
}
interface Revenue {
  reportingCurrency: string
  rows: { application: string; country: string; currency: string; activeSubscriptions: number; trials: number; mrr: number }[]
  byCurrency: { currency: string; mrr: number }[]
  conversions: { currency: string; amount: number; converted: number | null; rate: number | null; rateDate: string | null; source: string | null }[]
  convertedTotal: number
  notConverted: string[]
  subscriptionsWithoutPlan: number
  renewalsDue30d: number
  expired: number
}
interface Security {
  since: string
  summary: { failedLogins: number; lockouts: number; accessDenied: number; supportSessions: number; lockedNow: number; activeSuperAdmins: number }
  lockedUsers: { id: string; email: string; tenant: string | null; lockedUntil: string | null }[]
  failingUsers: { id: string; email: string; tenant: string | null; failedLoginCount: number }[]
  events: { id: string; action: string; at: string; user: string | null; tenant: string | null; entity: string; entityId: string | null }[]
}

const money = (n: number, c: string) => `${n.toLocaleString(undefined, { maximumFractionDigits: 3 })} ${c}`

function Stat({ label, value, warn }: { label: string; value: string | number; warn?: boolean }) {
  return (
    <div className={cn('rounded-lg border p-2 text-center', warn && 'border-rose-400/50 bg-rose-500/5')}>
      <div className="font-mono text-lg font-bold">{value}</div>
      <div className="text-[10px] text-muted-foreground">{label}</div>
    </div>
  )
}

/** Owner console (Phase 5): tenants, subscription revenue, security centre. Platform data only. */
export function OwnerConsolePanel() {
  const [view, setView] = useState<View>('tenants')
  const [currency, setCurrency] = useState('USD')
  const [days, setDays] = useState(7)
  const [data, setData] = useState<unknown>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const q = view === 'revenue' ? `&currency=${currency}` : view === 'security' ? `&days=${days}` : ''
      const res = await fetch(`/api/platform/owner-console?view=${view}${q}`, { cache: 'no-store' })
      const json = (await res.json()) as Json
      if (!res.ok || !json.success) throw new Error(json.error?.message || 'Failed to load')
      setData(json.data)
      setError(null)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }, [view, currency, days])

  useEffect(() => {
    setData(null)
    void load()
  }, [load])

  const tabs: { key: View; label: string; icon: typeof Building2 }[] = [
    { key: 'tenants', label: 'Tenants', icon: Building2 },
    { key: 'revenue', label: 'Subscription revenue', icon: Coins },
    { key: 'security', label: 'Security centre', icon: ShieldAlert },
  ]

  return (
    <Card className="border-border/70">
      <CardHeader className="flex flex-row items-start justify-between gap-2 pb-2">
        <div>
          <CardTitle className="text-sm">Owner console</CardTitle>
          <CardDescription className="text-xs">Platform data only. Tenant sales need logged support mode.</CardDescription>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {tabs.map((t) => (
            <Button key={t.key} size="sm" variant={view === t.key ? 'default' : 'outline'} className="h-7 gap-1 text-xs" onClick={() => setView(t.key)}>
              <t.icon className="h-3.5 w-3.5" /> {t.label}
            </Button>
          ))}
          {view === 'revenue' && (
            <select className="h-7 rounded-md border bg-background px-1 text-xs" value={currency} onChange={(e) => setCurrency(e.target.value)}>
              {['USD', 'INR', 'SAR', 'OMR', 'BHD'].map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          )}
          {view === 'security' && (
            <select className="h-7 rounded-md border bg-background px-1 text-xs" value={days} onChange={(e) => setDays(Number(e.target.value))}>
              {[1, 7, 30, 90].map((d) => (
                <option key={d} value={d}>
                  last {d} d
                </option>
              ))}
            </select>
          )}
          <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => void load()} aria-label="Refresh">
            {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
          </Button>
        </div>
      </CardHeader>
      <CardContent>
        {error && <p className="text-xs text-destructive">{error}</p>}
        {!data && !error && <p className="text-xs text-muted-foreground">Loading…</p>}

        {view === 'tenants' && Array.isArray(data) && (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="text-left text-muted-foreground">
                <tr>
                  <th className="py-1">Tenant</th>
                  <th>Countries</th>
                  <th>Apps · plan · renewal</th>
                  <th>Onboarding</th>
                  <th>Users</th>
                  <th>Branches</th>
                  <th>Online</th>
                </tr>
              </thead>
              <tbody>
                {(data as TenantRow[]).map((t) => (
                  <tr key={t.id} className="border-t align-top">
                    <td className="py-1">
                      <div className="font-medium">{t.name}</div>
                      <Badge variant="outline" className="text-[10px]">
                        {t.status}
                      </Badge>
                    </td>
                    <td>{t.countries.join(', ') || '—'}</td>
                    <td>
                      {t.apps.length === 0 && '—'}
                      {t.apps.map((a) => (
                        <div key={a.code}>
                          {a.code} · {a.status}
                          {a.plan ? ` · ${a.plan.name} ${money(a.plan.price, a.plan.currency)}/${a.plan.billingCycle === 'YEARLY' ? 'yr' : 'mo'}` : ''}
                          {a.daysLeft !== null && (
                            <span className={cn('ml-1', a.renewalDue && 'font-semibold text-amber-600')}>
                              · {a.daysLeft < 0 ? 'expired' : `${a.daysLeft} d left`}
                            </span>
                          )}
                        </div>
                      ))}
                    </td>
                    <td>{t.onboarding ? `${t.onboarding.caseNo} ${t.onboarding.status}${t.onboarding.isPilot ? ' (pilot)' : ''}` : t.onboardingStatus}</td>
                    <td className={cn(t.usage.overUserLimit && 'font-semibold text-rose-600')}>
                      {t.usage.users}
                      {t.usage.userLimit !== null ? ` / ${t.usage.userLimit}` : ''}
                    </td>
                    <td className={cn(t.usage.overBranchLimit && 'font-semibold text-rose-600')}>
                      {t.usage.branches}
                      {t.usage.branchLimit !== null ? ` / ${t.usage.branchLimit}` : ''}
                    </td>
                    <td className="font-mono">{t.usage.onlineNow}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {view === 'revenue' && data !== null && !Array.isArray(data) && 'rows' in (data as object) && (() => {
          const r = data as Revenue
          return (
            <div className="space-y-3">
              <div className="grid gap-2 sm:grid-cols-4">
                {r.byCurrency.map((c) => (
                  <Stat key={c.currency} label={`MRR in ${c.currency}`} value={money(c.mrr, c.currency)} />
                ))}
                <Stat label={`Converted total (${r.reportingCurrency})`} value={money(r.convertedTotal, r.reportingCurrency)} warn={r.notConverted.length > 0} />
                <Stat label="Renewals due in 30 d" value={r.renewalsDue30d} warn={r.renewalsDue30d > 0} />
                <Stat label="Expired" value={r.expired} warn={r.expired > 0} />
              </div>
              {r.notConverted.length > 0 && (
                <p className="text-xs text-amber-700">
                  No FX rate for {r.notConverted.join(', ')} → {r.reportingCurrency}; left out of the converted total. Add a rate in Tax rules &amp; FX.
                </p>
              )}
              {r.subscriptionsWithoutPlan > 0 && (
                <p className="text-xs text-amber-700">{r.subscriptionsWithoutPlan} subscription(s) have no plan, so no price.</p>
              )}
              <table className="w-full text-xs">
                <thead className="text-left text-muted-foreground">
                  <tr>
                    <th className="py-1">App</th>
                    <th>Country</th>
                    <th>Active</th>
                    <th>Trials</th>
                    <th className="text-right">MRR (own currency)</th>
                  </tr>
                </thead>
                <tbody>
                  {r.rows.map((x) => (
                    <tr key={`${x.application}-${x.country}-${x.currency}`} className="border-t">
                      <td className="py-1">{x.application}</td>
                      <td>{x.country}</td>
                      <td>{x.activeSubscriptions}</td>
                      <td>{x.trials}</td>
                      <td className="text-right font-mono">{money(x.mrr, x.currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="text-[10px] text-muted-foreground">
                Conversion basis:{' '}
                {r.conversions.map((c) =>
                  c.rate !== null ? `1 ${c.currency} = ${c.rate.toFixed(6)} ${r.reportingCurrency} (${c.rateDate}, ${c.source})` : `${c.currency}: no rate`
                ).join(' · ')}
              </div>
            </div>
          )
        })()}

        {view === 'security' && data !== null && !Array.isArray(data) && 'summary' in (data as object) && (() => {
          const s = data as Security
          return (
            <div className="space-y-3">
              <div className="grid gap-2 sm:grid-cols-6">
                <Stat label="Failed logins" value={s.summary.failedLogins} warn={s.summary.failedLogins > 20} />
                <Stat label="Lockouts" value={s.summary.lockouts} warn={s.summary.lockouts > 0} />
                <Stat label="Locked now" value={s.summary.lockedNow} warn={s.summary.lockedNow > 0} />
                <Stat label="Cross-tenant denied" value={s.summary.accessDenied} warn={s.summary.accessDenied > 0} />
                <Stat label="Support-mode sessions" value={s.summary.supportSessions} />
                <Stat label="Active super admins" value={s.summary.activeSuperAdmins} />
              </div>
              {s.lockedUsers.length > 0 && (
                <div className="text-xs">
                  <div className="font-semibold">Locked accounts</div>
                  {s.lockedUsers.map((u) => (
                    <div key={u.id}>
                      {u.email} {u.tenant ? `(${u.tenant})` : ''} until {u.lockedUntil ? new Date(u.lockedUntil).toLocaleString() : '—'}
                    </div>
                  ))}
                </div>
              )}
              <div className="max-h-72 overflow-y-auto">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-card text-left text-muted-foreground">
                    <tr>
                      <th className="py-1">When</th>
                      <th>Event</th>
                      <th>User</th>
                      <th>Tenant</th>
                      <th>Target</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.events.length === 0 && (
                      <tr>
                        <td colSpan={5} className="py-2 text-muted-foreground">
                          No security events in this window.
                        </td>
                      </tr>
                    )}
                    {s.events.map((e) => (
                      <tr key={e.id} className="border-t">
                        <td className="py-1">{new Date(e.at).toLocaleString()}</td>
                        <td>{e.action}</td>
                        <td>{e.user ?? '—'}</td>
                        <td>{e.tenant ?? '—'}</td>
                        <td>
                          {e.entity} {e.entityId ? e.entityId.slice(0, 10) : ''}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )
        })()}
      </CardContent>
    </Card>
  )
}
