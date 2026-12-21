/**
 * ZATCA Fatoora API client (Accept-Version V2).
 * SANDBOX = developer portal (test OTP 123345, no real taxpayer), SIMULATION = pre-production with real
 * taxpayer OTP from the Fatoora portal, PRODUCTION = live.
 */
import type { ZatcaEnvironment } from '@/lib/einvoice/zatca/csr'

export const ZATCA_BASE_URL: Record<ZatcaEnvironment, string> = {
  SANDBOX: 'https://gw-fatoora.zatca.gov.sa/e-invoicing/developer-portal',
  SIMULATION: 'https://gw-fatoora.zatca.gov.sa/e-invoicing/simulation',
  PRODUCTION: 'https://gw-fatoora.zatca.gov.sa/e-invoicing/core',
}

export interface ZatcaCsidResponse {
  requestID: number | string
  binarySecurityToken: string
  secret: string
  dispositionMessage?: string
}

export interface ZatcaSubmitResponse {
  status: number
  reportingStatus?: string // REPORTED / NOT_REPORTED
  clearanceStatus?: string // CLEARED / NOT_CLEARED
  clearedInvoice?: string // base64 XML stamped by ZATCA (clearance only)
  validationResults?: {
    status?: string // PASS / WARNING / ERROR
    warningMessages?: Array<{ code: string; message: string }>
    errorMessages?: Array<{ code: string; message: string }>
  }
  raw: unknown
}

async function call(
  env: ZatcaEnvironment,
  path: string,
  body: unknown,
  headers: Record<string, string>
): Promise<{ status: number; json: Record<string, unknown> }> {
  const res = await fetch(`${ZATCA_BASE_URL[env]}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'Accept-Language': 'en', 'Accept-Version': 'V2', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  })
  const text = await res.text()
  let json: Record<string, unknown> = {}
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {}
  } catch {
    json = { message: text.slice(0, 500) }
  }
  return { status: res.status, json }
}

const basic = (token: string, secret: string) => `Basic ${Buffer.from(`${token}:${secret}`).toString('base64')}`

function csidOrThrow(status: number, json: Record<string, unknown>): ZatcaCsidResponse {
  if (status >= 300 || !json.binarySecurityToken) {
    const msg = (json.errors as unknown[] | undefined)?.length ? JSON.stringify(json.errors) : JSON.stringify(json).slice(0, 400)
    throw new Error(`ZATCA CSID request failed (${status}): ${msg}`)
  }
  return json as unknown as ZatcaCsidResponse
}

export async function requestComplianceCsid(env: ZatcaEnvironment, csrPem: string, otp: string) {
  const { status, json } = await call(env, '/compliance', { csr: Buffer.from(csrPem).toString('base64') }, { OTP: otp })
  return csidOrThrow(status, json)
}

export async function requestProductionCsid(env: ZatcaEnvironment, complianceRequestId: string, token: string, secret: string) {
  const { status, json } = await call(
    env,
    '/production/csids',
    { compliance_request_id: String(complianceRequestId) },
    { Authorization: basic(token, secret) }
  )
  return csidOrThrow(status, json)
}

function submitResult(status: number, json: Record<string, unknown>): ZatcaSubmitResponse {
  return {
    status,
    reportingStatus: json.reportingStatus as string | undefined,
    clearanceStatus: json.clearanceStatus as string | undefined,
    clearedInvoice: json.clearedInvoice as string | undefined,
    validationResults: json.validationResults as ZatcaSubmitResponse['validationResults'],
    raw: json,
  }
}

export async function complianceCheck(env: ZatcaEnvironment, token: string, secret: string, invoiceHash: string, uuid: string, xml: string) {
  const { status, json } = await call(
    env,
    '/compliance/invoices',
    { invoiceHash, uuid, invoice: Buffer.from(xml).toString('base64') },
    { Authorization: basic(token, secret) }
  )
  return submitResult(status, json)
}

/** Simplified (B2C) invoices: report within 24 hours. */
export async function reportInvoice(env: ZatcaEnvironment, token: string, secret: string, invoiceHash: string, uuid: string, xml: string) {
  const { status, json } = await call(
    env,
    '/invoices/reporting/single',
    { invoiceHash, uuid, invoice: Buffer.from(xml).toString('base64') },
    { Authorization: basic(token, secret), 'Clearance-Status': '0' }
  )
  return submitResult(status, json)
}

/** Standard (B2B) invoices: must be cleared before being shared with the buyer. */
export async function clearInvoice(env: ZatcaEnvironment, token: string, secret: string, invoiceHash: string, uuid: string, xml: string) {
  const { status, json } = await call(
    env,
    '/invoices/clearance/single',
    { invoiceHash, uuid, invoice: Buffer.from(xml).toString('base64') },
    { Authorization: basic(token, secret), 'Clearance-Status': '1' }
  )
  return submitResult(status, json)
}
