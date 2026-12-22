'use client'

import { Loader2, ToggleRight } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'

import { ServiceSwitchList } from '@/components/platform/service-switch-list'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { useToast } from '@/lib/hooks/use-toast'
import type { getServiceDefaults, ServiceAreaNode, ShopServiceView } from '@/lib/services/service-admin'
import { CORE_SERVICES, type ServiceKey } from '@/lib/services/service-catalog'
import { evaluateService, type ServiceLevel, type ServicePlace } from '@/lib/services/service-rules'

type Defaults = Awaited<ReturnType<typeof getServiceDefaults>>

const URL_BASE = '/api/platform/services'
const LEVEL_LABEL: Record<ServiceAreaNode['level'], string> = {
  SHOP: 'Whole shop',
  REGION: 'Region',
  TERRITORY: 'Territory',
  ZONE: 'Zone',
  BRANCH: 'Branch',
}
const selectCls = 'h-9 rounded-md border border-input bg-background px-2 text-sm'

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { cache: 'no-store', ...init })
  const json = (await res.json().catch(() => ({}))) as { success?: boolean; data?: T; error?: { message?: string } }
  if (!res.ok || !json.success) throw new Error(json.error?.message || 'Request failed')
  return json.data as T
}

function flatten(node: ServiceAreaNode, depth = 0): { node: ServiceAreaNode; depth: number }[] {
  return [{ node, depth }, ...node.children.flatMap((c) => flatten(c, depth + 1))]
}

function placesIn(node: ServiceAreaNode, places: ServicePlace[]): ServicePlace[] {
  switch (node.level) {
    case 'SHOP':
      return places
    case 'REGION':
      return places.filter((p) => p.regionId === node.id)
    case 'TERRITORY':
      return places.filter((p) => p.territoryId === node.id)
    case 'ZONE':
      return places.filter((p) => p.zoneId === node.id)
    case 'BRANCH':
      return places.filter((p) => p.branchId === node.id)
  }
}

/** SuperAdmin: turn services on or off per country, shop, region, territory, zone or branch. */
export function ServicesPanel({ initialShopId }: { initialShopId?: string | null }) {
  const toast = useToast()
  const [defaults, setDefaults] = useState<Defaults | null>(null)
  const [country, setCountry] = useState('IN')
  const [shopId, setShopId] = useState(initialShopId ?? '')
  const [view, setView] = useState<ShopServiceView | null>(null)
  const [areaId, setAreaId] = useState('')
  const [busy, setBusy] = useState(false)

  const fail = useCallback((err: unknown) => toast.error(err instanceof Error ? err.message : 'Request failed'), [toast])

  const loadDefaults = useCallback(async () => setDefaults(await call<Defaults>(URL_BASE)), [])
  const loadShop = useCallback(async (id: string) => {
    setView(await call<ShopServiceView>(`${URL_BASE}?shop=${encodeURIComponent(id)}`))
  }, [])

  useEffect(() => {
    loadDefaults().catch(fail)
  }, [loadDefaults, fail])

  useEffect(() => {
    setShopId(initialShopId ?? '')
  }, [initialShopId])

  useEffect(() => {
    let stale = false
    setView(null)
    setAreaId(shopId)
    if (shopId) {
      call<ShopServiceView>(`${URL_BASE}?shop=${encodeURIComponent(shopId)}`)
        .then((v) => !stale && setView(v))
        .catch((err) => !stale && fail(err))
    }
    return () => {
      stale = true
    }
  }, [shopId, fail])

  const areas = useMemo(() => (view ? flatten(view.tree) : []), [view])
  const area = areas.find((a) => a.node.id === areaId)?.node ?? view?.tree

  const save = async (level: ServiceLevel, targetId: string, serviceKey: ServiceKey, enabled: boolean | null) => {
    setBusy(true)
    try {
      await call(URL_BASE, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ level, targetId, serviceKey, enabled }),
      })
      await (shopId ? loadShop(shopId) : loadDefaults())
      toast.success('Saved. Shop screens follow within a minute.')
    } catch (err) {
      fail(err)
    } finally {
      setBusy(false)
    }
  }

  const level: ServiceLevel = shopId ? area?.level ?? 'SHOP' : 'COUNTRY'
  const targetId = shopId ? area?.id ?? shopId : country
  const rows = (shopId ? view?.rows : defaults?.rows) ?? []
  const places = shopId
    ? view && area
      ? placesIn(area, view.places)
      : []
    : [{ organizationId: '', countryCode: country }]
  const own = new Set(
    rows.filter((r) => r.level === level && r.targetId === targetId).map((r) => r.serviceKey as ServiceKey)
  )
  const inside = level !== 'COUNTRY' && level !== 'SHOP'
  // What this area would have without its own setting: off means a level above has it off
  const withoutOwn = rows.filter((r) => !(r.level === level && r.targetId === targetId))
  const blocked = (key: ServiceKey) => inside && !places.some((p) => evaluateService(key, p, withoutOwn).enabled)
  const ready = shopId ? Boolean(view) : Boolean(defaults)

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ToggleRight className="h-5 w-5" /> Services
            {busy && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
          </CardTitle>
          <CardDescription>
            Country setting is the start for every shop there. A shop setting beats it. Region, territory, zone and branch
            can only turn a service off for their part.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 text-xs font-medium">
              Where
              <select className={selectCls} value={shopId} onChange={(e) => setShopId(e.target.value)}>
                <option value="">Country default</option>
                {defaults?.shops.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.code})
                  </option>
                ))}
              </select>
            </label>
            {!shopId && (
              <label className="flex flex-col gap-1 text-xs font-medium">
                Country
                <select className={selectCls} value={country} onChange={(e) => setCountry(e.target.value)}>
                  {defaults?.countries.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {shopId && view && (
              <label className="flex flex-col gap-1 text-xs font-medium">
                Area
                <select className={selectCls} value={area?.id ?? ''} onChange={(e) => setAreaId(e.target.value)}>
                  {areas.map(({ node, depth }) => (
                    <option key={node.id} value={node.id}>
                      {'\u00a0'.repeat(depth * 3)}
                      {LEVEL_LABEL[node.level]}
                      {node.level === 'SHOP' ? '' : `: ${node.name}`}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>

          {!ready && <p className="py-6 text-center text-sm text-muted-foreground">Loading…</p>}
          {ready && places.length === 0 && (
            <p className="py-6 text-center text-sm text-muted-foreground">No active branch in this area yet.</p>
          )}
          {ready && places.length > 0 && (
            <ServiceSwitchList
              places={places}
              rows={rows}
              disabled={busy}
              own={own}
              blocked={blocked}
              onChange={(key, enabled) => void save(level, targetId, key, enabled)}
              onReset={(key) => void save(level, targetId, key, null)}
            />
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Always on</CardTitle>
          <CardDescription>No switch for these: the shop or the law needs them.</CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="grid gap-x-6 gap-y-1 text-sm md:grid-cols-2">
            {CORE_SERVICES.map((s) => (
              <li key={s.label}>
                {s.label} <span className="text-xs text-muted-foreground">({s.reason})</span>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  )
}
