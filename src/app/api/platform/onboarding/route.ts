import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'

import { onboardingFail, requireOnboardingAdmin } from '@/lib/onboarding/http'
import { createCase, listCases, type CaseInput } from '@/lib/onboarding/onboarding-service'

export const dynamic = 'force-dynamic'

// GET /api/platform/onboarding?country=OM&status=SUBMITTED&q=... — onboarding queue + counts
export async function GET(req: NextRequest) {
  try {
    await requireOnboardingAdmin()
    const p = new URL(req.url).searchParams
    const data = await listCases({
      country: p.get('country') || undefined,
      status: p.get('status') || undefined,
      q: p.get('q') || undefined,
    })
    return NextResponse.json({ success: true, data })
  } catch (err) {
    return onboardingFail(err)
  }
}

// POST /api/platform/onboarding — new chemist application (DRAFT)
export async function POST(req: NextRequest) {
  try {
    const admin = await requireOnboardingAdmin()
    const body = (await req.json()) as CaseInput
    const created = await createCase(body, admin.id)
    return NextResponse.json({ success: true, data: created }, { status: 201 })
  } catch (err) {
    return onboardingFail(err)
  }
}
