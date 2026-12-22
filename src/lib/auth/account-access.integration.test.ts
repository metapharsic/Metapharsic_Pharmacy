/**
 * @jest-environment node
 */
/**
 * A signed-in user loses access as soon as the shop or account does, and a temporary password must
 * be replaced first. Real PostgreSQL; runs only when TEST_DATABASE_URL is set.
 */
import bcrypt from 'bcryptjs'

jest.mock('@auth/prisma-adapter', () => ({ PrismaAdapter: jest.fn() }))
const mockToken = { userId: '' }
jest.mock('next-auth', () => ({
  getServerSession: jest.fn(async () => ({
    expires: '2099-01-01',
    user: { id: mockToken.userId, roles: ['owner'], permissions: [], organization: { status: 'ACTIVE' } },
  })),
}))

import { POST as changePassword } from '@/app/api/auth/change-password/route'
import { POST as resetPassword } from '@/app/api/reset-password/route'
import { accessRedirect, getAccessState, getSession } from '@/lib/auth/auth-helpers'
import { executeMultiThreadLogin } from '@/lib/auth/multi-thread-login-service'
import { getTenantContext } from '@/lib/auth/tenant-context'
import prisma from '@/lib/db/prisma'

const d = process.env.TEST_DATABASE_URL ? describe : describe.skip
const TAG = `ACC${Date.now().toString(36).toUpperCase()}`
const email = `owner.${TAG.toLowerCase()}@example.invalid`
const TEMP = 'Temporary-1'
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000)
const post = (body: unknown) => new Request('http://localhost/x', { method: 'POST', body: JSON.stringify(body) })

d('access of a signed-in user', () => {
  let orgId = ''

  beforeAll(async () => {
    const org = await prisma.organization.create({ data: { name: TAG, code: TAG, slug: TAG.toLowerCase() } })
    orgId = org.id
    const user = await prisma.user.create({
      data: { name: 'Owner', email, organizationId: orgId, password: bcrypt.hashSync(TEMP, 4) },
    })
    mockToken.userId = user.id
  })
  afterAll(async () => {
    await prisma.auditLog.deleteMany({ where: { userId: mockToken.userId } })
    await prisma.passwordResetToken.deleteMany({ where: { userId: mockToken.userId } })
    await prisma.user.delete({ where: { id: mockToken.userId } })
    await prisma.organization.delete({ where: { id: orgId } })
    await prisma.$disconnect()
  })
  afterEach(async () => {
    await prisma.organization.update({ where: { id: orgId }, data: { status: 'ACTIVE', subscriptionExpiresAt: null } })
    await prisma.user.update({ where: { id: mockToken.userId }, data: { isActive: true, mustChangePassword: false } })
  })

  const expectBlocked = async (redirect: string) => {
    expect(await getSession()).toBeNull()
    expect(await getTenantContext()).toBeNull()
    expect(accessRedirect(await getAccessState())).toBe(redirect)
  }

  it('works for an active shop', async () => {
    expect((await getSession())?.user.id).toBe(mockToken.userId)
    expect((await getTenantContext())?.organizationId).toBe(orgId)
    expect((await executeMultiThreadLogin({ email, password: TEMP })).success).toBe(true)
  })

  it.each([
    ['suspended shop', { status: 'SUSPENDED' }, 'OrganizationSuspended', /suspended/],
    ['expired status', { status: 'EXPIRED' }, 'SubscriptionExpired', /expired/],
    ['end date and grace over', { subscriptionExpiresAt: daysAgo(8) }, 'SubscriptionExpired', /expired/],
  ])('stops open sessions and new logins: %s', async (_name, data, code, message) => {
    await prisma.organization.update({ where: { id: orgId }, data })
    await expectBlocked(`/login?error=${code}`)
    expect((await executeMultiThreadLogin({ email, password: TEMP })).error).toMatch(message)
  })

  it('keeps working in the grace days, with the fresh end date in the session', async () => {
    await prisma.organization.update({ where: { id: orgId }, data: { subscriptionExpiresAt: daysAgo(3) } })
    expect((await getSession())?.user.organization?.subscriptionExpiresAt).toBeTruthy()
  })

  it('stops a deactivated user, who cannot switch the account back on by resetting the password', async () => {
    await prisma.user.update({ where: { id: mockToken.userId }, data: { isActive: false } })
    await expectBlocked('/login?error=AccountInactive')
    await prisma.passwordResetToken.create({
      data: { token: '123456', userId: mockToken.userId, expiresAt: new Date(Date.now() + 60_000) },
    })
    const res = await resetPassword(post({ action: 'verify-reset', identifier: email, otp: '123456', newPassword: TEMP }))
    expect(res.status).toBe(200)
    expect((await prisma.user.findUniqueOrThrow({ where: { id: mockToken.userId } })).isActive).toBe(false)
  })

  it('forces a new password before anything else', async () => {
    expect((await changePassword(post({ newPassword: 'Brand-New-2' }))).status).toBe(403)

    await prisma.user.update({ where: { id: mockToken.userId }, data: { mustChangePassword: true } })
    await expectBlocked('/change-password')
    expect((await changePassword(post({ newPassword: 'short' }))).status).toBe(400)
    expect((await changePassword(post({ newPassword: TEMP }))).status).toBe(400)
    await expectBlocked('/change-password')

    expect((await changePassword(post({ newPassword: 'Brand-New-2' }))).status).toBe(200)
    expect((await getSession())?.user.id).toBe(mockToken.userId)
    expect((await executeMultiThreadLogin({ email, password: 'Brand-New-2' })).success).toBe(true)
  })
})
