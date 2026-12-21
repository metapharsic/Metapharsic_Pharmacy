/**
 * ZATCA Fatoora Phase 2 — UBL 2.1 invoice XML, invoice hash, XAdES signature and QR (tags 1–9).
 *
 * The XML is written by hand in canonical form (no self-closing tags, escaped text, root namespaces
 * in C14N order) so the "hash input" — the document without ext:UBLExtensions, cac:Signature and the
 * QR reference, as C14N 1.1 would output it — can be produced by removing those elements while
 * keeping the surrounding whitespace. Layout and the signed-properties block follow the published
 * ZATCA samples / SDK behaviour.
 */
import { X509Certificate, createHash, createPrivateKey, createPublicKey, sign } from 'crypto'

import { parseDer } from '@/lib/einvoice/asn1'

export interface ZatcaParty {
  name: string
  vatNumber?: string | null
  crNumber?: string | null // seller: CRN; buyer (B2B): NAT/CRN/...
  street?: string | null
  buildingNumber?: string | null
  district?: string | null
  city?: string | null
  postalCode?: string | null
  countryCode?: string // ISO-2, default SA
}

export interface ZatcaLine {
  name: string
  quantity: number
  /** Line net amount after discount, excluding VAT (2 decimals). */
  netAmount: number
  vatPercent: number
  vatAmount: number
}

export interface ZatcaInvoiceInput {
  kind: 'SIMPLIFIED' | 'STANDARD'
  docType: 'INVOICE' | 'CREDIT_NOTE' | 'DEBIT_NOTE'
  invoiceNumber: string
  uuid: string
  issuedAt: Date
  currency: string // SAR
  icv: number
  previousHash: string // base64; first invoice: base64(sha256("0"))
  seller: ZatcaParty
  buyer?: ZatcaParty | null
  lines: ZatcaLine[]
  /** For credit/debit notes: the original invoice number and the reason. */
  billingReference?: { invoiceNumber: string; reason: string } | null
  paymentMeansCode?: string // 10 cash, 48 card, 30 transfer
}

export const FIRST_PREVIOUS_HASH = 'NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjcyOWQ3M2EyN2ZiNTdlOQ=='

/** ZATCA exemption code for zero-rated qualifying medicines and medical equipment. */
export const ZERO_RATED_MEDICINE = { code: 'VATEX-SA-35', reason: 'Medicines and medical equipment' }

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r/g, '&#xD;')
const amt = (n: number) => (Math.round((n + Number.EPSILON) * 100) / 100).toFixed(2)
function unitPrice(net: number, qty: number): string {
  const v = qty ? net / qty : net
  return Number(v.toFixed(6)).toString()
}

function date(d: Date) {
  return d.toISOString().slice(0, 10)
}
function time(d: Date) {
  return d.toISOString().slice(11, 19)
}

function partyXml(p: ZatcaParty, indent: string, isSeller: boolean): string {
  const i = indent
  const id = p.crNumber
    ? `${i}<cac:PartyIdentification>\n${i}    <cbc:ID schemeID="${isSeller ? 'CRN' : 'CRN'}">${esc(p.crNumber)}</cbc:ID>\n${i}</cac:PartyIdentification>\n`
    : ''
  const addr = [
    p.street ? `${i}    <cbc:StreetName>${esc(p.street)}</cbc:StreetName>\n` : '',
    p.buildingNumber ? `${i}    <cbc:BuildingNumber>${esc(p.buildingNumber)}</cbc:BuildingNumber>\n` : '',
    p.district ? `${i}    <cbc:CitySubdivisionName>${esc(p.district)}</cbc:CitySubdivisionName>\n` : '',
    p.city ? `${i}    <cbc:CityName>${esc(p.city)}</cbc:CityName>\n` : '',
    p.postalCode ? `${i}    <cbc:PostalZone>${esc(p.postalCode)}</cbc:PostalZone>\n` : '',
    `${i}    <cac:Country>\n${i}        <cbc:IdentificationCode>${p.countryCode || 'SA'}</cbc:IdentificationCode>\n${i}    </cac:Country>\n`,
  ].join('')
  const tax = p.vatNumber
    ? `${i}<cac:PartyTaxScheme>\n${i}    <cbc:CompanyID>${esc(p.vatNumber)}</cbc:CompanyID>\n${i}    <cac:TaxScheme>\n${i}        <cbc:ID>VAT</cbc:ID>\n${i}    </cac:TaxScheme>\n${i}</cac:PartyTaxScheme>\n`
    : ''
  return (
    id +
    `${i}<cac:PostalAddress>\n${addr}${i}</cac:PostalAddress>\n` +
    tax +
    `${i}<cac:PartyLegalEntity>\n${i}    <cbc:RegistrationName>${esc(p.name)}</cbc:RegistrationName>\n${i}</cac:PartyLegalEntity>\n`
  )
}

interface Totals {
  lineExtension: number
  vat: number
  inclusive: number
  groups: Array<{ category: 'S' | 'Z'; percent: number; taxable: number; vat: number }>
}

export function invoiceTotals(lines: ZatcaLine[]): Totals {
  const map = new Map<string, { category: 'S' | 'Z'; percent: number; taxable: number; vat: number }>()
  for (const l of lines) {
    const category = l.vatPercent > 0 ? 'S' : 'Z'
    const key = `${category}:${l.vatPercent}`
    const g = map.get(key) ?? { category, percent: l.vatPercent, taxable: 0, vat: 0 }
    g.taxable += l.netAmount
    g.vat += l.vatAmount
    map.set(key, g)
  }
  const lineExtension = Number(amt(lines.reduce((s, l) => s + l.netAmount, 0)))
  const vat = Number(amt(lines.reduce((s, l) => s + l.vatAmount, 0)))
  return { lineExtension, vat, inclusive: Number(amt(lineExtension + vat)), groups: [...map.values()] }
}

/**
 * Invoice XML with placeholders for the UBL extensions (signature) and QR. Indentation is part of
 * the hash input, so do not reformat.
 */
export function buildInvoiceXml(inv: ZatcaInvoiceInput): string {
  const t = invoiceTotals(inv.lines)
  const typeCode = inv.docType === 'CREDIT_NOTE' ? '381' : inv.docType === 'DEBIT_NOTE' ? '383' : '388'
  const subtype = inv.kind === 'SIMPLIFIED' ? '0200000' : '0100000'
  const cur = inv.currency
  const billingRef = inv.billingReference
    ? `    <cac:BillingReference>\n        <cac:InvoiceDocumentReference>\n            <cbc:ID>${esc(inv.billingReference.invoiceNumber)}</cbc:ID>\n        </cac:InvoiceDocumentReference>\n    </cac:BillingReference>\n`
    : ''
  const buyer = inv.buyer
    ? `    <cac:AccountingCustomerParty>\n        <cac:Party>\n${partyXml(inv.buyer, '            ', false)}        </cac:Party>\n    </cac:AccountingCustomerParty>\n`
    : `    <cac:AccountingCustomerParty>\n        <cac:Party>\n            <cac:PartyLegalEntity>\n                <cbc:RegistrationName>Cash customer</cbc:RegistrationName>\n            </cac:PartyLegalEntity>\n        </cac:Party>\n    </cac:AccountingCustomerParty>\n`
  const reason = inv.billingReference
    ? `        <cbc:InstructionNote>${esc(inv.billingReference.reason)}</cbc:InstructionNote>\n`
    : ''
  const subtotals = t.groups
    .map((g) => {
      const ex =
        g.category === 'Z'
          ? `                <cbc:TaxExemptionReasonCode>${ZERO_RATED_MEDICINE.code}</cbc:TaxExemptionReasonCode>\n                <cbc:TaxExemptionReason>${ZERO_RATED_MEDICINE.reason}</cbc:TaxExemptionReason>\n`
          : ''
      return `        <cac:TaxSubtotal>\n            <cbc:TaxableAmount currencyID="${cur}">${amt(g.taxable)}</cbc:TaxableAmount>\n            <cbc:TaxAmount currencyID="${cur}">${amt(g.vat)}</cbc:TaxAmount>\n            <cac:TaxCategory>\n                <cbc:ID schemeAgencyID="6" schemeID="UN/ECE 5305">${g.category}</cbc:ID>\n                <cbc:Percent>${g.percent.toFixed(2)}</cbc:Percent>\n${ex}                <cac:TaxScheme>\n                    <cbc:ID schemeAgencyID="6" schemeID="UN/ECE 5153">VAT</cbc:ID>\n                </cac:TaxScheme>\n            </cac:TaxCategory>\n        </cac:TaxSubtotal>\n`
    })
    .join('')
  const lines = inv.lines
    .map(
      (l, idx) =>
        `    <cac:InvoiceLine>\n        <cbc:ID>${idx + 1}</cbc:ID>\n        <cbc:InvoicedQuantity unitCode="PCE">${l.quantity}</cbc:InvoicedQuantity>\n        <cbc:LineExtensionAmount currencyID="${cur}">${amt(l.netAmount)}</cbc:LineExtensionAmount>\n        <cac:TaxTotal>\n            <cbc:TaxAmount currencyID="${cur}">${amt(l.vatAmount)}</cbc:TaxAmount>\n            <cbc:RoundingAmount currencyID="${cur}">${amt(l.netAmount + l.vatAmount)}</cbc:RoundingAmount>\n        </cac:TaxTotal>\n        <cac:Item>\n            <cbc:Name>${esc(l.name)}</cbc:Name>\n            <cac:ClassifiedTaxCategory>\n                <cbc:ID>${l.vatPercent > 0 ? 'S' : 'Z'}</cbc:ID>\n                <cbc:Percent>${l.vatPercent.toFixed(2)}</cbc:Percent>\n                <cac:TaxScheme>\n                    <cbc:ID>VAT</cbc:ID>\n                </cac:TaxScheme>\n            </cac:ClassifiedTaxCategory>\n        </cac:Item>\n        <cac:Price>\n            <cbc:PriceAmount currencyID="${cur}">${unitPrice(l.netAmount, l.quantity)}</cbc:PriceAmount>\n        </cac:Price>\n    </cac:InvoiceLine>\n`
    )
    .join('')

  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2" xmlns:ext="urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2">\n` +
    `    {{UBL_EXTENSIONS}}\n` +
    `    <cbc:ProfileID>reporting:1.0</cbc:ProfileID>\n` +
    `    <cbc:ID>${esc(inv.invoiceNumber)}</cbc:ID>\n` +
    `    <cbc:UUID>${inv.uuid}</cbc:UUID>\n` +
    `    <cbc:IssueDate>${date(inv.issuedAt)}</cbc:IssueDate>\n` +
    `    <cbc:IssueTime>${time(inv.issuedAt)}</cbc:IssueTime>\n` +
    `    <cbc:InvoiceTypeCode name="${subtype}">${typeCode}</cbc:InvoiceTypeCode>\n` +
    `    <cbc:DocumentCurrencyCode>${cur}</cbc:DocumentCurrencyCode>\n` +
    `    <cbc:TaxCurrencyCode>${cur}</cbc:TaxCurrencyCode>\n` +
    billingRef +
    `    <cac:AdditionalDocumentReference>\n        <cbc:ID>ICV</cbc:ID>\n        <cbc:UUID>${inv.icv}</cbc:UUID>\n    </cac:AdditionalDocumentReference>\n` +
    `    <cac:AdditionalDocumentReference>\n        <cbc:ID>PIH</cbc:ID>\n        <cac:Attachment>\n            <cbc:EmbeddedDocumentBinaryObject mimeCode="text/plain">${inv.previousHash}</cbc:EmbeddedDocumentBinaryObject>\n        </cac:Attachment>\n    </cac:AdditionalDocumentReference>\n` +
    `    {{QR_REFERENCE}}\n` +
    `    {{SIGNATURE_REF}}\n` +
    `    <cac:AccountingSupplierParty>\n        <cac:Party>\n${partyXml(inv.seller, '            ', true)}        </cac:Party>\n    </cac:AccountingSupplierParty>\n` +
    buyer +
    (inv.kind === 'STANDARD'
      ? `    <cac:Delivery>\n        <cbc:ActualDeliveryDate>${date(inv.issuedAt)}</cbc:ActualDeliveryDate>\n    </cac:Delivery>\n`
      : '') +
    `    <cac:PaymentMeans>\n        <cbc:PaymentMeansCode>${inv.paymentMeansCode || '10'}</cbc:PaymentMeansCode>\n${reason}    </cac:PaymentMeans>\n` +
    `    <cac:TaxTotal>\n        <cbc:TaxAmount currencyID="${cur}">${amt(t.vat)}</cbc:TaxAmount>\n    </cac:TaxTotal>\n` +
    `    <cac:TaxTotal>\n        <cbc:TaxAmount currencyID="${cur}">${amt(t.vat)}</cbc:TaxAmount>\n${subtotals}    </cac:TaxTotal>\n` +
    `    <cac:LegalMonetaryTotal>\n        <cbc:LineExtensionAmount currencyID="${cur}">${amt(t.lineExtension)}</cbc:LineExtensionAmount>\n        <cbc:TaxExclusiveAmount currencyID="${cur}">${amt(t.lineExtension)}</cbc:TaxExclusiveAmount>\n        <cbc:TaxInclusiveAmount currencyID="${cur}">${amt(t.inclusive)}</cbc:TaxInclusiveAmount>\n        <cbc:AllowanceTotalAmount currencyID="${cur}">0.00</cbc:AllowanceTotalAmount>\n        <cbc:PrepaidAmount currencyID="${cur}">0.00</cbc:PrepaidAmount>\n        <cbc:PayableAmount currencyID="${cur}">${amt(t.inclusive)}</cbc:PayableAmount>\n    </cac:LegalMonetaryTotal>\n` +
    lines +
    `</Invoice>`
  )
}

/** C14N-equivalent hash input: drop declaration and the three excluded elements, keep surrounding whitespace. */
export function hashInput(xmlWithPlaceholders: string): string {
  return xmlWithPlaceholders
    .replace(/^<\?xml[^>]*\?>\n/, '')
    .replace('{{UBL_EXTENSIONS}}', '')
    .replace('{{QR_REFERENCE}}', '')
    .replace('{{SIGNATURE_REF}}', '')
}

export function invoiceHash(xmlWithPlaceholders: string): string {
  return createHash('sha256').update(hashInput(xmlWithPlaceholders), 'utf8').digest('base64')
}

// ── Certificate helpers ─────────────────────────────────────────

export interface CertInfo {
  certBase64: string // DER base64 (what goes in X509Certificate)
  hash: string // base64(hex(sha256(certBase64)))
  issuer: string
  serialNumber: string // decimal
  publicKeyDer: Buffer
  signature: Buffer // CA signature over the certificate
}

/** binarySecurityToken from the CSID API = base64 of the certificate's base64 text. */
export function certFromToken(binarySecurityToken: string): CertInfo {
  const certBase64 = Buffer.from(binarySecurityToken, 'base64').toString('utf8').trim()
  const der = Buffer.from(certBase64, 'base64')
  const x = new X509Certificate(der)
  const issuer = x.issuer.split('\n').reverse().join(', ')
  const serialNumber = BigInt(`0x${x.serialNumber}`).toString(10)
  const publicKeyDer = Buffer.from(x.publicKey.export({ type: 'spki', format: 'der' }))
  const top = parseDer(der)[0]
  const sigBits = top.children?.[2]
  if (!sigBits || sigBits.tag !== 0x03) throw new Error('Certificate signature not found')
  return {
    certBase64,
    hash: Buffer.from(createHash('sha256').update(certBase64).digest('hex')).toString('base64'),
    issuer,
    serialNumber,
    publicKeyDer,
    signature: sigBits.value.subarray(1),
  }
}

function signedPropertiesXml(signingTime: string, cert: CertInfo): string {
  const i = '                                '
  return (
    `<xades:SignedProperties xmlns:xades="http://uri.etsi.org/01903/v1.3.2#" Id="xadesSignedProperties">\n` +
    `${i}    <xades:SignedSignatureProperties>\n` +
    `${i}        <xades:SigningTime>${signingTime}</xades:SigningTime>\n` +
    `${i}        <xades:SigningCertificate>\n` +
    `${i}            <xades:Cert>\n` +
    `${i}                <xades:CertDigest>\n` +
    `${i}                    <ds:DigestMethod xmlns:ds="http://www.w3.org/2000/09/xmldsig#" Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"></ds:DigestMethod>\n` +
    `${i}                    <ds:DigestValue xmlns:ds="http://www.w3.org/2000/09/xmldsig#">${cert.hash}</ds:DigestValue>\n` +
    `${i}                </xades:CertDigest>\n` +
    `${i}                <xades:IssuerSerial>\n` +
    `${i}                    <ds:X509IssuerName xmlns:ds="http://www.w3.org/2000/09/xmldsig#">${esc(cert.issuer)}</ds:X509IssuerName>\n` +
    `${i}                    <ds:X509SerialNumber xmlns:ds="http://www.w3.org/2000/09/xmldsig#">${cert.serialNumber}</ds:X509SerialNumber>\n` +
    `${i}                </xades:IssuerSerial>\n` +
    `${i}            </xades:Cert>\n` +
    `${i}        </xades:SigningCertificate>\n` +
    `${i}    </xades:SignedSignatureProperties>\n` +
    `${i}</xades:SignedProperties>`
  )
}

function extensionsXml(p: { invoiceHash: string; signedPropsHash: string; signature: string; cert: CertInfo; signedProps: string }) {
  return `<ext:UBLExtensions>
        <ext:UBLExtension>
            <ext:ExtensionURI>urn:oasis:names:specification:ubl:dsig:enveloped:xades</ext:ExtensionURI>
            <ext:ExtensionContent>
                <sig:UBLDocumentSignatures xmlns:sig="urn:oasis:names:specification:ubl:schema:xsd:CommonSignatureComponents-2" xmlns:sac="urn:oasis:names:specification:ubl:schema:xsd:SignatureAggregateComponents-2" xmlns:sbc="urn:oasis:names:specification:ubl:schema:xsd:SignatureBasicComponents-2">
                    <sac:SignatureInformation>
                        <cbc:ID>urn:oasis:names:specification:ubl:signature:1</cbc:ID>
                        <sbc:ReferencedSignatureID>urn:oasis:names:specification:ubl:signature:Invoice</sbc:ReferencedSignatureID>
                        <ds:Signature xmlns:ds="http://www.w3.org/2000/09/xmldsig#" Id="signature">
                            <ds:SignedInfo>
                                <ds:CanonicalizationMethod Algorithm="http://www.w3.org/2006/12/xml-c14n11"></ds:CanonicalizationMethod>
                                <ds:SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#ecdsa-sha256"></ds:SignatureMethod>
                                <ds:Reference Id="invoiceSignedData" URI="">
                                    <ds:Transforms>
                                        <ds:Transform Algorithm="http://www.w3.org/TR/1999/REC-xpath-19991116">
                                            <ds:XPath>not(//ancestor-or-self::ext:UBLExtensions)</ds:XPath>
                                        </ds:Transform>
                                        <ds:Transform Algorithm="http://www.w3.org/TR/1999/REC-xpath-19991116">
                                            <ds:XPath>not(//ancestor-or-self::cac:Signature)</ds:XPath>
                                        </ds:Transform>
                                        <ds:Transform Algorithm="http://www.w3.org/TR/1999/REC-xpath-19991116">
                                            <ds:XPath>not(//ancestor-or-self::cac:AdditionalDocumentReference[cbc:ID='QR'])</ds:XPath>
                                        </ds:Transform>
                                        <ds:Transform Algorithm="http://www.w3.org/2006/12/xml-c14n11"></ds:Transform>
                                    </ds:Transforms>
                                    <ds:DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"></ds:DigestMethod>
                                    <ds:DigestValue>${p.invoiceHash}</ds:DigestValue>
                                </ds:Reference>
                                <ds:Reference Type="http://www.w3.org/2000/09/xmldsig#SignatureProperties" URI="#xadesSignedProperties">
                                    <ds:DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"></ds:DigestMethod>
                                    <ds:DigestValue>${p.signedPropsHash}</ds:DigestValue>
                                </ds:Reference>
                            </ds:SignedInfo>
                            <ds:SignatureValue>${p.signature}</ds:SignatureValue>
                            <ds:KeyInfo>
                                <ds:X509Data>
                                    <ds:X509Certificate>${p.cert.certBase64}</ds:X509Certificate>
                                </ds:X509Data>
                            </ds:KeyInfo>
                            <ds:Object>
                                <xades:QualifyingProperties xmlns:xades="http://uri.etsi.org/01903/v1.3.2#" Target="signature">
                                ${p.signedProps}
                                </xades:QualifyingProperties>
                            </ds:Object>
                        </ds:Signature>
                    </sac:SignatureInformation>
                </sig:UBLDocumentSignatures>
            </ext:ExtensionContent>
        </ext:UBLExtension>
    </ext:UBLExtensions>`
}

// ── QR (TLV) ────────────────────────────────────────────────────

function tlvTag(tag: number, value: Buffer): Buffer {
  if (value.length > 255) throw new Error(`QR tag ${tag} too long`)
  return Buffer.concat([Buffer.from([tag, value.length]), value])
}

export interface QrFields {
  sellerName: string
  vatNumber: string
  timestamp: string // YYYY-MM-DDTHH:mm:ss
  total: string
  vat: string
  invoiceHash?: string
  signature?: string
  publicKey?: Buffer
  certSignature?: Buffer // simplified invoices only
}

/** Tags 1–5 always; 6–9 once the invoice is signed (Phase 2). */
export function buildQr(f: QrFields): string {
  const parts = [
    tlvTag(1, Buffer.from(f.sellerName, 'utf8')),
    tlvTag(2, Buffer.from(f.vatNumber, 'utf8')),
    tlvTag(3, Buffer.from(f.timestamp, 'utf8')),
    tlvTag(4, Buffer.from(f.total, 'utf8')),
    tlvTag(5, Buffer.from(f.vat, 'utf8')),
  ]
  if (f.invoiceHash) parts.push(tlvTag(6, Buffer.from(f.invoiceHash, 'utf8')))
  if (f.signature) parts.push(tlvTag(7, Buffer.from(f.signature, 'utf8')))
  if (f.publicKey) parts.push(tlvTag(8, f.publicKey))
  if (f.certSignature) parts.push(tlvTag(9, f.certSignature))
  return Buffer.concat(parts).toString('base64')
}

export function parseQr(base64: string): Record<number, Buffer> {
  const b = Buffer.from(base64, 'base64')
  const out: Record<number, Buffer> = {}
  let i = 0
  while (i < b.length) {
    const tag = b[i]
    const len = b[i + 1]
    out[tag] = b.subarray(i + 2, i + 2 + len)
    i += 2 + len
  }
  return out
}

// ── Sign ────────────────────────────────────────────────────────

export interface SignedInvoice {
  xml: string
  invoiceHash: string
  signature: string
  qr: string
}

const QR_REF = (qr: string) =>
  `<cac:AdditionalDocumentReference>\n        <cbc:ID>QR</cbc:ID>\n        <cac:Attachment>\n            <cbc:EmbeddedDocumentBinaryObject mimeCode="text/plain">${qr}</cbc:EmbeddedDocumentBinaryObject>\n        </cac:Attachment>\n    </cac:AdditionalDocumentReference>`
const SIG_REF = `<cac:Signature>\n        <cbc:ID>urn:oasis:names:specification:ubl:signature:Invoice</cbc:ID>\n        <cbc:SignatureMethod>urn:oasis:names:specification:ubl:dsig:enveloped:xades</cbc:SignatureMethod>\n    </cac:Signature>`

export function signInvoice(
  inv: ZatcaInvoiceInput,
  privateKeyPem: string,
  binarySecurityToken: string,
  signingTime: Date = new Date()
): SignedInvoice {
  const template = buildInvoiceXml(inv)
  const hash = invoiceHash(template)
  const key = createPrivateKey(privateKeyPem)
  const signature = sign('sha256', Buffer.from(hash, 'base64'), key).toString('base64')
  const cert = certFromToken(binarySecurityToken)
  if (!createPublicKey(key).export({ type: 'spki', format: 'der' }).equals(cert.publicKeyDer)) {
    throw new Error('Private key does not match the CSID certificate')
  }
  const signedProps = signedPropertiesXml(signingTime.toISOString().slice(0, 19), cert)
  const signedPropsHash = Buffer.from(createHash('sha256').update(signedProps, 'utf8').digest('hex')).toString('base64')

  const t = invoiceTotals(inv.lines)
  const qr = buildQr({
    sellerName: inv.seller.name,
    vatNumber: inv.seller.vatNumber || '',
    timestamp: `${date(inv.issuedAt)}T${time(inv.issuedAt)}`,
    total: amt(t.inclusive),
    vat: amt(t.vat),
    invoiceHash: hash,
    signature,
    publicKey: cert.publicKeyDer,
    certSignature: inv.kind === 'SIMPLIFIED' ? cert.signature : undefined,
  })

  const xml = template
    .replace('{{UBL_EXTENSIONS}}', extensionsXml({ invoiceHash: hash, signedPropsHash, signature, cert, signedProps }))
    .replace('{{QR_REFERENCE}}', QR_REF(qr))
    .replace('{{SIGNATURE_REF}}', SIG_REF)
  return { xml, invoiceHash: hash, signature, qr }
}

/** Phase 1 style QR (tags 1–5) for a VAT invoice that is not signed by a ZATCA-onboarded unit. */
export function unsignedQr(inv: Pick<ZatcaInvoiceInput, 'seller' | 'issuedAt' | 'lines'>): string {
  const t = invoiceTotals(inv.lines)
  return buildQr({
    sellerName: inv.seller.name,
    vatNumber: inv.seller.vatNumber || '',
    timestamp: `${date(inv.issuedAt)}T${time(inv.issuedAt)}`,
    total: amt(t.inclusive),
    vat: amt(t.vat),
  })
}
