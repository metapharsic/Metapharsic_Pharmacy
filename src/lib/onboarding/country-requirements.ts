/**
 * Phase 3 — country-specific onboarding forms and document lists (workbook §4.2, §5).
 *
 * These lists are the working draft for IN, OM, BH and SA. They must be confirmed by the
 * named local reviewer for each country (D22) before that country goes live; until then a
 * Gulf case can only be provisioned as a pilot.
 *
 * Pure module: safe to import from client components.
 */

export type OnboardingCountry = 'IN' | 'OM' | 'BH' | 'SA'
export const ONBOARDING_COUNTRIES: OnboardingCountry[] = ['IN', 'OM', 'BH', 'SA']

export type CaseFieldKey =
  | 'shopName'
  | 'storeCode'
  | 'legalName'
  | 'ownerName'
  | 'contactEmail'
  | 'contactPhone'
  | 'adminName'
  | 'adminEmail'
  | 'adminPhone'
  | 'taxId'
  | 'businessRegNo'
  | 'licenceNo'
  | 'stateCode'
  | 'registeredAddress'
  | 'operatingAddress'
  | 'city'
  | 'state'
  | 'postalCode'

export interface FieldRequirement {
  key: CaseFieldKey
  label: string
  required: boolean
  /** Regex source (string so it survives JSON to the browser). Checked only when a value is given. */
  pattern?: string
  hint?: string
}

export interface DocumentRequirement {
  type: string
  label: string
  required: boolean
  /** Required only when this case field has a value (e.g. VAT certificate when a VAT no. is given). */
  requiredWhen?: CaseFieldKey
  hasExpiry: boolean
  hint?: string
}

export interface CountryRequirements {
  countryCode: OnboardingCountry
  countryName: string
  currency: string
  timezone: string
  fields: FieldRequirement[]
  documents: DocumentRequirement[]
  reviewStatus: 'DRAFT_PENDING_LOCAL_REVIEW'
}

const COMMON_FIELDS: FieldRequirement[] = [
  { key: 'shopName', label: 'Pharmacy / shop name', required: true },
  { key: 'storeCode', label: 'Store code', required: true, pattern: '^[A-Za-z0-9_-]{2,20}$', hint: '2–20 letters, digits, - or _' },
  { key: 'legalName', label: 'Registered legal name', required: true },
  { key: 'ownerName', label: 'Owner / partner name', required: true },
  { key: 'contactEmail', label: 'Business email', required: true, pattern: '^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$' },
  { key: 'contactPhone', label: 'Business phone', required: true },
  { key: 'adminName', label: 'Admin user full name', required: true },
  { key: 'adminEmail', label: 'Admin user email (login)', required: true, pattern: '^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$' },
  { key: 'adminPhone', label: 'Admin user phone', required: false },
  { key: 'registeredAddress', label: 'Registered (legal) address', required: true },
  { key: 'operatingAddress', label: 'Operating (shop) address', required: false, hint: 'Leave blank if same as registered' },
  { key: 'city', label: 'City', required: true },
]

const REQUIREMENTS: Record<OnboardingCountry, CountryRequirements> = {
  IN: {
    countryCode: 'IN',
    countryName: 'India',
    currency: 'INR',
    timezone: 'Asia/Kolkata',
    reviewStatus: 'DRAFT_PENDING_LOCAL_REVIEW',
    fields: [
      ...COMMON_FIELDS,
      { key: 'state', label: 'State', required: true },
      { key: 'postalCode', label: 'PIN code', required: true, pattern: '^[1-9][0-9]{5}$' },
      { key: 'stateCode', label: 'GST state code', required: true, pattern: '^[0-9]{2}$', hint: 'First 2 digits of GSTIN, e.g. 36 = Telangana' },
      { key: 'taxId', label: 'GSTIN', required: false, pattern: '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$', hint: 'Leave blank only if not GST-registered' },
      { key: 'businessRegNo', label: 'PAN', required: true, pattern: '^[A-Z]{5}[0-9]{4}[A-Z]$' },
      { key: 'licenceNo', label: 'Drug licence no. (Form 20/21)', required: true },
    ],
    documents: [
      { type: 'DRUG_LICENCE', label: 'Retail drug licence (Form 20 & 21)', required: true, hasExpiry: true },
      { type: 'PHARMACIST_REGISTRATION', label: 'Registered pharmacist certificate (State Pharmacy Council)', required: true, hasExpiry: true },
      { type: 'PAN_CARD', label: 'PAN card of business / proprietor', required: true, hasExpiry: false },
      { type: 'GST_CERTIFICATE', label: 'GST registration certificate (REG-06)', required: false, requiredWhen: 'taxId', hasExpiry: false },
      { type: 'ADDRESS_PROOF', label: 'Shop address proof (rent deed / utility bill)', required: true, hasExpiry: false },
    ],
  },
  OM: {
    countryCode: 'OM',
    countryName: 'Oman',
    currency: 'OMR',
    timezone: 'Asia/Muscat',
    reviewStatus: 'DRAFT_PENDING_LOCAL_REVIEW',
    fields: [
      ...COMMON_FIELDS,
      { key: 'state', label: 'Governorate', required: true },
      { key: 'postalCode', label: 'Postal code', required: false, pattern: '^[0-9]{3}$' },
      { key: 'businessRegNo', label: 'Commercial Registration (CR) no.', required: true, pattern: '^[0-9]{5,10}$' },
      { key: 'taxId', label: 'VAT registration no. (VATIN)', required: false, pattern: '^OM[0-9]{10}$', hint: 'Format OM + 10 digits' },
      { key: 'licenceNo', label: 'MOH pharmacy licence no.', required: true },
    ],
    documents: [
      { type: 'CR_CERTIFICATE', label: 'Commercial Registration certificate', required: true, hasExpiry: true },
      { type: 'MOH_PHARMACY_LICENCE', label: 'Ministry of Health pharmacy licence', required: true, hasExpiry: true },
      { type: 'PHARMACIST_LICENCE', label: 'Pharmacist practice licence (MOH)', required: true, hasExpiry: true },
      { type: 'VAT_CERTIFICATE', label: 'VAT registration certificate (Tax Authority)', required: false, requiredWhen: 'taxId', hasExpiry: false },
      { type: 'OWNER_ID', label: 'Owner civil ID / passport', required: true, hasExpiry: true },
    ],
  },
  BH: {
    countryCode: 'BH',
    countryName: 'Bahrain',
    currency: 'BHD',
    timezone: 'Asia/Bahrain',
    reviewStatus: 'DRAFT_PENDING_LOCAL_REVIEW',
    fields: [
      ...COMMON_FIELDS,
      { key: 'state', label: 'Governorate', required: true },
      { key: 'postalCode', label: 'Block / postal code', required: false },
      { key: 'businessRegNo', label: 'CR no. (Sijilat)', required: true, pattern: '^[0-9]{3,8}(-[0-9]{1,3})?$' },
      { key: 'taxId', label: 'VAT account no. (NBR)', required: false, pattern: '^[0-9]{15}$', hint: '15 digits' },
      { key: 'licenceNo', label: 'NHRA pharmacy licence no.', required: true },
    ],
    documents: [
      { type: 'CR_CERTIFICATE', label: 'Commercial Registration (Sijilat) certificate', required: true, hasExpiry: true },
      { type: 'NHRA_PHARMACY_LICENCE', label: 'NHRA pharmacy licence', required: true, hasExpiry: true },
      { type: 'PHARMACIST_LICENCE', label: 'Pharmacist licence (NHRA)', required: true, hasExpiry: true },
      { type: 'VAT_CERTIFICATE', label: 'VAT registration certificate (NBR)', required: false, requiredWhen: 'taxId', hasExpiry: false },
      { type: 'OWNER_ID', label: 'Owner CPR / passport', required: true, hasExpiry: true },
    ],
  },
  SA: {
    countryCode: 'SA',
    countryName: 'Saudi Arabia',
    currency: 'SAR',
    timezone: 'Asia/Riyadh',
    reviewStatus: 'DRAFT_PENDING_LOCAL_REVIEW',
    fields: [
      ...COMMON_FIELDS,
      { key: 'state', label: 'Region', required: true },
      { key: 'postalCode', label: 'Postal code (National Address)', required: true, pattern: '^[0-9]{5}$' },
      { key: 'businessRegNo', label: 'Commercial Registration (CR) no.', required: true, pattern: '^[0-9]{10}$' },
      { key: 'taxId', label: 'VAT no. (ZATCA)', required: false, pattern: '^3[0-9]{13}3$', hint: '15 digits, starts and ends with 3' },
      { key: 'licenceNo', label: 'MOH pharmacy licence no.', required: true },
    ],
    documents: [
      { type: 'CR_CERTIFICATE', label: 'Commercial Registration certificate', required: true, hasExpiry: true },
      { type: 'MOH_PHARMACY_LICENCE', label: 'Ministry of Health pharmacy licence', required: true, hasExpiry: true },
      { type: 'PHARMACIST_LICENCE', label: 'Pharmacist licence (SCFHS)', required: true, hasExpiry: true },
      { type: 'VAT_CERTIFICATE', label: 'VAT registration certificate (ZATCA)', required: false, requiredWhen: 'taxId', hasExpiry: false },
      { type: 'NATIONAL_ADDRESS', label: 'National Address certificate (SPL)', required: true, hasExpiry: false },
      { type: 'OWNER_ID', label: 'Owner national ID / Iqama', required: true, hasExpiry: true },
    ],
  },
}

export function isOnboardingCountry(code: string): code is OnboardingCountry {
  return (ONBOARDING_COUNTRIES as string[]).includes(code)
}

export function getCountryRequirements(code: string): CountryRequirements {
  const upper = code.toUpperCase()
  if (!isOnboardingCountry(upper)) throw new Error(`Onboarding is not available for country ${code}`)
  return REQUIREMENTS[upper]
}

export type CaseFieldValues = Partial<Record<CaseFieldKey, string | null | undefined>>

export interface DocLike {
  docType: string
  status: string
  expiresAt?: Date | string | null
}

const filled = (v: unknown) => typeof v === 'string' && v.trim().length > 0

/** Field errors for the case's country form. */
export function validateFields(countryCode: string, values: CaseFieldValues): string[] {
  const req = getCountryRequirements(countryCode)
  const errors: string[] = []
  for (const f of req.fields) {
    const v = values[f.key]
    if (!filled(v)) {
      if (f.required) errors.push(`${f.label} is required`)
      continue
    }
    if (f.pattern && !new RegExp(f.pattern).test(String(v).trim())) {
      errors.push(`${f.label} has the wrong format${f.hint ? ` (${f.hint})` : ''}`)
    }
  }
  if (req.countryCode === 'IN' && filled(values.taxId) && filled(values.stateCode)) {
    if (String(values.taxId).trim().slice(0, 2) !== String(values.stateCode).trim()) {
      errors.push('GST state code must match the first 2 digits of the GSTIN')
    }
  }
  return errors
}

/** Document types this case needs, given what was filled in. */
export function requiredDocumentTypes(countryCode: string, values: CaseFieldValues): DocumentRequirement[] {
  return getCountryRequirements(countryCode).documents.filter(
    (d) => d.required || (d.requiredWhen ? filled(values[d.requiredWhen]) : false)
  )
}

function isExpired(doc: DocLike, now: Date): boolean {
  if (!doc.expiresAt) return false
  return new Date(doc.expiresAt).getTime() < now.getTime()
}

/**
 * Document errors.
 * stage 'submit': every needed type has at least one uploaded, non-rejected file.
 * stage 'approve': every needed type has an ACCEPTED file, not expired, with expiry date when the type expires.
 */
export function validateDocuments(
  countryCode: string,
  values: CaseFieldValues,
  docs: DocLike[],
  stage: 'submit' | 'approve',
  now: Date = new Date()
): string[] {
  const errors: string[] = []
  for (const need of requiredDocumentTypes(countryCode, values)) {
    const ofType = docs.filter((d) => d.docType === need.type)
    if (stage === 'submit') {
      if (!ofType.some((d) => d.status !== 'REJECTED')) errors.push(`Upload: ${need.label}`)
      continue
    }
    const accepted = ofType.filter((d) => d.status === 'ACCEPTED')
    if (accepted.length === 0) {
      errors.push(`Not yet accepted: ${need.label}`)
      continue
    }
    if (need.hasExpiry && !accepted.some((d) => d.expiresAt)) {
      errors.push(`Expiry date missing: ${need.label}`)
      continue
    }
    if (accepted.every((d) => isExpired(d, now))) errors.push(`Expired: ${need.label}`)
  }
  return errors
}
