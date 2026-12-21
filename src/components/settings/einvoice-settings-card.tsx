'use client'

import { FileCheck2, Loader2, RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { useToast } from '@/lib/hooks/use-toast'

interface EntityConfig {
  provider: string
  environment: string
  enabled: boolean
  status: string
  egsSerial: string | null
  icv: number
  hasProductionCsid: boolean
  irpBaseUrl: string | null
  irpClientId: string | null
  irpUsername: string | null
  irpGstin: string | null
  hasIrpSecrets: boolean
  aatoAbove5Cr: boolean
  lastError: string | null
}
interface Entity {
  legalEntityId: string
  legalName: string
  countryCode: string
  countryName: string
  taxId: string
  note: string | null
  config: EntityConfig | null
  documents: { status: string; count: number }[]
}
interface Setup {
  secretKeyConfigured: boolean
  entities: Entity[]
}
interface Doc {
  id: string
  docType: string
  invoiceNumber: string | null
  provider: string
  status: string
  icv: number | null
  irn: string | null
  attempts: number
  lastError: string | null
  createdAt: string
}

const selectClass =
  'h-9 w-full rounded-md border border-input bg-background px-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring'

const STATUS_TONE: Record<string, string> = {
  REPORTED: 'bg-emerald-100 text-emerald-800',
  CLEARED: 'bg-emerald-100 text-emerald-800',
  ACCEPTED_WITH_WARNINGS: 'bg-amber-100 text-amber-800',
  PENDING: 'bg-sky-100 text-sky-800',
  FAILED: 'bg-red-100 text-red-800',
  REJECTED: 'bg-red-100 text-red-800',
  NOT_CONFIGURED: 'bg-amber-100 text-amber-800',
  NOT_REQUIRED: 'bg-muted text-muted-foreground',
}

async function call<T>(url: string, body?: object): Promise<T> {
  const res = await fetch(url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined)
  const json = (await res.json()) as { success?: boolean; data?: T; error?: { message?: string } }
  if (!res.ok || !json.success) throw new Error(json.error?.message || 'Request failed')
  return json.data as T
}

function ZatcaForm({ entity, onDone }: { entity: Entity; onDone: () => void }) {
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const [f, setF] = useState({ environment: 'SANDBOX', otp: '', unitName: '', branchName: '', registeredAddress: '', businessCategory: 'Pharmacy' })
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value })

  async function run() {
    setBusy(true)
    try {
      await call('/api/einvoice/zatca/onboard', { legalEntityId: entity.legalEntityId, ...f })
      toast.success('ZATCA', 'Unit onboarded. E-invoicing is on.')
      onDone()
    } catch (e) {
      toast.error('ZATCA onboarding', (e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid gap-3 rounded-md border p-3 md:grid-cols-3">
      <div className="space-y-1">
        <Label className="text-xs">Environment</Label>
        <select className={selectClass} value={f.environment} onChange={set('environment')}>
          <option value="SANDBOX">Developer sandbox</option>
          <option value="SIMULATION">Simulation</option>
          <option value="PRODUCTION">Production</option>
        </select>
      </div>
      <div className="space-y-1">
        <Label className="text-xs">OTP from Fatoora portal</Label>
        <Input value={f.otp} onChange={set('otp')} placeholder="6 digits" maxLength={6} />
      </div>
      <div className="space-y-1">
        <Label className="text-xs">Unit (device) name</Label>
        <Input value={f.unitName} onChange={set('unitName')} placeholder="POS-1" />
      </div>
      <div className="space-y-1">
        <Label className="text-xs">Branch name</Label>
        <Input value={f.branchName} onChange={set('branchName')} />
      </div>
      <div className="space-y-1">
        <Label className="text-xs">National short address</Label>
        <Input value={f.registeredAddress} onChange={set('registeredAddress')} placeholder="RRRD2929" />
      </div>
      <div className="space-y-1">
        <Label className="text-xs">Business category</Label>
        <Input value={f.businessCategory} onChange={set('businessCategory')} />
      </div>
      <div className="md:col-span-3">
        <Button size="sm" onClick={() => void run()} disabled={busy} className="gap-2">
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          Run ZATCA onboarding
        </Button>
        <p className="mt-1 text-xs text-muted-foreground">
          Makes the key and CSR, gets the compliance certificate, passes 6 sample documents, then gets the production certificate.
        </p>
      </div>
    </div>
  )
}

function IrpForm({ entity, onDone }: { entity: Entity; onDone: () => void }) {
  const toast = useToast()
  const c = entity.config
  const [busy, setBusy] = useState(false)
  const [f, setF] = useState({
    aatoAbove5Cr: c?.aatoAbove5Cr ?? false,
    irpBaseUrl: c?.irpBaseUrl ?? 'https://einv-apisandbox.nic.in',
    irpClientId: c?.irpClientId ?? '',
    irpClientSecret: '',
    irpUsername: c?.irpUsername ?? '',
    irpPassword: '',
    irpGstin: c?.irpGstin ?? entity.taxId,
    irpPublicKeyPem: '',
  })
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value })

  async function save() {
    setBusy(true)
    try {
      await call('/api/einvoice/config', { action: 'irp', legalEntityId: entity.legalEntityId, enabled: c?.enabled ?? false, ...f })
      toast.success('IRP', 'Settings saved')
      onDone()
    } catch (e) {
      toast.error('IRP settings', (e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid gap-3 rounded-md border p-3 md:grid-cols-3">
      <div className="flex items-center gap-2 md:col-span-3">
        <Switch checked={f.aatoAbove5Cr} onCheckedChange={(v) => setF({ ...f, aatoAbove5Cr: v })} />
        <Label className="text-xs">Turnover (AATO) above ₹5 crore — e-invoice required for B2B bills</Label>
      </div>
      <div className="space-y-1">
        <Label className="text-xs">IRP API URL</Label>
        <Input value={f.irpBaseUrl} onChange={set('irpBaseUrl')} />
      </div>
      <div className="space-y-1">
        <Label className="text-xs">Client ID</Label>
        <Input value={f.irpClientId} onChange={set('irpClientId')} />
      </div>
      <div className="space-y-1">
        <Label className="text-xs">Client secret {c?.hasIrpSecrets ? '(saved)' : ''}</Label>
        <Input type="password" value={f.irpClientSecret} onChange={set('irpClientSecret')} />
      </div>
      <div className="space-y-1">
        <Label className="text-xs">API user name</Label>
        <Input value={f.irpUsername} onChange={set('irpUsername')} />
      </div>
      <div className="space-y-1">
        <Label className="text-xs">API password {c?.hasIrpSecrets ? '(saved)' : ''}</Label>
        <Input type="password" value={f.irpPassword} onChange={set('irpPassword')} />
      </div>
      <div className="space-y-1">
        <Label className="text-xs">GSTIN</Label>
        <Input value={f.irpGstin} onChange={set('irpGstin')} />
      </div>
      <div className="space-y-1 md:col-span-3">
        <Label className="text-xs">NIC public key (PEM)</Label>
        <textarea
          className="min-h-[70px] w-full rounded-md border border-input bg-background p-2 font-mono text-xs"
          value={f.irpPublicKeyPem}
          onChange={set('irpPublicKeyPem')}
          placeholder={c?.hasIrpSecrets ? 'Saved. Paste only to replace.' : '-----BEGIN PUBLIC KEY-----'}
        />
      </div>
      <div className="md:col-span-3">
        <Button size="sm" onClick={() => void save()} disabled={busy} className="gap-2">
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          Save IRP settings
        </Button>
      </div>
    </div>
  )
}

export function EInvoiceSettingsCard() {
  const toast = useToast()
  const [setup, setSetup] = useState<Setup | null>(null)
  const [docs, setDocs] = useState<Doc[]>([])
  const [loading, setLoading] = useState(true)
  const [open, setOpen] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const [s, d] = await Promise.all([call<Setup>('/api/einvoice/config'), call<Doc[]>('/api/einvoice/documents')])
      setSetup(s)
      setDocs(d)
    } catch (e) {
      toast.error('E-invoicing', (e as Error).message)
    } finally {
      setLoading(false)
    }
  }, [toast])

  useEffect(() => {
    void load()
  }, [load])

  async function toggle(e: Entity, enabled: boolean) {
    try {
      await call('/api/einvoice/config', { action: 'enable', legalEntityId: e.legalEntityId, enabled })
      await load()
    } catch (err) {
      toast.error('E-invoicing', (err as Error).message)
    }
  }

  async function retry(id: string) {
    try {
      const r = await call<{ status: string }>('/api/einvoice/documents', { id })
      toast.success('E-invoice', `Status: ${r.status}`)
      await load()
    } catch (err) {
      toast.error('Retry', (err as Error).message)
    }
  }

  if (loading) {
    return (
      <Card>
        <CardContent className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading e-invoicing…
        </CardContent>
      </Card>
    )
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <FileCheck2 className="h-4 w-4 text-emerald-600" /> E-invoicing per legal entity
          </CardTitle>
          <CardDescription>
            Saudi Arabia: ZATCA Phase 2 (signed XML + QR). India: IRP e-invoice for B2B when turnover is above ₹5 crore. Oman and
            Bahrain: no mandate for this business yet.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {setup && !setup.secretKeyConfigured && (
            <p className="rounded-md bg-amber-50 p-2 text-xs text-amber-800">
              EINVOICE_SECRET_KEY is not set on the server. Sandbox works, but production onboarding is blocked until it is set.
            </p>
          )}
          {setup?.entities.length === 0 && <p className="text-sm text-muted-foreground">No legal entity yet.</p>}
          {setup?.entities.map((e) => {
            const canSetup = e.countryCode === 'SA' || e.countryCode === 'IN'
            return (
              <div key={e.legalEntityId} className="space-y-2 rounded-lg border p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{e.legalName}</span>
                  <Badge variant="outline">{e.countryName}</Badge>
                  <span className="text-xs text-muted-foreground">{e.taxId}</span>
                  {e.config && <Badge className={STATUS_TONE[e.config.status] ?? ''}>{e.config.status}</Badge>}
                  {e.config && (
                    <span className="ml-auto flex items-center gap-2 text-xs">
                      On
                      <Switch checked={e.config.enabled} onCheckedChange={(v) => void toggle(e, v)} />
                    </span>
                  )}
                </div>
                {e.note && <p className="text-xs text-muted-foreground">{e.note}</p>}
                {e.config?.provider === 'ZATCA' && (
                  <p className="text-xs text-muted-foreground">
                    {e.config.environment} · unit {e.config.egsSerial ?? '-'} · invoice counter {e.config.icv}
                  </p>
                )}
                {e.config?.lastError && <p className="text-xs text-red-700">{e.config.lastError}</p>}
                {e.documents.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {e.documents.map((d) => (
                      <Badge key={d.status} className={STATUS_TONE[d.status] ?? ''}>
                        {d.status}: {d.count}
                      </Badge>
                    ))}
                  </div>
                )}
                {canSetup && (
                  <Button size="sm" variant="outline" onClick={() => setOpen(open === e.legalEntityId ? null : e.legalEntityId)}>
                    {open === e.legalEntityId ? 'Close' : e.countryCode === 'SA' ? 'ZATCA onboarding' : 'IRP settings'}
                  </Button>
                )}
                {open === e.legalEntityId && e.countryCode === 'SA' && <ZatcaForm entity={e} onDone={() => void load()} />}
                {open === e.legalEntityId && e.countryCode === 'IN' && <IrpForm entity={e} onDone={() => void load()} />}
              </div>
            )
          })}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="text-base">Recent e-invoice documents</CardTitle>
          <Button size="sm" variant="ghost" onClick={() => void load()} className="gap-1">
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </Button>
        </CardHeader>
        <CardContent>
          {docs.length === 0 ? (
            <p className="text-sm text-muted-foreground">No documents yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="text-left text-muted-foreground">
                  <tr>
                    <th className="py-1">Bill</th>
                    <th>Type</th>
                    <th>Authority</th>
                    <th>Status</th>
                    <th>Counter / IRN</th>
                    <th>Tries</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {docs.map((d) => (
                    <tr key={d.id} className="border-t">
                      <td className="py-1">{d.invoiceNumber ?? '-'}</td>
                      <td>{d.docType}</td>
                      <td>{d.provider}</td>
                      <td>
                        <Badge className={STATUS_TONE[d.status] ?? ''}>{d.status}</Badge>
                        {d.lastError && <div className="max-w-[260px] truncate text-red-700" title={d.lastError}>{d.lastError}</div>}
                      </td>
                      <td className="font-mono">{d.irn ? `${d.irn.slice(0, 12)}…` : (d.icv ?? '-')}</td>
                      <td>{d.attempts}</td>
                      <td>
                        {['FAILED', 'NOT_CONFIGURED', 'PENDING'].includes(d.status) && (
                          <Button size="sm" variant="ghost" onClick={() => void retry(d.id)}>
                            Retry
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
