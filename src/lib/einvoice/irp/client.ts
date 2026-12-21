/**
 * NIC IRP direct API (auth v1.04, generate IRN v1.03). Credentials come from the e-invoice portal
 * (API registration): client id/secret, API user name/password and the NIC public key.
 * Sandbox: https://einv-apisandbox.nic.in   Production: https://einvoice1.gst.gov.in (via registered API access)
 */
import { constants, createCipheriv, createDecipheriv, publicEncrypt, randomBytes } from 'crypto'

export const IRP_SANDBOX_URL = 'https://einv-apisandbox.nic.in'

export interface IrpCredentials {
  baseUrl: string
  clientId: string
  clientSecret: string
  username: string
  password: string
  gstin: string
  nicPublicKeyPem: string
}

export interface IrpSession {
  authToken: string
  sek: Buffer
}

function aesEcb(key: Buffer, data: Buffer, decrypt = false): Buffer {
  const c = decrypt ? createDecipheriv('aes-256-ecb', key, null) : createCipheriv('aes-256-ecb', key, null)
  return Buffer.concat([c.update(data), c.final()])
}

export async function irpAuthenticate(c: IrpCredentials): Promise<IrpSession> {
  const appKey = randomBytes(32)
  const payload = JSON.stringify({
    UserName: c.username,
    Password: c.password,
    AppKey: appKey.toString('base64'),
    ForceRefreshAccessToken: false,
  })
  const data = publicEncrypt(
    { key: c.nicPublicKeyPem, padding: constants.RSA_PKCS1_PADDING },
    Buffer.from(Buffer.from(payload).toString('base64'))
  ).toString('base64')
  const res = await fetch(`${c.baseUrl}/eivital/v1.04/auth`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', client_id: c.clientId, client_secret: c.clientSecret, Gstin: c.gstin },
    body: JSON.stringify({ Data: data }),
    signal: AbortSignal.timeout(30000),
  })
  const json = (await res.json().catch(() => ({}))) as { Status?: number; Data?: { AuthToken: string; Sek: string }; ErrorDetails?: unknown }
  if (json.Status !== 1 || !json.Data) throw new Error(`IRP auth failed: ${JSON.stringify(json.ErrorDetails ?? json).slice(0, 300)}`)
  const sek = aesEcb(appKey, Buffer.from(json.Data.Sek, 'base64'), true)
  return { authToken: json.Data.AuthToken, sek }
}

export interface IrpIrnResult {
  irn: string
  ackNo: string
  ackDate: string
  signedInvoice: string
  signedQr: string
}

export async function irpGenerateIrn(c: IrpCredentials, s: IrpSession, payload: unknown): Promise<IrpIrnResult> {
  const data = aesEcb(s.sek, Buffer.from(JSON.stringify(payload))).toString('base64')
  const res = await fetch(`${c.baseUrl}/eicore/v1.03/Invoice`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      client_id: c.clientId,
      client_secret: c.clientSecret,
      Gstin: c.gstin,
      user_name: c.username,
      AuthToken: s.authToken,
    },
    body: JSON.stringify({ Data: data }),
    signal: AbortSignal.timeout(30000),
  })
  const json = (await res.json().catch(() => ({}))) as { Status?: number | string; Data?: string; ErrorDetails?: unknown }
  if (String(json.Status) !== '1' || !json.Data) {
    throw new Error(`IRP rejected the invoice: ${JSON.stringify(json.ErrorDetails ?? json).slice(0, 400)}`)
  }
  const out = JSON.parse(aesEcb(s.sek, Buffer.from(json.Data, 'base64'), true).toString('utf8')) as {
    Irn: string
    AckNo: number | string
    AckDt: string
    SignedInvoice: string
    SignedQRCode: string
  }
  return { irn: out.Irn, ackNo: String(out.AckNo), ackDate: out.AckDt, signedInvoice: out.SignedInvoice, signedQr: out.SignedQRCode }
}
