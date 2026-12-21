import type { PrismaClient } from '@prisma/client'

export async function seedOrganization(prisma: PrismaClient) {
  const org = await prisma.organization.upsert({
    where: { id: 'default-org' },
    update: {
      code: 'DEFAULT',
      slug: 'default',
      status: 'ACTIVE',
      subscriptionPlan: 'ENTERPRISE',
    },
    create: {
      id: 'default-org',
      name: 'PharmaCare Medical Store',
      code: 'DEFAULT',
      slug: 'default',
      status: 'ACTIVE',
      subscriptionPlan: 'ENTERPRISE',
      legalName: 'PharmaCare Medical Store Pvt. Ltd.',
      gstin: '29ABCDE1234F1Z5',
      dlNumber: 'DL-KA-12345',
      email: 'info@pharmacare.local',
      phone: '+91-9876543210',
      address: '123, Medical Street, Health Nagar',
      city: 'Bangalore',
      state: 'Karnataka',
      pincode: '560001',
      country: 'India',
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      financialYearStart: 4,
    },
  })

  // Head office branch
  await prisma.branch.upsert({
    where: { id: 'default-branch' },
    update: {
      organizationId: org.id,
    },
    create: {
      id: 'default-branch',
      organizationId: org.id,
      name: 'Main Branch',
      code: 'HO',
      gstin: '29ABCDE1234F1Z5',
      dlNumber: 'DL-KA-12345',
      email: 'main@pharmacare.local',
      phone: '+91-9876543210',
      address: '123, Medical Street, Health Nagar',
      city: 'Bangalore',
      state: 'Karnataka',
      pincode: '560001',
      isHeadOffice: true,
      isActive: true,
      invoicePrefix: 'PC',
      invoiceCounter: 1,
    },
  })

  console.log('  ✓ Organization and branch seeded')
}

// -----------------------------------------------------------------------------
// Multi-app SaaS control plane (Phase 1 — IMPLEMENTATION_BASELINE §15)
// Idempotent: safe to re-run. Backfills every existing organization.
// -----------------------------------------------------------------------------

const SAAS_COUNTRIES = [
  { code: 'IN', name: 'India', currency: 'INR', currencyDecimals: 2, timezone: 'Asia/Kolkata', taxRegime: 'GST', isLaunched: true, launchOrder: 1 },
  { code: 'OM', name: 'Oman', currency: 'OMR', currencyDecimals: 3, timezone: 'Asia/Muscat', taxRegime: 'VAT', isLaunched: false, launchOrder: 2 },
  { code: 'BH', name: 'Bahrain', currency: 'BHD', currencyDecimals: 3, timezone: 'Asia/Bahrain', taxRegime: 'VAT', isLaunched: false, launchOrder: 3 },
  { code: 'SA', name: 'Saudi Arabia', currency: 'SAR', currencyDecimals: 2, timezone: 'Asia/Riyadh', taxRegime: 'VAT', isLaunched: false, launchOrder: 4 },
]

const SAAS_APPLICATIONS = [
  { code: 'PHARMACY', name: 'Pharmacy Management', status: 'HEALTHY' },
  { code: 'SMARTMART', name: 'SmartMart AI', status: 'NOT_DEPLOYED' },
  { code: 'ETP', name: 'ETP Project Management', status: 'NOT_DEPLOYED' },
]

const COUNTRY_NAME_TO_CODE: Record<string, string> = {
  india: 'IN', in: 'IN', oman: 'OM', om: 'OM', bahrain: 'BH', bh: 'BH',
  'saudi arabia': 'SA', saudi: 'SA', ksa: 'SA', sa: 'SA',
}

export async function seedSaasControlPlane(prisma: PrismaClient) {
  for (const c of SAAS_COUNTRIES) {
    // isLaunched is only seeded on create: a country launched from /platform must stay launched on re-seed
    const { isLaunched: _launched, ...countryUpdate } = c
    await prisma.country.upsert({ where: { code: c.code }, update: countryUpdate, create: c })
  }
  for (const a of SAAS_APPLICATIONS) {
    await prisma.application.upsert({
      where: { code: a.code },
      update: { name: a.name },
      create: a,
    })
  }
  const pharmacy = await prisma.application.findUniqueOrThrow({ where: { code: 'PHARMACY' } })

  // D21: one plan slot per app x country x tier, priced in local currency.
  // Prices start at 0 — owner sets real prices in the platform console. Existing prices are never overwritten.
  const apps = await prisma.application.findMany({ where: { code: { in: SAAS_APPLICATIONS.map((x) => x.code) } } })
  for (const app of apps) {
    for (const c of SAAS_COUNTRIES) {
      for (const tier of ['BASIC', 'PRO', 'ENTERPRISE']) {
        await prisma.plan.upsert({
          where: { applicationId_countryCode_code: { applicationId: app.id, countryCode: c.code, code: tier } },
          update: {},
          create: {
            applicationId: app.id,
            countryCode: c.code,
            code: tier,
            name: `${app.name} ${tier} (${c.code})`,
            price: 0,
            currency: c.currency,
          },
        })
      }
    }
  }

  // Backfill: each organization -> one LegalEntity in its country + Pharmacy subscription
  const orgs = await prisma.organization.findMany({ include: { branches: true, legalEntities: true } })
  for (const org of orgs) {
    const countryCode = COUNTRY_NAME_TO_CODE[(org.country || 'India').trim().toLowerCase()] ?? 'IN'
    const country = SAAS_COUNTRIES.find((c) => c.code === countryCode)!
    let entity = org.legalEntities.find((e) => e.countryCode === countryCode)
    if (!entity) {
      entity = await prisma.legalEntity.create({
        data: {
          organizationId: org.id,
          countryCode,
          legalName: org.legalName || org.name,
          taxId: org.gstin,
          businessRegNo: org.pan,
          licenceNo: org.dlNumber,
          stateCode: countryCode === 'IN' && org.gstin ? org.gstin.slice(0, 2) : null,
          currency: org.currency || country.currency,
          financialYearStart: org.financialYearStart,
          address: org.address,
        },
      })
    }
    await prisma.branch.updateMany({
      where: { organizationId: org.id, legalEntityId: null },
      data: { legalEntityId: entity.id },
    })
    await prisma.tenantApplication.upsert({
      where: { organizationId_applicationId: { organizationId: org.id, applicationId: pharmacy.id } },
      update: {},
      create: {
        organizationId: org.id,
        applicationId: pharmacy.id,
        status: org.status === 'SUSPENDED' || org.status === 'EXPIRED' ? org.status : 'ACTIVE',
        endsAt: org.subscriptionExpiresAt,
      },
    })
  }

  console.log(`  ✓ SaaS control plane seeded (${SAAS_COUNTRIES.length} countries, ${SAAS_APPLICATIONS.length} apps, ${orgs.length} orgs backfilled)`)
}
