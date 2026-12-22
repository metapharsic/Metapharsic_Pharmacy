import { NextResponse } from 'next/server'

import { requireSuperAdmin } from '@/lib/auth/auth-helpers'
import {
  getOrganizationSubscriptions,
  assignNewLicenseKey,
  completePaymentAndAutoRenewLicense,
  sendSubscriptionExpiryNotice,
} from '@/lib/platform/platform-licensing-service'
import { TenantClosedError } from '@/lib/platform/tenant-subscription-service'

const STILL_SUSPENDED = ' The shop is still suspended. Activate it in the Shops tab.'

export async function GET() {
  try {
    await requireSuperAdmin()

    const subscriptions = await getOrganizationSubscriptions()

    return NextResponse.json({
      success: true,
      subscriptions,
    })
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : ''
    const isAuth = message === 'Unauthorized'
    const isForbidden = message.includes('Forbidden') || message.includes('privilege')

    return NextResponse.json(
      {
        success: false,
        error: message || 'Failed to fetch subscriptions',
      },
      { status: isAuth ? 401 : isForbidden ? 403 : 500 }
    )
  }
}

export async function POST(req: Request) {
  try {
    const superAdmin = await requireSuperAdmin()
    const body = (await req.json()) as {
      action?: string
      organizationId?: string
      amount?: number | string
      durationDays?: number | string
      paymentReference?: string
      paymentMethod?: string
    }
    const { action, organizationId } = body

    if (!organizationId) {
      return NextResponse.json({ error: 'Organization ID is required' }, { status: 400 })
    }

    // ─────────────────────────────────────────────────────────────
    // ACTION 1: GENERATE NEW LICENSE KEY
    // ─────────────────────────────────────────────────────────────
    if (action === 'generate-license') {
      const { durationDays = 30 } = body
      const res = await assignNewLicenseKey(organizationId, Number(durationDays), superAdmin.id)
      return NextResponse.json({
        success: true,
        message: `New license key generated: ${res.licenseKey}.${res.suspended ? STILL_SUSPENDED : ''}`,
        ...res,
      })
    }

    // ─────────────────────────────────────────────────────────────
    // ACTION 2: PROCESS PAYMENT & AUTO-RENEW LICENSE
    // ─────────────────────────────────────────────────────────────
    if (action === 'process-payment') {
      const { amount = 2999, durationDays = 30, paymentReference, paymentMethod } = body
      const res = await completePaymentAndAutoRenewLicense({
        organizationId,
        amount: Number(amount),
        durationDays: Number(durationDays),
        paymentReference,
        paymentMethod,
        actorId: superAdmin.id,
      })
      return NextResponse.json({
        ...res,
        message: `Payment registered and license automatically renewed with key: ${res.licenseKey}.${res.suspended ? STILL_SUSPENDED : ''}`,
      })
    }

    // ─────────────────────────────────────────────────────────────
    // ACTION 3: SEND EXPIRY / PAYMENT NOTICE
    // ─────────────────────────────────────────────────────────────
    if (action === 'send-expiry-notice') {
      const res = await sendSubscriptionExpiryNotice(organizationId)
      return NextResponse.json(res)
    }

    return NextResponse.json({ error: 'Invalid action' }, { status: 400 })
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : ''
    const isAuth = message === 'Unauthorized'
    const isForbidden = message.includes('Forbidden') || message.includes('privilege')

    return NextResponse.json(
      {
        success: false,
        error: message || 'Subscription operation failed',
      },
      { status: isAuth ? 401 : isForbidden ? 403 : error instanceof TenantClosedError ? 409 : 500 }
    )
  }
}
