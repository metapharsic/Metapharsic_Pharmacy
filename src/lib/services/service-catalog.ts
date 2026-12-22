/**
 * Every service a chemist shop can have, in one list.
 *
 * SuperAdmin turns these on or off per country, shop, region, territory, zone or branch
 * (/platform, Services tab). `pages` and `apis` say what each switch closes; the test
 * service-wiring.test.ts fails when a page or API route here is not guarded, or when a new
 * API route is added without deciding which service it belongs to.
 *
 * Pure module: safe to import from client components.
 */
import type { CountryCode } from '@/lib/territory/country-code'

export const SERVICE_KEYS = [
  'pos2',
  'held_bills',
  'camera_billing',
  'substitutes',
  'sales_patterns',
  'camera_drawer',
  'sales_returns',
  'prescription_scan',
  'doctor_commissions',
  'refills',
  'whatsapp',
  'product_import',
  'stock_audit',
  'dead_stock',
  'purchase_scan',
  'agency_bills',
  'purchase_planning',
  'purchase_returns',
  'accounts',
  'receipt_vouchers',
  'tally',
  'tax_filing',
  'einvoice',
  'consolidated_reports',
  'supplier_reports',
  'profit_reports',
  'territories',
  'excel_backup',
] as const

export type ServiceKey = (typeof SERVICE_KEYS)[number]
export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

export interface ServiceDefinition {
  key: ServiceKey
  label: string
  group: string
  description: string
  /** On when nobody has set it. Default true, so shops that already run keep everything. */
  defaultOn?: false
  /** Only these countries have it. Left out: every country. */
  countries?: CountryCode[]
  /** The law needs it here, so it cannot be turned off. */
  requiredIn?: CountryCode[]
  /** Works only while these are on too. */
  needs?: ServiceKey[]
  /** Dashboard folders closed when off (sub-pages included). */
  pages?: string[]
  /** API routes closed when off: path under /api, or "path METHOD METHOD" for some methods only. */
  apis?: string[]
}

export const SERVICES: ServiceDefinition[] = [
  // Billing counter
  { key: 'pos2', group: 'Billing counter', label: 'POS 2 (Feature Lab)', description: 'Second billing screen with new layouts.', pages: ['pos2'] },
  { key: 'held_bills', group: 'Billing counter', label: 'Hold and resume bills', description: 'Park a bill and serve the next customer.', apis: ['pos/held-bills', 'pos/held-bills/[id]'] },
  { key: 'camera_billing', group: 'Billing counter', label: 'Camera and AI strip scan', description: 'Read medicine strips by camera, at the counter and for stock.', apis: ['pos/scan-dispense', 'pos/camera-to-bill/detect', 'pos2/strip-camera-bridge', 'inventory/scan/analyze', 'inventory/scan/camera-frame', 'inventory/scan/commit'] },
  { key: 'substitutes', group: 'Billing counter', label: 'Substitute finder', description: 'Suggest another brand with the same salt.', apis: ['pos/substitutes', 'products/[id]/substitutes'] },
  { key: 'sales_patterns', group: 'Billing counter', label: 'Sales patterns and auto bill', description: 'Learn repeat baskets and fill the bill from them.', apis: ['sales/patterns', 'sales/patterns/auto-bill'] },
  { key: 'camera_drawer', group: 'Billing counter', label: 'Camera and cash drawer watch', description: 'Photo on every drawer open, kept 48 hours.', defaultOn: false, pages: ['settings/camera-drawer'], apis: ['camera/drawer-events', 'camera/drawer-kick', 'camera/mapping'] },
  { key: 'sales_returns', group: 'Billing counter', label: 'Sales returns and credit notes', description: 'Take medicine back and give a credit note.', requiredIn: ['SA'], pages: ['returns'], apis: ['returns/sales', 'returns/sales/[id]', 'credit-notes', 'credit-notes/[id]'] },

  // Patients and doctors
  { key: 'prescription_scan', group: 'Patients and doctors', label: 'Prescription photo scan', description: 'Read a prescription photo into the form.', apis: ['prescriptions/scan'] },
  { key: 'doctor_commissions', group: 'Patients and doctors', label: 'Doctor commissions', description: 'Commission per doctor and doctor-wise report.', apis: ['doctors/commissions', 'reports/doctors'] },
  { key: 'refills', group: 'Patients and doctors', label: 'Refills and follow-ups', description: 'Remind patients when medicine runs out.', pages: ['refills'], apis: ['refills/reminders'] },
  { key: 'whatsapp', group: 'Patients and doctors', label: 'WhatsApp messages', description: 'Send bills, refill reminders and the closing report.', apis: ['reports/daily-closing/whatsapp POST', 'refills/reminders POST'] },

  // Stock
  { key: 'product_import', group: 'Stock', label: 'Bulk product import and edit', description: 'Load or change many products from a file.', apis: ['products/import', 'products/bulk'] },
  { key: 'stock_audit', group: 'Stock', label: 'Stock audit', description: 'Physical count and match with the books.', pages: ['inventory/audit'], apis: ['inventory/audit', 'inventory/audit/reconcile'] },
  { key: 'dead_stock', group: 'Stock', label: 'Dead stock finder', description: 'Find medicine that does not sell.', apis: ['inventory/dead-stock'] },

  // Purchases
  { key: 'purchase_scan', group: 'Purchases', label: 'Purchase bill scan (OCR)', description: 'Read supplier bills from photo or PDF.', pages: ['purchases/scan'], apis: ['purchases/scan', 'purchases/scan/commit', 'purchases/scan-deterministic', 'receipts/scan'] },
  { key: 'agency_bills', group: 'Purchases', label: 'Agency bills', description: 'Agency and distributor bills in one place.', pages: ['purchases/agency'], apis: ['purchases/agency'] },
  { key: 'purchase_planning', group: 'Purchases', label: 'Requisitions, quotations and auto order', description: 'Plan what to buy, compare rates, make orders.', apis: ['purchases/requisitions', 'purchases/requisitions/[id]/approve', 'purchases/requisitions/consolidate', 'purchases/requisitions/suggestions', 'purchases/quotations', 'purchases/auto-generate', 'suppliers/sourcing-matrix'] },
  { key: 'purchase_returns', group: 'Purchases', label: 'Purchase returns', description: 'Send stock back to the supplier.', pages: ['purchases/returns'], apis: ['purchase-returns', 'purchase-returns/[id]', 'batches/[id]/vendor-return'] },

  // Money and tax
  { key: 'accounts', group: 'Money and tax', label: 'Accounts', description: 'Ledgers, receivables, payables and statements.', pages: ['finance'], apis: ['finance', 'finance/ledger-entries', 'finance/ledgers', 'finance/ledgers/[id]', 'finance/payables', 'finance/payables/[id]', 'finance/payables/[id]/payments', 'finance/receivables', 'finance/receivables/[id]', 'finance/receivables/[id]/payments', 'finance/statements'] },
  { key: 'receipt_vouchers', group: 'Money and tax', label: 'Receipt vouchers', description: 'Record money received against old bills.', needs: ['accounts'], pages: ['finance/vouchers'], apis: ['vouchers/receipt', 'vouchers/receipt/customers', 'vouchers/receipt/ledgers', 'vouchers/receipt/unpaid-bills'] },
  { key: 'tally', group: 'Money and tax', label: 'Tally export and sync', description: 'Send bills and vouchers to Tally.', needs: ['accounts'], pages: ['finance/tally'], apis: ['tally/config', 'tally/export', 'tally/sync', 'vouchers/receipt/[id]/tally-xml'] },
  { key: 'tax_filing', group: 'Money and tax', label: 'Tax period filing lock', description: 'Mark a GST or VAT period as filed. Tax reports stay on.', apis: ['gst/file'] },
  { key: 'einvoice', group: 'Money and tax', label: 'E-invoicing', description: 'IRP in India, ZATCA in Saudi Arabia.', countries: ['IN', 'SA'], requiredIn: ['SA'], apis: ['einvoice/config', 'einvoice/documents', 'einvoice/zatca/onboard'] },

  // Reports and control
  { key: 'consolidated_reports', group: 'Reports and control', label: 'Consolidated report', description: 'Sales and profit across branches and countries.', pages: ['reports/consolidated'], apis: ['reports/consolidated'] },
  { key: 'supplier_reports', group: 'Reports and control', label: 'Supplier report', description: 'Supplier supply rate and balance.', pages: ['reports/supplier'], apis: ['reports/supplier'] },
  { key: 'profit_reports', group: 'Reports and control', label: 'Gross profit report', description: 'Profit by product and bill.', apis: ['reports/gross-profit'] },
  { key: 'territories', group: 'Reports and control', label: 'Regions, territories and zones', description: 'Group branches and give each area a manager.', apis: ['organization/structure POST PUT PATCH DELETE'] },
  { key: 'excel_backup', group: 'Reports and control', label: 'Excel data backup', description: 'Shop downloads its own data.', pages: ['settings/backup'], apis: ['backup/export'] },
]

/** Always on. Shown to SuperAdmin with the reason, so nobody looks for a missing switch. */
export const CORE_SERVICES: { label: string; reason: string }[] = [
  { label: 'POS billing, bill print and payments', reason: 'Shop cannot sell without it' },
  { label: 'Sales history and customers', reason: 'Bills need them' },
  { label: 'Products, stock, batches and racks', reason: 'Billing takes stock from here' },
  { label: 'Expiry alerts and expired stock block', reason: 'Patient safety' },
  { label: 'Purchases, goods receipt, supplier bill match and payment', reason: 'Stock comes in and supplier dues are booked here' },
  { label: 'Prescriptions and doctor list', reason: 'Law needs them for scheduled drugs' },
  { label: 'Schedule H1 and narcotics registers', reason: 'Law' },
  { label: 'Tax calculation and tax reports', reason: 'Law, by country' },
  { label: 'Users, roles, audit log and settings', reason: 'Security' },
]

const BY_KEY = new Map(SERVICES.map((s) => [s.key, s]))

export function serviceDefinition(key: ServiceKey): ServiceDefinition {
  const s = BY_KEY.get(key)
  if (!s) throw new Error(`Unknown service ${key}`)
  return s
}

export function isServiceKey(key: unknown): key is ServiceKey {
  return typeof key === 'string' && BY_KEY.has(key as ServiceKey)
}

/** Every service that covers a page path (parent folders too), e.g. /finance/tally → accounts, tally. */
export function servicesForPage(path: string): ServiceKey[] {
  const clean = path.split(/[?#]/)[0].replace(/^\/+|\/+$/g, '')
  return SERVICES.filter((s) => s.pages?.some((p) => clean === p || clean.startsWith(`${p}/`))).map((s) => s.key)
}

export const SERVICE_OFF_CODE = 'SERVICE_OFF'

export function serviceOffMessage(key: ServiceKey): string {
  return `${serviceDefinition(key).label} is turned off for your shop. Ask Metapharsic to turn it on.`
}
