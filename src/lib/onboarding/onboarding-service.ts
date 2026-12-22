/**
 * Phase 3 — chemist onboarding cases (workbook §4.2).
 *
 * Flow: DRAFT → SUBMITTED → UNDER_REVIEW → APPROVED → PROVISIONING → ACTIVE
 * (ACTION_REQUIRED loops back to SUBMITTED; SUSPENDED / CLOSED at any later point).
 * PROVISION creates the tenant (org, main branch, admin, legal entity,
 * Pharmacy subscription on TRIAL). ACTIVATE needs owner acceptance and flips the
 * subscription to ACTIVE.
 */
import { randomBytes } from 'crypto'

import type { OnboardingCase, OnboardingDocument, Prisma } from '@prisma/client'

import prisma from '@/lib/db/prisma'
import {
  getCountryRequirements,
  isOnboardingCountry,
  requiredDocumentTypes,
  validateDocuments,
  validateFields,
  type CaseFieldKey,
  type CaseFieldValues,
} from '@/lib/onboarding/country-requirements'
import { saveDocumentFile } from '@/lib/onboarding/document-storage'
import {
  actionNeedsNote,
  allowedActions,
  EDITABLE_STATUSES,
  nextStatus,
  UPLOAD_STATUSES,
  type OnboardingAction,
  type OnboardingStatus,
} from '@/lib/onboarding/workflow'
import { onboardChemistShop } from '@/lib/organization/org-service'
import { applyServiceChoices, parseServiceChoices, ServiceAdminError } from '@/lib/services/service-admin'

export class OnboardingError extends Error {
  constructor(
    message: string,
    public readonly code: 'NOT_FOUND' | 'VALIDATION' | 'CONFLICT' | 'BLOCKED',
    public readonly details: string[] = []
  ) {
    super(message)
  }
}

const FIELD_KEYS: CaseFieldKey[] = [
  'shopName',
  'storeCode',
  'legalName',
  'ownerName',
  'contactEmail',
  'contactPhone',
  'adminName',
  'adminEmail',
  'adminPhone',
  'taxId',
  'businessRegNo',
  'licenceNo',
  'stateCode',
  'registeredAddress',
  'operatingAddress',
  'city',
  'state',
  'postalCode',
]

export type CaseInput = Partial<Record<CaseFieldKey, string | null>> & {
  countryCode?: string
  orgType?: string
  planCode?: string
  isPilot?: boolean
  details?: Record<string, unknown> | null
  /** Services picked for this shop; the ones left out follow the country default. */
  services?: unknown
}

const PLAN_CODES = ['BASIC', 'PRO', 'ENTERPRISE']
const ORG_TYPES = ['SINGLE_STORE', 'CHAIN', 'HOSPITAL_PHARMACY']

function serviceChoices(input: unknown, countryCode: string): Prisma.InputJsonObject {
  try {
    return parseServiceChoices(input, countryCode)
  } catch (err) {
    if (err instanceof ServiceAdminError) throw new OnboardingError(err.message, 'VALIDATION')
    throw err
  }
}

/** Trim, normalise case of identifiers, drop blanks to null. */
function normaliseFields(input: CaseInput): Partial<Record<CaseFieldKey, string | null>> {
  const out: Partial<Record<CaseFieldKey, string | null>> = {}
  for (const k of FIELD_KEYS) {
    if (!(k in input)) continue
    const raw = input[k]
    let v = typeof raw === 'string' ? raw.trim() : null
    if (v === '') v = null
    if (v && (k === 'storeCode' || k === 'taxId' || k === 'businessRegNo')) v = v.toUpperCase()
    if (v && (k === 'contactEmail' || k === 'adminEmail')) v = v.toLowerCase()
    out[k] = v
  }
  return out
}

function fieldValues(c: Pick<OnboardingCase, CaseFieldKey>): CaseFieldValues {
  const v: CaseFieldValues = {}
  for (const k of FIELD_KEYS) v[k] = c[k]
  return v
}

async function logEvent(
  caseId: string,
  action: string,
  actorId: string | null,
  opts: { from?: string | null; to?: string | null; note?: string | null } = {}
) {
  await prisma.onboardingEvent.create({
    data: { caseId, action, actorId, fromStatus: opts.from ?? null, toStatus: opts.to ?? null, note: opts.note ?? null },
  })
  try {
    await prisma.auditLog.create({
      data: {
        action: `ONBOARDING_${action}`,
        entity: 'OnboardingCase',
        entityId: caseId,
        userId: actorId,
        newData: { from: opts.from ?? null, to: opts.to ?? null, note: opts.note ?? null },
      },
    })
  } catch {
    // audit is best-effort; the onboarding event above is the case history
  }
}

async function nextCaseNo(countryCode: string): Promise<string> {
  const prefix = `ONB-${countryCode}-`
  const last = await prisma.onboardingCase.findFirst({
    where: { caseNo: { startsWith: prefix } },
    orderBy: { caseNo: 'desc' },
    select: { caseNo: true },
  })
  const n = last ? Number(last.caseNo.slice(prefix.length)) || 0 : 0
  return `${prefix}${String(n + 1).padStart(6, '0')}`
}

// ── Queries ─────────────────────────────────────────────────────

export interface CaseListFilter {
  country?: string
  status?: string
  q?: string
}

export async function listCases(filter: CaseListFilter = {}) {
  const where: Prisma.OnboardingCaseWhereInput = {}
  if (filter.country) where.countryCode = filter.country.toUpperCase()
  if (filter.status) where.status = filter.status.toUpperCase()
  if (filter.q?.trim()) {
    const q = filter.q.trim()
    where.OR = [
      { caseNo: { contains: q, mode: 'insensitive' } },
      { shopName: { contains: q, mode: 'insensitive' } },
      { storeCode: { contains: q, mode: 'insensitive' } },
      { adminEmail: { contains: q, mode: 'insensitive' } },
    ]
  }
  const [cases, grouped] = await Promise.all([
    prisma.onboardingCase.findMany({
      where,
      orderBy: { updatedAt: 'desc' },
      take: 200,
      include: { documents: { select: { docType: true, status: true } } },
    }),
    prisma.onboardingCase.groupBy({ by: ['countryCode', 'status'], _count: { _all: true } }),
  ])
  return {
    cases: cases.map((c) => {
      const needed = requiredDocumentTypes(c.countryCode, fieldValues(c)).map((d) => d.type)
      const accepted = new Set(c.documents.filter((d) => d.status === 'ACCEPTED').map((d) => d.docType))
      const rest: Omit<typeof c, 'documents'> & { documents?: unknown } = { ...c }
      delete rest.documents
      return { ...rest, docsNeeded: needed.length, docsAccepted: needed.filter((t) => accepted.has(t)).length }
    }),
    counts: grouped.map((g) => ({ countryCode: g.countryCode, status: g.status, count: g._count._all })),
  }
}

export interface ReadinessCheck {
  key: string
  label: string
  ok: boolean
  required: boolean
  detail?: string
}

/** Go-live checklist (workbook §4.2 steps 17–21). Required items block ACTIVATE. */
export async function getReadiness(c: OnboardingCase): Promise<ReadinessCheck[]> {
  if (!c.organizationId) return []
  const orgId = c.organizationId
  const [entity, admin, sub, rules, products, suppliers, sales] = await Promise.all([
    prisma.legalEntity.findFirst({ where: { organizationId: orgId, countryCode: c.countryCode }, select: { id: true } }),
    prisma.user.findFirst({ where: { organizationId: orgId, email: c.adminEmail }, select: { id: true, isActive: true } }),
    prisma.tenantApplication.findFirst({
      where: { organizationId: orgId, application: { code: c.applicationCode } },
      select: { planId: true },
    }),
    prisma.taxRule.count({ where: { countryCode: c.countryCode } }),
    prisma.product.count({ where: { organizationId: orgId } }),
    prisma.supplier.count({ where: { organizationId: orgId } }),
    prisma.sale.count({ where: { branch: { organizationId: orgId } } }),
  ])
  return [
    { key: 'legalEntity', label: `Legal entity in ${c.countryCode}`, ok: Boolean(entity), required: true },
    { key: 'admin', label: 'Owner / admin login created', ok: Boolean(admin?.isActive), required: true },
    { key: 'plan', label: 'Subscription plan attached', ok: Boolean(sub?.planId), required: false },
    { key: 'taxRules', label: 'Tax rules exist for the country', ok: rules > 0, required: true },
    { key: 'products', label: 'Products imported', ok: products > 0, required: false, detail: `${products}` },
    { key: 'suppliers', label: 'Suppliers added', ok: suppliers > 0, required: false, detail: `${suppliers}` },
    { key: 'sampleSale', label: 'Sample sale done (UAT)', ok: sales > 0, required: false, detail: `${sales}` },
    {
      key: 'ownerAcceptance',
      label: 'Owner acceptance recorded',
      ok: Boolean(c.ownerAcceptedAt),
      required: true,
      detail: c.ownerAcceptedBy ?? undefined,
    },
  ]
}

export async function getCase(id: string) {
  const c = await prisma.onboardingCase.findUnique({
    where: { id },
    include: {
      documents: { orderBy: { createdAt: 'asc' } },
      events: { orderBy: { createdAt: 'asc' } },
      country: { select: { name: true, isLaunched: true, complianceSignedOffAt: true, currency: true } },
      organization: { select: { id: true, code: true, name: true, status: true, onboardingStatus: true } },
    },
  })
  if (!c) throw new OnboardingError('Onboarding case not found', 'NOT_FOUND')
  const values = fieldValues(c)
  const docs = c.documents.map((d) => ({ docType: d.docType, status: d.status, expiresAt: d.expiresAt }))
  return {
    case: c,
    requirements: getCountryRequirements(c.countryCode),
    neededDocuments: requiredDocumentTypes(c.countryCode, values).map((d) => d.type),
    submitErrors: [...validateFields(c.countryCode, values), ...validateDocuments(c.countryCode, values, docs, 'submit')],
    approveErrors: [...validateFields(c.countryCode, values), ...validateDocuments(c.countryCode, values, docs, 'approve')],
    allowedActions: allowedActions(c.status),
    readiness: await getReadiness(c),
  }
}

// ── Commands ────────────────────────────────────────────────────

export async function createCase(input: CaseInput, actorId: string | null) {
  const countryCode = (input.countryCode || '').toUpperCase()
  if (!isOnboardingCountry(countryCode)) throw new OnboardingError('Choose a country: IN, OM, BH or SA', 'VALIDATION')
  const f = normaliseFields(input)
  const missing = (['shopName', 'storeCode', 'legalName', 'contactEmail', 'adminName', 'adminEmail'] as CaseFieldKey[]).filter(
    (k) => !f[k]
  )
  if (missing.length) {
    throw new OnboardingError('Missing basic details', 'VALIDATION', missing.map((k) => `${k} is required`))
  }
  const planCode = (input.planCode || 'BASIC').toUpperCase()
  if (!PLAN_CODES.includes(planCode)) throw new OnboardingError(`Unknown plan ${planCode}`, 'VALIDATION')
  const orgType = (input.orgType || 'SINGLE_STORE').toUpperCase()
  if (!ORG_TYPES.includes(orgType)) throw new OnboardingError(`Unknown organisation type ${orgType}`, 'VALIDATION')

  const services = input.services ? serviceChoices(input.services, countryCode) : undefined

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const created = await prisma.onboardingCase.create({
        data: {
          caseNo: await nextCaseNo(countryCode),
          countryCode,
          orgType,
          planCode,
          isPilot: Boolean(input.isPilot),
          services,
          details: (input.details ?? undefined) as Prisma.InputJsonValue | undefined,
          createdById: actorId,
          shopName: f.shopName!,
          storeCode: f.storeCode!,
          legalName: f.legalName!,
          contactEmail: f.contactEmail!,
          adminName: f.adminName!,
          adminEmail: f.adminEmail!,
          ownerName: f.ownerName ?? null,
          contactPhone: f.contactPhone ?? null,
          adminPhone: f.adminPhone ?? null,
          taxId: f.taxId ?? null,
          businessRegNo: f.businessRegNo ?? null,
          licenceNo: f.licenceNo ?? null,
          stateCode: f.stateCode ?? null,
          registeredAddress: f.registeredAddress ?? null,
          operatingAddress: f.operatingAddress ?? null,
          city: f.city ?? null,
          state: f.state ?? null,
          postalCode: f.postalCode ?? null,
        },
      })
      await logEvent(created.id, 'CREATE', actorId, { to: created.status })
      return created
    } catch (err) {
      const code = (err as { code?: string }).code
      if (code !== 'P2002' || attempt === 2) throw err
    }
  }
  throw new OnboardingError('Could not number the case, try again', 'CONFLICT')
}

async function loadCase(id: string) {
  const c = await prisma.onboardingCase.findUnique({ where: { id } })
  if (!c) throw new OnboardingError('Onboarding case not found', 'NOT_FOUND')
  return c
}

export async function updateCase(id: string, patch: CaseInput, actorId: string | null) {
  const c = await loadCase(id)
  const onlyPilotFlag = Object.keys(patch).every((k) => k === 'isPilot')
  // An approved case can still be marked as a pilot (country not launched yet); nothing else changes after approval.
  const pilotOnApproved = onlyPilotFlag && c.status === 'APPROVED'
  if (!EDITABLE_STATUSES.includes(c.status as OnboardingStatus) && !pilotOnApproved) {
    throw new OnboardingError(`Case cannot be edited while ${c.status}`, 'BLOCKED')
  }
  const fields = normaliseFields(patch)
  const data: Prisma.OnboardingCaseUpdateInput = {}
  for (const [k, v] of Object.entries(fields)) (data as Record<string, unknown>)[k] = v
  for (const k of ['shopName', 'storeCode', 'legalName', 'contactEmail', 'adminName', 'adminEmail'] as const) {
    if (k in fields && !fields[k]) throw new OnboardingError(`${k} cannot be blank`, 'VALIDATION')
  }
  if (patch.planCode !== undefined) {
    const p = String(patch.planCode).toUpperCase()
    if (!PLAN_CODES.includes(p)) throw new OnboardingError(`Unknown plan ${p}`, 'VALIDATION')
    data.planCode = p
  }
  if (patch.orgType !== undefined) {
    const t = String(patch.orgType).toUpperCase()
    if (!ORG_TYPES.includes(t)) throw new OnboardingError(`Unknown organisation type ${t}`, 'VALIDATION')
    data.orgType = t
  }
  if (patch.isPilot !== undefined) data.isPilot = Boolean(patch.isPilot)
  if (patch.services) data.services = serviceChoices(patch.services, c.countryCode)
  if (patch.details !== undefined) data.details = (patch.details ?? undefined) as Prisma.InputJsonValue | undefined
  const updated = await prisma.onboardingCase.update({ where: { id }, data })
  await logEvent(id, 'UPDATE', actorId, { note: Object.keys(data).join(', ') })
  return updated
}

export interface DocumentUpload {
  docType: string
  fileName: string
  mimeType: string
  bytes: Buffer
  documentNo?: string | null
  expiresAt?: string | null
}

function parseDate(v?: string | null): Date | null {
  if (!v) return null
  const d = new Date(v)
  if (Number.isNaN(d.getTime())) throw new OnboardingError(`Invalid date ${v}`, 'VALIDATION')
  return d
}

export async function addDocument(id: string, upload: DocumentUpload, actorId: string | null): Promise<OnboardingDocument> {
  const c = await loadCase(id)
  if (!UPLOAD_STATUSES.includes(c.status as OnboardingStatus)) {
    throw new OnboardingError(`Documents cannot be added while ${c.status}`, 'BLOCKED')
  }
  const req = getCountryRequirements(c.countryCode).documents.find((d) => d.type === upload.docType)
  if (!req) throw new OnboardingError(`Document type ${upload.docType} is not used in ${c.countryCode}`, 'VALIDATION')
  let stored
  try {
    stored = await saveDocumentFile(c.id, upload.fileName, upload.mimeType, upload.bytes)
  } catch (err) {
    throw new OnboardingError(err instanceof Error ? err.message : 'Upload failed', 'VALIDATION')
  }
  const doc = await prisma.onboardingDocument.create({
    data: {
      caseId: c.id,
      docType: upload.docType,
      ...stored,
      documentNo: upload.documentNo?.trim() || null,
      expiresAt: parseDate(upload.expiresAt),
      uploadedById: actorId,
    },
  })
  await logEvent(c.id, 'DOC_UPLOAD', actorId, { note: `${req.label} (${stored.fileName})` })
  return doc
}

export async function reviewDocument(
  id: string,
  docId: string,
  review: { status: 'ACCEPTED' | 'REJECTED'; note?: string | null; expiresAt?: string | null; documentNo?: string | null },
  actorId: string | null
) {
  const c = await loadCase(id)
  if (!UPLOAD_STATUSES.includes(c.status as OnboardingStatus)) {
    throw new OnboardingError(`Documents cannot be reviewed while ${c.status}`, 'BLOCKED')
  }
  if (review.status !== 'ACCEPTED' && review.status !== 'REJECTED') {
    throw new OnboardingError('Status must be ACCEPTED or REJECTED', 'VALIDATION')
  }
  if (review.status === 'REJECTED' && !review.note?.trim()) {
    throw new OnboardingError('Give a reason when rejecting a document', 'VALIDATION')
  }
  const doc = await prisma.onboardingDocument.findFirst({ where: { id: docId, caseId: id } })
  if (!doc) throw new OnboardingError('Document not found', 'NOT_FOUND')
  const updated = await prisma.onboardingDocument.update({
    where: { id: doc.id },
    data: {
      status: review.status,
      reviewNote: review.note?.trim() || null,
      expiresAt: review.expiresAt !== undefined ? parseDate(review.expiresAt) : undefined,
      documentNo: review.documentNo !== undefined ? review.documentNo?.trim() || null : undefined,
      reviewedById: actorId,
      reviewedAt: new Date(),
    },
  })
  await logEvent(id, 'DOC_REVIEW', actorId, { note: `${doc.docType}: ${review.status}${review.note ? ` — ${review.note}` : ''}` })
  return updated
}

export async function recordOwnerAcceptance(id: string, acceptedBy: string, actorId: string | null) {
  const c = await loadCase(id)
  if (c.status !== 'PROVISIONING') throw new OnboardingError('Owner acceptance is recorded after the tenant is created', 'BLOCKED')
  if (!acceptedBy.trim()) throw new OnboardingError('Name of the person who accepted is required', 'VALIDATION')
  const updated = await prisma.onboardingCase.update({
    where: { id },
    data: { ownerAcceptedAt: new Date(), ownerAcceptedBy: acceptedBy.trim() },
  })
  await logEvent(id, 'OWNER_ACCEPT', actorId, { note: acceptedBy.trim() })
  return updated
}

/** Store code, admin login and tax number must be free before submit and before provisioning. */
async function uniquenessErrors(c: OnboardingCase): Promise<string[]> {
  const errors: string[] = []
  const [org, user, otherCase, taxClash] = await Promise.all([
    prisma.organization.findFirst({
      where: { OR: [{ code: c.storeCode }, { slug: c.storeCode.toLowerCase() }] },
      select: { id: true },
    }),
    prisma.user.findUnique({ where: { email: c.adminEmail }, select: { id: true } }),
    prisma.onboardingCase.findFirst({
      where: {
        id: { not: c.id },
        status: { notIn: ['CLOSED'] },
        OR: [{ storeCode: c.storeCode }, { adminEmail: c.adminEmail }],
      },
      select: { caseNo: true },
    }),
    c.taxId
      ? prisma.legalEntity.findFirst({ where: { countryCode: c.countryCode, taxId: c.taxId }, select: { id: true } })
      : Promise.resolve(null),
  ])
  if (org && org.id !== c.organizationId) errors.push(`Store code ${c.storeCode} is already in use`)
  if (user && !c.organizationId) errors.push(`Login email ${c.adminEmail} is already in use`)
  if (otherCase) errors.push(`Store code or admin email is already used by case ${otherCase.caseNo}`)
  if (taxClash) errors.push(`Tax number ${c.taxId} is already registered in ${c.countryCode}`)
  return errors
}

const ORG_PLAN_FOR: Record<string, string> = { BASIC: 'STARTER', PRO: 'GROWTH', ENTERPRISE: 'ENTERPRISE' }

function tempPassword(): string {
  return `Onb-${randomBytes(6).toString('base64url')}#9a`
}

export interface ActionResult {
  case: OnboardingCase
  credentials?: { userId?: string; storeCode: string; email: string; initialPassword: string; loginUrl: string }
  warnings?: string[]
}

export async function performAction(
  id: string,
  action: OnboardingAction,
  actorId: string | null,
  note?: string | null
): Promise<ActionResult> {
  const c = await loadCase(id)
  const to = nextStatus(c.status, action)
  if (!to) throw new OnboardingError(`Cannot ${action} a case that is ${c.status}`, 'BLOCKED')
  if (actionNeedsNote(action) && !note?.trim()) throw new OnboardingError('Give a reason for this step', 'VALIDATION')

  const values = fieldValues(c)
  const docs = await prisma.onboardingDocument.findMany({ where: { caseId: id } })
  const data: Prisma.OnboardingCaseUncheckedUpdateManyInput = { status: to }
  const now = new Date()
  let credentials: ActionResult['credentials']
  let warnings: string[] | undefined

  switch (action) {
    case 'SUBMIT': {
      const errors = [
        ...validateFields(c.countryCode, values),
        ...validateDocuments(c.countryCode, values, docs, 'submit', now),
        ...(await uniquenessErrors(c)),
      ]
      if (errors.length) throw new OnboardingError('Case is not ready to submit', 'VALIDATION', errors)
      data.submittedAt = now
      break
    }
    case 'START_REVIEW':
      data.reviewedAt = now
      data.reviewedById = actorId
      break
    case 'REQUEST_CHANGES':
      data.reviewerNote = note!.trim()
      break
    case 'APPROVE': {
      const errors = [
        ...validateFields(c.countryCode, values),
        ...validateDocuments(c.countryCode, values, docs, 'approve', now),
      ]
      if (errors.length) throw new OnboardingError('Case cannot be approved yet', 'VALIDATION', errors)
      data.approvedAt = now
      data.approvedById = actorId
      break
    }
    case 'PROVISION': {
      const country = await prisma.country.findUnique({ where: { code: c.countryCode } })
      if (!country) throw new OnboardingError(`Country ${c.countryCode} is not set up; run npm run db:sync-saas`, 'BLOCKED')
      if (!country.isLaunched && !c.isPilot) {
        throw new OnboardingError(
          `${country.name} is not launched yet. Mark the case as a pilot, or launch the country after local sign-off (D22).`,
          'BLOCKED'
        )
      }
      const errors = await uniquenessErrors(c)
      if (errors.length) throw new OnboardingError('Cannot create tenant', 'CONFLICT', errors)
      // Claim the case first so two clicks cannot create two tenants.
      const claimed = await prisma.onboardingCase.updateMany({ where: { id, status: 'APPROVED' }, data: { status: 'PROVISIONING' } })
      if (claimed.count !== 1) throw new OnboardingError('Case changed, reload and try again', 'CONFLICT')
      const password = tempPassword()
      try {
        const result = await onboardChemistShop({
          name: c.shopName,
          code: c.storeCode,
          legalName: c.legalName,
          gstin: c.taxId ?? undefined,
          dlNumber: c.licenceNo ?? undefined,
          businessRegNo: c.businessRegNo ?? undefined,
          stateCode: c.stateCode ?? undefined,
          phone: c.contactPhone ?? undefined,
          adminPhone: c.adminPhone ?? undefined,
          email: c.contactEmail,
          address: c.operatingAddress || c.registeredAddress || undefined,
          city: c.city ?? undefined,
          state: c.state ?? undefined,
          pincode: c.postalCode ?? undefined,
          zone: country.name,
          territoryCode: c.countryCode as 'IN' | 'OM' | 'BH' | 'SA',
          subscriptionPlan: ORG_PLAN_FOR[c.planCode] ?? 'STARTER',
          saasPlanCode: c.planCode,
          onboardingStatus: 'PROVISIONING',
          tenantAppStatus: 'TRIAL',
          adminName: c.adminName,
          adminEmail: c.adminEmail,
          adminPassword: password,
          mustChangePassword: true,
        })
        if (c.countryCode === 'IN' && c.businessRegNo) {
          await prisma.organization.update({ where: { id: result.organization.id }, data: { pan: c.businessRegNo } })
        }
        data.organizationId = result.organization.id
        data.provisionedAt = now
        credentials = {
          userId: result.credentials.userId,
          storeCode: result.credentials.storeCode,
          email: result.credentials.email,
          initialPassword: password,
          loginUrl: '/login',
        }
        warnings = result.saas.warnings
        try {
          await applyServiceChoices(result.organization.id, c.services, actorId)
        } catch (err) {
          // The shop exists now; undoing the case would leave it without one
          console.error('[onboarding] could not save services', err)
          warnings = [...(warnings ?? []), 'Services were not saved. Set them in the Services tab.']
        }
      } catch (err) {
        await prisma.onboardingCase.updateMany({ where: { id, status: 'PROVISIONING' }, data: { status: 'APPROVED' } })
        await logEvent(id, 'PROVISION_FAILED', actorId, { from: 'APPROVED', to: 'APPROVED', note: (err as Error).message })
        throw new OnboardingError(`Tenant creation failed: ${(err as Error).message}`, 'CONFLICT')
      }
      // status already PROVISIONING; write the rest below with from = PROVISIONING
      const updated = await prisma.onboardingCase.update({ where: { id }, data })
      await logEvent(id, action, actorId, { from: c.status, to, note: note ?? null })
      return { case: updated, credentials, warnings }
    }
    case 'ACTIVATE': {
      const blockers = (await getReadiness(c)).filter((r) => r.required && !r.ok).map((r) => r.label)
      if (blockers.length) throw new OnboardingError('Not ready to go live', 'VALIDATION', blockers)
      data.activatedAt = now
      await setTenantState(c.organizationId, { orgStatus: 'ACTIVE', onboardingStatus: 'ACTIVE', appStatus: 'ACTIVE' })
      break
    }
    case 'SUSPEND':
      await setTenantState(c.organizationId, { orgStatus: 'SUSPENDED', onboardingStatus: 'SUSPENDED', appStatus: 'SUSPENDED' })
      data.reviewerNote = note!.trim()
      break
    case 'REACTIVATE':
      await setTenantState(c.organizationId, { orgStatus: 'ACTIVE', onboardingStatus: 'ACTIVE', appStatus: 'ACTIVE' })
      break
    case 'CLOSE':
      data.closedAt = now
      data.reviewerNote = note!.trim()
      // Data is kept (retention rules apply); access is stopped.
      await setTenantState(c.organizationId, { orgStatus: 'SUSPENDED', onboardingStatus: 'CLOSED', appStatus: 'CLOSED' })
      break
  }

  const res = await prisma.onboardingCase.updateMany({ where: { id, status: c.status }, data })
  if (res.count !== 1) throw new OnboardingError('Case changed, reload and try again', 'CONFLICT')
  await logEvent(id, action, actorId, { from: c.status, to, note: note ?? null })
  return { case: await loadCase(id) }
}

async function setTenantState(
  organizationId: string | null,
  s: { orgStatus: string; onboardingStatus: string; appStatus: string }
) {
  if (!organizationId) return
  await prisma.organization.update({
    where: { id: organizationId },
    data: { status: s.orgStatus, onboardingStatus: s.onboardingStatus },
  })
  await prisma.tenantApplication.updateMany({
    where: { organizationId, application: { code: 'PHARMACY' } },
    data: { status: s.appStatus },
  })
}

