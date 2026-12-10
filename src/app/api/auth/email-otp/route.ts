import crypto from 'crypto'
import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import prisma from '@/lib/db/prisma'
import { sendEmail } from '@/lib/auth/email-service'

export const dynamic = 'force-dynamic'

const sendOtpSchema = z.object({
  email: z.string().trim().email('Enter a valid Gmail or registered email address'),
})

// POST /api/auth/email-otp — Send a 6-digit Login OTP to a registered user's Gmail/email
export async function POST(req: NextRequest) {
  try {
    const body = await req.json()
    const { email } = sendOtpSchema.parse(body)
    const cleanEmail = email.trim().toLowerCase()

    const user = await prisma.user.findFirst({
      where: {
        email: { equals: cleanEmail, mode: 'insensitive' },
      },
      include: {
        organization: true,
        branch: { include: { organization: true } },
      },
    })

    if (!user) {
      return NextResponse.json(
        { success: false, error: 'No active account found for this email address.' },
        { status: 404 }
      )
    }

    if (!user.isActive) {
      return NextResponse.json(
        { success: false, error: 'This account has been deactivated.' },
        { status: 403 }
      )
    }

    const org = user.organization || user.branch?.organization || null
    if (org && org.status === 'SUSPENDED' && !user.isSuperAdmin) {
      return NextResponse.json(
        { success: false, error: 'This Chemist Shop subscription is suspended.' },
        { status: 403 }
      )
    }

    if (user.lockedUntil && user.lockedUntil > new Date() && !user.isSuperAdmin) {
      return NextResponse.json(
        { success: false, error: 'Account is temporarily locked. Try Forgot Password or wait for unlock.' },
        { status: 423 }
      )
    }

    const otp = crypto.randomInt(100000, 999999).toString()
    const hash = crypto.createHash('sha256').update(otp).digest('hex')
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString()

    await prisma.systemSetting.upsert({
      where: {
        category_key: {
          category: 'LOGIN_EMAIL_OTP',
          key: user.id,
        },
      },
      create: {
        category: 'LOGIN_EMAIL_OTP',
        key: user.id,
        value: JSON.stringify({ hash, expiresAt, attempts: 0 }),
        label: `Login OTP for ${user.email}`,
      },
      update: {
        value: JSON.stringify({ hash, expiresAt, attempts: 0 }),
        updatedAt: new Date(),
      },
    })

    const emailResult = await sendEmail({
      to: user.email,
      subject: 'Your PharmaCare Gmail Sign-In OTP Code',
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 500px; margin: 0 auto; padding: 20px; border: 1px solid #e2e8f0; border-radius: 8px;">
          <h2 style="color: #0f766e; margin-top: 0;">Gmail Sign-In Verification</h2>
          <p>Hello <strong>${user.name || user.email}</strong>,</p>
          <p>Use the following 6-digit one-time code to sign in to Metapharsic PharmaCare:</p>
          <div style="background-color: #f0fdfa; border: 1px dashed #0d9488; border-radius: 6px; padding: 16px; text-align: center; margin: 24px 0;">
            <span style="font-size: 32px; font-weight: bold; letter-spacing: 6px; color: #0f766e;">${otp}</span>
          </div>
          <p style="font-size: 13px; color: #64748b;">This code expires in 10 minutes. If you did not request this sign-in, please ignore this email.</p>
        </div>
      `,
    })

    if (!emailResult.success) {
      return NextResponse.json(
        {
          success: false,
          error:
            emailResult.error ||
            'Unable to send login OTP via Gmail SMTP. Check Platform Gmail configuration.',
        },
        { status: 503 }
      )
    }

    const parts = user.email.split('@')
    const maskedEmail =
      parts[0].length > 2
        ? `${parts[0].slice(0, 2)}${'*'.repeat(Math.min(8, parts[0].length - 2))}@${parts[1]}`
        : user.email

    return NextResponse.json({
      success: true,
      message: `A 6-digit sign-in code has been sent to ${maskedEmail}.`,
      maskedEmail,
    })
  } catch (err: any) {
    if (err instanceof z.ZodError) {
      return NextResponse.json(
        { success: false, error: err.errors[0]?.message || 'Invalid email address' },
        { status: 400 }
      )
    }
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to send Gmail Login OTP' },
      { status: 500 }
    )
  }
}
