import { NextResponse } from 'next/server'
import { requireSuperAdmin } from '@/lib/auth/auth-helpers'
import { provisionAllAdmins } from '@/lib/provisioning/bulk-admin-provisioner'

export async function POST() {
  try {
    // Touches every shop on the platform, so a shop owner must never reach it
    await requireSuperAdmin()

    const report = await provisionAllAdmins()

    return NextResponse.json({
      success: true,
      message: `Successfully provisioned ${report.totalOrgs} organizations and ${report.totalAdmins} admin accounts.`,
      report,
    })
  } catch (error: any) {
    const message = error?.message || 'Bulk provisioning failed'
    const status = message === 'Unauthorized' ? 401 : message.startsWith('Forbidden') ? 403 : 500
    if (status === 500) console.error('Bulk provisioning error:', error)
    return NextResponse.json({ error: message }, { status })
  }
}
