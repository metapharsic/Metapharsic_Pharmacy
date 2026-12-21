import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'

import { onboardingFail, requireOnboardingAdmin } from '@/lib/onboarding/http'
import { getCase, updateCase, type CaseInput } from '@/lib/onboarding/onboarding-service'

export const dynamic = 'force-dynamic'

// GET /api/platform/onboarding/:id — case, documents, history, checks, allowed next steps
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    await requireOnboardingAdmin()
    return NextResponse.json({ success: true, data: await getCase(params.id) })
  } catch (err) {
    return onboardingFail(err)
  }
}

// PATCH /api/platform/onboarding/:id — edit details (before approval only)
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const admin = await requireOnboardingAdmin()
    const body = (await req.json()) as CaseInput
    delete body.countryCode // country is fixed once the case exists
    return NextResponse.json({ success: true, data: await updateCase(params.id, body, admin.id) })
  } catch (err) {
    return onboardingFail(err)
  }
}
