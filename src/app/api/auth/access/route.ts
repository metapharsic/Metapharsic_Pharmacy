import { NextResponse } from 'next/server'

import { accessRedirect, getAccessState } from '@/lib/auth/auth-helpers'
import { getUserServices, listEnabled } from '@/lib/services/user-services'

export const dynamic = 'force-dynamic'

/** GET /api/auth/access: where an open page must send its user now (null to stay), and the services on now. */
export async function GET() {
  const redirect = accessRedirect(await getAccessState())
  return NextResponse.json({ redirect, services: redirect ? [] : listEnabled(await getUserServices()) })
}
