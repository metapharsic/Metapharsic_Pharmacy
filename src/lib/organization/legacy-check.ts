import prisma from '@/lib/db/prisma'

// Organizations created before this cutoff retain visibility of pre-existing shared seed registries
// (Categories, HSN/SAC codes, Default Ledgers). Newly onboarded chemist entities start 100% empty.
const LEGACY_ORG_CUTOFF = new Date('2026-11-22T00:00:00.000Z')

export async function isLegacyOrganization(organizationId?: string | null): Promise<boolean> {
  if (!organizationId || organizationId === '__NO_ACCESS__') return false
  try {
    const org = await prisma.organization?.findUnique?.({
      where: { id: organizationId },
      select: { createdAt: true },
    })
    if (!org?.createdAt) return false
    return new Date(org.createdAt).getTime() < LEGACY_ORG_CUTOFF.getTime()
  } catch {
    return false
  }
}
