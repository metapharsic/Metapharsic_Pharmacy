import { NextResponse } from 'next/server'

import { requireAuth } from '@/lib/auth/auth-helpers'
import { listLaunchableApps } from '@/lib/platform/app-integration-service'

import { fail } from '../_shared'

// GET /api/platform/apps/mine — apps the signed-in user can open (app switcher)
export async function GET() {
  try {
    const user = await requireAuth()
    const data = await listLaunchableApps(user)
    return NextResponse.json({ success: true, data })
  } catch (err) {
    return fail(err)
  }
}
