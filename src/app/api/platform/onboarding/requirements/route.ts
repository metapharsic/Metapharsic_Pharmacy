import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'

import { getCountryRequirements, ONBOARDING_COUNTRIES } from '@/lib/onboarding/country-requirements'
import { onboardingFail, requireOnboardingAdmin } from '@/lib/onboarding/http'

export const dynamic = 'force-dynamic'

// GET /api/platform/onboarding/requirements?country=SA — form fields + document list for one country (or all)
export async function GET(req: NextRequest) {
  try {
    await requireOnboardingAdmin()
    const country = new URL(req.url).searchParams.get('country')
    const data = country ? getCountryRequirements(country) : ONBOARDING_COUNTRIES.map((c) => getCountryRequirements(c))
    return NextResponse.json({ success: true, data })
  } catch (err) {
    return onboardingFail(err)
  }
}
