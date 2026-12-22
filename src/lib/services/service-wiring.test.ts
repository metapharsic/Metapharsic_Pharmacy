/**
 * Keeps the service list and the code in step: every page and API route a switch promises to
 * close is really guarded, no guard is missing from the list, and a new API route cannot be
 * added without deciding whether it belongs to a service.
 */
import fs from 'fs'
import path from 'path'

import { SERVICES, SERVICE_KEYS, type ServiceKey } from './service-catalog'

const API = path.join(process.cwd(), 'src/app/api')
const DASHBOARD = path.join(process.cwd(), 'src/app/(dashboard)')

/** Routes that belong to no service: always on. Add a new route here or to the catalog. */
const ALWAYS_ON = `
  audit
  auth/[...nextauth]
  auth/access
  auth/change-password
  auth/email-otp
  auth/enterprise/callback
  auth/enterprise/config
  auth/enterprise/start
  auth/mfa
  auth/mfa-enroll
  auth/reset-password
  barcode/lookup
  batches
  batches/[id]
  batches/[id]/block
  batches/[id]/dispose
  batches/[id]/relocate
  batches/expire
  branches
  branches/[id]
  categories
  categories/[id]
  categories/analytics
  categories/options
  cron/einvoice
  customers
  customers/[id]
  customers/lookup
  db/parallel-fetch
  doctors
  expiry/expired
  expiry/expiring
  finance/period-lock
  grn
  gst/reports
  gst/reports/gstr1
  gst/reports/gstr3b
  gst/sync
  hsn-codes
  hsn-codes/[id]
  inventory
  inventory/[id]
  inventory/adjustments
  inventory/adjustments/[id]
  inventory/adjustments/[id]/approve
  inventory/adjustments/[id]/reject
  inventory/adjustments/context
  inventory/boxes
  inventory/branches
  inventory/locations
  inventory/movements
  inventory/racks
  inventory/summary
  inventory/vendor-stock
  login-threads
  narcotics/registry
  notifications
  organization
  permissions
  platform/analytics
  platform/app-gateway/audit
  platform/app-gateway/entitlements
  platform/app-gateway/sso/exchange
  platform/applications
  platform/applications/heartbeat
  platform/apps/access
  platform/apps/keys
  platform/apps/launch
  platform/apps/mine
  platform/apps/tenants
  platform/cloud/pilot
  platform/cloud/provision
  platform/cloud/topology
  platform/countries
  platform/email-config
  platform/fx-rates
  platform/geo-zones
  platform/global-medicines
  platform/google-oauth
  platform/iam
  platform/monitoring
  platform/onboarding
  platform/onboarding/[id]
  platform/onboarding/[id]/actions
  platform/onboarding/[id]/documents
  platform/onboarding/[id]/documents/[docId]
  platform/onboarding/requirements
  platform/organizations
  platform/organizations/[id]
  platform/organizations/[id]/camera-privilege
  platform/owner-console
  platform/provision-all-admins
  platform/scale
  platform/services
  platform/sidebar-assignments
  platform/subscriptions
  platform/support-mode
  platform/tax-rules
  platform/users
  platform/whatsapp-provisioning
  pos/config
  pos/products
  prescriptions
  prescriptions/[id]
  prescriptions/[id]/approve
  prescriptions/[id]/images
  prescriptions/[id]/reject
  prescriptions/stats
  products
  products/[id]
  products/[id]/rack
  products/[id]/rate-history
  products/[id]/reorder
  products/summary
  purchases
  purchases/[id]
  purchases/[id]/advanced-grn
  purchases/[id]/grn
  purchases/[id]/invoice-match
  purchases/pipeline
  reports/consumption
  reports/expiry
  reports/export
  reports/narcotics
  reports/prescriptions
  reports/sales
  reports/sales-detailed
  reports/schedule-h
  reports/stock
  reset-password
  roles
  roles/[id]
  sales
  sales/[id]
  sales/[id]/cancel
  sales/[id]/invoice-document
  sales/[id]/payments
  sales/[id]/pdf
  serialization/parse
  settings
  settings/ocr-status
  supplier-payments
  suppliers
  suppliers/[id]
  tax/invoice
  tax/rules
  tax/summary
  territory
  three-way-match
  user/dashboard-preferences
  user/mfa
  user/sidebar
  users
  users/[id]
`
  .trim()
  .split(/\s+/)

function routes(dir = API): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.isDirectory()) return routes(path.join(dir, e.name))
    return e.name === 'route.ts' ? [path.relative(API, dir).split(path.sep).join('/')] : []
  })
}

/** Services guarding each exported method of a route file; [] when it is open. */
function guards(route: string): Record<string, string[]> {
  const src = fs.readFileSync(path.join(API, route, 'route.ts'), 'utf8')
  const out: Record<string, string[]> = {}
  for (const m of src.matchAll(/^export (?:async function|const) (GET|POST|PUT|PATCH|DELETE)\b(.*)$/gm)) {
    const guard = m[2].match(/withService\((\[[^\]]*\]|'[^']*')/)
    out[m[1]] = guard ? [...guard[1].matchAll(/'([^']+)'/g)].map((x) => x[1]).sort() : []
  }
  return out
}

/** What the catalog promises: route, method, services. */
function promised(): Map<string, { methods: string[]; key: ServiceKey }[]> {
  const map = new Map<string, { methods: string[]; key: ServiceKey }[]>()
  for (const s of SERVICES) {
    for (const entry of s.apis ?? []) {
      const [route, ...methods] = entry.split(' ')
      map.set(route, [...(map.get(route) ?? []), { methods, key: s.key }])
    }
  }
  return map
}

describe('service wiring', () => {
  const all = routes()
  const plan = promised()

  it('has one definition for every key', () => {
    expect(SERVICES.map((s) => s.key)).toEqual([...SERVICE_KEYS])
  })

  it.each(all)('%s is guarded exactly as the catalog says', (route) => {
    const expected = plan.get(route) ?? []
    for (const [method, actual] of Object.entries(guards(route))) {
      const keys = expected.filter((e) => !e.methods.length || e.methods.includes(method)).map((e) => e.key)
      expect({ method, services: actual }).toEqual({ method, services: keys.sort() })
    }
  })

  it('lists only API routes that exist', () => {
    expect([...plan.keys()].filter((r) => !all.includes(r))).toEqual([])
  })

  it('knows every API route: in a service or always on', () => {
    expect([...plan.keys(), ...ALWAYS_ON].sort()).toEqual([...all].sort())
  })

  it('closes every page folder of a service', () => {
    for (const s of SERVICES) {
      for (const page of s.pages ?? []) {
        const layout = fs.readFileSync(path.join(DASHBOARD, page, 'layout.tsx'), 'utf8')
        expect(layout).toContain(`<ServicePage service="${s.key}">`)
      }
    }
  })

  it('needs only services that exist and do not need each other in a circle', () => {
    for (const s of SERVICES) {
      for (const n of s.needs ?? []) {
        const other = SERVICES.find((x) => x.key === n)
        expect(other).toBeDefined()
        expect(other?.needs ?? []).not.toContain(s.key)
      }
    }
  })
})
