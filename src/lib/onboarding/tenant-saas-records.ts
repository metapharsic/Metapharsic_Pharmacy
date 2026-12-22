/**
 * Phase 3 — every new tenant gets its SaaS records at creation time:
 * one LegalEntity in its country (branches attached) and a Pharmacy TenantApplication on a plan.
 *
 * Before Phase 3 these were only created by the db:sync-saas backfill, so a chemist onboarded
 * from the console had no legal entity (tax engine fell back to India) until the next sync.
 */
import prisma from '@/lib/db/prisma'
import { organizationCountryCode } from '@/lib/territory/country-code'

export interface TenantSaasInput {
  organizationId: string
  countryCode: string
  legalName: string
  taxId?: string | null
  businessRegNo?: string | null
  licenceNo?: string | null
  stateCode?: string | null
  address?: string | null
  planCode?: string | null
  /** TenantApplication status: TRIAL while onboarding, ACTIVE once live. */
  appStatus?: 'TRIAL' | 'ACTIVE' | 'SUSPENDED' | 'EXPIRED' | 'CLOSED'
  endsAt?: Date | null
}

export interface TenantSaasResult {
  legalEntityId: string | null
  tenantApplicationId: string | null
  planId: string | null
  warnings: string[]
}

const clean = (v?: string | null) => (v && v.trim() ? v.trim() : null)

/**
 * Legal entity of an organization in its own country, created if missing. Existing rows are
 * never changed. Null when the country is unknown or not set up on the platform.
 */
export async function ensureHomeLegalEntity(organizationId: string): Promise<string | null> {
  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    include: { legalEntities: { where: { isActive: true }, orderBy: { createdAt: 'asc' } } },
  })
  if (!org) return null
  const code = organizationCountryCode(org)
  const home = org.legalEntities.find((e) => e.countryCode === code)
  if (home) return home.id
  const country = code ? await prisma.country.findUnique({ where: { code } }) : null
  if (!country) return null
  const created = await prisma.legalEntity.create({
    data: {
      organizationId,
      countryCode: country.code,
      legalName: org.legalName || org.name,
      taxId: org.gstin,
      businessRegNo: org.pan,
      licenceNo: org.dlNumber,
      stateCode: country.code === 'IN' && org.gstin ? org.gstin.slice(0, 2) : null,
      currency: country.currency,
      financialYearStart: org.financialYearStart,
      address: org.address,
    },
  })
  return created.id
}

export async function ensureTenantSaasRecords(input: TenantSaasInput): Promise<TenantSaasResult> {
  const warnings: string[] = []
  const country = await prisma.country.findUnique({ where: { code: input.countryCode } })
  let legalEntityId: string | null = null

  if (!country) {
    warnings.push(`Country ${input.countryCode} is not set up on the platform; no legal entity created`)
  } else {
    const taxId = clean(input.taxId)
    const existing = await prisma.legalEntity.findFirst({
      where: { organizationId: input.organizationId, countryCode: country.code },
      orderBy: { createdAt: 'asc' },
    })
    if (taxId) {
      const clash = await prisma.legalEntity.findFirst({
        where: { countryCode: country.code, taxId, NOT: { organizationId: input.organizationId } },
        select: { id: true },
      })
      if (clash) throw new Error(`Tax number ${taxId} is already registered to another customer in ${country.code}`)
    }
    const stateCode =
      clean(input.stateCode) ?? (country.code === 'IN' && taxId && /^[0-9]{2}/.test(taxId) ? taxId.slice(0, 2) : null)
    const data = {
      legalName: input.legalName.trim(),
      taxId,
      businessRegNo: clean(input.businessRegNo),
      licenceNo: clean(input.licenceNo),
      stateCode: country.code === 'IN' ? stateCode : null,
      currency: country.currency,
      financialYearStart: country.code === 'IN' ? 4 : 1,
      address: clean(input.address),
    }
    const entity = existing
      ? await prisma.legalEntity.update({ where: { id: existing.id }, data })
      : await prisma.legalEntity.create({ data: { organizationId: input.organizationId, countryCode: country.code, ...data } })
    legalEntityId = entity.id
    await prisma.branch.updateMany({
      where: { organizationId: input.organizationId, legalEntityId: null },
      data: { legalEntityId: entity.id },
    })
  }

  const app = await prisma.application.findUnique({ where: { code: 'PHARMACY' } })
  if (!app) {
    warnings.push('Pharmacy application is not registered; run npm run db:sync-saas')
    return { legalEntityId, tenantApplicationId: null, planId: null, warnings }
  }
  const planCode = (clean(input.planCode) ?? 'BASIC').toUpperCase()
  const plan = country
    ? await prisma.plan.findFirst({ where: { applicationId: app.id, countryCode: country.code, code: planCode } })
    : null
  if (country && !plan) warnings.push(`Plan ${planCode} not found for ${country.code}; subscription has no plan`)

  const status = input.appStatus ?? 'ACTIVE'
  const sub = await prisma.tenantApplication.upsert({
    where: { organizationId_applicationId: { organizationId: input.organizationId, applicationId: app.id } },
    update: { planId: plan?.id ?? undefined, status, endsAt: input.endsAt ?? undefined },
    create: {
      organizationId: input.organizationId,
      applicationId: app.id,
      planId: plan?.id ?? null,
      status,
      endsAt: input.endsAt ?? null,
    },
  })
  return { legalEntityId, tenantApplicationId: sub.id, planId: plan?.id ?? null, warnings }
}
