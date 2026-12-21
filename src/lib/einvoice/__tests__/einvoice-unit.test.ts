/**
 * @jest-environment node
 */
/**
 * Phase 4 — pure e-invoicing / invoice pack / money rounding checks (no database, no network).
 * The secp256k1 key + self-signed certificate below are a TEST fixture standing in for a ZATCA CSID.
 */
import { createPublicKey, createVerify, X509Certificate } from 'crypto'

import { invoicePack } from '@/lib/invoice/invoice-document-service'
import { buildIrpPayload, validateIrpInput, type IrpInvoiceInput } from '@/lib/einvoice/irp/payload'
import { openSecret, sealSecret } from '@/lib/einvoice/secret-box'
import { buildCsr, generateEcKey } from '@/lib/einvoice/zatca/csr'
import {
  FIRST_PREVIOUS_HASH,
  invoiceHash,
  buildInvoiceXml,
  parseQr,
  signInvoice,
  unsignedQr,
  type ZatcaInvoiceInput,
} from '@/lib/einvoice/zatca/ubl'
import { computeItemPricing, roundTo } from '@/lib/sales/pricing'
import { breakdownFromSavedSale } from '@/lib/tax/sovereign-tax-engine'
import { decimalsForCurrency } from '@/lib/tax/tax-engine'

const TEST_KEY = `-----BEGIN PRIVATE KEY-----
MIGEAgEAMBAGByqGSM49AgEGBSuBBAAKBG0wawIBAQQg6FxaSJdTpDsVl5sBPK8k
ycnmokBhRnYzW9f4AYYE6UyhRANCAARh4wPjdEKm2snTfe/TM1K1xKBvd6jrdi4p
nW9Qf2eCYtRPYOAuSvsUZjh0eAGom8zIxbGnObe2McsK32RJdEBn
-----END PRIVATE KEY-----`
const TEST_CERT_B64 = 'MIIBrzCCAVagAwIBAgIUPxtKhTK/VxGcvzUs2A2kLeG9I3owCgYIKoZIzj0EAwIwLjEQMA4GA1UEAwwHVFNULUVHUzENMAsGA1UECgwEVGVzdDELMAkGA1UEBhMCU0EwIBcNMjYxMjIxMTMyODM0WhgPMjEyNjExMjcxMzI4MzRaMC4xEDAOBgNVBAMMB1RTVC1FR1MxDTALBgNVBAoMBFRlc3QxCzAJBgNVBAYTAlNBMFYwEAYHKoZIzj0CAQYFK4EEAAoDQgAEYeMD43RCptrJ033v0zNStcSgb3eo63YuKZ1vUH9ngmLUT2DgLkr7FGY4dHgBqJvMyMWxpzm3tjHLCt9kSXRAZ6NTMFEwHQYDVR0OBBYEFHUEKX5lM+THyASbKwIToZFbIeyxMB8GA1UdIwQYMBaAFHUEKX5lM+THyASbKwIToZFbIeyxMA8GA1UdEwEB/wQFMAMBAf8wCgYIKoZIzj0EAwIDRwAwRAIgUcI7D/0gXNkxuIy2jujdKW65gJJSS7Pk6Bch9EGtvDkCIAGVDppPSlPGozkMf3mTHYKfvGpQH6l59GT0FiEdu17N'
const TOKEN = Buffer.from(TEST_CERT_B64).toString('base64')

const INV: ZatcaInvoiceInput = {
  kind: 'SIMPLIFIED',
  docType: 'INVOICE',
  invoiceNumber: 'SA-0001',
  uuid: '3cf5ee18-ee25-44ea-a444-2c37ba7f28be',
  issuedAt: new Date('2026-12-21T10:00:00Z'),
  currency: 'SAR',
  icv: 1,
  previousHash: FIRST_PREVIOUS_HASH,
  seller: { name: 'Test Pharmacy LLC', vatNumber: '300000000000003', crNumber: '1010123456', city: 'Riyadh', countryCode: 'SA' },
  lines: [
    { name: 'Paracetamol 500mg', quantity: 2, unitPrice: 10, netAmount: 20, vatPercent: 0, vatAmount: 0 },
    { name: 'Shampoo', quantity: 1, unitPrice: 20, netAmount: 20, vatPercent: 15, vatAmount: 3 },
  ],
  paymentMeansCode: '10',
} as ZatcaInvoiceInput

describe('Phase 4 — 3-decimal money', () => {
  it('OMR/BHD use 3 decimals, SAR/INR 2', () => {
    expect(decimalsForCurrency('OMR')).toBe(3)
    expect(decimalsForCurrency('BHD')).toBe(3)
    expect(decimalsForCurrency('SAR')).toBe(2)
    expect(decimalsForCurrency('INR')).toBe(2)
  })
  it('roundTo keeps baisa / fils', () => {
    expect(roundTo(1.2345, 3)).toBe(1.235)
    expect(roundTo(1.2345, 2)).toBe(1.23)
  })
  it('line pricing keeps 3 decimals for OMR (2 for SAR)', () => {
    const product = { mrp: 1.234, gstRate: 0, cgstRate: 0, sgstRate: 0, igstRate: 0, isGstExempt: false, vatRate: 5 }
    const omr = computeItemPricing({ ...product, quantity: 3, taxInclusive: false, decimals: 3 })
    const sar = computeItemPricing({ ...product, quantity: 3, taxInclusive: false })
    expect(omr.lineAmount).toBe(3.702)
    expect(omr.totalAmount).toBe(3.887)
    expect(sar.lineAmount).toBe(3.69) // unit price is rounded to 1.23 first
  })
})

describe('Phase 4 — secret box', () => {
  beforeAll(() => {
    process.env.EINVOICE_SECRET_KEY = 'a'.repeat(64)
  })
  it('round-trips and rejects tampering', () => {
    const s = sealSecret('top-secret')
    expect(s.startsWith('v1:')).toBe(true)
    expect(openSecret(s)).toBe('top-secret')
    const parts = s.split(':')
    parts[3] = Buffer.from('xx').toString('base64')
    expect(() => openSecret(parts.join(':'))).toThrow()
  })
})

describe('Phase 4 — ZATCA', () => {
  it('CSR is a PEM request for the ZATCA template', () => {
    const { privateKeyPem } = generateEcKey()
    const csr = buildCsr(
      {
        environment: 'SANDBOX',
        commonName: 'POS-1',
        organizationName: 'Test Pharmacy LLC',
        organizationUnit: 'Riyadh Branch',
        vatNumber: '300000000000003',
        egsSerial: '1-Metapharsic|2-POS|3-1',
        invoiceTypes: '1100',
        registeredAddress: 'RRRD2929',
        businessCategory: 'Pharmacy',
      },
      privateKeyPem
    )
    const b64 = Buffer.from(csr, 'base64').toString('utf8')
    const pem = b64.includes('BEGIN CERTIFICATE REQUEST') ? b64 : csr
    expect(pem).toContain('BEGIN CERTIFICATE REQUEST')
  })

  it('first previous hash is base64(hex(sha256("0")))', () => {
    expect(Buffer.from(FIRST_PREVIOUS_HASH, 'base64').toString()).toBe('5feceb66ffc86f38d952786c6d696c79c2dbc239dd4e91b46729d73a27fb57e9')
  })

  it('signs a simplified invoice: signature verifies, QR has tags 1–9', () => {
    const s = signInvoice(INV, TEST_KEY, TOKEN, new Date('2026-12-21T10:00:01Z'))
    expect(s.invoiceHash).toBe(invoiceHash(buildInvoiceXml(INV)))
    const pub = createPublicKey(new X509Certificate(Buffer.from(TEST_CERT_B64, 'base64')).publicKey.export({ type: 'spki', format: 'pem' }))
    const ok = createVerify('sha256').update(Buffer.from(s.invoiceHash, 'base64')).verify(pub, Buffer.from(s.signature, 'base64'))
    expect(ok).toBe(true)
    const qr = parseQr(s.qr)
    for (let t = 1; t <= 9; t++) expect(qr[t]).toBeDefined()
    expect(qr[1].toString()).toBe('Test Pharmacy LLC')
    expect(qr[4].toString()).toBe('43.00')
    expect(qr[5].toString()).toBe('3.00')
    expect(s.xml).toContain('VATEX-SA-35')
    expect(s.xml).toContain('<cbc:UUID>3cf5ee18-ee25-44ea-a444-2c37ba7f28be</cbc:UUID>')
    expect(s.xml).not.toContain('{{')
  })

  it('rejects a key that does not match the certificate', () => {
    expect(() => signInvoice(INV, generateEcKey().privateKeyPem, TOKEN)).toThrow(/does not match/)
  })

  it('unsigned QR (not onboarded) has tags 1–5 only', () => {
    const qr = parseQr(unsignedQr(INV))
    expect(Object.keys(qr).map(Number)).toEqual([1, 2, 3, 4, 5])
  })
})

describe('Phase 4 — India IRP payload', () => {
  const base: IrpInvoiceInput = {
    docType: 'INV',
    number: 'INV-0001',
    date: new Date('2026-12-21T10:00:00+05:30'),
    seller: { gstin: '36ABCDE1234F1Z5', legalName: 'Test Pharma Pvt Ltd', address: '1 Road', location: 'Hyderabad', pincode: '500001', stateCode: '36' },
    buyer: { gstin: '29ABCDE1234F1Z5', legalName: 'Buyer Clinic', address: '2 Road', location: 'Bengaluru', pincode: '560001', stateCode: '29', placeOfSupply: '29' },
    lines: [{ description: 'Amoxicillin', hsn: '3004', quantity: 10, unitPrice: 10, discount: 0, taxableAmount: 100, gstRate: 12, igst: 12, cgst: 0, sgst: 0 }],
    roundOff: 0,
    total: 112,
  } as IrpInvoiceInput

  it('valid B2B input passes and builds schema 1.1', () => {
    expect(validateIrpInput(base)).toEqual([])
    const p = buildIrpPayload(base) as Record<string, any>
    expect(p.Version).toBe('1.1')
    expect(p.DocDtls.No).toBe('INV-0001')
    expect(p.ItemList[0].IgstAmt).toBe(12)
  })

  it('B2C (no buyer GSTIN) is rejected', () => {
    const e = validateIrpInput({ ...base, buyer: { ...base.buyer, gstin: '' } })
    expect(e.join(' ')).toMatch(/Buyer GSTIN/)
  })
})

describe('Phase 4 — invoice pack', () => {
  it('Saudi B2C is a bilingual simplified tax invoice', () => {
    const p = invoicePack('SA', false)
    expect(p.bilingual).toBe(true)
    expect(p.titleEn).toBe('SIMPLIFIED TAX INVOICE')
    expect(p.titleAr).toBeTruthy()
  })
  it('India is GSTIN, English only', () => {
    const p = invoicePack('IN', true)
    expect(p.bilingual).toBe(false)
    expect(p.taxIdLabelEn).toBe('GSTIN')
  })
  it('printed tax comes from the posted sale, not recalculated', () => {
    const b = breakdownFromSavedSale(
      {
        items: [
          { name: 'Medicine', quantity: 1, unitPrice: 1.5, discountAmount: 0, taxPercent: 0, taxAmount: 0, totalAmount: 1.5 },
          { name: 'Cream', quantity: 1, unitPrice: 2, discountAmount: 0, taxPercent: 5, taxAmount: 0.1, totalAmount: 2.1 },
        ],
        subtotal: 3.5,
        discountAmount: 0,
        taxAmount: 0.1,
        totalAmount: 3.6,
      },
      'OM' as Parameters<typeof breakdownFromSavedSale>[1]
    )
    expect(b.currencyCode).toBe('OMR')
    expect(b.lines[0].isZeroRated).toBe(true)
    expect(b.lines[1].taxAmount).toBe(0.1)
  })
})
