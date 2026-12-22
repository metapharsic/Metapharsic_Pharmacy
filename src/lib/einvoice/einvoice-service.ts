/**
 * Phase 4 — e-invoicing per country, driven by the posted sale (never recalculated).
 *
 *  SA  ZATCA Fatoora Phase 2: every sale is signed by the branch's onboarded EGS unit (CSID).
 *      Simplified (B2C) invoices are REPORTED within 24 h; standard (B2B, buyer VAT no.) are CLEARED.
 *      Until the unit is onboarded the invoice carries a tags 1–5 QR and status NOT_CONFIGURED.
 *  IN  IRP: only B2B sales (buyer GSTIN) of taxpayers above the Rs 5 crore AATO → IRN + signed QR.
 *  OM  Fawtara: phase 1 is limited to large taxpayers picked by the Tax Authority → NOT_REQUIRED.
 *  BH  No e-invoicing mandate announced by the NBR → NOT_REQUIRED.
 */
import { randomUUID } from 'crypto'

import type { EInvoiceConfig, EInvoiceDocument, Prisma } from '@prisma/client'

import prisma from '@/lib/db/prisma'
import { irpAuthenticate, irpGenerateIrn, type IrpCredentials } from '@/lib/einvoice/irp/client'
import { buildIrpPayload, validateIrpInput, type IrpInvoiceInput } from '@/lib/einvoice/irp/payload'
import { openSecret } from '@/lib/einvoice/secret-box'
import { clearInvoice, reportInvoice } from '@/lib/einvoice/zatca/client'
import type { ZatcaEnvironment } from '@/lib/einvoice/zatca/csr'
import {
  FIRST_PREVIOUS_HASH,
  parseQr,
  signInvoice,
  unsignedQr,
  type ZatcaInvoiceInput,
  type ZatcaLine,
} from '@/lib/einvoice/zatca/ubl'
import { isServiceOnForSale, isServiceOnForShop } from '@/lib/services/service-access'

export type EInvoiceStatus =
  | 'NOT_REQUIRED'
  | 'NOT_CONFIGURED'
  | 'PENDING'
  | 'REPORTED'
  | 'CLEARED'
  | 'ACCEPTED_WITH_WARNINGS'
  | 'REJECTED'
  | 'FAILED'

export const COUNTRY_EINVOICE_NOTE: Record<string, string> = {
  SA: 'ZATCA Fatoora Phase 2: every VAT invoice must be signed by an onboarded unit; B2C reported within 24 h, B2B cleared before issue.',
  IN: 'IRP e-invoice: B2B sales only, for taxpayers above Rs 5 crore aggregate turnover. Retail (B2C) bills are not reported.',
  OM: 'Oman Fawtara: first phase covers large taxpayers selected by the Tax Authority; other taxpayers follow later legislation. Not required yet.',
  BH: 'Bahrain: no e-invoicing mandate announced by the NBR yet. Not required.',
}

const MAX_ATTEMPTS = 5

const saleInclude = {
  items: true,
  customer: { select: { name: true, gstin: true, address: true, city: true, state: true, pincode: true } },
  branch: {
    select: {
      id: true,
      organizationId: true,
      name: true,
      address: true,
      city: true,
      state: true,
      pincode: true,
      gstin: true,
      legalEntity: { include: { eInvoiceConfig: true } },
    },
  },
  payments: { select: { method: true } },
} satisfies Prisma.SaleInclude

type SaleForEInvoice = Prisma.SaleGetPayload<{ include: typeof saleInclude }>

const num = (v: unknown) => Number(v ?? 0)

function paymentMeans(sale: SaleForEInvoice): string {
  const m = sale.payments[0]?.method
  if (m === 'CARD') return '48'
  if (m === 'NETBANKING' || m === 'UPI' || m === 'WALLET') return '30'
  if (m === 'CHEQUE') return '20'
  if (m === 'CREDIT') return '1'
  return '10'
}

function zatcaLines(sale: SaleForEInvoice): ZatcaLine[] {
  return sale.items.map((it) => ({
    name: it.productName,
    quantity: it.quantity,
    netAmount: Math.round((num(it.totalAmount) - num(it.taxAmount)) * 100) / 100,
    vatPercent: num(it.taxPercent),
    vatAmount: num(it.taxAmount),
  }))
}

function zatcaParties(sale: SaleForEInvoice) {
  const le = sale.branch.legalEntity!
  const seller = {
    name: le.legalName,
    vatNumber: le.taxId,
    crNumber: le.businessRegNo,
    street: le.address || sale.branch.address,
    city: sale.branch.city,
    district: sale.branch.state,
    postalCode: sale.branch.pincode,
    buildingNumber: null,
  }
  const buyerVat = sale.customer?.gstin?.trim()
  const buyer = buyerVat
    ? {
        name: sale.customer!.name,
        vatNumber: buyerVat,
        street: sale.customer!.address,
        city: sale.customer!.city,
        district: sale.customer!.state,
        postalCode: sale.customer!.pincode,
      }
    : null
  return { seller, buyer }
}

async function loadSale(saleId: string): Promise<SaleForEInvoice> {
  const sale = await prisma.sale.findUnique({ where: { id: saleId }, include: saleInclude })
  if (!sale) throw new Error('Sale not found')
  return sale
}

async function upsertDoc(
  sale: SaleForEInvoice,
  data: Omit<Prisma.EInvoiceDocumentUncheckedCreateInput, 'organizationId' | 'saleId' | 'docType' | 'sourceId'>,
  ref: { docType: 'INVOICE' | 'CREDIT_NOTE'; sourceId: string } = { docType: 'INVOICE', sourceId: sale.id }
): Promise<EInvoiceDocument> {
  return prisma.eInvoiceDocument.upsert({
    where: { docType_sourceId: ref },
    update: data,
    create: { ...data, organizationId: sale.branch.organizationId, saleId: sale.id, ...ref },
  })
}

export function isZatcaOnboarded(c: EInvoiceConfig | null | undefined): c is EInvoiceConfig {
  return Boolean(c && c.provider === 'ZATCA' && c.enabled && c.status === 'ONBOARDED' && c.productionToken && c.productionSecretEnc && c.privateKeyEnc)
}

/** Creates (or refreshes, while not yet submitted) the e-invoice record for a posted sale. */
export async function prepareSaleEInvoice(saleId: string): Promise<EInvoiceDocument> {
  const sale = await loadSale(saleId)
  const existing = await prisma.eInvoiceDocument.findUnique({
    where: { docType_sourceId: { docType: 'INVOICE', sourceId: saleId } },
  })
  if (existing && ['PENDING', 'REPORTED', 'CLEARED', 'ACCEPTED_WITH_WARNINGS'].includes(existing.status)) return existing

  const le = sale.branch.legalEntity
  const country = le?.countryCode ?? 'IN'
  const config = le?.eInvoiceConfig ?? null
  const base = { legalEntityId: le?.id ?? null, countryCode: country }

  if (country === 'SA' && le) {
    const { seller, buyer } = zatcaParties(sale)
    return prepareZatcaDoc(sale, config, existing, {
      docType: 'INVOICE',
      sourceId: sale.id,
      kind: buyer ? 'STANDARD' : 'SIMPLIFIED',
      number: sale.invoiceNumber,
      issuedAt: sale.saleDate,
      lines: zatcaLines(sale),
      seller,
      buyer,
    })
  }

  if (country === 'IN') {
    const buyerGstin = sale.customer?.gstin?.trim()
    const required = Boolean(config?.provider === 'IRP' && config.enabled && config.aatoAbove5Cr && buyerGstin)
    if (!required) {
      return upsertDoc(sale, { ...base, provider: 'NONE', invoiceKind: buyerGstin ? 'STANDARD' : 'SIMPLIFIED', status: 'NOT_REQUIRED' })
    }
    const input = irpInput(sale)
    const errors = validateIrpInput(input)
    return upsertDoc(sale, {
      ...base,
      provider: 'IRP',
      invoiceKind: 'STANDARD',
      status: errors.length ? 'FAILED' : 'PENDING',
      payload: JSON.stringify(buildIrpPayload(input)),
      lastError: errors.length ? errors.join('; ') : null,
      attempts: errors.length ? MAX_ATTEMPTS : 0,
    })
  }

  return upsertDoc(sale, {
    ...base,
    provider: 'NONE',
    invoiceKind: sale.customer?.gstin ? 'STANDARD' : 'SIMPLIFIED',
    status: 'NOT_REQUIRED',
  })
}

interface ZatcaDocSpec {
  docType: 'INVOICE' | 'CREDIT_NOTE'
  sourceId: string
  kind: 'SIMPLIFIED' | 'STANDARD'
  number: string
  issuedAt: Date
  lines: ZatcaLine[]
  seller: ReturnType<typeof zatcaParties>['seller']
  buyer: ReturnType<typeof zatcaParties>['buyer']
  billingReference?: { invoiceNumber: string; reason: string }
}

async function prepareZatcaDoc(
  sale: SaleForEInvoice,
  config: EInvoiceConfig | null,
  existing: EInvoiceDocument | null,
  spec: ZatcaDocSpec
): Promise<EInvoiceDocument> {
  const le = sale.branch.legalEntity!
  const base = { legalEntityId: le.id, countryCode: 'SA', provider: 'ZATCA', invoiceKind: spec.kind }
  const ref = { docType: spec.docType, sourceId: spec.sourceId }
  if (!isZatcaOnboarded(config)) {
    return upsertDoc(
      sale,
      {
        ...base,
        status: 'NOT_CONFIGURED',
        qrPayload: spec.seller.vatNumber ? unsignedQr({ seller: spec.seller, issuedAt: spec.issuedAt, lines: spec.lines }) : null,
        lastError: 'ZATCA unit not onboarded for this legal entity',
      },
      ref
    )
  }
  // Lock the unit row so ICV and the previous-invoice hash chain stay in order across tills.
  const privateKeyPem = openSecret(config.privateKeyEnc!)
  const { inv, signed, chain } = await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<{ icv: number; lastInvoiceHash: string | null }[]>`
      SELECT icv, "lastInvoiceHash" FROM einvoice_configs WHERE id = ${config.id} FOR UPDATE`
    if (!rows.length) throw new Error('E-invoice unit not found')
    const chain = { icv: rows[0].icv + 1, previousHash: rows[0].lastInvoiceHash || FIRST_PREVIOUS_HASH }
    const inv: ZatcaInvoiceInput = {
      kind: spec.kind,
      docType: spec.docType,
      invoiceNumber: spec.number,
      uuid: existing?.uuid || randomUUID(),
      issuedAt: spec.issuedAt,
      currency: sale.currency || 'SAR',
      icv: chain.icv,
      previousHash: chain.previousHash,
      seller: spec.seller,
      buyer: spec.buyer,
      lines: spec.lines,
      billingReference: spec.billingReference ?? null,
      paymentMeansCode: paymentMeans(sale),
    }
    // ZATCA developer portal (SANDBOX) hands out a canned production certificate that does not match
    // the unit's key; there the invoice is signed with the compliance certificate (verified Dec 2026:
    // reported OK). Simulation and production always sign with the production certificate.
    const signingToken =
      config.environment === 'SANDBOX' && config.complianceToken ? config.complianceToken : config.productionToken!
    const signed = signInvoice(inv, privateKeyPem, signingToken)
    await tx.eInvoiceConfig.update({ where: { id: config.id }, data: { icv: chain.icv, lastInvoiceHash: signed.invoiceHash } })
    return { inv, signed, chain }
  })
  return upsertDoc(
    sale,
    {
      ...base,
      status: 'PENDING',
      uuid: inv.uuid,
      icv: chain.icv,
      previousHash: chain.previousHash,
      invoiceHash: signed.invoiceHash,
      qrPayload: signed.qr,
      payload: signed.xml,
      lastError: null,
    },
    ref
  )
}

/** Credit note for a sale return (SA: ZATCA 381; IN: IRP CRN when the invoice had an IRN). */
export async function prepareReturnEInvoice(saleReturnId: string): Promise<EInvoiceDocument | null> {
  const ret = await prisma.saleReturn.findUnique({
    where: { id: saleReturnId },
    include: { items: { include: { saleItem: true } } },
  })
  if (!ret) throw new Error('Sale return not found')
  const sale = await loadSale(ret.saleId)
  const existing = await prisma.eInvoiceDocument.findUnique({
    where: { docType_sourceId: { docType: 'CREDIT_NOTE', sourceId: ret.id } },
  })
  if (existing && ['PENDING', 'REPORTED', 'CLEARED', 'ACCEPTED_WITH_WARNINGS'].includes(existing.status)) return existing
  const original = await prisma.eInvoiceDocument.findUnique({
    where: { docType_sourceId: { docType: 'INVOICE', sourceId: sale.id } },
  })
  const le = sale.branch.legalEntity
  if (!le || le.countryCode !== 'SA') {
    // India: credit notes go to the IRP only when the invoice itself was e-invoiced.
    if (!original || original.provider !== 'IRP' || !original.irn) return null
    const input = irpInput(sale)
    const ratio = (it: (typeof ret.items)[number]) => num(it.totalAmount) / Math.max(num(it.saleItem.totalAmount), 0.000001)
    input.docType = 'CRN'
    input.number = ret.returnNumber.replace(/[^A-Za-z0-9/-]/g, '').slice(-16)
    input.date = ret.returnDate
    input.lines = ret.items.map((it) => {
      const k = ratio(it)
      const line = input.lines.find((l) => l.description === it.saleItem.productName)!
      return { ...line, quantity: it.quantity, discount: line.discount * k, taxableAmount: line.taxableAmount * k, igst: line.igst * k, cgst: line.cgst * k, sgst: line.sgst * k }
    })
    input.roundOff = 0
    input.total = num(ret.totalAmount)
    const errors = validateIrpInput(input)
    return upsertDoc(
      sale,
      {
        legalEntityId: le?.id ?? null,
        countryCode: 'IN',
        provider: 'IRP',
        invoiceKind: 'STANDARD',
        status: errors.length ? 'FAILED' : 'PENDING',
        payload: JSON.stringify(buildIrpPayload(input)),
        lastError: errors.length ? errors.join('; ') : null,
        attempts: errors.length ? MAX_ATTEMPTS : 0,
      },
      { docType: 'CREDIT_NOTE', sourceId: ret.id }
    )
  }
  const { seller, buyer } = zatcaParties(sale)
  const lines: ZatcaLine[] = ret.items.map((it) => {
    const total = num(it.totalAmount)
    const saleTotal = num(it.saleItem.totalAmount)
    const vat = saleTotal > 0 ? Math.round(((total * num(it.saleItem.taxAmount)) / saleTotal) * 100) / 100 : 0
    return {
      name: it.saleItem.productName,
      quantity: it.quantity,
      netAmount: Math.round((total - vat) * 100) / 100,
      vatPercent: num(it.saleItem.taxPercent),
      vatAmount: vat,
    }
  })
  return prepareZatcaDoc(sale, le.eInvoiceConfig ?? null, existing, {
    docType: 'CREDIT_NOTE',
    sourceId: ret.id,
    kind: buyer ? 'STANDARD' : 'SIMPLIFIED',
    number: ret.returnNumber,
    issuedAt: ret.returnDate,
    lines,
    seller,
    buyer,
    billingReference: { invoiceNumber: sale.invoiceNumber, reason: ret.reason || 'Goods returned' },
  })
}

/** Called after a sale return is posted. Never throws. */
export async function queueReturnEInvoice(saleReturnId: string): Promise<void> {
  if (!(prisma as { eInvoiceDocument?: { upsert?: unknown } }).eInvoiceDocument?.upsert) return
  try {
    const doc = await prepareReturnEInvoice(saleReturnId)
    if (doc?.status === 'PENDING') await submitEInvoice(doc.id)
  } catch (err) {
    console.error('[einvoice] could not prepare credit note for return', saleReturnId, (err as Error).message)
  }
}

function irpInput(sale: SaleForEInvoice): IrpInvoiceInput {
  const le = sale.branch.legalEntity!
  const sellerState = le.stateCode || (sale.branch.gstin ?? '').slice(0, 2)
  const buyerGstin = sale.customer!.gstin!.trim()
  return {
    docType: 'INV',
    number: sale.invoiceNumber,
    date: sale.saleDate,
    seller: {
      gstin: le.taxId || sale.branch.gstin || '',
      legalName: le.legalName,
      address: le.address || sale.branch.address || '',
      location: sale.branch.city || '',
      pincode: sale.branch.pincode || '',
      stateCode: sellerState,
    },
    buyer: {
      gstin: buyerGstin,
      legalName: sale.customer!.name,
      address: sale.customer!.address || '',
      location: sale.customer!.city || '',
      pincode: sale.customer!.pincode || '',
      stateCode: buyerGstin.slice(0, 2),
      placeOfSupply: sale.placeOfSupply || buyerGstin.slice(0, 2),
    },
    lines: sale.items.map((it) => {
      const tax = num(it.taxAmount)
      const taxable = num(it.totalAmount) - tax
      const igstPct = num(it.igstPercent)
      const igst = igstPct > 0 ? tax : 0
      return {
        description: it.productName,
        hsn: it.hsnCode || '3004',
        quantity: it.quantity,
        unitPrice: num(it.unitPrice),
        discount: num(it.discountAmount),
        taxableAmount: taxable,
        gstRate: num(it.taxPercent),
        igst,
        cgst: igst ? 0 : Math.round((tax / 2) * 100) / 100,
        sgst: igst ? 0 : tax - Math.round((tax / 2) * 100) / 100,
      }
    }),
    roundOff: num(sale.roundOff),
    total: num(sale.totalAmount),
  }
}

/** Sends one prepared document to the authority and records the result. */
export async function submitEInvoice(docId: string): Promise<EInvoiceDocument> {
  const doc = await prisma.eInvoiceDocument.findUnique({ where: { id: docId } })
  if (!doc) throw new Error('E-invoice document not found')
  if (!['PENDING', 'FAILED'].includes(doc.status) || !doc.payload) return doc
  const config = doc.legalEntityId
    ? await prisma.eInvoiceConfig.findUnique({ where: { legalEntityId: doc.legalEntityId } })
    : null
  if (!config) return doc
  // Off for this branch: the document stays queued and goes out when the service is on again
  if (!(await isServiceOnForSale(doc.saleId, 'einvoice'))) return doc

  try {
    if (doc.provider === 'ZATCA') {
      const env = config.environment as ZatcaEnvironment
      const secret = openSecret(config.productionSecretEnc!)
      const fn = doc.invoiceKind === 'STANDARD' ? clearInvoice : reportInvoice
      const r = await fn(env, config.productionToken!, secret, doc.invoiceHash!, doc.uuid!, doc.payload)
      const vr = r.validationResults
      const ok = r.reportingStatus === 'REPORTED' || r.clearanceStatus === 'CLEARED'
      const warned = (vr?.warningMessages?.length ?? 0) > 0
      let payload = doc.payload
      let qr = doc.qrPayload
      if (r.clearedInvoice) {
        payload = Buffer.from(r.clearedInvoice, 'base64').toString('utf8')
        const m = payload.match(/<cbc:ID>QR<\/cbc:ID>\s*<cac:Attachment>\s*<cbc:EmbeddedDocumentBinaryObject[^>]*>([^<]+)</)
        if (m) qr = m[1]
      }
      const status: EInvoiceStatus = ok
        ? warned
          ? 'ACCEPTED_WITH_WARNINGS'
          : doc.invoiceKind === 'STANDARD'
            ? 'CLEARED'
            : 'REPORTED'
        : r.status >= 500
          ? 'FAILED'
          : 'REJECTED'
      return prisma.eInvoiceDocument.update({
        where: { id: doc.id },
        data: {
          status,
          payload,
          qrPayload: qr,
          response: r.raw as Prisma.InputJsonValue,
          attempts: { increment: 1 },
          submittedAt: new Date(),
          lastError: ok ? null : JSON.stringify(vr?.errorMessages ?? r.raw).slice(0, 1000),
        },
      })
    }
    if (doc.provider === 'IRP') {
      const creds: IrpCredentials = {
        baseUrl: config.irpBaseUrl || '',
        clientId: config.irpClientId || '',
        clientSecret: config.irpClientSecretEnc ? openSecret(config.irpClientSecretEnc) : '',
        username: config.irpUsername || '',
        password: config.irpPasswordEnc ? openSecret(config.irpPasswordEnc) : '',
        gstin: config.irpGstin || '',
        nicPublicKeyPem: config.irpPublicKeyPem || '',
      }
      const session = await irpAuthenticate(creds)
      const r = await irpGenerateIrn(creds, session, JSON.parse(doc.payload))
      return prisma.eInvoiceDocument.update({
        where: { id: doc.id },
        data: {
          status: 'CLEARED',
          irn: r.irn,
          ackNo: r.ackNo,
          ackDate: new Date(r.ackDate.replace(' ', 'T')),
          qrPayload: r.signedQr,
          response: { signedInvoice: r.signedInvoice } as Prisma.InputJsonValue,
          attempts: { increment: 1 },
          submittedAt: new Date(),
          lastError: null,
        },
      })
    }
    return doc
  } catch (err) {
    return prisma.eInvoiceDocument.update({
      where: { id: doc.id },
      data: { status: 'FAILED', attempts: { increment: 1 }, lastError: (err as Error).message.slice(0, 1000) },
    })
  }
}

/** Called after a sale is posted. Never throws: the sale is already saved; failures stay queued. */
export async function queueSaleEInvoice(saleId: string): Promise<void> {
  if (!(prisma as { eInvoiceDocument?: { upsert?: unknown } }).eInvoiceDocument?.upsert) return
  try {
    const doc = await prepareSaleEInvoice(saleId)
    if (doc.status === 'PENDING') await submitEInvoice(doc.id)
  } catch (err) {
    console.error('[einvoice] could not prepare e-invoice for sale', saleId, (err as Error).message)
  }
}

/** Retries queued/failed documents (cron: POST /api/cron/einvoice). */
export async function processPendingEInvoices(limit = 50): Promise<{ processed: number; ok: number }> {
  const queued = {
    status: { in: ['PENDING', 'FAILED'] },
    attempts: { lt: MAX_ATTEMPTS },
    provider: { in: ['ZATCA', 'IRP'] },
  } satisfies Prisma.EInvoiceDocumentWhereInput
  // Shops with the service off are left out, or their old documents would fill every batch
  const shops = await prisma.eInvoiceDocument.findMany({
    where: queued,
    distinct: ['organizationId'],
    select: { organizationId: true },
  })
  const on: string[] = []
  for (const s of shops) if (await isServiceOnForShop(s.organizationId, 'einvoice')) on.push(s.organizationId)
  const docs = await prisma.eInvoiceDocument.findMany({
    where: { ...queued, organizationId: { in: on } },
    orderBy: { createdAt: 'asc' },
    take: limit,
    select: { id: true },
  })
  let ok = 0
  for (const d of docs) {
    const r = await submitEInvoice(d.id)
    if (['REPORTED', 'CLEARED', 'ACCEPTED_WITH_WARNINGS'].includes(r.status)) ok++
  }
  return { processed: docs.length, ok }
}

/** For the printed invoice: QR + status, and whether the QR carries a signature (tags 6–9). */
export function describeEInvoice(doc: EInvoiceDocument | null) {
  if (!doc) return null
  let signed = false
  if (doc.provider === 'ZATCA' && doc.qrPayload) {
    try {
      signed = Boolean(parseQr(doc.qrPayload)[7])
    } catch {
      signed = false
    }
  }
  return {
    status: doc.status as EInvoiceStatus,
    provider: doc.provider,
    invoiceKind: doc.invoiceKind,
    qrPayload: doc.qrPayload,
    signed: signed || Boolean(doc.irn),
    irn: doc.irn,
    ackNo: doc.ackNo,
    ackDate: doc.ackDate,
    invoiceHash: doc.invoiceHash,
    uuid: doc.uuid,
    icv: doc.icv,
    lastError: doc.lastError,
  }
}

/**
 * A signed or reported e-invoice cannot be changed or voided; the law requires a credit note
 * (sale return) instead. Throws when the sale is locked.
 */
export async function assertSaleEditable(saleId: string): Promise<void> {
  // Clients without the Phase 4 table (unit-test fakes, database not yet synced): nothing to lock.
  if (!(prisma as { eInvoiceDocument?: { findUnique?: unknown } }).eInvoiceDocument?.findUnique) return
  const doc = await prisma.eInvoiceDocument.findUnique({
    where: { docType_sourceId: { docType: 'INVOICE', sourceId: saleId } },
    select: { provider: true, status: true, payload: true, irn: true },
  })
  if (!doc) return
  const locked =
    (doc.provider === 'ZATCA' && Boolean(doc.payload)) ||
    (doc.provider === 'IRP' && (Boolean(doc.irn) || doc.status === 'PENDING'))
  if (locked) {
    throw new Error(
      `This invoice is already ${doc.provider === 'ZATCA' ? 'signed for ZATCA' : 'registered on the IRP'}; it cannot be edited or cancelled. Use a sale return (credit note) instead.`
    )
  }
}
