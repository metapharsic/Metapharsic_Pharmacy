import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'

import { requirePermission } from '@/lib/auth/auth-helpers'
import { requireOrgId } from '@/lib/auth/require-org-id'
import { PERMISSIONS } from '@/lib/constants/permissions'
import { commitScannedInventory } from '@/lib/scanner/auto-inventory-service'
import { missingStripFields } from '@/lib/scanner/strip-check'
import type { CommitInventoryScanInput } from '@/lib/scanner/strip-scanner-types'
import { withService } from '@/lib/services/with-service'

// POST /api/inventory/scan/commit
async function handlePost(req: NextRequest) {
  try {
    const user = await requirePermission(PERMISSIONS.INVENTORY_ADJUST)

    const body = (await req.json()) as CommitInventoryScanInput

    const missing = missingStripFields(body)
    if (missing.length > 0) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'VALIDATION',
            message: `Fill in from the pack first: ${missing.join(', ')}. Nothing was saved.`,
          },
        },
        { status: 400 }
      )
    }

    const result = await commitScannedInventory(body, user.id, requireOrgId(user))

    return NextResponse.json({
      success: true,
      data: result,
      message: result.message,
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error'
    const status = message === 'Unauthorized' ? 401 : message.startsWith('Forbidden') ? 403 : 500
    return NextResponse.json({ success: false, error: { code: 'ERROR', message } }, { status })
  }
}

export const POST = withService('camera_billing', handlePost)
