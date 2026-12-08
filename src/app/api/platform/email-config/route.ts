import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireSuperAdmin } from '@/lib/auth/auth-helpers'
import {
  getPublicSmtpConfig,
  saveSmtpConfig,
  verifySmtpAndSendTest,
} from '@/lib/auth/email-service'
import prisma from '@/lib/db/prisma'

export const dynamic = 'force-dynamic'

const updateSmtpSchema = z.object({
  host: z.string().trim().min(1, 'SMTP host is required').default('smtp.gmail.com'),
  port: z.coerce.number().int().min(1).max(65535).default(587),
  user: z.string().trim().email('Enter a valid Gmail or SMTP email address'),
  password: z.string().optional(),
  from: z.string().trim().optional(),
  fromName: z.string().trim().min(1, 'Sender name is required').max(100).default('Metapharsic PharmaCare'),
  enabled: z.boolean().default(true),
})

const testSmtpSchema = z.object({
  testTo: z.union([z.string().trim().email('Enter a valid recipient email'), z.literal('')]).optional(),
})

function handleAuthError(err: any, fallbackMessage: string) {
  if (err instanceof z.ZodError) {
    return NextResponse.json(
      { success: false, error: err.errors[0]?.message || 'Invalid SMTP configuration' },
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

// GET /api/platform/email-config - Retrieve active Gmail / SMTP configuration (password masked)
export async function GET() {
  try {
    await requireSuperAdmin()
    const config = await getPublicSmtpConfig()
    return NextResponse.json({ success: true, config })
  } catch (err: any) {
    return handleAuthError(err, 'Failed to load SMTP configuration')
  }
}

// PUT /api/platform/email-config - Save Gmail / SMTP configuration to SystemSetting
export async function PUT(req: NextRequest) {
  try {
    const superAdmin = await requireSuperAdmin()
    const body = await req.json()
    const parsed = updateSmtpSchema.parse(body)

    const resolvedFrom = parsed.from && parsed.from.length > 0 ? parsed.from : parsed.user
    if (resolvedFrom && !z.string().email().safeParse(resolvedFrom).success) {
      return NextResponse.json(
        { success: false, error: 'Sender "From" address must be a valid email' },
        { status: 400 }
      )
    }

    const updated = await saveSmtpConfig({
      host: parsed.host,
      port: parsed.port,
      user: parsed.user,
      password: parsed.password,
      from: resolvedFrom,
      fromName: parsed.fromName,
      enabled: parsed.enabled,
    })

    try {
      await prisma.auditLog.create({
        data: {
          action: 'PLATFORM_SMTP_CONFIG_UPDATE',
          entity: 'SystemSetting',
          entityId: 'smtp',
          userId: superAdmin.id,
          newData: {
            host: updated.host,
            port: updated.port,
            user: updated.user,
            from: updated.from,
            fromName: updated.fromName,
            enabled: updated.enabled,
            hasPassword: updated.hasPassword,
          },
        },
      })
    } catch {
      // Non-blocking audit log
    }

    return NextResponse.json({
      success: true,
      config: updated,
      message: 'Gmail / SMTP configuration saved successfully.',
    })
  } catch (err: any) {
    return handleAuthError(err, 'Failed to save SMTP configuration')
  }
}

// POST /api/platform/email-config - Verify SMTP credentials and optionally send a test email
export async function POST(req: NextRequest) {
  try {
    await requireSuperAdmin()
    const body = await req.json().catch(() => ({}))
    const parsed = testSmtpSchema.parse(body)

    const result = await verifySmtpAndSendTest(parsed.testTo || undefined)
    if (!result.success) {
      return NextResponse.json(result, { status: 400 })
    }
    return NextResponse.json(result)
  } catch (err: any) {
    return handleAuthError(err, 'Failed to verify SMTP connection')
  }
}
