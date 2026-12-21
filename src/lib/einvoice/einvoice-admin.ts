/**
 * Phase 4 — e-invoicing setup per legal entity (tenant side) and the ZATCA onboarding run:
 * key + CSR → compliance CSID (OTP from the Fatoora portal) → compliance checks on sample
 * documents → production CSID. Secrets are sealed with secret-box before they are stored.
 */
import { randomUUID } from 'crypto'

import prisma from '@/lib/db/prisma'
import {
  COUNTRY_EINVOICE_NOTE,
  prepareReturnEInvoice,
  prepareSaleEInvoice,
  submitEInvoice,
} from '@/lib/einvoice/einvoice-service'
import { openSecret, sealSecret, usingFallbackKey } from '@/lib/einvoice/secret-box'
import { complianceCheck, requestComplianceCsid, requestProductionCsid } from '@/lib/einvoice/zatca/client'
import { buildCsr, generateEcKey, type ZatcaEnvironment } from '@/lib/einvoice/zatca/csr'
import { FIRST_PREVIOUS_HASH, signInvoice, type ZatcaInvoiceInput } from '@/lib/einvoice/zatca/ubl'

export class EInvoiceSetupError extends Error {}

const ENVS: ZatcaEnvironment[] = ['SANDBOX', 'SIMULATION', 'PRODUCTION']

export async function listEInvoiceSetup(organizationId: string) {
  const entities = await prisma.legalEntity.findMany({
    where: { organizationId },
    include: { eInvoiceConfig: true, country: { select: { name: true } } },
    orderBy: { createdAt: 'asc' },
  })
  const counts = await prisma.eInvoiceDocument.groupBy({
    by: ['legalEntityId', 'status'],
    where: { organizationId },
    _count: { _all: true },
  })
  return {
    secretKeyConfigured: !usingFallbackKey(),
    entities: entities.map((e) => {
      const c = e.eInvoiceConfig
      return {
        legalEntityId: e.id,
        legalName: e.legalName,
        countryCode: e.countryCode,
        countryName: e.country.name,
        taxId: e.taxId,
        note: COUNTRY_EINVOICE_NOTE[e.countryCode] ?? null,
        config: c
          ? {
              provider: c.provider,
              environment: c.environment,
              enabled: c.enabled,
              status: c.status,
              egsSerial: c.egsSerial,
              icv: c.icv,
              hasProductionCsid: Boolean(c.productionToken),
              irpBaseUrl: c.irpBaseUrl,
              irpClientId: c.irpClientId,
              irpUsername: c.irpUsername,
              irpGstin: c.irpGstin,
              hasIrpSecrets: Boolean(c.irpClientSecretEnc && c.irpPasswordEnc && c.irpPublicKeyPem),
              aatoAbove5Cr: c.aatoAbove5Cr,
              lastError: c.lastError,
            }
          : null,
        documents: counts
          .filter((x) => x.legalEntityId === e.id)
          .map((x) => ({ status: x.status, count: x._count._all })),
      }
    }),
  }
}

async function entityOf(organizationId: string, legalEntityId: string) {
  const le = await prisma.legalEntity.findFirst({ where: { id: legalEntityId, organizationId } })
  if (!le) throw new EInvoiceSetupError('Legal entity not found')
  return le
}

export interface IrpSettingsInput {
  legalEntityId: string
  enabled: boolean
  aatoAbove5Cr: boolean
  irpBaseUrl?: string
  irpClientId?: string
  irpClientSecret?: string
  irpUsername?: string
  irpPassword?: string
  irpGstin?: string
  irpPublicKeyPem?: string
}

export async function saveIrpSettings(organizationId: string, input: IrpSettingsInput) {
  const le = await entityOf(organizationId, input.legalEntityId)
  if (le.countryCode !== 'IN') throw new EInvoiceSetupError('IRP e-invoicing applies to Indian legal entities only')
  if (input.irpPublicKeyPem && !input.irpPublicKeyPem.includes('BEGIN PUBLIC KEY')) {
    throw new EInvoiceSetupError('NIC public key must be a PEM "BEGIN PUBLIC KEY" block')
  }
  const data = {
    provider: 'IRP',
    enabled: input.enabled,
    aatoAbove5Cr: input.aatoAbove5Cr,
    irpBaseUrl: input.irpBaseUrl?.trim() || undefined,
    irpClientId: input.irpClientId?.trim() || undefined,
    irpUsername: input.irpUsername?.trim() || undefined,
    irpGstin: input.irpGstin?.trim().toUpperCase() || le.taxId || undefined,
    irpPublicKeyPem: input.irpPublicKeyPem?.trim() || undefined,
    irpClientSecretEnc: input.irpClientSecret ? sealSecret(input.irpClientSecret) : undefined,
    irpPasswordEnc: input.irpPassword ? sealSecret(input.irpPassword) : undefined,
    status: 'KEYS_READY',
  }
  return prisma.eInvoiceConfig.upsert({
    where: { legalEntityId: le.id },
    update: data,
    create: { ...data, organizationId, legalEntityId: le.id },
    select: { id: true, status: true, enabled: true },
  })
}

export interface ZatcaOnboardInput {
  legalEntityId: string
  environment: ZatcaEnvironment
  otp: string
  unitName: string // EGS unit / device name
  branchName: string
  registeredAddress: string // short national address, e.g. building/street/postal
  businessCategory: string // e.g. "Pharmacy"
}

function sampleDocs(le: { legalName: string; taxId: string; businessRegNo: string | null }): ZatcaInvoiceInput[] {
  const seller = {
    name: le.legalName,
    vatNumber: le.taxId,
    crNumber: le.businessRegNo,
    street: 'Sample Street',
    buildingNumber: '1234',
    district: 'Sample District',
    city: 'Riyadh',
    postalCode: '12345',
  }
  const buyer = {
    name: 'Compliance Test Buyer',
    vatNumber: '399999999800003',
    street: 'Buyer Street',
    buildingNumber: '5678',
    district: 'Buyer District',
    city: 'Jeddah',
    postalCode: '23456',
  }
  const lines = [
    { name: 'Paracetamol 500mg', quantity: 2, netAmount: 10, vatPercent: 0, vatAmount: 0 },
    { name: 'Hand cream', quantity: 1, netAmount: 20, vatPercent: 15, vatAmount: 3 },
  ]
  const now = new Date()
  const docs: ZatcaInvoiceInput[] = []
  let icv = 0
  for (const kind of ['STANDARD', 'SIMPLIFIED'] as const) {
    for (const docType of ['INVOICE', 'CREDIT_NOTE', 'DEBIT_NOTE'] as const) {
      icv++
      docs.push({
        kind,
        docType,
        invoiceNumber: `CMP-${icv}`,
        uuid: randomUUID(),
        issuedAt: now,
        currency: 'SAR',
        icv,
        previousHash: FIRST_PREVIOUS_HASH,
        seller,
        buyer: kind === 'STANDARD' ? buyer : null,
        lines,
        billingReference: docType === 'INVOICE' ? null : { invoiceNumber: 'CMP-1', reason: 'Compliance check' },
      })
    }
  }
  return docs
}

export async function onboardZatcaUnit(organizationId: string, input: ZatcaOnboardInput) {
  const le = await entityOf(organizationId, input.legalEntityId)
  if (le.countryCode !== 'SA') throw new EInvoiceSetupError('ZATCA onboarding applies to Saudi legal entities only')
  if (!le.taxId || !/^3[0-9]{13}3$/.test(le.taxId)) throw new EInvoiceSetupError('Legal entity needs a valid 15-digit VAT number')
  if (!ENVS.includes(input.environment)) throw new EInvoiceSetupError('Unknown environment')
  if (!/^[0-9]{6}$/.test(input.otp.trim())) throw new EInvoiceSetupError('OTP must be 6 digits (from the Fatoora portal)')
  if (input.environment === 'PRODUCTION' && usingFallbackKey()) {
    throw new EInvoiceSetupError('Set EINVOICE_SECRET_KEY on the server before onboarding a production unit')
  }

  const egsSerial = `1-Metapharsic|2-PharmacyPOS|3-${randomUUID()}`
  const { privateKeyPem } = generateEcKey()
  const csrPem = buildCsr(
    {
      environment: input.environment,
      commonName: input.unitName.trim() || 'Pharmacy POS',
      organizationName: le.legalName,
      organizationUnit: input.branchName.trim() || le.legalName,
      vatNumber: le.taxId,
      egsSerial,
      invoiceTypes: '1100',
      registeredAddress: input.registeredAddress.trim() || 'Saudi Arabia',
      businessCategory: input.businessCategory.trim() || 'Pharmacy',
    },
    privateKeyPem
  )
  const base = {
    provider: 'ZATCA',
    environment: input.environment,
    egsSerial,
    invoiceTypes: '1100',
    privateKeyEnc: sealSecret(privateKeyPem),
    csrPem,
    status: 'KEYS_READY',
    enabled: false,
    lastError: null as string | null,
  }
  await prisma.eInvoiceConfig.upsert({
    where: { legalEntityId: le.id },
    update: base,
    create: { ...base, organizationId, legalEntityId: le.id },
  })

  const fail = async (msg: string) => {
    await prisma.eInvoiceConfig.update({ where: { legalEntityId: le.id }, data: { status: 'ERROR', lastError: msg.slice(0, 1000) } })
    throw new EInvoiceSetupError(msg)
  }

  let compliance
  try {
    compliance = await requestComplianceCsid(input.environment, csrPem, input.otp.trim())
  } catch (err) {
    return fail((err as Error).message)
  }
  await prisma.eInvoiceConfig.update({
    where: { legalEntityId: le.id },
    data: {
      status: 'COMPLIANCE_CSID',
      complianceRequestId: String(compliance.requestID),
      complianceToken: compliance.binarySecurityToken,
      complianceSecretEnc: sealSecret(compliance.secret),
    },
  })

  const results: Array<{ doc: string; status: string; errors?: unknown }> = []
  for (const doc of sampleDocs({ legalName: le.legalName, taxId: le.taxId, businessRegNo: le.businessRegNo })) {
    const signed = signInvoice(doc, privateKeyPem, compliance.binarySecurityToken)
    const r = await complianceCheck(input.environment, compliance.binarySecurityToken, compliance.secret, signed.invoiceHash, doc.uuid, signed.xml)
    const st = r.validationResults?.status ?? String(r.status)
    results.push({ doc: `${doc.kind} ${doc.docType}`, status: st, errors: r.validationResults?.errorMessages })
  }
  const bad = results.filter((r) => r.status !== 'PASS' && r.status !== 'WARNING')
  if (bad.length) return fail(`Compliance checks failed: ${JSON.stringify(bad).slice(0, 900)}`)
  await prisma.eInvoiceConfig.update({ where: { legalEntityId: le.id }, data: { status: 'COMPLIANCE_PASSED' } })

  let production
  try {
    production = await requestProductionCsid(input.environment, String(compliance.requestID), compliance.binarySecurityToken, compliance.secret)
  } catch (err) {
    return fail((err as Error).message)
  }
  await prisma.eInvoiceConfig.update({
    where: { legalEntityId: le.id },
    data: {
      status: 'ONBOARDED',
      enabled: true,
      productionToken: production.binarySecurityToken,
      productionSecretEnc: sealSecret(production.secret),
      icv: 0,
      lastInvoiceHash: null,
      lastError: null,
    },
  })
  return { status: 'ONBOARDED', egsSerial, checks: results }
}

/** Turn e-invoicing for a unit on/off (e.g. pause if the authority is down for long). */
export async function setEInvoiceEnabled(organizationId: string, legalEntityId: string, enabled: boolean) {
  const le = await entityOf(organizationId, legalEntityId)
  const c = await prisma.eInvoiceConfig.findUnique({ where: { legalEntityId: le.id } })
  if (!c) throw new EInvoiceSetupError('Set up e-invoicing first')
  if (enabled && c.provider === 'ZATCA' && c.status !== 'ONBOARDED') throw new EInvoiceSetupError('Finish ZATCA onboarding first')
  if (enabled && c.provider === 'IRP' && !(c.irpClientSecretEnc && c.irpPasswordEnc && c.irpPublicKeyPem && c.irpBaseUrl)) {
    throw new EInvoiceSetupError('Enter all IRP API credentials first')
  }
  return prisma.eInvoiceConfig.update({ where: { id: c.id }, data: { enabled }, select: { enabled: true } })
}

/** Recent e-invoice documents for the tenant (status screen). */
export async function listEInvoiceDocuments(organizationId: string, status?: string, take = 50) {
  const docs = await prisma.eInvoiceDocument.findMany({
    where: { organizationId, ...(status ? { status } : {}) },
    orderBy: { createdAt: 'desc' },
    take: Math.min(Math.max(take, 1), 200),
    select: {
      id: true,
      docType: true,
      sourceId: true,
      saleId: true,
      countryCode: true,
      provider: true,
      invoiceKind: true,
      status: true,
      icv: true,
      irn: true,
      attempts: true,
      lastError: true,
      submittedAt: true,
      createdAt: true,
    },
  })
  const sales = await prisma.sale.findMany({
    where: { id: { in: [...new Set(docs.map((d) => d.saleId))] } },
    select: { id: true, invoiceNumber: true },
  })
  const no = new Map(sales.map((x) => [x.id, x.invoiceNumber]))
  return docs.map((d) => ({ ...d, invoiceNumber: no.get(d.saleId) ?? null }))
}

/**
 * Retry one document: re-prepare when it was not configured at sale time (unit onboarded since),
 * then submit. Signed documents are never re-signed (ICV chain stays intact).
 */
export async function retryEInvoice(organizationId: string, docId: string) {
  const doc = await prisma.eInvoiceDocument.findFirst({ where: { id: docId, organizationId } })
  if (!doc) throw new EInvoiceSetupError('E-invoice document not found')
  let current = doc
  if (doc.status === 'NOT_CONFIGURED') {
    current =
      doc.docType === 'INVOICE'
        ? await prepareSaleEInvoice(doc.sourceId)
        : ((await prepareReturnEInvoice(doc.sourceId)) ?? doc)
  }
  if (['PENDING', 'FAILED'].includes(current.status)) current = await submitEInvoice(current.id)
  return { id: current.id, status: current.status, lastError: current.lastError }
}

export { openSecret }
