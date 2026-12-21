import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'

import { onboardingFail, requireOnboardingAdmin } from '@/lib/onboarding/http'
import { OnboardingError, performAction, recordOwnerAcceptance } from '@/lib/onboarding/onboarding-service'
import { ONBOARDING_ACTIONS, type OnboardingAction } from '@/lib/onboarding/workflow'

export const dynamic = 'force-dynamic'

// POST /api/platform/onboarding/:id/actions
//   { action: 'SUBMIT' | 'START_REVIEW' | 'REQUEST_CHANGES' | 'APPROVE' | 'PROVISION' | 'ACTIVATE' | 'SUSPEND' | 'REACTIVATE' | 'CLOSE', note? }
//   { action: 'OWNER_ACCEPT', acceptedBy }
// PROVISION returns the admin's one-time password; it is not stored anywhere.
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const admin = await requireOnboardingAdmin()
    const body = (await req.json()) as { action?: string; note?: string; acceptedBy?: string }
    const action = String(body.action || '').toUpperCase()
    if (action === 'OWNER_ACCEPT') {
      const updated = await recordOwnerAcceptance(params.id, String(body.acceptedBy || ''), admin.id)
      return NextResponse.json({ success: true, data: { case: updated } })
    }
    if (!(ONBOARDING_ACTIONS as readonly string[]).includes(action)) {
      throw new OnboardingError(`Unknown action ${action}`, 'VALIDATION')
    }
    const result = await performAction(params.id, action as OnboardingAction, admin.id, body.note ?? null)
    return NextResponse.json({ success: true, data: result })
  } catch (err) {
    return onboardingFail(err)
  }
}
