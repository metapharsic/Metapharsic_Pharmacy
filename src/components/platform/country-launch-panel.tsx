'use client'

import { CheckCircle2, Circle, Globe2, Loader2, Rocket } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { useToast } from '@/lib/hooks/use-toast'

interface Check {
  key: string
  label: string
  ok: boolean
  detail: string
}
interface CountryRow {
  code: string
  name: string
  currency: string
  currencyDecimals: number
  launchOrder: number | null
  isLaunched: boolean
  launchedAt: string | null
  launchedBy: string | null
  reviewerName: string | null
  reviewerEmail: string | null
  signedOffAt: string | null
  eInvoiceNote: string | null
  checks: Check[]
  ready: boolean
}
type Json = { success?: boolean; data?: unknown; error?: { message?: string } }

/** Owner console: per-country launch gate (D18 launch order, D22 local sign-off). */
export function CountryLaunchPanel() {
  const toast = useToast()
  const [rows, setRows] = useState<CountryRow[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [signoff, setSignoff] = useState<Record<string, { name: string; email: string }>>({})

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/platform/countries')
      const json = (await res.json()) as Json
      if (!res.ok || !json.success) throw new Error(json.error?.message || 'Failed to load')
      setRows(json.data as CountryRow[])
    } catch (e) {
      toast.error('Country launch', (e as Error).message)
    } finally {
      setLoading(false)
    }
  }, [toast])

  useEffect(() => {
    void load()
  }, [load])

  async function act(code: string, body: object) {
    setBusy(code)
    try {
      const res = await fetch('/api/platform/countries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, ...body }),
      })
      const json = (await res.json()) as Json
      if (!res.ok || !json.success) throw new Error(json.error?.message || 'Failed')
      await load()
    } catch (e) {
      toast.error('Country launch', (e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Globe2 className="h-4 w-4 text-sky-600" /> Country launch gate
        </CardTitle>
        <CardDescription>
          Each country goes live on its own, after local sign-off, approved tax rules, an FX rate and a pilot chemist.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading…
          </div>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {rows.map((c) => {
              const f = signoff[c.code] ?? { name: c.reviewerName ?? '', email: c.reviewerEmail ?? '' }
              return (
                <div key={c.code} className="space-y-2 rounded-lg border p-3">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold">{c.name}</span>
                    <Badge variant="outline">
                      {c.currency} · {c.currencyDecimals} dp
                    </Badge>
                    {c.launchOrder && <span className="text-xs text-muted-foreground">#{c.launchOrder}</span>}
                    <Badge className={c.isLaunched ? 'ml-auto bg-emerald-100 text-emerald-800' : 'ml-auto bg-amber-100 text-amber-800'}>
                      {c.isLaunched ? 'LIVE' : 'NOT LIVE'}
                    </Badge>
                  </div>
                  <ul className="space-y-1 text-xs">
                    {c.checks.map((k) => (
                      <li key={k.key} className="flex items-start gap-1.5">
                        {k.ok ? (
                          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 text-emerald-600" />
                        ) : (
                          <Circle className="mt-0.5 h-3.5 w-3.5 text-muted-foreground" />
                        )}
                        <span>
                          {k.label} <span className="text-muted-foreground">— {k.detail}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                  {c.eInvoiceNote && <p className="text-xs text-muted-foreground">E-invoice: {c.eInvoiceNote}</p>}
                  {c.isLaunched && c.launchedAt && (
                    <p className="text-xs text-muted-foreground">
                      Launched {c.launchedAt.slice(0, 10)} by {c.launchedBy}
                    </p>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <Input
                      className="h-8 w-36 text-xs"
                      placeholder="Reviewer name"
                      value={f.name}
                      onChange={(e) => setSignoff({ ...signoff, [c.code]: { ...f, name: e.target.value } })}
                    />
                    <Input
                      className="h-8 w-44 text-xs"
                      placeholder="Reviewer e-mail"
                      value={f.email}
                      onChange={(e) => setSignoff({ ...signoff, [c.code]: { ...f, email: e.target.value } })}
                    />
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy === c.code}
                      onClick={() => void act(c.code, { action: 'signoff', reviewerName: f.name, reviewerEmail: f.email })}
                    >
                      Record sign-off
                    </Button>
                  </div>
                  <div>
                    {c.isLaunched ? (
                      <Button size="sm" variant="ghost" disabled={busy === c.code} onClick={() => void act(c.code, { action: 'pause' })}>
                        Pause new onboarding
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        className="gap-1"
                        disabled={!c.ready || busy === c.code}
                        onClick={() => void act(c.code, { action: 'launch' })}
                      >
                        <Rocket className="h-3.5 w-3.5" /> Launch {c.name}
                      </Button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
