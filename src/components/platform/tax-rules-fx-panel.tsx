'use client'

import { Landmark, Loader2, Plus, ShieldCheck } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { useToast } from '@/lib/hooks/use-toast'

interface RuleRow {
  id: string
  countryCode: string
  taxCategory: string
  rate: number
  effectiveFrom: string
  effectiveTo: string | null
  version: number
  source: string | null
  approvedBy: string | null
}
interface FxRow {
  id: string
  fromCurrency: string
  toCurrency: string
  rate: number
  rateDate: string
  source: string
}
type Json = { success?: boolean; data?: unknown; error?: { message?: string } }

const COUNTRIES = ['IN', 'OM', 'BH', 'SA']
const d = (iso: string | null) => (iso ? iso.slice(0, 10) : '—')

/** Owner console: versioned tax rules (with local sign-off) and FX rates. */
export function TaxRulesFxPanel() {
  const toast = useToast()
  const [country, setCountry] = useState('IN')
  const [rules, setRules] = useState<RuleRow[]>([])
  const [fx, setFx] = useState<FxRow[]>([])
  const [busy, setBusy] = useState(false)
  const [reviewer, setReviewer] = useState('')
  const [ruleForm, setRuleForm] = useState({ taxCategory: '', rate: '', effectiveFrom: '', source: '' })
  const [fxForm, setFxForm] = useState({ from: 'USD', to: 'INR', rate: '', rateDate: '', source: '' })

  const call = useCallback(
    async (url: string, init?: RequestInit): Promise<unknown> => {
      const res = await fetch(url, init)
      const json = (await res.json().catch(() => ({}))) as Json
      if (!res.ok || !json.success) throw new Error(json.error?.message || 'Request failed')
      return json.data
    },
    []
  )

  const load = useCallback(async () => {
    try {
      const [r, f] = await Promise.all([
        call(`/api/platform/tax-rules?country=${country}`),
        call('/api/platform/fx-rates'),
      ])
      setRules(r as RuleRow[])
      setFx(f as FxRow[])
    } catch (e) {
      toast.error('Tax rules', (e as Error).message)
    }
  }, [call, country, toast])

  useEffect(() => {
    void load()
  }, [load])

  async function run(fn: () => Promise<unknown>, ok: string) {
    setBusy(true)
    try {
      await fn()
      toast.success(ok)
      await load()
    } catch (e) {
      toast.error('Tax rules', (e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const post = (url: string, method: string, body: object) =>
    call(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

  return (
    <Card className="border-border/70">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-sm">
          <Landmark className="h-4 w-4 text-primary" /> Tax rules &amp; exchange rates
        </CardTitle>
        <CardDescription className="text-xs">
          Rules are versioned: a rate change adds a new version from a date, old invoices keep the old rule.
          A country goes live only after a local reviewer signs its rules.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          {COUNTRIES.map((c) => (
            <Button key={c} size="sm" variant={c === country ? 'default' : 'outline'} className="h-7" onClick={() => setCountry(c)}>
              {c}
            </Button>
          ))}
          <Input className="ml-auto h-7 w-48 text-xs" placeholder="Reviewer name (for sign-off)" value={reviewer} onChange={(e) => setReviewer(e.target.value)} />
        </div>

        <div className="overflow-x-auto rounded border">
          <table className="w-full">
            <thead className="bg-muted/50 text-left">
              <tr>
                <th className="p-2">Category</th><th className="p-2">Rate %</th><th className="p-2">From</th>
                <th className="p-2">To</th><th className="p-2">v</th><th className="p-2">Source</th><th className="p-2">Sign-off</th>
              </tr>
            </thead>
            <tbody>
              {rules.map((r) => (
                <tr key={r.id} className="border-t">
                  <td className="p-2 font-mono">{r.taxCategory}</td>
                  <td className="p-2 font-mono">{r.rate}</td>
                  <td className="p-2">{d(r.effectiveFrom)}</td>
                  <td className="p-2">{d(r.effectiveTo)}</td>
                  <td className="p-2">{r.version}</td>
                  <td className="max-w-[240px] truncate p-2" title={r.source ?? ''}>{r.source}</td>
                  <td className="p-2">
                    {r.approvedBy ? (
                      <Badge variant="outline" className="gap-1 text-[10px] text-emerald-700"><ShieldCheck className="h-3 w-3" />{r.approvedBy}</Badge>
                    ) : (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-6 text-[10px]"
                        disabled={busy || !reviewer.trim()}
                        onClick={() => void run(() => post('/api/platform/tax-rules', 'PATCH', { id: r.id, approvedBy: reviewer }), 'Rule signed off')}
                      >
                        Sign off
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="grid gap-2 sm:grid-cols-5">
          <Input className="h-8 text-xs" placeholder={country === 'IN' ? 'GST_5' : 'VAT_STANDARD'} value={ruleForm.taxCategory} onChange={(e) => setRuleForm({ ...ruleForm, taxCategory: e.target.value.toUpperCase() })} />
          <Input className="h-8 text-xs" type="number" step="0.01" placeholder="Rate %" value={ruleForm.rate} onChange={(e) => setRuleForm({ ...ruleForm, rate: e.target.value })} />
          <Input className="h-8 text-xs" type="date" value={ruleForm.effectiveFrom} onChange={(e) => setRuleForm({ ...ruleForm, effectiveFrom: e.target.value })} />
          <Input className="h-8 text-xs" placeholder="Law / notification" value={ruleForm.source} onChange={(e) => setRuleForm({ ...ruleForm, source: e.target.value })} />
          <Button
            size="sm"
            className="h-8 gap-1"
            disabled={busy || !ruleForm.taxCategory || !ruleForm.rate || !ruleForm.effectiveFrom || !ruleForm.source}
            onClick={() =>
              void run(
                () => post('/api/platform/tax-rules', 'POST', { countryCode: country, ...ruleForm, rate: Number(ruleForm.rate) }),
                'New rule version added'
              )
            }
          >
            {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Plus className="h-3 w-3" />} New version
          </Button>
        </div>

        <div className="space-y-2 border-t pt-3">
          <div className="font-semibold">Exchange rates (1 FROM = rate TO)</div>
          <div className="flex flex-wrap gap-1">
            {fx.slice(0, 24).map((r) => (
              <Badge key={r.id} variant="secondary" className="font-mono text-[10px]" title={r.source}>
                {r.fromCurrency}→{r.toCurrency} {r.rate} · {d(r.rateDate)}
              </Badge>
            ))}
          </div>
          <div className="grid gap-2 sm:grid-cols-6">
            <Input className="h-8 text-xs" maxLength={3} value={fxForm.from} onChange={(e) => setFxForm({ ...fxForm, from: e.target.value.toUpperCase() })} />
            <Input className="h-8 text-xs" maxLength={3} value={fxForm.to} onChange={(e) => setFxForm({ ...fxForm, to: e.target.value.toUpperCase() })} />
            <Input className="h-8 text-xs" type="number" step="0.0001" placeholder="Rate" value={fxForm.rate} onChange={(e) => setFxForm({ ...fxForm, rate: e.target.value })} />
            <Input className="h-8 text-xs" type="date" value={fxForm.rateDate} onChange={(e) => setFxForm({ ...fxForm, rateDate: e.target.value })} />
            <Input className="h-8 text-xs" placeholder="Source (e.g. RBI reference rate)" value={fxForm.source} onChange={(e) => setFxForm({ ...fxForm, source: e.target.value })} />
            <Button
              size="sm"
              className="h-8 gap-1"
              disabled={busy || !fxForm.rate || !fxForm.rateDate || !fxForm.source}
              onClick={() => void run(() => post('/api/platform/fx-rates', 'POST', { ...fxForm, rate: Number(fxForm.rate) }), 'Rate saved')}
            >
              <Plus className="h-3 w-3" /> Save rate
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}
