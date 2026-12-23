/**
 * @jest-environment node
 */
/**
 * Onboarding / SuperAdmin safety rules on real PostgreSQL: no stored passwords, lockout from the
 * login page, bulk provisioning that only fills gaps, right tax country, no made-up staff.
 * Runs only when TEST_DATABASE_URL is set.
 */
import bcrypt from 'bcryptjs'

jest.mock('@auth/prisma-adapter', () => ({ PrismaAdapter: jest.fn() }))
const mockSession = { user: null as null | Record<string, unknown> }
jest.mock('@/lib/auth/auth-helpers', () => ({
  requireSuperAdmin: jest.fn(async () => {
    if (!mockSession.user) throw new Error('Unauthorized')
    if (!mockSession.user.isSuperAdmin) throw new Error('Forbidden: requires Platform Super-Admin privileges')
    return mockSession.user
  }),
}))

import { POST as provisionAllRoute } from '@/app/api/platform/provision-all-admins/route'
import { GET as usersGet, POST as usersPost } from '@/app/api/platform/users/route'
import { buildAuthOptions } from '@/lib/auth/auth-config'
import { executeMultiThreadLogin } from '@/lib/auth/multi-thread-login-service'
import prisma from '@/lib/db/prisma'
import { createBranch, onboardChemistShop } from '@/lib/organization/org-service'
import { getPlatformIAMPolicy } from '@/lib/platform/iam-service'
import { resolveSellerContext } from '@/lib/tax/tax-rule-service'

import { seedSaasControlPlane } from '../../../prisma/seeds/organization'

const d = process.env.TEST_DATABASE_URL ? describe : describe.skip
const TAG = `SAFE${Date.now().toString(36).toUpperCase()}`
const mail = (n: string) => `${n}.${TAG.toLowerCase()}@example.invalid`
const PASSWORD = 'Right-Password-1'

const post = (body: unknown) =>
  usersPost(new Request('http://localhost/api/platform/users', { method: 'POST', body: JSON.stringify(body) }))
const makeOrg = (suffix: string, country: string, currency: string, phone: string | null = null) =>
  prisma.organization.create({
    data: { name: `${TAG} ${suffix}`, code: `${TAG}${suffix}`, slug: `${TAG}${suffix}`.toLowerCase(), country, currency, phone },
  })
const makeUser = (name: string, extra: Record<string, unknown> = {}) =>
  prisma.user.create({
    data: { name, email: mail(name), password: bcrypt.hashSync(PASSWORD, 4), isActive: true, ...extra },
  })

d('onboarding safety', () => {
  let adminId = ''

  beforeAll(async () => {
    await seedSaasControlPlane(prisma)
    await prisma.role.upsert({ where: { name: 'owner' }, update: {}, create: { name: 'owner', displayName: 'Owner' } })
    adminId = (await makeUser('platformadmin', { isSuperAdmin: true })).id
  }, 60000)
  beforeEach(() => {
    mockSession.user = { id: adminId, email: mail('platformadmin'), isSuperAdmin: true }
  })
  afterAll(async () => {
    await prisma.$disconnect()
  })

  const vaultRows = () =>
    prisma.systemSetting.count({ where: { category: { in: ['SUPERADMIN_CREDENTIAL_VAULT', 'CREDENTIAL_VAULT'] } } })

  it('creates an Oman shop from the Users tab with an Oman entity and stores no password', async () => {
    const res = await post({
      action: 'create-user', name: 'Oman Owner', email: mail('omanowner'), password: PASSWORD, territoryCode: 'OM',
      isNewEntity: true, storeCode: `${TAG}U`, roleNames: ['owner'], autoProvision5Phases: false,
    })
    expect(res.status).toBe(200)
    const user = await prisma.user.findUniqueOrThrow({ where: { email: mail('omanowner') } })
    expect(await resolveSellerContext(prisma, user.branchId!)).toMatchObject({ countryCode: 'OM', regime: 'VAT', currency: 'OMR' })
    expect(await prisma.tenantApplication.count({ where: { organizationId: user.organizationId! } })).toBe(1)

    const reset = await post({ action: 'reset-password', userId: user.id, newPassword: 'Another-Password-2' })
    expect(reset.status).toBe(200)
    expect(await reset.text()).not.toContain('Another-Password-2')
    const unlock = await post({ action: 'unlock', userId: user.id })
    expect(await unlock.json()).not.toHaveProperty('activePassword')
    const list = await (await usersGet()).text()
    expect(list).not.toContain('assignedPassword')
    expect(await vaultRows()).toBe(0)
  }, 60000)

  it('adding staff to an existing shop never moves the shop to another country', async () => {
    const org = await makeOrg('ST', 'India', 'INR')
    await prisma.branch.create({ data: { organizationId: org.id, name: 'Main', code: `${TAG}S1`, state: 'Telangana', isHeadOffice: true } })
    const res = await post({
      action: 'create-and-provision', name: 'New Staff', email: mail('newstaff'), password: PASSWORD,
      organizationId: org.id, territoryCode: 'OM', assignedPrivateNode: 'OM', roleNames: ['owner'], autoProvision5Phases: true,
    })
    expect(res.status).toBe(200)
    expect((await res.json()).user).toMatchObject({ territories: ['IN'], assignedPrivateNode: 'IN' })
    expect(await prisma.organization.findUniqueOrThrow({ where: { id: org.id } })).toMatchObject({ country: 'India', currency: 'INR' })
    expect(await prisma.branch.findFirstOrThrow({ where: { organizationId: org.id } })).toMatchObject({ state: 'Telangana' })
    expect(await prisma.organizationSetting.count({ where: { organizationId: org.id } })).toBe(0)
  }, 60000)

  it('taxes extra branches and entity-less branches in the shop country', async () => {
    const org = await makeOrg('BR', 'Sultanate of Oman', 'OMR')
    const bare = await prisma.branch.create({ data: { organizationId: org.id, name: 'Bare', code: `${TAG}B0` } })
    expect(await resolveSellerContext(prisma, bare.id)).toMatchObject({ countryCode: 'OM', currency: 'OMR' })

    const one = await createBranch(org.id, { name: 'One', code: `${TAG}B1` })
    const two = await createBranch(org.id, { name: 'Two', code: `${TAG}B2` })
    expect(one.legalEntityId).toBeTruthy()
    expect(two.legalEntityId).toBe(one.legalEntityId)
    const entities = await prisma.legalEntity.findMany({ where: { organizationId: org.id } })
    expect(entities.map((e) => e.countryCode)).toEqual(['OM'])
  })

  it('sync never adds an India entity to a Gulf shop, and never guesses an unknown country', async () => {
    const gulf = await makeOrg('SY', 'Kingdom of Saudi Arabia', 'SAR')
    const odd = await makeOrg('XX', 'Atlantis', 'XXX')
    await seedSaasControlPlane(prisma)
    await seedSaasControlPlane(prisma)
    const codes = async (organizationId: string) =>
      (await prisma.legalEntity.findMany({ where: { organizationId } })).map((e) => e.countryCode)
    expect(await codes(gulf.id)).toEqual(['SA'])
    expect(await codes(odd.id)).toEqual([])
  }, 60000)

  it('bulk provisioning is SuperAdmin only', async () => {
    mockSession.user = { id: 'x', roles: ['owner'], isSuperAdmin: false }
    expect((await provisionAllRoute()).status).toBe(403)
    mockSession.user = null
    expect((await provisionAllRoute()).status).toBe(401)
  })

  it('bulk provisioning fills gaps only and invents nothing', async () => {
    const org = await makeOrg('BP', 'Kingdom of Bahrain', 'BHD')
    const user = await makeUser('bpstaff', { organizationId: org.id, isSuperAdmin: false })
    const owner = await prisma.role.findUniqueOrThrow({ where: { name: 'owner' } })
    await prisma.userRole.create({ data: { userId: user.id, roleId: owner.id } })
    const custom = { WHATSAPP_API_TOKEN: 'real-token', CURRENCY: 'KEEP', WHATSAPP_ENABLED: 'false' }
    await prisma.organizationSetting.createMany({
      data: Object.entries(custom).map(([key, value]) => ({ organizationId: org.id, key, value })),
    })

    expect((await provisionAllRoute()).status).toBe(200)
    const read = async () =>
      Object.fromEntries(
        (await prisma.organizationSetting.findMany({ where: { organizationId: org.id } })).map((s) => [s.key, s.value])
      )
    const first = await read()
    expect(first).toMatchObject({ ...custom, VAT_REGIME: 'NBR', VAT_RATE: '10' })
    expect(first).not.toHaveProperty('WHATSAPP_PHONE_NUMBER_ID')
    expect(first).not.toHaveProperty('WHATSAPP_OWNER_PHONE')
    expect((await prisma.organization.findUniqueOrThrow({ where: { id: org.id } })).phone).toBeNull()
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).phone).toBeNull()
    const gov = await prisma.systemSetting.findUniqueOrThrow({
      where: { category_key: { category: 'USER_GOVERNANCE', key: user.id } },
    })
    expect(JSON.parse(gov.value)).toMatchObject({ territories: ['BH'], assignedPrivateNode: 'BH' })
    expect(await vaultRows()).toBe(0)

    expect((await provisionAllRoute()).status).toBe(200)
    expect(await read()).toEqual(first)
  }, 60000)

  it('onboarding creates the owner only', async () => {
    const res = await onboardChemistShop({
      name: `${TAG} Shop`, code: `${TAG}S`, adminName: 'Owner', adminEmail: mail('shopowner'),
      adminPassword: PASSWORD, territoryCode: 'OM',
    } as Parameters<typeof onboardChemistShop>[0])
    const users = await prisma.user.findMany({ where: { organizationId: res.organization.id } })
    expect(users.map((u) => u.email)).toEqual([mail('shopowner')])
  }, 60000)

  it('login page locks the account at the policy limit, then starts again after the lock ends', async () => {
    const { maxFailedAttempts: max } = await getPlatformIAMPolicy()
    const user = await makeUser('locked')
    const login = (password: string) => executeMultiThreadLogin({ email: user.email, password })
    const read = () => prisma.user.findUniqueOrThrow({ where: { id: user.id } })

    for (let i = 1; i < max; i++) {
      expect((await login('wrong')).error).toBe('Invalid email or password')
      expect((await read()).failedLoginCount).toBe(i)
    }
    expect((await login('wrong')).error).toMatch(/^Account locked for/)
    expect((await login(PASSWORD)).error).toMatch(/temporarily locked/)

    // the direct next-auth endpoint must not tell a right password from a wrong one while locked
    const provider = buildAuthOptions().providers[0] as unknown as {
      options: { authorize: (c: Record<string, string>) => Promise<unknown> }
    }
    for (const password of [PASSWORD, 'wrong']) {
      await expect(provider.options.authorize({ email: user.email, password })).rejects.toThrow(/temporarily locked/)
    }
    expect(await prisma.auditLog.count({ where: { entityId: user.id, action: 'ACCOUNT_LOCKED' } })).toBe(1)

    await prisma.user.update({ where: { id: user.id }, data: { lockedUntil: new Date(Date.now() - 1000) } })
    expect((await login('wrong')).error).toBe('Invalid email or password')
    expect(await read()).toMatchObject({ failedLoginCount: 1, lockedUntil: null })
    expect((await login(PASSWORD)).success).toBe(true)
    expect(await read()).toMatchObject({ failedLoginCount: 0, lockedUntil: null })
  }, 60000)
})
