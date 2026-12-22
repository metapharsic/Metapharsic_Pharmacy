'use client'

import { Lock } from 'lucide-react'

import { Switch } from '@/components/ui/switch'
import { SERVICES, serviceDefinition, type ServiceKey } from '@/lib/services/service-catalog'
import { evaluateService, serviceLock, type ServicePlace, type ServiceReason, type ServiceRow } from '@/lib/services/service-rules'

const REASON: Record<ServiceReason, string> = {
  NOT_IN_COUNTRY: 'Not in this country',
  REQUIRED_BY_LAW: 'Law needs it',
  NEEDS_OTHER: '',
  DEFAULT: 'Standard',
  COUNTRY: 'Country setting',
  SHOP: 'Shop setting',
  REGION: 'Region setting',
  TERRITORY: 'Territory setting',
  ZONE: 'Zone setting',
  BRANCH: 'Branch setting',
}

const GROUPS = [...new Set(SERVICES.map((s) => s.group))]

interface Props {
  /** Branches this list speaks for. A service is on when it is on in at least one. */
  places: ServicePlace[]
  rows: ServiceRow[]
  disabled?: boolean
  onChange: (key: ServiceKey, enabled: boolean) => void
  /** Services set at this very level; they get a "Reset" link. */
  own?: ReadonlySet<ServiceKey>
  onReset?: (key: ServiceKey) => void
  /** Inside a shop a level above may have it off already; then the switch here cannot turn it on. */
  blocked?: (key: ServiceKey) => boolean
}

/** Every service in groups, one switch each. Shared by the Services tab and onboarding. */
export function ServiceSwitchList({ places, rows, disabled, onChange, own, onReset, blocked }: Props) {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {GROUPS.map((group) => (
        <section key={group} className="rounded-lg border">
          <h4 className="border-b bg-muted/40 px-3 py-2 text-sm font-semibold">{group}</h4>
          <ul className="divide-y">
            {SERVICES.filter((s) => s.group === group).map((s) => {
              const states = places.map((p) => evaluateService(s.key, p, rows))
              const onCount = states.filter((x) => x.enabled).length
              const on = onCount > 0
              const locks = places.map((p) => serviceLock(s.key, p.countryCode))
              const locked = locks.length > 0 && locks.every((l) => l !== null)
              const shown = states.find((x) => x.enabled === on) ?? states[0]
              const partly = on && onCount < states.length
              const why =
                shown?.reason === 'NEEDS_OTHER'
                  ? `Needs ${s.needs?.map((n) => serviceDefinition(n).label).join(', ')}`
                  : shown
                    ? REASON[shown.reason]
                    : ''
              return (
                <li key={s.key} className="flex items-center justify-between gap-3 px-3 py-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{s.label}</p>
                    <p className="text-xs text-muted-foreground">{s.description}</p>
                    <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
                      {locked && <Lock className="h-3 w-3" />}
                      {partly ? `On in ${onCount} of ${states.length} branches` : why}
                      {own?.has(s.key) && onReset && !disabled && (
                        <button type="button" className="ml-1 text-primary underline" onClick={() => onReset(s.key)}>
                          Reset
                        </button>
                      )}
                    </p>
                  </div>
                  <Switch
                    aria-label={s.label}
                    checked={on}
                    disabled={disabled || locked || states.length === 0 || blocked?.(s.key)}
                    onCheckedChange={(v) => onChange(s.key, v)}
                  />
                </li>
              )
            })}
          </ul>
        </section>
      ))}
    </div>
  )
}
