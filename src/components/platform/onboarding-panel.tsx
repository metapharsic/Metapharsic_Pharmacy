'use client'

import { CheckCircle2, ClipboardList, FileUp, Loader2, Plus, RefreshCw, XCircle } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'

import { MfaQrSetupCard } from '@/components/auth/mfa-qr-setup-card'
import { ServiceSwitchList } from '@/components/platform/service-switch-list'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { useToast } from '@/lib/hooks/use-toast'
import type { CountryRequirements, FieldRequirement } from '@/lib/onboarding/country-requirements'
import type { ServiceChoices } from '@/lib/services/service-admin'
import type { ServiceKey } from '@/lib/services/service-catalog'
import { ACTION_LABELS, ONBOARDING_STATUSES, type OnboardingAction } from '@/lib/onboarding/workflow'
import type { ServiceRow } from '@/lib/services/service-rules'

type Json = { success?: boolean; data?: unknown; error?: { message?: string; details?: string[] } }

interface CaseRow {
  id: string
  caseNo: string
  countryCode: string
  status: string
  shopName: string
  storeCode: string
  isPilot: boolean
  planCode: string
  updatedAt: string
  docsNeeded: number
  docsAccepted: number
}
interface CountRow {
  countryCode: string
  status: string
  count: number
}
interface DocRow {
  id: string
  docType: string
  fileName: string
  status: string
  documentNo: string | null
  expiresAt: string | null
  reviewNote: string | null
  sizeBytes: number
}
interface EventRow {
  id: string
  action: string
  fromStatus: string | null
  toStatus: string | null
  note: string | null
  createdAt: string
}
interface Readiness {
  key: string
  label: string
  ok: boolean
  required: boolean
  detail?: string
}
interface CaseDetail {
  case: Record<string, unknown> & {
    id: string
    caseNo: string
    countryCode: string
    status: string
    isPilot: boolean
    planCode: string
    orgType: string
    services: ServiceChoices | null
    reviewerNote: string | null
    ownerAcceptedBy: string | null
    documents: DocRow[]
    events: EventRow[]
    country: { name: string; isLaunched: boolean; currency: string }
    organization: { id: string; code: string; name: string; status: string; onboardingStatus: string } | null
  }
  requirements: CountryRequirements
  neededDocuments: string[]
  submitErrors: string[]
  approveErrors: string[]
  allowedActions: OnboardingAction[]
  readiness: Readiness[]
}
interface Credentials {
  userId?: string
  storeCode: string
  email: string
  initialPassword: string
  loginUrl: string
}

const COUNTRIES = [
  { code: 'IN', name: 'India' },
  { code: 'OM', name: 'Oman' },
  { code: 'BH', name: 'Bahrain' },
  { code: 'SA', name: 'Saudi Arabia' },
]
const PLANS = ['BASIC', 'PRO', 'ENTERPRISE']
const ORG_TYPES = [
  { v: 'SINGLE_STORE', l: 'Single store' },
  { v: 'CHAIN', l: 'Pharmacy chain' },
  { v: 'HOSPITAL_PHARMACY', l: 'Hospital pharmacy' },
]
const EDITABLE = ['DRAFT', 'SUBMITTED', 'UNDER_REVIEW', 'ACTION_REQUIRED']
const UPLOADABLE = [...EDITABLE, 'APPROVED']
const NOTE_ACTIONS = ['REQUEST_CHANGES', 'SUSPEND', 'CLOSE']

const STATUS_STYLE: Record<string, string> = {
  DRAFT: 'bg-slate-100 text-slate-700',
  SUBMITTED: 'bg-blue-100 text-blue-700',
  UNDER_REVIEW: 'bg-indigo-100 text-indigo-700',
  ACTION_REQUIRED: 'bg-amber-100 text-amber-800',
  APPROVED: 'bg-teal-100 text-teal-700',
  PROVISIONING: 'bg-violet-100 text-violet-700',
  ACTIVE: 'bg-emerald-100 text-emerald-700',
  SUSPENDED: 'bg-orange-100 text-orange-800',
  CLOSED: 'bg-zinc-200 text-zinc-700',
}
const selectCls = 'h-9 rounded-md border border-input bg-background px-2 text-sm'
const day = (iso: string | null) => (iso ? iso.slice(0, 10) : '—')

function StatusBadge({ s }: { s: string }) {
  return <span className={`rounded px-2 py-0.5 text-xs font-semibold ${STATUS_STYLE[s] ?? 'bg-muted'}`}>{s.replace('_', ' ')}</span>
}

class ApiError extends Error {
  constructor(
    message: string,
    public details: string[] = []
  ) {
    super(message)
  }
}

interface OnboardedShop {
  id: string
  code: string
  name: string
  country?: string | null
  status: string
  createdAt: string
}

interface OnboardingPanelProps {
  /** Every shop on the platform, also those made with the direct "Onboard Chemist Shop" form, which makes no case */
  shops: OnboardedShop[]
  shopsLoading: boolean
  onOpenShop: (shop: OnboardedShop) => void
}

/** Owner console: chemist onboarding queue and case workflow (Phase 3, workbook §4.2). */
export function OnboardingPanel({ shops, shopsLoading, onOpenShop }: OnboardingPanelProps) {
  const toast = useToast()
  const [country, setCountry] = useState('')
  const [status, setStatus] = useState('')
  const [q, setQ] = useState('')
  const [rows, setRows] = useState<CaseRow[]>([])
  const [counts, setCounts] = useState<CountRow[]>([])
  const [loading, setLoading] = useState(false)
  const [selected, setSelected] = useState<string | null>(null)
  const [detail, setDetail] = useState<CaseDetail | null>(null)
  const [creating, setCreating] = useState(false)
  const [newCase, setNewCase] = useState<Record<string, string | boolean>>({ countryCode: 'IN', planCode: 'BASIC', orgType: 'SINGLE_STORE' })
  const [reqs, setReqs] = useState<CountryRequirements | null>(null)
  const [edit, setEdit] = useState<Record<string, string>>({})
  const [newServices, setNewServices] = useState<ServiceChoices>({})
  const [editServices, setEditServices] = useState<ServiceChoices>({})
  const [countryRows, setCountryRows] = useState<ServiceRow[]>([])
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [acceptedBy, setAcceptedBy] = useState('')
  const [errors, setErrors] = useState<string[]>([])
  const [creds, setCreds] = useState<Credentials | null>(null)
  const [upload, setUpload] = useState<Record<string, { no: string; exp: string }>>({})

  const call = useCallback(async (url: string, init?: RequestInit): Promise<unknown> => {
    const res = await fetch(url, init)
    const json = (await res.json().catch(() => ({}))) as Json
    if (!res.ok || !json.success) throw new ApiError(json.error?.message || 'Request failed', json.error?.details ?? [])
    return json.data
  }, [])

  const fail = useCallback(
    (err: unknown) => {
      const e = err as ApiError
      setErrors(e.details?.length ? e.details : [])
      toast.error(e.message || 'Request failed')
    },
    [toast]
  )

  const loadList = useCallback(async () => {
    setLoading(true)
    try {
      const p = new URLSearchParams()
      if (country) p.set('country', country)
      if (status) p.set('status', status)
      if (q.trim()) p.set('q', q.trim())
      const data = (await call(`/api/platform/onboarding?${p.toString()}`)) as { cases: CaseRow[]; counts: CountRow[] }
      setRows(data.cases)
      setCounts(data.counts)
    } catch (err) {
      fail(err)
    } finally {
      setLoading(false)
    }
  }, [call, country, status, q, fail])

  const loadDetail = useCallback(
    async (id: string) => {
      try {
        const data = (await call(`/api/platform/onboarding/${id}`)) as CaseDetail
        setDetail(data)
        const e: Record<string, string> = {}
        for (const f of data.requirements.fields) e[f.key] = String(data.case[f.key] ?? '')
        e.planCode = data.case.planCode
        e.orgType = data.case.orgType
        setEdit(e)
        setEditServices(data.case.services ?? {})
      } catch (err) {
        fail(err)
      }
    },
    [call, fail]
  )

  useEffect(() => {
    void loadList()
  }, [loadList])

  useEffect(() => {
    call('/api/platform/services')
      .then((d) => setCountryRows((d as { rows: ServiceRow[] }).rows))
      .catch(fail)
  }, [call, fail])

  useEffect(() => {
    setErrors([])
    setCreds(null)
    setNote('')
    if (selected) void loadDetail(selected)
    else setDetail(null)
  }, [selected, loadDetail])

  useEffect(() => {
    if (!creating) return
    call(`/api/platform/onboarding/requirements?country=${String(newCase.countryCode)}`)
      .then((d) => setReqs(d as CountryRequirements))
      .catch(fail)
  }, [creating, newCase.countryCode, call, fail])

  const byStatus = useMemo(() => {
    const m: Record<string, number> = {}
    for (const c of counts) if (!country || c.countryCode === country) m[c.status] = (m[c.status] ?? 0) + c.count
    return m
  }, [counts, country])

  const createCase = async () => {
    setBusy(true)
    setErrors([])
    try {
      const created = (await call('/api/platform/onboarding', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...newCase, services: newServices }),
      })) as { id: string; caseNo: string }
      toast.success(`Case ${created.caseNo} created`)
      setCreating(false)
      setNewCase({ countryCode: 'IN', planCode: 'BASIC', orgType: 'SINGLE_STORE' })
      setNewServices({})
      await loadList()
      setSelected(created.id)
    } catch (err) {
      fail(err)
    } finally {
      setBusy(false)
    }
  }

  const saveEdits = async () => {
    if (!detail) return
    setBusy(true)
    setErrors([])
    try {
      await call(`/api/platform/onboarding/${detail.case.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...edit, services: editServices }),
      })
      toast.success('Saved')
      await Promise.all([loadDetail(detail.case.id), loadList()])
    } catch (err) {
      fail(err)
    } finally {
      setBusy(false)
    }
  }

  const doAction = async (action: string, extra: Record<string, unknown> = {}) => {
    if (!detail) return
    if (NOTE_ACTIONS.includes(action) && !note.trim()) {
      toast.error('Write a reason in the note box first')
      return
    }
    setBusy(true)
    setErrors([])
    try {
      const data = (await call(`/api/platform/onboarding/${detail.case.id}/actions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, note: note.trim() || undefined, ...extra }),
      })) as { credentials?: Credentials; warnings?: string[] }
      if (data.credentials) setCreds(data.credentials)
      if (data.warnings?.length) setErrors(data.warnings)
      toast.success(action === 'OWNER_ACCEPT' ? 'Owner acceptance recorded' : `${ACTION_LABELS[action as OnboardingAction]}: done`)
      setNote('')
      await Promise.all([loadDetail(detail.case.id), loadList()])
    } catch (err) {
      fail(err)
    } finally {
      setBusy(false)
    }
  }

  const setPilot = async (isPilot: boolean) => {
    if (!detail) return
    try {
      await call(`/api/platform/onboarding/${detail.case.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isPilot }),
      })
      await loadDetail(detail.case.id)
    } catch (err) {
      fail(err)
    }
  }

  const uploadDoc = async (docType: string, file: File | undefined) => {
    if (!detail || !file) return
    const meta = upload[docType] ?? { no: '', exp: '' }
    const fd = new FormData()
    fd.set('file', file)
    fd.set('docType', docType)
    if (meta.no) fd.set('documentNo', meta.no)
    if (meta.exp) fd.set('expiresAt', meta.exp)
    setBusy(true)
    try {
      await call(`/api/platform/onboarding/${detail.case.id}/documents`, { method: 'POST', body: fd })
      toast.success('Document uploaded')
      await loadDetail(detail.case.id)
    } catch (err) {
      fail(err)
    } finally {
      setBusy(false)
    }
  }

  const reviewDoc = async (doc: DocRow, accept: boolean) => {
    if (!detail) return
    let reason: string | undefined
    if (!accept) {
      reason = note.trim()
      if (!reason) {
        toast.error('Write the rejection reason in the note box first')
        return
      }
    }
    try {
      await call(`/api/platform/onboarding/${detail.case.id}/documents/${doc.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: accept ? 'ACCEPTED' : 'REJECTED', note: reason }),
      })
      if (!accept) setNote('')
      await loadDetail(detail.case.id)
    } catch (err) {
      fail(err)
    }
  }

  const fieldInput = (
    f: FieldRequirement,
    value: string,
    onChange: (v: string) => void,
    disabled = false
  ) => (
    <label key={f.key} className="flex flex-col gap-1 text-xs">
      <span className="font-medium">
        {f.label}
        {f.required && <span className="text-red-600"> *</span>}
      </span>
      <Input value={value} disabled={disabled} placeholder={f.hint ?? ''} onChange={(e) => onChange(e.target.value)} />
    </label>
  )

  /** Services for a shop that does not exist yet: the choices act as its shop settings. */
  const servicePicker = (
    countryCode: string,
    choices: ServiceChoices,
    onChange: (next: ServiceChoices) => void,
    disabled = false
  ) => {
    const picked = Object.entries(choices) as [ServiceKey, boolean][]
    const drop = (key: ServiceKey) => onChange(Object.fromEntries(picked.filter(([k]) => k !== key)))
    return (
      <details className="rounded-md border p-2">
        <summary className="cursor-pointer text-sm font-semibold">
          Services ({picked.length ? `${picked.length} changed from the country default` : 'country default'})
        </summary>
        <p className="py-2 text-xs text-muted-foreground">
          {disabled
            ? 'Used when the tenant was created. Change a live shop in the Services tab.'
            : 'The shop gets these when the tenant is created. Change them any time later in the Services tab.'}
        </p>
        <ServiceSwitchList
          places={[{ organizationId: 'new', countryCode }]}
          rows={[
            ...countryRows,
            ...picked.map(([serviceKey, enabled]) => ({ level: 'SHOP', targetId: 'new', serviceKey, enabled })),
          ]}
          disabled={disabled}
          own={new Set(picked.map(([k]) => k))}
          onChange={(key, enabled) => onChange({ ...choices, [key]: enabled })}
          onReset={drop}
        />
      </details>
    )
  }

  const c = detail?.case
  const editable = c ? EDITABLE.includes(c.status) : false
  const canUpload = c ? UPLOADABLE.includes(c.status) : false

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-row items-start justify-between gap-4">
          <div>
            <CardTitle className="flex items-center gap-2">
              <ClipboardList className="h-5 w-5" /> Chemist onboarding
            </CardTitle>
            <CardDescription>
              Application → documents → review → approve → create tenant → owner acceptance → go live. Country forms are a
              draft until the local reviewer signs off (D22); Gulf cases run as pilots until the country is launched.
            </CardDescription>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => void loadList()} disabled={loading}>
              <RefreshCw className="mr-1 h-4 w-4" /> Refresh
            </Button>
            <Button size="sm" onClick={() => setCreating((v) => !v)}>
              <Plus className="mr-1 h-4 w-4" /> New application
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap gap-2">
            {ONBOARDING_STATUSES.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setStatus(status === s ? '' : s)}
                className={`rounded border px-2 py-1 text-xs ${status === s ? 'border-primary' : 'border-transparent'}`}
              >
                <StatusBadge s={s} /> <span className="ml-1 font-semibold">{byStatus[s] ?? 0}</span>
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <select className={selectCls} value={country} onChange={(e) => setCountry(e.target.value)}>
              <option value="">All countries</option>
              {COUNTRIES.map((x) => (
                <option key={x.code} value={x.code}>
                  {x.name}
                </option>
              ))}
            </select>
            <Input className="max-w-xs" placeholder="Search case, shop, store code, email" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>

          {creating && (
            <div className="space-y-3 rounded-md border p-3">
              <div className="flex flex-wrap gap-2">
                <select
                  className={selectCls}
                  value={String(newCase.countryCode)}
                  onChange={(e) => {
                    setNewCase({ ...newCase, countryCode: e.target.value })
                    setNewServices({}) // another country, another law
                  }}
                >
                  {COUNTRIES.map((x) => (
                    <option key={x.code} value={x.code}>
                      {x.name}
                    </option>
                  ))}
                </select>
                <select className={selectCls} value={String(newCase.planCode)} onChange={(e) => setNewCase({ ...newCase, planCode: e.target.value })}>
                  {PLANS.map((p) => (
                    <option key={p} value={p}>
                      Plan: {p}
                    </option>
                  ))}
                </select>
                <select className={selectCls} value={String(newCase.orgType)} onChange={(e) => setNewCase({ ...newCase, orgType: e.target.value })}>
                  {ORG_TYPES.map((t) => (
                    <option key={t.v} value={t.v}>
                      {t.l}
                    </option>
                  ))}
                </select>
                <label className="flex items-center gap-1 text-xs">
                  <input
                    type="checkbox"
                    checked={Boolean(newCase.isPilot)}
                    onChange={(e) => setNewCase({ ...newCase, isPilot: e.target.checked })}
                  />
                  Pilot (country not launched yet)
                </label>
              </div>
              {reqs && (
                <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
                  {reqs.fields.map((f) =>
                    fieldInput(f, String(newCase[f.key] ?? ''), (v) => setNewCase((prev) => ({ ...prev, [f.key]: v })))
                  )}
                </div>
              )}
              {servicePicker(String(newCase.countryCode), newServices, setNewServices)}
              <p className="text-xs text-muted-foreground">
                Only the basics are needed to save a draft. All starred fields and documents are checked on submit.
              </p>
              <div className="flex gap-2">
                <Button size="sm" onClick={() => void createCase()} disabled={busy}>
                  {busy && <Loader2 className="mr-1 h-4 w-4 animate-spin" />} Save draft
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setCreating(false)}>
                  Cancel
                </Button>
              </div>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr>
                  <th className="py-2">Case</th>
                  <th>Pharmacy</th>
                  <th>Country</th>
                  <th>Plan</th>
                  <th>Documents</th>
                  <th>Status</th>
                  <th>Updated</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr
                    key={r.id}
                    className={`cursor-pointer border-t hover:bg-muted/50 ${selected === r.id ? 'bg-muted' : ''}`}
                    onClick={() => setSelected(selected === r.id ? null : r.id)}
                  >
                    <td className="py-2 font-mono text-xs">{r.caseNo}</td>
                    <td>
                      {r.shopName} <span className="text-xs text-muted-foreground">({r.storeCode})</span>
                    </td>
                    <td>
                      {r.countryCode}
                      {r.isPilot && (
                        <Badge variant="outline" className="ml-1">
                          pilot
                        </Badge>
                      )}
                    </td>
                    <td>{r.planCode}</td>
                    <td>
                      {r.docsAccepted}/{r.docsNeeded} accepted
                    </td>
                    <td>
                      <StatusBadge s={r.status} />
                    </td>
                    <td className="text-xs">{day(r.updatedAt)}</td>
                  </tr>
                ))}
                {!rows.length && (
                  <tr>
                    <td colSpan={7} className="py-6 text-center text-muted-foreground">
                      {loading ? 'Loading…' : 'No applications here. Shops already onboarded are listed below.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Shops already onboarded ({shops.length})</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="py-2">Pharmacy</th>
                <th>Country</th>
                <th>Status</th>
                <th>Onboarded</th>
                <th>
                  <span className="sr-only">Open</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shops.map((shop) => (
                <tr key={shop.id} className="border-t">
                  <td className="py-2">
                    {shop.name} <span className="text-xs text-muted-foreground">({shop.code})</span>
                  </td>
                  <td>{shop.country || '—'}</td>
                  <td>
                    <StatusBadge s={shop.status} />
                  </td>
                  <td className="text-xs">{day(shop.createdAt)}</td>
                  <td className="text-right">
                    <Button size="sm" variant="outline" onClick={() => onOpenShop(shop)}>
                      Open shop
                    </Button>
                  </td>
                </tr>
              ))}
              {!shops.length && (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-muted-foreground">
                    {shopsLoading ? 'Loading…' : 'No shops yet.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </CardContent>
      </Card>

      {errors.length > 0 && (
        <Card className="border-amber-300">
          <CardContent className="py-3 text-sm">
            <ul className="list-disc pl-5 text-amber-800">
              {errors.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      {creds && (
        <Card className="border-emerald-400">
          <CardContent className="space-y-3 py-3 text-sm">
            <div className="space-y-1">
              <p className="font-semibold text-emerald-700">Tenant created. Give these to the owner now; the password is shown only once.</p>
              <p>
                Store code: <b>{creds.storeCode}</b> · Login: <b>{creds.email}</b> · Temporary password:{' '}
                <code className="rounded bg-muted px-1">{creds.initialPassword}</code>
              </p>
              <p className="text-xs text-muted-foreground">The owner must change the password at first login. The owner adds staff with their real email addresses.</p>
            </div>
            {creds.userId && (
              <MfaQrSetupCard
                userId={creds.userId}
                title={`Register ${creds.email} in Authenticator`}
              />
            )}
          </CardContent>
        </Card>
      )}

      {c && detail && (
        <Card>
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center gap-2">
              {c.caseNo} · {String(c.shopName)} <StatusBadge s={c.status} />
              {c.isPilot && <Badge variant="outline">pilot</Badge>}
            </CardTitle>
            <CardDescription>
              {c.country.name} ({c.country.currency}) · {c.country.isLaunched ? 'country launched' : 'country not launched'}
              {c.organization && ` · tenant ${c.organization.code} (${c.organization.onboardingStatus})`}
              {c.reviewerNote && ` · last note: ${c.reviewerNote}`}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            {/* Steps */}
            <div className="space-y-2">
              <h4 className="text-sm font-semibold">Next step</h4>
              <div className="flex flex-wrap items-center gap-2">
                <Input className="max-w-md" placeholder="Note / reason (needed to ask for changes, reject, suspend or close)" value={note} onChange={(e) => setNote(e.target.value)} />
                {detail.allowedActions.map((a) => (
                  <Button
                    key={a}
                    size="sm"
                    variant={a === 'CLOSE' || a === 'SUSPEND' ? 'destructive' : a === 'REQUEST_CHANGES' ? 'outline' : 'default'}
                    disabled={busy}
                    onClick={() => void doAction(a)}
                  >
                    {ACTION_LABELS[a]}
                  </Button>
                ))}
                {c.status === 'APPROVED' && !c.country.isLaunched && (
                  <label className="flex items-center gap-1 text-xs">
                    <input type="checkbox" checked={c.isPilot} onChange={(e) => void setPilot(e.target.checked)} /> Pilot case
                  </label>
                )}
              </div>
              {['DRAFT', 'ACTION_REQUIRED'].includes(c.status) && detail.submitErrors.length > 0 && (
                <p className="text-xs text-amber-700">Before submit: {detail.submitErrors.join(' · ')}</p>
              )}
              {['SUBMITTED', 'UNDER_REVIEW'].includes(c.status) && detail.approveErrors.length > 0 && (
                <p className="text-xs text-amber-700">Before approval: {detail.approveErrors.join(' · ')}</p>
              )}
            </div>

            {/* Go-live checklist */}
            {detail.readiness.length > 0 && (
              <div className="space-y-2">
                <h4 className="text-sm font-semibold">Go-live checklist</h4>
                <ul className="grid grid-cols-1 gap-1 text-sm md:grid-cols-2">
                  {detail.readiness.map((r) => (
                    <li key={r.key} className="flex items-center gap-2">
                      {r.ok ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : <XCircle className={`h-4 w-4 ${r.required ? 'text-red-600' : 'text-amber-500'}`} />}
                      {r.label}
                      {r.detail && <span className="text-xs text-muted-foreground">({r.detail})</span>}
                      {!r.required && <span className="text-xs text-muted-foreground">recommended</span>}
                    </li>
                  ))}
                </ul>
                {c.status === 'PROVISIONING' && (
                  <div className="flex flex-wrap items-center gap-2">
                    <Input className="max-w-xs" placeholder="Owner name who accepted" value={acceptedBy} onChange={(e) => setAcceptedBy(e.target.value)} />
                    <Button size="sm" variant="outline" disabled={busy || !acceptedBy.trim()} onClick={() => void doAction('OWNER_ACCEPT', { acceptedBy })}>
                      Record owner acceptance
                    </Button>
                    {c.ownerAcceptedBy && <span className="text-xs text-emerald-700">Accepted by {c.ownerAcceptedBy}</span>}
                  </div>
                )}
              </div>
            )}

            {/* Documents */}
            <div className="space-y-2">
              <h4 className="text-sm font-semibold">Documents</h4>
              <div className="space-y-2">
                {detail.requirements.documents.map((req) => {
                  const docs = c.documents.filter((d) => d.docType === req.type)
                  const needed = detail.neededDocuments.includes(req.type)
                  return (
                    <div key={req.type} className="rounded border p-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm">
                          {req.label}
                          {needed ? <span className="text-red-600"> *</span> : <span className="text-xs text-muted-foreground"> (optional)</span>}
                        </span>
                        {canUpload && (
                          <div className="flex flex-wrap items-center gap-1">
                            <Input
                              className="h-8 w-32"
                              placeholder="Doc no."
                              value={upload[req.type]?.no ?? ''}
                              onChange={(e) => setUpload({ ...upload, [req.type]: { no: e.target.value, exp: upload[req.type]?.exp ?? '' } })}
                            />
                            {req.hasExpiry && (
                              <Input
                                className="h-8 w-36"
                                type="date"
                                value={upload[req.type]?.exp ?? ''}
                                onChange={(e) => setUpload({ ...upload, [req.type]: { no: upload[req.type]?.no ?? '', exp: e.target.value } })}
                              />
                            )}
                            <label className="inline-flex cursor-pointer items-center gap-1 rounded border px-2 py-1 text-xs hover:bg-muted">
                              <FileUp className="h-3 w-3" /> Upload
                              <input
                                type="file"
                                accept="application/pdf,image/png,image/jpeg,image/webp"
                                className="hidden"
                                onChange={(e) => {
                                  void uploadDoc(req.type, e.target.files?.[0])
                                  e.target.value = ''
                                }}
                              />
                            </label>
                          </div>
                        )}
                      </div>
                      {docs.map((d) => (
                        <div key={d.id} className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                          <a className="text-primary underline" href={`/api/platform/onboarding/${c.id}/documents/${d.id}`} target="_blank" rel="noreferrer">
                            {d.fileName}
                          </a>
                          <span>{Math.ceil(d.sizeBytes / 1024)} KB</span>
                          {d.documentNo && <span>No. {d.documentNo}</span>}
                          {req.hasExpiry && <span>expires {day(d.expiresAt)}</span>}
                          <StatusBadge s={d.status} />
                          {d.reviewNote && <span className="text-muted-foreground">“{d.reviewNote}”</span>}
                          {canUpload && d.status !== 'ACCEPTED' && (
                            <Button size="sm" variant="outline" className="h-6 px-2" onClick={() => void reviewDoc(d, true)}>
                              Accept
                            </Button>
                          )}
                          {canUpload && d.status !== 'REJECTED' && (
                            <Button size="sm" variant="ghost" className="h-6 px-2 text-red-600" onClick={() => void reviewDoc(d, false)}>
                              Reject
                            </Button>
                          )}
                        </div>
                      ))}
                    </div>
                  )
                })}
              </div>
            </div>

            {/* Details */}
            <div className="space-y-2">
              <h4 className="text-sm font-semibold">Details {editable ? '' : '(locked after approval)'}</h4>
              <div className="flex flex-wrap gap-2">
                <select className={selectCls} disabled={!editable} value={edit.planCode ?? ''} onChange={(e) => setEdit({ ...edit, planCode: e.target.value })}>
                  {PLANS.map((p) => (
                    <option key={p} value={p}>
                      Plan: {p}
                    </option>
                  ))}
                </select>
                <select className={selectCls} disabled={!editable} value={edit.orgType ?? ''} onChange={(e) => setEdit({ ...edit, orgType: e.target.value })}>
                  {ORG_TYPES.map((t) => (
                    <option key={t.v} value={t.v}>
                      {t.l}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
                {detail.requirements.fields.map((f) =>
                  fieldInput(f, edit[f.key] ?? '', (v) => setEdit((prev) => ({ ...prev, [f.key]: v })), !editable)
                )}
              </div>
              {servicePicker(c.countryCode, editServices, setEditServices, !editable)}
              {editable && (
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void saveEdits()}>
                  Save details
                </Button>
              )}
            </div>

            {/* History */}
            <div className="space-y-1">
              <h4 className="text-sm font-semibold">History</h4>
              <ul className="max-h-48 space-y-0.5 overflow-y-auto text-xs">
                {[...c.events].reverse().map((e) => (
                  <li key={e.id}>
                    <span className="text-muted-foreground">{e.createdAt.replace('T', ' ').slice(0, 16)}</span> · <b>{e.action}</b>
                    {e.toStatus && e.fromStatus !== e.toStatus && ` → ${e.toStatus}`}
                    {e.note && ` · ${e.note}`}
                  </li>
                ))}
              </ul>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
