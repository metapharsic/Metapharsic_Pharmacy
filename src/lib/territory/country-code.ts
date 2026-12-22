/**
 * One place that turns a stored country name into its ISO code.
 *
 * organizations.country holds formal names ("Sultanate of Oman") when a shop is created from
 * a territory, and short names ("Oman") when it is edited in /platform. Both must resolve,
 * otherwise a Gulf shop is taxed as India. No imports, so prisma/seeds can use it too.
 */
export type CountryCode = 'IN' | 'OM' | 'BH' | 'SA' | 'QA' | 'MV'

const BY_NAME: Record<string, CountryCode> = {
  in: 'IN', ind: 'IN', india: 'IN', 'republic of india': 'IN',
  om: 'OM', omn: 'OM', oman: 'OM', 'sultanate of oman': 'OM',
  bh: 'BH', bhr: 'BH', bahrain: 'BH', 'kingdom of bahrain': 'BH',
  sa: 'SA', sau: 'SA', ksa: 'SA', saudi: 'SA', 'saudi arabia': 'SA', 'kingdom of saudi arabia': 'SA',
  qa: 'QA', qat: 'QA', qatar: 'QA', 'state of qatar': 'QA',
  mv: 'MV', mdv: 'MV', maldives: 'MV', 'republic of maldives': 'MV',
}

const BY_CURRENCY: Record<string, CountryCode> = {
  INR: 'IN', OMR: 'OM', BHD: 'BH', SAR: 'SA', QAR: 'QA', MVR: 'MV',
}

/** ISO code of a country name or code; null when it is not one we know. */
export function countryCodeFromName(name?: string | null): CountryCode | null {
  return BY_NAME[(name ?? '').trim().toLowerCase().replace(/\s+/g, ' ')] ?? null
}

/** Country of an organization: its name first, then its currency; null when neither is known. */
export function organizationCountryCode(org?: {
  country?: string | null
  currency?: string | null
} | null): CountryCode | null {
  return countryCodeFromName(org?.country) ?? BY_CURRENCY[(org?.currency ?? '').trim().toUpperCase()] ?? null
}
