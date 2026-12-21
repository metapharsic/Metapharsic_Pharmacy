'use client'

import { Loader2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

interface Row {
  key: string
  label: string
  currency: string
  bills: number
  grossSales: number
  taxCollected: number
  netSales: number
  returns: number
  netRevenue: number
  cogs: number
  grossProfit: number
  marginPct: number
  converted: { netRevenue: number; grossProfit: number; taxCollected: number } | null
}
interface Report {
  reportingCurrency: string
  rows: Row[]
  totalsByCurrency: { currency: string; netRevenue: number; taxCollected: number; cogs: number; grossProfit: number; marginPct: number }[]
  convertedTotal: { netRevenue: number; grossProfit: number; taxCollected: number; marginPct: number; complete: boolean }
  notConverted: string[]
  ratesUsed: { currency: string; rate: number; rateDate: string; source: string }[]
  notes: string[]
  territoryLimited: boolean
}

const LEVELS = [
  ['country', 'Country'],
  ['legalEntity', 'Legal entity'],
  ['region', 'Region'],
  ['territory', 'Territory'],
  ['zone', 'Zone'],
  ['branch', 'Branch'],
] as const

const fmt = (n: number, c: string) => `${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 3 })} ${c}`
const selectClass = 'h-9 w-full rounded-md border border-input bg-background px-2 text-sm'

export default function ConsolidatedReportPage() {
  const today = new Date().toISOString().slice(0, 10)
  const first = `${today.slice(0, 8)}01`
  const [from, setFrom] = useState(first)
  const [to, setTo] = useState(today)
  const [level, setLevel] = useState('country')
  const [currency, setCurrency] = useState('USD')
  const [data, setData] = useState<Report | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch(`/api/reports/consolidated?from=${from}&to=${to}&level=${level}&currency=${currency}`, { cache: 'no-store' })
      const json = (await res.json()) as { success?: boolean; data?: Report; error?: { message?: string } }
      if (!res.ok || !json.success) throw new Error(json.error?.message || 'Failed to load report')
      setData(json.data ?? null)
      setError(null)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoading(false)
    }
  }, [from, to, level, currency])

  useEffect(() => {
    void load()
  }, [load])

  return (
    <div className="space-y-4">
      <div className="border-b border-border/60 pb-3">
        <h1 className="text-2xl font-bold tracking-tight">Consolidated sales &amp; profit</h1>
        <p className="text-xs text-muted-foreground">
          By country, legal entity, region, territory, zone or branch. Each row stays in its own currency; the converted column uses the FX rate
          of each day.
        </p>
      </div>

      <Card>
        <CardContent className="grid gap-3 pt-4 md:grid-cols-5">
          <div className="space-y-1">
            <Label className="text-xs">From</Label>
            <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">To</Label>
            <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Group by</Label>
            <select className={selectClass} value={level} onChange={(e) => setLevel(e.target.value)}>
              {LEVELS.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Reporting currency</Label>
            <select className={selectClass} value={currency} onChange={(e) => setCurrency(e.target.value)}>
              {['USD', 'INR', 'SAR', 'OMR', 'BHD'].map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </div>
          <div className="flex items-end">
            <Button onClick={() => void load()} disabled={loading} className="w-full gap-2">
              {loading && <Loader2 className="h-4 w-4 animate-spin" />} Refresh
            </Button>
          </div>
        </CardContent>
      </Card>

      {error && <p className="text-sm text-destructive">{error}</p>}

      {data && (
        <>
          <div className="grid gap-3 md:grid-cols-4">
            {data.totalsByCurrency.map((t) => (
              <Card key={t.currency}>
                <CardHeader className="pb-1">
                  <CardDescription className="text-xs">Net revenue · {t.currency}</CardDescription>
                  <CardTitle className="font-mono text-lg">{fmt(t.netRevenue, t.currency)}</CardTitle>
                </CardHeader>
                <CardContent className="text-xs text-muted-foreground">
                  Gross profit {fmt(t.grossProfit, t.currency)} ({t.marginPct}%) · tax {fmt(t.taxCollected, t.currency)}
                </CardContent>
              </Card>
            ))}
            <Card className={data.convertedTotal.complete ? '' : 'border-amber-400'}>
              <CardHeader className="pb-1">
                <CardDescription className="text-xs">Converted net revenue · {data.reportingCurrency}</CardDescription>
                <CardTitle className="font-mono text-lg">{fmt(data.convertedTotal.netRevenue, data.reportingCurrency)}</CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground">
                Gross profit {fmt(data.convertedTotal.grossProfit, data.reportingCurrency)} ({data.convertedTotal.marginPct}%)
                {!data.convertedTotal.complete && <div className="text-amber-700">Missing FX rate for {data.notConverted.join(', ')}: not included.</div>}
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardContent className="overflow-x-auto pt-4">
              <table className="w-full text-xs">
                <thead className="text-left text-muted-foreground">
                  <tr>
                    <th className="py-1">Group</th>
                    <th>Cur.</th>
                    <th className="text-right">Bills</th>
                    <th className="text-right">Net sales</th>
                    <th className="text-right">Returns</th>
                    <th className="text-right">Net revenue</th>
                    <th className="text-right">Tax collected</th>
                    <th className="text-right">COGS</th>
                    <th className="text-right">Gross profit</th>
                    <th className="text-right">Margin</th>
                    <th className="text-right">Net revenue ({data.reportingCurrency})</th>
                    <th className="text-right">Gross profit ({data.reportingCurrency})</th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.length === 0 && (
                    <tr>
                      <td colSpan={12} className="py-3 text-muted-foreground">
                        No sales in this period.
                      </td>
                    </tr>
                  )}
                  {data.rows.map((r) => (
                    <tr key={`${r.key}-${r.currency}`} className="border-t">
                      <td className="py-1">{r.label}</td>
                      <td>{r.currency}</td>
                      <td className="text-right">{r.bills}</td>
                      <td className="text-right font-mono">{fmt(r.netSales, '')}</td>
                      <td className="text-right font-mono">{fmt(r.returns, '')}</td>
                      <td className="text-right font-mono">{fmt(r.netRevenue, '')}</td>
                      <td className="text-right font-mono">{fmt(r.taxCollected, '')}</td>
                      <td className="text-right font-mono">{fmt(r.cogs, '')}</td>
                      <td className="text-right font-mono">{fmt(r.grossProfit, '')}</td>
                      <td className="text-right">{r.marginPct}%</td>
                      <td className="text-right font-mono">{r.converted ? fmt(r.converted.netRevenue, '') : 'no rate'}</td>
                      <td className="text-right font-mono">{r.converted ? fmt(r.converted.grossProfit, '') : 'no rate'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="mt-3 space-y-1 text-[11px] text-muted-foreground">
                {data.territoryLimited && <div>Showing only the branches of the territories / zones you manage.</div>}
                {data.ratesUsed.length > 0 && (
                  <div>
                    Rates used:{' '}
                    {data.ratesUsed
                      .slice(0, 12)
                      .map((r) => `1 ${r.currency} = ${r.rate.toFixed(6)} ${data.reportingCurrency} (${r.rateDate}, ${r.source})`)
                      .join(' · ')}
                    {data.ratesUsed.length > 12 ? ` · +${data.ratesUsed.length - 12} more` : ''}
                  </div>
                )}
                {data.notes.map((n) => (
                  <div key={n}>{n}</div>
                ))}
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  )
}
