/**
 * Owner-console maintenance of versioned tax rules (Phase 2).
 * A rate change never edits a used rule: the open version is closed on the new
 * effective date and a new version is added. Local sign-off (D22) is recorded
 * per rule with approvedBy / approvedAt.
 */
import { Prisma } from '@prisma/client'

import prisma from '@/lib/db/prisma'

import { regimeForCountry, type TaxRuleComponents } from './tax-engine'
import { clearTaxRuleCache } from './tax-rule-service'

export async function listTaxRules(countryCode?: string) {
  const rows = await prisma.taxRule.findMany({
    where: countryCode ? { countryCode: countryCode.toUpperCase() } : undefined,
    orderBy: [{ countryCode: 'asc' }, { taxCategory: 'asc' }, { version: 'asc' }],
  })
  return rows.map((r) => ({ ...r, rate: Number(r.rate) }))
}

function componentsFor(countryCode: string, rate: number): TaxRuleComponents {
  if (!rate) return { intra: [], ...(regimeForCountry(countryCode) === 'GST' ? { inter: [] } : {}) }
  if (regimeForCountry(countryCode) === 'GST') {
    return {
      intra: [
        { code: 'CGST', rate: rate / 2 },
        { code: 'SGST', rate: rate / 2 },
      ],
      inter: [{ code: 'IGST', rate }],
    }
  }
  return { intra: [{ code: 'VAT', rate }] }
}

export async function addTaxRuleVersion(input: {
  countryCode: string
  taxCategory: string
  rate: number
  effectiveFrom: Date
  source: string
}) {
  const countryCode = input.countryCode.trim().toUpperCase()
  const taxCategory = input.taxCategory.trim().toUpperCase()
  if (!/^[A-Z]{2}$/.test(countryCode)) throw new Error('Invalid country')
  if (!/^[A-Z0-9_]{2,30}$/.test(taxCategory)) throw new Error('Invalid tax category')
  if (!(input.rate >= 0 && input.rate <= 100)) throw new Error('Invalid rate')
  if (Number.isNaN(input.effectiveFrom.getTime())) throw new Error('Invalid effective date')
  if (!input.source?.trim()) throw new Error('Source (law or notification) is required')
  const country = await prisma.country.findUnique({ where: { code: countryCode }, select: { code: true } })
  if (!country) throw new Error('Invalid country')

  const created = await prisma.$transaction(async (tx) => {
    const versions = await tx.taxRule.findMany({
      where: { countryCode, taxCategory },
      orderBy: { version: 'desc' },
    })
    const latest = versions[0]
    if (latest && latest.effectiveFrom >= input.effectiveFrom) {
      throw new Error('New version must start after the current version')
    }
    // Close every version still open on the new start date.
    for (const v of versions) {
      if (!v.effectiveTo || v.effectiveTo > input.effectiveFrom) {
        await tx.taxRule.update({ where: { id: v.id }, data: { effectiveTo: input.effectiveFrom } })
      }
    }
    return tx.taxRule.create({
      data: {
        countryCode,
        regime: regimeForCountry(countryCode),
        taxCategory,
        rate: new Prisma.Decimal(input.rate),
        components: componentsFor(countryCode, input.rate) as unknown as Prisma.InputJsonValue,
        effectiveFrom: input.effectiveFrom,
        version: (latest?.version ?? 0) + 1,
        source: input.source.trim(),
      },
    })
  })
  clearTaxRuleCache()
  return { ...created, rate: Number(created.rate) }
}

/** Record the local compliance reviewer's sign-off of a rule (D22). */
export async function approveTaxRule(id: string, approvedBy: string) {
  if (!approvedBy?.trim()) throw new Error('Reviewer name is required')
  const rule = await prisma.taxRule.update({
    where: { id },
    data: { approvedBy: approvedBy.trim(), approvedAt: new Date() },
  })
  clearTaxRuleCache()
  return { ...rule, rate: Number(rule.rate) }
}
