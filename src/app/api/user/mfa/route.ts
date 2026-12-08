import { NextRequest, NextResponse } from 'next/server'
import QRCode from 'qrcode'
import { z } from 'zod'
import prisma from '@/lib/db/prisma'
import { requireAuth } from '@/lib/auth/auth-helpers'
import { generateTotpSecret, getTotpUri, verifyTotp } from '@/lib/auth/totp-service'

export const dynamic = 'force-dynamic'

const mfaSchema = z.object({
  enabled: z.boolean().optional(),
  userId: z.string().optional(),
  regenerate: z.boolean().optional(),
  verifyCode: z.string().optional(),
})

async function resolveTargetUserId(
  authUser: Awaited<ReturnType<typeof requireAuth>>,
  requestedUserId?: string
): Promise<{ userId: string } | { error: string; status: number }> {
  if (!requestedUserId || requestedUserId === authUser.id) {
    return { userId: authUser.id }
  }

  const isPrivileged =
    authUser.isSuperAdmin ||
    authUser.roles?.some((r) => ['owner', 'admin', 'manager', 'super_admin'].includes(r.toLowerCase()))

  if (!isPrivileged) {
    return { error: 'Forbidden: Only administrators can manage staff MFA settings', status: 403 }
  }

  if (!authUser.isSuperAdmin) {
    const staff = await prisma.user.findUnique({
      where: { id: requestedUserId },
      select: { organizationId: true },
    })
    if (!staff || staff.organizationId !== authUser.organizationId) {
      return { error: 'Cross-tenant access forbidden', status: 403 }
    }
  }

  return { userId: requestedUserId }
}

async function buildQrPayload(email: string, secret: string) {
  const qrSetupUrl = getTotpUri(email, secret, 'Metapharsic PharmaCare')
  const qrCodeDataUrl = await QRCode.toDataURL(qrSetupUrl, {
    width: 220,
    margin: 2,
    color: { dark: '#0f172a', light: '#ffffff' },
  })
  return { qrSetupUrl, qrCodeDataUrl }
}

// GET /api/user/mfa — Retrieve MFA status and scannable QR code for self or managed entity user
export async function GET(req: NextRequest) {
  try {
    const authUser = await requireAuth()
    const requestedUserId = req.nextUrl.searchParams.get('userId') || undefined
    const resolved = await resolveTargetUserId(authUser, requestedUserId)
    if ('error' in resolved) {
      return NextResponse.json({ success: false, error: resolved.error }, { status: resolved.status })
    }

    const dbUser = await prisma.user.findUnique({
      where: { id: resolved.userId },
      select: {
        id: true,
        email: true,
        name: true,
        mfaEnabled: true,
        totpSecret: true,
      },
    })

    if (!dbUser) {
      return NextResponse.json({ success: false, error: 'User not found' }, { status: 404 })
    }

    let secret = dbUser.totpSecret
    if (!secret) {
      secret = generateTotpSecret()
      await prisma.user.update({
        where: { id: dbUser.id },
        data: { totpSecret: secret },
      })
    }

    const { qrSetupUrl, qrCodeDataUrl } = await buildQrPayload(dbUser.email, secret)

    return NextResponse.json({
      success: true,
      userId: dbUser.id,
      mfaEnabled: Boolean(dbUser.mfaEnabled),
      email: dbUser.email,
      name: dbUser.name,
      totpSecret: secret,
      qrSetupUrl,
      qrCodeDataUrl,
    })
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Internal Server Error'
    return NextResponse.json({ success: false, error: msg }, { status: 500 })
  }
}

// POST /api/user/mfa — Enable/Disable MFA, regenerate QR secret, or verify a 6-digit code
export async function POST(req: NextRequest) {
  try {
    const authUser = await requireAuth()
    const body = await req.json()
    const parsed = mfaSchema.parse(body)

    const resolved = await resolveTargetUserId(authUser, parsed.userId)
    if ('error' in resolved) {
      return NextResponse.json({ success: false, error: resolved.error }, { status: resolved.status })
    }

    const existing = await prisma.user.findUnique({
      where: { id: resolved.userId },
      select: { id: true, email: true, name: true, mfaEnabled: true, totpSecret: true },
    })

    if (!existing) {
      return NextResponse.json({ success: false, error: 'User not found' }, { status: 404 })
    }

    // Verify 6-digit TOTP code against current secret
    if (parsed.verifyCode !== undefined) {
      const code = parsed.verifyCode.trim()
      if (!existing.totpSecret) {
        return NextResponse.json(
          { success: false, verified: false, error: 'No MFA secret configured yet' },
          { status: 400 }
        )
      }
      const verified = verifyTotp(code, existing.totpSecret)
      if (!verified) {
        return NextResponse.json(
          {
            success: false,
            verified: false,
            error: 'Invalid 6-digit code. Check your device time and try again.',
          },
          { status: 400 }
        )
      }
      return NextResponse.json({
        success: true,
        verified: true,
        message: 'Authenticator code verified successfully!',
      })
    }

    const nextEnabled = parsed.enabled !== undefined ? parsed.enabled : existing.mfaEnabled
    const nextSecret =
      parsed.regenerate || !existing.totpSecret
        ? generateTotpSecret()
        : existing.totpSecret

    const updated = await prisma.user.update({
      where: { id: existing.id },
      data: {
        mfaEnabled: nextEnabled,
        totpSecret: nextSecret,
      },
      select: {
        id: true,
        email: true,
        name: true,
        mfaEnabled: true,
        totpSecret: true,
      },
    })

    try {
      await prisma.auditLog.create({
        data: {
          userId: authUser.id,
          action: parsed.regenerate
            ? 'MFA_SECRET_REGENERATED'
            : nextEnabled
              ? 'MFA_ENABLED'
              : 'MFA_DISABLED',
          entity: 'User',
          entityId: updated.id,
          metadata: {
            targetEmail: updated.email,
            mfaEnabled: updated.mfaEnabled,
          },
        },
      })
    } catch {
      // Non-blocking audit log
    }

    const { qrSetupUrl, qrCodeDataUrl } = await buildQrPayload(updated.email, nextSecret)

    return NextResponse.json({
      success: true,
      userId: updated.id,
      mfaEnabled: updated.mfaEnabled,
      email: updated.email,
      name: updated.name,
      totpSecret: nextSecret,
      qrSetupUrl,
      qrCodeDataUrl,
      message: parsed.regenerate
        ? 'New 2FA QR code generated. Scan it with your authenticator app.'
        : updated.mfaEnabled
          ? 'Two-Factor Authentication (MFA) has been enabled.'
          : 'Two-Factor Authentication (MFA) has been disabled.',
    })
  } catch (err: unknown) {
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { success: false, error: err.errors[0]?.message || 'Invalid input' },
        { status: 400 }
      )
    }
    const msg = err instanceof Error ? err.message : 'Failed to update MFA status'
    return NextResponse.json({ success: false, error: msg }, { status: 500 })
  }
}
