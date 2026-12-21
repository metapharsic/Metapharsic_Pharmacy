/**
 * ZATCA EGS onboarding: secp256k1 key + PKCS#10 CSR with the ZATCA extensions
 * (certificate template name + subjectAltName dirName: SN, UID, title, registeredAddress, businessCategory).
 * Follows the "Fatoora — EGS onboarding" CSR config.
 */
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, type KeyObject } from 'crypto'

import { bitString, ctx, octet, oid, printable, seq, set, utf8, int } from '@/lib/einvoice/asn1'

export type ZatcaEnvironment = 'SANDBOX' | 'SIMULATION' | 'PRODUCTION'

export const TEMPLATE_NAME: Record<ZatcaEnvironment, string> = {
  SANDBOX: 'TSTZATCA-Code-Signing',
  SIMULATION: 'PREZATCA-Code-Signing',
  PRODUCTION: 'ZATCA-Code-Signing',
}

export interface CsrInput {
  environment: ZatcaEnvironment
  commonName: string // e.g. EGS unit name
  organizationName: string
  organizationUnit: string // branch name (or 10-digit TIN for VAT groups)
  vatNumber: string // 15 digits
  egsSerial: string // 1-<solution>|2-<model>|3-<serial>
  invoiceTypes: string // "1100" = standard + simplified
  registeredAddress: string
  businessCategory: string
}

export function generateEcKey(): { privateKeyPem: string; key: KeyObject } {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'secp256k1' })
  return { privateKeyPem: privateKey.export({ type: 'sec1', format: 'pem' }).toString(), key: privateKey }
}

const rdn = (o: string, value: Buffer) => set(seq(oid(o), value))

export function buildCsr(input: CsrInput, privateKeyPem: string): string {
  const key = createPrivateKey(privateKeyPem)
  const spki = createPublicKeyDer(key)

  const subject = seq(
    rdn('2.5.4.6', printable('SA')),
    rdn('2.5.4.11', utf8(input.organizationUnit)),
    rdn('2.5.4.10', utf8(input.organizationName)),
    rdn('2.5.4.3', utf8(input.commonName))
  )

  const dirName = seq(
    rdn('2.5.4.4', utf8(input.egsSerial)), // SN
    rdn('0.9.2342.19200300.100.1.1', utf8(input.vatNumber)), // UID
    rdn('2.5.4.12', utf8(input.invoiceTypes)), // title
    rdn('2.5.4.26', utf8(input.registeredAddress)), // registeredAddress
    rdn('2.5.4.15', utf8(input.businessCategory)) // businessCategory
  )
  const san = seq(ctx(4, dirName))

  const extensions = seq(
    seq(oid('1.3.6.1.4.1.311.20.2'), octet(printable(TEMPLATE_NAME[input.environment]))),
    seq(oid('2.5.29.17'), octet(san))
  )
  const attributes = ctx(0, seq(oid('1.2.840.113549.1.9.14'), set(extensions)))

  const cri = seq(int(0), subject, spki, attributes)
  const signature = sign('sha256', cri, key)
  const csr = seq(cri, seq(oid('1.2.840.10045.4.3.2')), bitString(signature))
  const b64 = csr.toString('base64').replace(/(.{64})/g, '$1\n')
  return `-----BEGIN CERTIFICATE REQUEST-----\n${b64.trim()}\n-----END CERTIFICATE REQUEST-----\n`
}

function createPublicKeyDer(priv: KeyObject): Buffer {
  return Buffer.from(createPublicKey(priv).export({ type: 'spki', format: 'der' }))
}
