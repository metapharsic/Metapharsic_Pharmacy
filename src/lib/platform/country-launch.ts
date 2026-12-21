/**
 * Phase 4 — country launch gate (D18/D22). A country goes live only when:
 *  1. a named local compliance reviewer has signed off,
 *  2. every tax rule in force for the country is approved by that reviewer,
 *  3. an FX rate to USD exists for the country currency (consolidated reporting),
 *  4. at least one chemist has been onboarded there as a pilot,
 *  5. (Phase 7) when the country needs in-country data, every tenant there has it.
 * Live countries accept normal onboarding (no "pilot" flag needed).
 */
import prisma from '@/lib/db/prisma'
import { COUNTRY_EINVOICE_NOTE } from '@/lib/einvoice/einvoice-service'
import { residencyForOrgs } from '@/lib/platform/data-residency'

export class CountryLaunchError extends Error {}

export interface LaunchCheck {
  key: 'reviewer' | 'taxRules' | 'fx' | 'pilot' | 'residency'
  label: string
  ok: boolean
  detail: string
}

export async function countryLaunchStatus(code: string) {
  const country = await prisma.country.findUnique({ where: { code } })
  if (!country) throw new CountryLaunchError('Country not found')
  const now = new Date()
  const rules = await prisma.taxRule.findMany({
    where: { countryCode: code, effectiveFrom: { lte: now }, OR: [{ effectiveTo: null }, { effectiveTo: { gt: now } }] },
    select: { taxCategory: true, approvedAt: true },
  })
  const unapproved = rules.filter((r) => !r.approvedAt).map((r) => r.taxCategory)
  const fx =
    country.currency === 'USD'
      ? true
      : (await prisma.fxRate.count({
          where: { OR: [{ fromCurrency: country.currency, toCurrency: 'USD' }, { fromCurrency: 'USD', toCurrency: country.currency }] },
        })) > 0
  const pilots = await prisma.legalEntity.count({ where: { countryCode: code } })
  const residency = country.dataRegion && country.dataRegion !== 'SHARED' ? await residencyForOrgs({ countryCode: code }) : []
  const residencyBad = residency.filter((r) => !r.ok)

  const checks: LaunchCheck[] = [
    {
      key: 'reviewer',
      label: 'Local compliance reviewer signed off',
      ok: Boolean(country.complianceReviewerName && country.complianceSignedOffAt),
      detail: country.complianceSignedOffAt
        ? `${country.complianceReviewerName} on ${country.complianceSignedOffAt.toISOString().slice(0, 10)}`
        : 'No sign-off yet',
    },
    {
      key: 'taxRules',
      label: 'All tax rules in force are approved',
      ok: rules.length > 0 && unapproved.length === 0,
      detail: rules.length === 0 ? 'No tax rules in force' : unapproved.length ? `Not approved: ${unapproved.join(', ')}` : `${rules.length} approved`,
    },
    { key: 'fx', label: `FX rate ${country.currency} ↔ USD`, ok: fx, detail: fx ? 'Present' : 'Add a rate in Tax rules & FX' },
    { key: 'pilot', label: 'At least one pilot chemist onboarded', ok: pilots > 0, detail: `${pilots} tenant legal entit${pilots === 1 ? 'y' : 'ies'}` },
    {
      key: 'residency',
      label: country.dataRegion === 'SHARED' ? 'Data residency (shared server allowed)' : `Data stays in ${country.dataRegion}`,
      ok: residencyBad.length === 0,
      detail:
        country.dataRegion === 'SHARED'
          ? 'No in-country rule set'
          : residencyBad.length
            ? `Not in region: ${residencyBad.map((r) => r.name).join(', ')}`
            : `${residency.length} tenant(s) in region`,
    },
  ]
  return {
    code: country.code,
    name: country.name,
    currency: country.currency,
    currencyDecimals: country.currencyDecimals,
    launchOrder: country.launchOrder,
    isLaunched: country.isLaunched,
    launchedAt: country.launchedAt,
    launchedBy: country.launchedBy,
    reviewerName: country.complianceReviewerName,
    reviewerEmail: country.complianceReviewerEmail,
    signedOffAt: country.complianceSignedOffAt,
    eInvoiceNote: COUNTRY_EINVOICE_NOTE[country.code] ?? null,
    checks,
    ready: checks.every((c) => c.ok),
  }
}

export async function listCountryLaunches() {
  const countries = await prisma.country.findMany({ orderBy: [{ launchOrder: 'asc' }, { code: 'asc' }], select: { code: true } })
  return Promise.all(countries.map((c) => countryLaunchStatus(c.code)))
}

/** Records the D22 reviewer sign-off for a country (name + e-mail are required). */
export async function signOffCountry(code: string, reviewerName: string, reviewerEmail: string) {
  const name = reviewerName.trim()
  const email = reviewerEmail.trim().toLowerCase()
  if (name.length < 3) throw new CountryLaunchError('Reviewer name is required')
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new CountryLaunchError('Reviewer e-mail is not valid')
  await prisma.country.update({
    where: { code },
    data: { complianceReviewerName: name, complianceReviewerEmail: email, complianceSignedOffAt: new Date() },
  })
  return countryLaunchStatus(code)
}

/** Launches a country after every check passes (or pauses it: existing tenants keep working). */
export async function setCountryLaunched(code: string, launched: boolean, actor: string) {
  const status = await countryLaunchStatus(code)
  if (launched && !status.ready) {
    const missing = status.checks.filter((c) => !c.ok).map((c) => c.label)
    throw new CountryLaunchError(`Country is not ready: ${missing.join('; ')}`)
  }
  await prisma.country.update({
    where: { code },
    data: launched ? { isLaunched: true, launchedAt: new Date(), launchedBy: actor } : { isLaunched: false },
  })
  return countryLaunchStatus(code)
}
