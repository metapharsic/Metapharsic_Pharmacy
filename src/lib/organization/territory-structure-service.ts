/**
 * Operational structure of a tenant: Region → Territory → Zone → Branch
 * (Phase 1, workbook §2 "territory, zone and branch are operational scopes").
 *
 * Every function takes the caller's organizationId and only touches rows of
 * that organization. Names and codes are free text so each customer can use its
 * own wording; tax and currency come from the legal entity, never from here.
 */
import prisma from '@/lib/db/prisma'

export type StructureLevel = 'region' | 'territory' | 'zone'

export interface CreateStructureNodeInput {
  level: StructureLevel
  code: string
  name: string
  parentId?: string | null
  countryCode?: string | null
  managerUserId?: string | null
}

export interface UpdateStructureNodeInput {
  name?: string
  managerUserId?: string | null
}

const CODE_PATTERN = /^[A-Z0-9][A-Z0-9_-]{0,19}$/

export class StructureValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'StructureValidationError'
  }
}

function normalizeCode(code: string): string {
  const value = (code ?? '').trim().toUpperCase()
  if (!CODE_PATTERN.test(value)) {
    throw new StructureValidationError('Invalid code: use 1-20 letters, digits, "-" or "_"')
  }
  return value
}

function normalizeName(name: string): string {
  const value = (name ?? '').trim()
  if (!value || value.length > 100) {
    throw new StructureValidationError('Invalid name: 1-100 characters required')
  }
  return value
}

async function assertManagerInOrg(organizationId: string, managerUserId?: string | null) {
  if (!managerUserId) return
  const user = await prisma.user.findFirst({
    where: { id: managerUserId, organizationId, isActive: true },
    select: { id: true },
  })
  if (!user) throw new StructureValidationError('Manager not found in this organization')
}

export async function getOrganizationStructure(organizationId: string) {
  const [regions, branches, countries, users] = await Promise.all([
    prisma.region.findMany({
      where: { organizationId },
      orderBy: { code: 'asc' },
      include: {
        territories: {
          orderBy: { code: 'asc' },
          include: {
            zones: {
              orderBy: { code: 'asc' },
              include: { branches: { select: { id: true, name: true, code: true } } },
            },
          },
        },
      },
    }),
    prisma.branch.findMany({
      where: { organizationId, isActive: true },
      select: { id: true, name: true, code: true, zoneId: true },
      orderBy: { name: 'asc' },
    }),
    prisma.country.findMany({
      select: { code: true, name: true },
      orderBy: [{ launchOrder: 'asc' }, { code: 'asc' }],
    }),
    prisma.user.findMany({
      where: { organizationId, isActive: true },
      select: { id: true, name: true, email: true },
      orderBy: { name: 'asc' },
    }),
  ])
  return { regions, branches, countries, users }
}

export async function createStructureNode(organizationId: string, input: CreateStructureNodeInput) {
  const code = normalizeCode(input.code)
  const name = normalizeName(input.name)
  await assertManagerInOrg(organizationId, input.managerUserId)

  if (input.level === 'region') {
    const countryCode = (input.countryCode ?? '').trim().toUpperCase()
    const country = countryCode
      ? await prisma.country.findUnique({ where: { code: countryCode }, select: { code: true } })
      : null
    if (!country) throw new StructureValidationError('Invalid country for region')
    return prisma.region.create({ data: { organizationId, countryCode, code, name } })
  }

  if (input.level === 'territory') {
    const region = input.parentId
      ? await prisma.region.findFirst({ where: { id: input.parentId, organizationId }, select: { id: true } })
      : null
    if (!region) throw new StructureValidationError('Region not found in this organization')
    return prisma.territory.create({
      data: { organizationId, regionId: region.id, code, name, managerUserId: input.managerUserId ?? null },
    })
  }

  if (input.level === 'zone') {
    const territory = input.parentId
      ? await prisma.territory.findFirst({ where: { id: input.parentId, organizationId }, select: { id: true } })
      : null
    if (!territory) throw new StructureValidationError('Territory not found in this organization')
    return prisma.zone.create({
      data: { organizationId, territoryId: territory.id, code, name, managerUserId: input.managerUserId ?? null },
    })
  }

  throw new StructureValidationError('Invalid level')
}

export async function updateStructureNode(
  organizationId: string,
  level: StructureLevel,
  id: string,
  input: UpdateStructureNodeInput
) {
  const data: { name?: string; managerUserId?: string | null } = {}
  if (input.name !== undefined) data.name = normalizeName(input.name)
  if (input.managerUserId !== undefined) {
    if (level === 'region') throw new StructureValidationError('Regions have no manager')
    await assertManagerInOrg(organizationId, input.managerUserId)
    data.managerUserId = input.managerUserId || null
  }

  const where = { id, organizationId }
  const result =
    level === 'region'
      ? await prisma.region.updateMany({ where, data: { name: data.name } })
      : level === 'territory'
        ? await prisma.territory.updateMany({ where, data })
        : level === 'zone'
          ? await prisma.zone.updateMany({ where, data })
          : null
  if (!result) throw new StructureValidationError('Invalid level')
  if (result.count === 0) throw new StructureValidationError(`${level} not found in this organization`)
}

/** Deletes an empty node. Children and assigned branches must be moved first. */
export async function deleteStructureNode(organizationId: string, level: StructureLevel, id: string) {
  const where = { id, organizationId }
  if (level === 'region') {
    if (await prisma.territory.count({ where: { regionId: id, organizationId } })) {
      throw new StructureValidationError('Region still has territories')
    }
    const res = await prisma.region.deleteMany({ where })
    if (res.count === 0) throw new StructureValidationError('region not found in this organization')
    return
  }
  if (level === 'territory') {
    if (await prisma.zone.count({ where: { territoryId: id, organizationId } })) {
      throw new StructureValidationError('Territory still has zones')
    }
    const res = await prisma.territory.deleteMany({ where })
    if (res.count === 0) throw new StructureValidationError('territory not found in this organization')
    return
  }
  if (level === 'zone') {
    if (await prisma.branch.count({ where: { zoneId: id, organizationId } })) {
      throw new StructureValidationError('Zone still has branches')
    }
    const res = await prisma.zone.deleteMany({ where })
    if (res.count === 0) throw new StructureValidationError('zone not found in this organization')
    return
  }
  throw new StructureValidationError('Invalid level')
}

export async function assignBranchToZone(organizationId: string, branchId: string, zoneId: string | null) {
  if (zoneId) {
    const zone = await prisma.zone.findFirst({ where: { id: zoneId, organizationId }, select: { id: true } })
    if (!zone) throw new StructureValidationError('Zone not found in this organization')
  }
  const res = await prisma.branch.updateMany({
    where: { id: branchId, organizationId },
    data: { zoneId: zoneId || null },
  })
  if (res.count === 0) throw new StructureValidationError('Branch not found in this organization')
}

/**
 * Branches a territory or zone manager may see. Returns null when the user
 * manages nothing, meaning "no territory limit" (normal staff keep their
 * branch / organization scope).
 */
export async function getManagedBranchIds(userId: string, organizationId: string): Promise<string[] | null> {
  const [zones, territories] = await Promise.all([
    prisma.zone.findMany({ where: { organizationId, managerUserId: userId }, select: { id: true } }),
    prisma.territory.findMany({
      where: { organizationId, managerUserId: userId },
      select: { zones: { select: { id: true } } },
    }),
  ])
  if (zones.length === 0 && territories.length === 0) return null
  const zoneIds = new Set<string>(zones.map((z) => z.id))
  for (const t of territories) for (const z of t.zones) zoneIds.add(z.id)
  if (zoneIds.size === 0) return []
  const branches = await prisma.branch.findMany({
    where: { organizationId, isActive: true, zoneId: { in: [...zoneIds] } },
    select: { id: true },
  })
  return branches.map((b) => b.id)
}
