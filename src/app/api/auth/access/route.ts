import { NextResponse } from 'next/server'

import { accessRedirect, getAccessState } from '@/lib/auth/auth-helpers'

export const dynamic = 'force-dynamic'

/** GET /api/auth/access: where an open page must send its user now, or null to stay. */
export async function GET() {
  return NextResponse.json({ redirect: accessRedirect(await getAccessState()) })
}
