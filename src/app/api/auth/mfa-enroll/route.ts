import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'
import { z } from 'zod'

import {
  confirmMfaEnroll,
  MfaEnrollError,
  startMfaEnroll,
  verifyMfaEnrollEmail,
} from '@/lib/auth/mfa-enroll-service'

export const dynamic = 'force-dynamic'

const account = { email: z.string().trim().min(1).max(200), password: z.string().min(1).max(200) }
const sixDigits = z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code')
const schema = z.discriminatedUnion('step', [
  z.object({ step: z.literal('send'), ...account }),
  z.object({ step: z.literal('verify-email'), ...account, code: sixDigits }),
  z.object({ step: z.literal('confirm'), ...account, token: z.string().min(1).max(128), code: sixDigits }),
])

// POST /api/auth/mfa-enroll — set up the authenticator app from the login page
export async function POST(req: NextRequest) {
  try {
    const body = schema.parse(await req.json())
    const headers = { 'Cache-Control': 'no-store' }
    if (body.step === 'send') {
      return NextResponse.json({ success: true, ...(await startMfaEnroll(body.email, body.password)) }, { headers })
    }
    if (body.step === 'verify-email') {
      const setup = await verifyMfaEnrollEmail(body.email, body.password, body.code)
      return NextResponse.json({ success: true, ...setup }, { headers })
    }
    await confirmMfaEnroll(body.email, body.password, body.token, body.code)
    return NextResponse.json({ success: true }, { headers })
  } catch (err) {
    if (err instanceof MfaEnrollError) {
      return NextResponse.json({ success: false, error: err.message }, { status: err.status })
    }
    if (err instanceof z.ZodError) {
      return NextResponse.json({ success: false, error: err.errors[0]?.message ?? 'Invalid request' }, { status: 400 })
    }
    console.error('[MFA enroll]', err)
    return NextResponse.json({ success: false, error: 'Authenticator setup failed' }, { status: 500 })
  }
}
