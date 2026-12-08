import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireSuperAdmin } from '@/lib/auth/auth-helpers'
import {
  getPublicGoogleOAuthConfig,
  saveGoogleOAuthConfig,
} from '@/lib/auth/google-oauth-service'
import prisma from '@/lib/db/prisma'

export const dynamic = 'force-dynamic'

const updateGoogleOAuthSchema = z.object({
  clientId: z.string().trim().min(10, 'Enter a valid Google OAuth Client ID'),
  clientSecret: z.string().optional(),
  enabled: z.boolean().default(true),
})

function handleAuthError(err: any, fallbackMessage: string) {
  if (err instanceof z.ZodError) {
    return NextResponse.json(
      { success: false, error: err.errors[0]?.message || 'Invalid Google OAuth configuration' },
      { status: 400 }
    )
  }
  const isAuth = err?.message === 'Unauthorized'
  const isForbidden = err?.message?.includes('Forbidden')
  return NextResponse.json(
    { success: false, error: err?.message || fallbackMessage },
    { status: isAuth ? 401 : isForbidden ? 403 : 500 }
  )
}

// GET /api/platform/google-oauth - Retrieve Google OAuth config (clientSecret masked)
export async function GET() {
  try {
    await requireSuperAdmin()
    const config = await getPublicGoogleOAuthConfig()
    return NextResponse.json({ success: true, config })
  } catch (err: any) {
    return handleAuthError(err, 'Failed to load Google OAuth configuration')
  }
}

// PUT /api/platform/google-oauth - Save Google OAuth Client ID & Secret
export async function PUT(req: NextRequest) {
  try {
    const superAdmin = await requireSuperAdmin()
    const body = await req.json()
    const parsed = updateGoogleOAuthSchema.parse(body)

    const updated = await saveGoogleOAuthConfig({
      clientId: parsed.clientId,
      clientSecret: parsed.clientSecret,
      enabled: parsed.enabled,
    })

    try {
      await prisma.auditLog.create({
        data: {
          action: 'PLATFORM_GOOGLE_OAUTH_UPDATE',
          entity: 'SystemSetting',
          entityId: 'google_oauth',
          userId: superAdmin.id,
          newData: {
            clientId: updated.clientId,
            enabled: updated.enabled,
            hasClientSecret: updated.hasClientSecret,
          },
        },
      })
    } catch {
      // Non-blocking audit log
    }

    return NextResponse.json({
      success: true,
      config: updated,
      message: 'Google Sign-In (OAuth) configuration saved and active immediately.',
    })
  } catch (err: any) {
    return handleAuthError(err, 'Failed to save Google OAuth configuration')
  }
}
