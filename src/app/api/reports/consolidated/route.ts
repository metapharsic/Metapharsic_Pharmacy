import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'

import { requireAnyPermission } from '@/lib/auth/auth-helpers'
import { requireTenantContext } from '@/lib/auth/tenant-context'
import { PERMISSIONS } from '@/lib/constants/permissions'
import { CONSOLIDATION_LEVELS, getConsolidatedReport, type ConsolidationLevel } from '@/lib/reports/consolidated-report-service'
import { withService } from '@/lib/services/with-service'

export const dynamic = 'force-dynamic'

// GET /api/reports/consolidated?from=YYYY-MM-DD&to=YYYY-MM-DD&level=country|legalEntity|region|territory|zone|branch&currency=USD
async function handleGet(req: NextRequest) {
  try {
    await requireAnyPermission([PERMISSIONS.REPORTS_FINANCIAL, PERMISSIONS.REPORTS_SALES])
    const tenant = await requireTenantContext(req)
    if (!tenant.organizationId) throw new Error('Forbidden: open the tenant through support mode to see its reports')
    const p = req.nextUrl.searchParams
    const level = (p.get('level') ?? 'country') as ConsolidationLevel
    if (!CONSOLIDATION_LEVELS.includes(level)) throw new Error('Invalid level')
    const currency = (p.get('currency') ?? 'USD').toUpperCase()
    if (!/^[A-Z]{3}$/.test(currency)) throw new Error('Invalid currency')
    const today = new Date()
    const from = p.get('from') ? new Date(`${p.get('from')}T00:00:00Z`) : new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1))
    const to = p.get('to') ? new Date(`${p.get('to')}T23:59:59.999Z`) : today
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) throw new Error('Invalid date range')
    if (to.getTime() - from.getTime() > 400 * 24 * 60 * 60 * 1000) throw new Error('Invalid date range (max 400 days)')
    const data = await getConsolidatedReport(tenant.organizationId, {
      from,
      to,
      level,
      reportingCurrency: currency,
      branchIds: tenant.territoryLimited ? tenant.orgBranchIds : null,
    })
    return NextResponse.json({ success: true, data: { ...data, territoryLimited: Boolean(tenant.territoryLimited) } })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error'
    const status = message === 'Unauthorized' ? 401 : message.startsWith('Forbidden') ? 403 : message.startsWith('Invalid') ? 400 : 500
    return NextResponse.json({ success: false, error: { code: 'ERROR', message } }, { status })
  }
}

export const GET = withService('consolidated_reports', handleGet)
