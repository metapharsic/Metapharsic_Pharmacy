'use client'

import { Loader2, MapPin, Plus, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useToast } from '@/lib/hooks/use-toast'

type Level = 'region' | 'territory' | 'zone'

interface BranchRef { id: string; name: string; code: string | null }
interface ZoneNode { id: string; code: string; name: string; managerUserId: string | null; branches: BranchRef[] }
interface TerritoryNode { id: string; code: string; name: string; managerUserId: string | null; zones: ZoneNode[] }
interface RegionNode { id: string; code: string; name: string; countryCode: string; territories: TerritoryNode[] }
interface Structure {
  regions: RegionNode[]
  branches: (BranchRef & { zoneId: string | null })[]
  countries: { code: string; name: string }[]
  users: { id: string; name: string | null; email: string }[]
}

const selectClass =
  'h-9 w-full rounded-md border border-input bg-background px-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring'

const LEVEL_LABEL: Record<Level, string> = { region: 'Region', territory: 'Territory', zone: 'Zone' }

export function TerritoryStructureCard() {
  const toast = useToast()
  const [data, setData] = useState<Structure | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [form, setForm] = useState({ level: 'region' as Level, code: '', name: '', parentId: '', countryCode: '', managerUserId: '' })

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/organization/structure')
      const json = (await res.json()) as { success?: boolean; data?: unknown; error?: { message?: string } }
      if (!res.ok || !json.success) throw new Error(json.error?.message || 'Failed to load')
      setData(json.data as Structure)
    } catch (e) {
      toast.error('Territories', (e as Error).message)
    } finally {
      setLoading(false)
    }
  }, [toast])

  useEffect(() => {
    void load()
  }, [load])

  async function send(method: 'POST' | 'PATCH' | 'DELETE', body?: object, query?: string) {
    setSaving(true)
    try {
      const res = await fetch(`/api/organization/structure${query ?? ''}`, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      })
      const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: { message?: string } }
      if (!res.ok || !json.success) throw new Error(json.error?.message || 'Request failed')
      await load()
      return true
    } catch (e) {
      toast.error('Territories', (e as Error).message)
      return false
    } finally {
      setSaving(false)
    }
  }

  async function addNode() {
    const ok = await send('POST', {
      level: form.level,
      code: form.code,
      name: form.name,
      parentId: form.parentId || null,
      countryCode: form.countryCode || null,
      managerUserId: form.managerUserId || null,
    })
    if (ok) setForm((f) => ({ ...f, code: '', name: '' }))
  }

  if (loading) {
    return (
      <Card>
        <CardContent className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading territories…
        </CardContent>
      </Card>
    )
  }
  if (!data) return null

  const territories = data.regions.flatMap((r) => r.territories.map((t) => ({ ...t, label: `${r.name} › ${t.name}` })))
  const zones = territories.flatMap((t) => t.zones.map((z) => ({ ...z, label: `${t.label} › ${z.name}` })))
  const userLabel = (u: Structure['users'][number]) => u.name || u.email

  const managerSelect = (level: Level, id: string, value: string | null) => (
    <select
      aria-label={`${LEVEL_LABEL[level]} manager`}
      className={`${selectClass} h-7 w-44 text-xs`}
      value={value ?? ''}
      disabled={saving}
      onChange={(e) => void send('PATCH', { level, id, managerUserId: e.target.value || null })}
    >
      <option value="">No manager</option>
      {data.users.map((u) => (
        <option key={u.id} value={u.id}>{userLabel(u)}</option>
      ))}
    </select>
  )

  const deleteButton = (level: Level, id: string) => (
    <Button
      size="icon"
      variant="ghost"
      className="h-7 w-7 text-muted-foreground hover:text-destructive"
      disabled={saving}
      aria-label={`Delete ${LEVEL_LABEL[level]}`}
      onClick={() => void send('DELETE', undefined, `?level=${level}&id=${encodeURIComponent(id)}`)}
    >
      <Trash2 className="h-3.5 w-3.5" />
    </Button>
  )

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <MapPin className="h-4 w-4 text-primary" /> Regions, territories and zones
          </CardTitle>
          <CardDescription className="text-xs">
            Group your branches. A territory or zone manager sees only the branches in the zones they manage.
            Tax and currency come from the branch legal entity, not from here.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 rounded-lg border p-3 sm:grid-cols-6">
            <div className="space-y-1">
              <Label className="text-xs">Add</Label>
              <select
                className={selectClass}
                value={form.level}
                onChange={(e) => setForm({ ...form, level: e.target.value as Level, parentId: '' })}
              >
                <option value="region">Region</option>
                <option value="territory">Territory</option>
                <option value="zone">Zone</option>
              </select>
            </div>
            <div className="space-y-1 sm:col-span-2">
              <Label className="text-xs">{form.level === 'region' ? 'Country' : form.level === 'territory' ? 'In region' : 'In territory'}</Label>
              {form.level === 'region' ? (
                <select className={selectClass} value={form.countryCode} onChange={(e) => setForm({ ...form, countryCode: e.target.value })}>
                  <option value="">Select country</option>
                  {data.countries.map((c) => (
                    <option key={c.code} value={c.code}>{c.name}</option>
                  ))}
                </select>
              ) : (
                <select className={selectClass} value={form.parentId} onChange={(e) => setForm({ ...form, parentId: e.target.value })}>
                  <option value="">Select {form.level === 'territory' ? 'region' : 'territory'}</option>
                  {(form.level === 'territory'
                    ? data.regions.map((r) => ({ id: r.id, label: r.name }))
                    : territories.map((t) => ({ id: t.id, label: t.label }))
                  ).map((p) => (
                    <option key={p.id} value={p.id}>{p.label}</option>
                  ))}
                </select>
              )}
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Code</Label>
              <Input value={form.code} maxLength={20} placeholder="SOUTH" onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Name</Label>
              <Input value={form.name} maxLength={100} placeholder="South India" onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </div>
            <div className="flex items-end">
              <Button className="w-full gap-1" disabled={saving || !form.code || !form.name} onClick={() => void addNode()}>
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Add
              </Button>
            </div>
          </div>

          {data.regions.length === 0 ? (
            <p className="text-sm text-muted-foreground">No regions yet. Add a region first, then territories and zones.</p>
          ) : (
            <ul className="space-y-3 text-sm">
              {data.regions.map((r) => (
                <li key={r.id} className="rounded-lg border p-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-semibold">
                      {r.name} <Badge variant="outline" className="ml-1 text-[10px]">{r.code}</Badge>{' '}
                      <Badge variant="secondary" className="text-[10px]">{r.countryCode}</Badge>
                    </div>
                    {deleteButton('region', r.id)}
                  </div>
                  <ul className="mt-2 space-y-2 border-l pl-4">
                    {r.territories.map((t) => (
                      <li key={t.id}>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-medium">
                            {t.name} <Badge variant="outline" className="ml-1 text-[10px]">{t.code}</Badge>
                          </span>
                          <span className="flex items-center gap-1">
                            {managerSelect('territory', t.id, t.managerUserId)}
                            {deleteButton('territory', t.id)}
                          </span>
                        </div>
                        <ul className="mt-1 space-y-1 border-l pl-4">
                          {t.zones.map((z) => (
                            <li key={z.id} className="flex flex-wrap items-center justify-between gap-2">
                              <span>
                                {z.name} <Badge variant="outline" className="ml-1 text-[10px]">{z.code}</Badge>
                                <span className="ml-2 text-xs text-muted-foreground">
                                  {z.branches.length} branch{z.branches.length === 1 ? '' : 'es'}
                                </span>
                              </span>
                              <span className="flex items-center gap-1">
                                {managerSelect('zone', z.id, z.managerUserId)}
                                {deleteButton('zone', z.id)}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Branch zones</CardTitle>
          <CardDescription className="text-xs">Put each branch in one zone.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          {data.branches.map((b) => (
            <div key={b.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span>
                {b.name} {b.code && <Badge variant="outline" className="ml-1 text-[10px]">{b.code}</Badge>}
              </span>
              <select
                aria-label={`Zone for ${b.name}`}
                className={`${selectClass} w-72`}
                value={b.zoneId ?? ''}
                disabled={saving}
                onChange={(e) => void send('PATCH', { action: 'assignBranch', branchId: b.id, zoneId: e.target.value || null })}
              >
                <option value="">No zone</option>
                {zones.map((z) => (
                  <option key={z.id} value={z.id}>{z.label}</option>
                ))}
              </select>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  )
}
