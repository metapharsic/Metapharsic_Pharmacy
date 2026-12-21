/**
 * @jest-environment node
 */
/**
 * Phase 3 exit gate — onboard one test chemist per country (IN, OM, BH, SA) end-to-end on real PostgreSQL:
 * application → documents → submit → review → approve → create tenant → owner acceptance → go live.
 * Runs only when TEST_DATABASE_URL is set (see tenant-rls.integration.test.ts).
 */
import { mkdtempSync, rmSync } from 'fs'
import os from 'os'
import path from 'path'

import prisma from '@/lib/db/prisma'
import { getCountryRequirements, requiredDocumentTypes } from '@/lib/onboarding/country-requirements'
import {
  addDocument,
  createCase,
  getCase,
  OnboardingError,
  performAction,
  recordOwnerAcceptance,
  reviewDocument,
  updateCase,
  type CaseInput,
} from '@/lib/onboarding/onboarding-service'

import { seedSaasControlPlane } from '../../../prisma/seeds/organization'
import { seedTaxRules } from '../../../prisma/seeds/tax-rules'

const RUN = Boolean(process.env.TEST_DATABASE_URL)
const d = RUN ? describe : describe.skip

const PREFIX = 'P3T'
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n')
const FUTURE = '2030-12-31'
let storageDir = ''

const BASE = (cc: string): CaseInput => ({
  countryCode: cc,
  shopName: `${PREFIX} Pharmacy ${cc}`,
  storeCode: `${PREFIX}${cc}1`,
  legalName: `${PREFIX} Pharmacy ${cc} LLC`,
  ownerName: 'Test Owner',
  contactEmail: `p3t.${cc.toLowerCase()}@example.invalid`,
  contactPhone: '+100000000',
  adminName: 'Test Admin',
  adminEmail: `p3t.admin.${cc.toLowerCase()}@example.invalid`,
  registeredAddress: '1 Test Street',
  city: 'Test City',
  planCode: 'PRO',
})

const COUNTRY_FIELDS: Record<string, CaseInput> = {
  IN: { state: 'Telangana', postalCode: '500001', stateCode: '36', taxId: '36ABCDE1234F1Z5', businessRegNo: 'abcde1234f', licenceNo: 'TS/HYD/20-21/1234' },
  OM: { state: 'Muscat', businessRegNo: '1234567', taxId: 'OM1100012345', licenceNo: 'MOH-PH-001' },
  BH: { state: 'Capital', businessRegNo: '12345-1', taxId: '200000000000003', licenceNo: 'NHRA-PH-001' },
  SA: { state: 'Riyadh', postalCode: '12211', businessRegNo: '1010123456', taxId: '300000000000003', licenceNo: 'MOH-SA-001' },
}

async function cleanup() {
  await prisma.onboardingCase.deleteMany({ where: { storeCode: { startsWith: PREFIX } } })
  const orgs = await prisma.organization.findMany({ where: { code: { startsWith: PREFIX } }, select: { id: true } })
  const ids = orgs.map((o) => o.id)
  if (!ids.length) return
  const users = await prisma.user.findMany({ where: { organizationId: { in: ids } }, select: { id: true } })
  const userIds = users.map((u) => u.id)
  await prisma.auditLog.deleteMany({ where: { userId: { in: userIds } } })
  await prisma.userRole.deleteMany({ where: { userId: { in: userIds } } })
  await prisma.user.deleteMany({ where: { id: { in: userIds } } })
  // The provisioner seeds racks, settings, etc. Delete every row keyed by these orgs or their branches,
  // retrying in passes so foreign-key order does not matter.
  const branches = await prisma.branch.findMany({ where: { organizationId: { in: ids } }, select: { id: true } })
  const branchIds = branches.map((b) => b.id)
  const cols = await prisma.$queryRaw<{ table_name: string; column_name: string }[]>`
    SELECT table_name, column_name FROM information_schema.columns
     WHERE table_schema = 'public' AND column_name IN ('organizationId', 'branchId', 'organization_id', 'branch_id')
       AND table_name NOT IN ('organizations', 'branches')`
  for (let pass = 0; pass < 6; pass++) {
    let failed = 0
    for (const c of cols) {
      const list = c.column_name.startsWith('branch') ? branchIds : ids
      if (!list.length) continue
      try {
        await prisma.$executeRawUnsafe(`DELETE FROM "${c.table_name}" WHERE "${c.column_name}" = ANY($1::text[])`, list)
      } catch {
        failed++
      }
    }
    if (!failed) break
  }
  await prisma.branch.deleteMany({ where: { organizationId: { in: ids } } })
  await prisma.organization.deleteMany({ where: { id: { in: ids } } })
}

async function expectError(p: Promise<unknown>, code: string, match?: RegExp) {
  try {
    await p
  } catch (err) {
    expect(err).toBeInstanceOf(OnboardingError)
    expect((err as OnboardingError).code).toBe(code)
    if (match) expect(`${(err as Error).message} ${(err as OnboardingError).details.join(' | ')}`).toMatch(match)
    return
  }
  throw new Error('expected an error')
}

d('chemist onboarding (Phase 3)', () => {
  beforeAll(async () => {
    storageDir = mkdtempSync(path.join(os.tmpdir(), 'onb-'))
    process.env.ONBOARDING_STORAGE_DIR = storageDir
    await seedSaasControlPlane(prisma)
    await seedTaxRules(prisma)
    await cleanup()
  }, 60000)

  afterAll(async () => {
    await cleanup()
    rmSync(storageDir, { recursive: true, force: true })
    await prisma.$disconnect()
  })

  it.each(['IN', 'OM', 'BH', 'SA'])('onboards a test chemist in %s end-to-end', async (cc) => {
    const country = await prisma.country.findUniqueOrThrow({ where: { code: cc } })
    const c = await createCase({ ...BASE(cc), ...COUNTRY_FIELDS[cc] }, null)
    expect(c.caseNo).toMatch(new RegExp(`^ONB-${cc}-\\d{6}$`))
    expect(c.status).toBe('DRAFT')

    // submit is refused until the documents are in
    await expectError(performAction(c.id, 'SUBMIT', null), 'VALIDATION', /Upload:/)

    const needed = requiredDocumentTypes(cc, { ...BASE(cc), ...COUNTRY_FIELDS[cc] } as Record<string, string>)
    expect(needed.some((n) => n.type.endsWith('_CERTIFICATE') && n.requiredWhen === 'taxId')).toBe(true)
    for (const n of needed) {
      await addDocument(
        c.id,
        { docType: n.type, fileName: `${n.type}.pdf`, mimeType: 'application/pdf', bytes: PDF, expiresAt: n.hasExpiry ? FUTURE : null },
        null
      )
    }
    await performAction(c.id, 'SUBMIT', null)
    await performAction(c.id, 'START_REVIEW', null)

    // approval needs every document accepted
    await expectError(performAction(c.id, 'APPROVE', null), 'VALIDATION', /Not yet accepted/)
    const detail = await getCase(c.id)
    for (const doc of detail.case.documents) await reviewDocument(c.id, doc.id, { status: 'ACCEPTED' }, null)
    await performAction(c.id, 'APPROVE', null)

    // Gulf countries are not launched: only a pilot case may create a tenant (D22)
    if (!country.isLaunched) {
      await expectError(performAction(c.id, 'PROVISION', null), 'BLOCKED', /not launched/)
      await updateCase(c.id, { isPilot: true }, null)
    }
    const prov = await performAction(c.id, 'PROVISION', null)
    expect(prov.case.status).toBe('PROVISIONING')
    expect(prov.credentials?.email).toBe(`p3t.admin.${cc.toLowerCase()}@example.invalid`)
    expect(prov.credentials?.initialPassword).toMatch(/^Onb-/)

    const orgId = prov.case.organizationId!
    const org = await prisma.organization.findUniqueOrThrow({
      where: { id: orgId },
      include: { legalEntities: true, branches: true, tenantApplications: { include: { plan: true } } },
    })
    expect(org.onboardingStatus).toBe('PROVISIONING')
    expect(org.currency).toBe(country.currency)
    expect(org.legalEntities).toHaveLength(1)
    const le = org.legalEntities[0]
    expect(le.countryCode).toBe(cc)
    expect(le.currency).toBe(country.currency)
    expect(le.taxId).toBe(COUNTRY_FIELDS[cc].taxId)
    expect(le.licenceNo).toBe(COUNTRY_FIELDS[cc].licenceNo)
    if (cc === 'IN') {
      expect(le.stateCode).toBe('36')
      expect(le.businessRegNo).toBe('ABCDE1234F')
    } else {
      expect(le.stateCode).toBeNull()
    }
    expect(org.branches.length).toBeGreaterThan(0)
    expect(org.branches.every((b) => b.legalEntityId === le.id)).toBe(true)
    expect(org.tenantApplications).toHaveLength(1)
    expect(org.tenantApplications[0].status).toBe('TRIAL')
    expect(org.tenantApplications[0].plan?.code).toBe('PRO')
    expect(org.tenantApplications[0].plan?.countryCode).toBe(cc)
    const admin = await prisma.user.findUniqueOrThrow({ where: { email: prov.credentials!.email } })
    expect(admin.organizationId).toBe(orgId)
    expect(admin.mustChangePassword).toBe(true)

    // go-live needs owner acceptance
    await expectError(performAction(c.id, 'ACTIVATE', null), 'VALIDATION', /Owner acceptance/)
    await recordOwnerAcceptance(c.id, 'Test Owner', null)
    const live = await performAction(c.id, 'ACTIVATE', null)
    expect(live.case.status).toBe('ACTIVE')
    const after = await prisma.organization.findUniqueOrThrow({ where: { id: orgId }, include: { tenantApplications: true } })
    expect(after.onboardingStatus).toBe('ACTIVE')
    expect(after.status).toBe('ACTIVE')
    expect(after.tenantApplications[0].status).toBe('ACTIVE')

    const history = await prisma.onboardingEvent.findMany({ where: { caseId: c.id } })
    expect(history.map((h) => h.action)).toEqual(
      expect.arrayContaining(['CREATE', 'DOC_UPLOAD', 'SUBMIT', 'START_REVIEW', 'DOC_REVIEW', 'APPROVE', 'PROVISION', 'OWNER_ACCEPT', 'ACTIVATE'])
    )
  }, 60000)

  it('suspends and reactivates a live chemist', async () => {
    const c = await prisma.onboardingCase.findFirstOrThrow({ where: { storeCode: `${PREFIX}IN1` } })
    await expectError(performAction(c.id, 'SUSPEND', null), 'VALIDATION', /reason/)
    await performAction(c.id, 'SUSPEND', null, 'Licence renewal overdue')
    let org = await prisma.organization.findUniqueOrThrow({ where: { id: c.organizationId! }, include: { tenantApplications: true } })
    expect(org.status).toBe('SUSPENDED')
    expect(org.tenantApplications[0].status).toBe('SUSPENDED')
    await performAction(c.id, 'REACTIVATE', null)
    org = await prisma.organization.findUniqueOrThrow({ where: { id: c.organizationId! }, include: { tenantApplications: true } })
    expect(org.status).toBe('ACTIVE')
    expect(org.tenantApplications[0].status).toBe('ACTIVE')
  })

  it('refuses bad input: wrong formats, duplicate store, unknown or fake documents, edits after approval', async () => {
    const bad = await createCase({ ...BASE('SA'), storeCode: `${PREFIX}SA1`, adminEmail: 'p3t.other@example.invalid', taxId: '123', postalCode: '1' }, null)
    await expectError(performAction(bad.id, 'SUBMIT', null), 'VALIDATION', /VAT no\. \(ZATCA\) has the wrong format/)
    await expectError(performAction(bad.id, 'SUBMIT', null), 'VALIDATION', /Store code .* already in use/)
    await expectError(
      addDocument(bad.id, { docType: 'DRUG_LICENCE', fileName: 'x.pdf', mimeType: 'application/pdf', bytes: PDF }, null),
      'VALIDATION',
      /not used in SA/
    )
    await expectError(
      addDocument(bad.id, { docType: 'CR_CERTIFICATE', fileName: 'x.pdf', mimeType: 'application/pdf', bytes: Buffer.from('MZ fake') }, null),
      'VALIDATION',
      /does not match/
    )
    const live = await prisma.onboardingCase.findFirstOrThrow({ where: { storeCode: `${PREFIX}OM1` } })
    await expectError(updateCase(live.id, { shopName: 'Renamed' }, null), 'BLOCKED')
    expect(getCountryRequirements('om').countryName).toBe('Oman')
  })

  it('1-click onboarding path also creates the legal entity and subscription', async () => {
    const { onboardChemistShop } = await import('@/lib/organization/org-service')
    const r = await onboardChemistShop({
      name: `${PREFIX} Quick`,
      code: `${PREFIX}Q1`,
      territoryCode: 'OM',
      adminName: 'Quick Admin',
      adminEmail: 'p3t.quick@example.invalid',
      adminPassword: 'Quick@12345',
      subscriptionPlan: 'GROWTH',
    })
    expect(r.saas.legalEntityId).toBeTruthy()
    const le = await prisma.legalEntity.findUniqueOrThrow({ where: { id: r.saas.legalEntityId! } })
    expect(le.countryCode).toBe('OM')
    expect(le.currency).toBe('OMR')
    const sub = await prisma.tenantApplication.findFirstOrThrow({ where: { organizationId: r.organization.id }, include: { plan: true } })
    expect(sub.plan?.code).toBe('PRO')
    expect(sub.status).toBe('ACTIVE')
  }, 30000)
})
