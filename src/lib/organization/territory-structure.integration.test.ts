/**
 * @jest-environment node
 */
/**
 * Phase 1 — territory structure and territory-manager branch scope on real PostgreSQL.
 * Runs only when TEST_DATABASE_URL is set (see tenant-rls.integration.test.ts).
 */
import prisma from '@/lib/db/prisma'
import {
  assignBranchToZone,
  createStructureNode,
  deleteStructureNode,
  getManagedBranchIds,
  getOrganizationStructure,
} from '@/lib/organization/territory-structure-service'

const RUN = Boolean(process.env.TEST_DATABASE_URL)
const d = RUN ? describe : describe.skip

const ORG = 'terr-test-org'
const OTHER = 'terr-test-other'
const MANAGER = 'terr-test-manager'

async function cleanup() {
  await prisma.branch.deleteMany({ where: { organizationId: { in: [ORG, OTHER] } } })
  await prisma.zone.deleteMany({ where: { organizationId: { in: [ORG, OTHER] } } })
  await prisma.territory.deleteMany({ where: { organizationId: { in: [ORG, OTHER] } } })
  await prisma.region.deleteMany({ where: { organizationId: { in: [ORG, OTHER] } } })
  await prisma.user.deleteMany({ where: { id: MANAGER } })
  await prisma.organization.deleteMany({ where: { id: { in: [ORG, OTHER] } } })
}

d('territory structure (Phase 1)', () => {
  beforeAll(async () => {
    await cleanup()
    await prisma.country.upsert({
      where: { code: 'IN' },
      update: {},
      create: { code: 'IN', name: 'India', currency: 'INR', currencyDecimals: 2, timezone: 'Asia/Kolkata', taxRegime: 'GST' },
    })
    await prisma.organization.createMany({ data: [{ id: ORG, name: 'Terr Org' }, { id: OTHER, name: 'Other Org' }] })
    await prisma.user.create({ data: { id: MANAGER, email: 'terr-manager@example.invalid', name: 'TM', organizationId: ORG } })
    await prisma.branch.createMany({
      data: [
        { id: 'terr-b1', name: 'B1', organizationId: ORG },
        { id: 'terr-b2', name: 'B2', organizationId: ORG },
        { id: 'terr-bx', name: 'BX', organizationId: OTHER },
      ],
    })
  })

  afterAll(async () => {
    await cleanup()
    await prisma.$disconnect()
  })

  it('builds region → territory → zone and scopes a zone manager to its branches', async () => {
    const region = await createStructureNode(ORG, { level: 'region', code: 'south', name: 'South', countryCode: 'IN' })
    expect(region.code).toBe('SOUTH')
    const territory = await createStructureNode(ORG, { level: 'territory', code: 'TS', name: 'Telangana', parentId: region.id })
    const zone = await createStructureNode(ORG, {
      level: 'zone', code: 'HYD', name: 'Hyderabad', parentId: territory.id, managerUserId: MANAGER,
    })
    await assignBranchToZone(ORG, 'terr-b1', zone.id)

    expect(await getManagedBranchIds(MANAGER, ORG)).toEqual(['terr-b1'])
    const tree = await getOrganizationStructure(ORG)
    expect(tree.regions[0].territories[0].zones[0].branches.map((b) => b.id)).toEqual(['terr-b1'])
  })

  it('refuses cross-organization parents, branches and managers', async () => {
    const zone = await prisma.zone.findFirstOrThrow({ where: { organizationId: ORG } })
    await expect(assignBranchToZone(OTHER, 'terr-b2', zone.id)).rejects.toThrow(/Zone not found/)
    await expect(assignBranchToZone(ORG, 'terr-bx', zone.id)).rejects.toThrow(/Branch not found/)
    const territory = await prisma.territory.findFirstOrThrow({ where: { organizationId: ORG } })
    await expect(
      createStructureNode(OTHER, { level: 'zone', code: 'X', name: 'X', parentId: territory.id })
    ).rejects.toThrow(/Territory not found/)
    const otherRegion = await createStructureNode(OTHER, { level: 'region', code: 'R', name: 'R', countryCode: 'IN' })
    await expect(
      createStructureNode(OTHER, { level: 'territory', code: 'T', name: 'T', parentId: otherRegion.id, managerUserId: MANAGER })
    ).rejects.toThrow(/Manager not found/)
  })

  it('users who manage nothing keep their normal scope', async () => {
    expect(await getManagedBranchIds('nobody', ORG)).toBeNull()
  })

  it('will not delete a zone that still has branches', async () => {
    const zone = await prisma.zone.findFirstOrThrow({ where: { organizationId: ORG } })
    await expect(deleteStructureNode(ORG, 'zone', zone.id)).rejects.toThrow(/still has branches/)
  })
})
