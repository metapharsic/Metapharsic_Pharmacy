import { NextResponse } from 'next/server'

import { requireSuperAdmin } from '@/lib/auth/auth-helpers'
import { OnboardingError } from '@/lib/onboarding/onboarding-service'

/** Shared error → HTTP mapping for the onboarding API routes. */
export function onboardingFail(err: unknown) {
  if (err instanceof OnboardingError) {
    const status = { NOT_FOUND: 404, VALIDATION: 400, CONFLICT: 409, BLOCKED: 409 }[err.code]
    return NextResponse.json({ success: false, error: { code: err.code, message: err.message, details: err.details } }, { status })
  }
  const message = err instanceof Error ? err.message : 'Unknown error'
  const status = message === 'Unauthorized' ? 401 : message.startsWith('Forbidden') ? 403 : 500
  if (status === 500) console.error('[onboarding]', err)
  return NextResponse.json(
    { success: false, error: { code: 'ERROR', message: status === 500 ? 'Server error' : message } },
    { status }
  )
}

/**
 * Platform admin outside support mode. In support mode the request is locked to the customer
 * being supported (tenant lock), so creating another tenant would be refused by the database.
 */
export async function requireOnboardingAdmin() {
  const user = await requireSuperAdmin()
  if (user.supportContext?.originalSuperAdminId) {
    throw new Error('Forbidden: leave support mode before working on onboarding')
  }
  return user
}
