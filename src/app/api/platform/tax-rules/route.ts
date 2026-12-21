import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'

import { requireSuperAdmin } from '@/lib/auth/auth-helpers'
import { addTaxRuleVersion, approveTaxRule, listTaxRules } from '@/lib/tax/tax-rule-admin'

function fail(err: unknown) {
  const message = err instanceof Error ? err.message : 'Unknown error'
  const status =
    message === 'Unauthorized' ? 401 : message.startsWith('Forbidden') ? 403 : /^(Invalid|New version|Source|Reviewer)/.test(message) ? 400 : 500
  return NextResponse.json({ success: false, error: { code: 'ERROR', message } }, { status })
}

// GET /api/platform/tax-rules?country=OM
export async function GET(req: NextRequest) {
  try {
    await requireSuperAdmin()
    return NextResponse.json({ success: true, data: await listTaxRules(new URL(req.url).searchParams.get('country') ?? undefined) })
  } catch (err) {
    return fail(err)
  }
}

// POST /api/platform/tax-rules — new version { countryCode, taxCategory, rate, effectiveFrom: 'YYYY-MM-DD', source }
export async function POST(req: NextRequest) {
  try {
    await requireSuperAdmin()
    const b = (await req.json()) as Record<string, unknown>
    const rule = await addTaxRuleVersion({
      countryCode: String(b.countryCode ?? ''),
      taxCategory: String(b.taxCategory ?? ''),
      rate: Number(b.rate),
      effectiveFrom: new Date(`${String(b.effectiveFrom ?? '')}T00:00:00Z`),
      source: String(b.source ?? ''),
    })
    return NextResponse.json({ success: true, data: rule }, { status: 201 })
  } catch (err) {
    return fail(err)
  }
}

// PATCH /api/platform/tax-rules — local reviewer sign-off { id, approvedBy }
export async function PATCH(req: NextRequest) {
  try {
    await requireSuperAdmin()
    const b = (await req.json()) as Record<string, unknown>
    return NextResponse.json({ success: true, data: await approveTaxRule(String(b.id ?? ''), String(b.approvedBy ?? '')) })
  } catch (err) {
    return fail(err)
  }
}
