import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'

import { requirePermission } from '@/lib/auth/auth-helpers'
import { requireTenantContext } from '@/lib/auth/tenant-context'
import { PERMISSIONS } from '@/lib/constants/permissions'
import prisma from '@/lib/db/prisma'
import { getTaxSummary } from '@/lib/tax/tax-rule-service'

const TYPES = ['SALE', 'SALE_RETURN', 'PURCHASE', 'PURCHASE_RETURN']

/**
 * GET /api/tax/summary?from=2026-12-01&to=2026-12-31&type=SALE,SALE_RETURN
 * Tax by component and rate from the tax engine's lines (GST/VAT return basis).
 * Returns are negative, so SALE + SALE_RETURN gives net output tax.
 */
export async function GET(req: NextRequest) {
  try {
    await requirePermission(PERMISSIONS.GST_READ)
    const tenant = await requireTenantContext(req)
    if (!tenant.organizationId) throw new Error('Forbidden: user is not assigned to an organization')
    const sp = new URL(req.url).searchParams
    const now = new Date()
    const from = sp.get('from') ? new Date(`${sp.get('from')}T00:00:00Z`) : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
    const to = sp.get('to') ? new Date(new Date(`${sp.get('to')}T00:00:00Z`).getTime() + 86_400_000) : now
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) throw new Error('Invalid date')
    const types = (sp.get('type') ?? TYPES.join(',')).split(',').filter((t) => TYPES.includes(t))
    const data = await getTaxSummary(prisma, {
      organizationId: tenant.organizationId,
      from,
      to,
      txnTypes: types,
      branchIds: tenant.territoryLimited ? tenant.orgBranchIds : undefined,
    })
    return NextResponse.json({ success: true, data, from: from.toISOString(), to: to.toISOString(), types })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error'
    const status = message === 'Unauthorized' ? 401 : message.startsWith('Forbidden') ? 403 : message.startsWith('Invalid') ? 400 : 500
    return NextResponse.json({ success: false, error: { code: 'ERROR', message } }, { status })
  }
}
