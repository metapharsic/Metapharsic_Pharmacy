import { Pos2Client } from '@/components/pos2/pos2-client'
import { getSession } from '@/lib/auth/auth-helpers'
import { PERMISSIONS } from '@/lib/constants/permissions'
import prisma from '@/lib/db/prisma'
import { getAccessibleBranches } from '@/lib/inventory/branch-access'
import { getPosSettings } from '@/lib/settings/settings-service'
import { getBranchMoneyContexts } from '@/lib/tax/tax-rule-service'

export async function Pos2Container() {
  const session = await getSession()
  if (!session?.user) return null
  
  const hasAccess =
    session.user.roles?.includes('owner') ||
    session.user.permissions?.includes(PERMISSIONS.SALES_CREATE)

  if (!hasAccess) {
    return null
  }

  const user = {
    id: session.user.id,
    branchId: session.user.branchId,
    permissions: session.user.permissions,
  }

  const [settings, branches] = await Promise.all([
    getPosSettings(),
    getAccessibleBranches({ id: session.user.id, branchId: session.user.branchId }),
  ])
  // Phase 4: per-branch currency decimals + VAT rate so the bill preview matches the posted bill
  const money = await getBranchMoneyContexts(
    prisma,
    branches.map((b) => b.id)
  )

  return (
    <Pos2Client
      user={user}
      branches={branches.map((b) => ({ id: b.id, name: b.name, code: b.code, money: money[b.id] ?? null }))}
      initialConfig={settings}
    />
  )
}
