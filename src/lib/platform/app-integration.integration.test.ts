/**
 * @jest-environment node
 */
/**
 * Phase 6 exit gate — another application (SmartMart AI, ETP, ...) shares the
 * platform's identity, subscriptions, audit and monitoring without seeing more
 * than it should. Real PostgreSQL; runs only when TEST_DATABASE_URL is set.
 */
import prisma from '@/lib/db/prisma'
import { recordExternalHeartbeat } from '@/lib/platform/app-heartbeat-service'
import {
  authenticateAppKey,
  createApiKey,
  createLaunchTicket,
  evaluateEntitlement,
  exchangeLaunchTicket,
  getEntitlement,
  ingestAppAudit,
  listLaunchableApps,
  resolveAppRole,
  revokeApiKey,
  setTenantApplication,
  setUserAppAccess,
  validateAppUrl,
} from '@/lib/platform/app-integration-service'

const RUN = Boolean(process.env.TEST_DATABASE_URL)
const d = RUN ? describe : describe.skip

const APP = 'P6TAPP'
const APP2 = 'P6TOTHER'
const ORG = 'p6t-org'
const ORG2 = 'p6t-org2'
const OWNER = 'p6t-owner'
const STAFF = 'p6t-staff'
const OTHER = 'p6t-other'

describe('Phase 6 — pure rules', () => {
  it('entitlement needs an active app, active tenant, ACTIVE/TRIAL subscription not past its end', () => {
    const now = new Date('2026-12-21T00:00:00Z')
    const app = { isActive: true }
    const org = { status: 'ACTIVE' }
    expect(evaluateEntitlement({ status: 'ACTIVE', endsAt: null }, org, app, now).entitled).toBe(true)
    expect(evaluateEntitlement({ status: 'TRIAL', endsAt: new Date('2027-01-01') }, org, app, now).entitled).toBe(true)
    expect(evaluateEntitlement(null, org, app, now).reason).toBe('NOT_SUBSCRIBED')
    expect(evaluateEntitlement({ status: 'SUSPENDED', endsAt: null }, org, app, now).reason).toBe('SUBSCRIPTION_SUSPENDED')
    expect(evaluateEntitlement({ status: 'ACTIVE', endsAt: new Date('2026-12-01') }, org, app, now).reason).toBe('SUBSCRIPTION_EXPIRED')
    expect(evaluateEntitlement({ status: 'ACTIVE', endsAt: null }, { status: 'SUSPENDED' }, app, now).reason).toBe('TENANT_SUSPENDED')
    expect(evaluateEntitlement({ status: 'ACTIVE', endsAt: null }, org, { isActive: false }, now).reason).toBe('APP_INACTIVE')
  })
  it('app address must be https (localhost http allowed), no user info', () => {
    expect(validateAppUrl('https://smartmart.example.com/')).toBe('https://smartmart.example.com')
    expect(validateAppUrl('http://localhost:4000')).toBe('http://localhost:4000')
    expect(() => validateAppUrl('http://smartmart.example.com')).toThrow('https')
    expect(() => validateAppUrl('https://u:p@x.example.com')).toThrow('user info')
    expect(validateAppUrl('')).toBeNull()
  })
})

async function cleanup() {
  const apps = await prisma.application.findMany({ where: { code: { in: [APP, APP2] } }, select: { id: true } })
  const appIds = apps.map((a) => a.id)
  await prisma.appLaunchTicket.deleteMany({ where: { applicationId: { in: appIds } } })
  await prisma.userApplicationAccess.deleteMany({ where: { applicationId: { in: appIds } } })
  await prisma.auditLog.deleteMany({ where: { OR: [{ entity: { startsWith: `${APP}:` } }, { userId: { in: [OWNER, STAFF, OTHER] } }] } })
  await prisma.tenantApplication.deleteMany({ where: { applicationId: { in: appIds } } })
  await prisma.plan.deleteMany({ where: { applicationId: { in: appIds } } })
  await prisma.application.deleteMany({ where: { id: { in: appIds } } })
  await prisma.userRole.deleteMany({ where: { userId: { in: [OWNER, STAFF, OTHER] } } })
  await prisma.user.deleteMany({ where: { id: { in: [OWNER, STAFF, OTHER] } } })
  await prisma.legalEntity.deleteMany({ where: { organizationId: { in: [ORG, ORG2] } } })
  await prisma.organization.deleteMany({ where: { id: { in: [ORG, ORG2] } } })
}

d('Phase 6 — app integration (real PostgreSQL)', () => {
  let appId = ''
  let app2Id = ''
  let planId = ''
  const owner = { id: OWNER, organizationId: ORG, roles: ['owner'] }
  const staff = { id: STAFF, organizationId: ORG, roles: ['cashier'] }

  beforeAll(async () => {
    await cleanup()
    const role = await prisma.role.upsert({ where: { name: 'owner' }, create: { name: 'owner', displayName: 'Owner / Admin', isSystem: true }, update: {} })
    await prisma.organization.create({ data: { id: ORG, name: 'P6 Chemist' } })
    await prisma.organization.create({ data: { id: ORG2, name: 'P6 Other Chemist' } })
    await prisma.user.create({ data: { id: OWNER, email: 'p6t-owner@example.invalid', name: 'Owner', organizationId: ORG, isActive: true } })
    await prisma.user.create({ data: { id: STAFF, email: 'p6t-staff@example.invalid', name: 'Staff', organizationId: ORG, isActive: true } })
    await prisma.user.create({ data: { id: OTHER, email: 'p6t-other@example.invalid', name: 'Other', organizationId: ORG2, isActive: true } })
    await prisma.userRole.create({ data: { userId: OWNER, roleId: role.id } })
    await prisma.legalEntity.create({ data: { organizationId: ORG, countryCode: 'IN', legalName: 'P6 Chemist Pvt Ltd', currency: 'INR' } })
    const app = await prisma.application.create({ data: { code: APP, name: 'P6 Test App', baseUrl: 'https://p6.example.com', status: 'HEALTHY' } })
    const app2 = await prisma.application.create({ data: { code: APP2, name: 'P6 Other App', baseUrl: 'https://p6o.example.com' } })
    appId = app.id
    app2Id = app2.id
    planId = (await prisma.plan.create({ data: { applicationId: app.id, code: 'PRO', name: 'Pro', currency: 'INR', userLimit: 5 } })).id
  })
  afterAll(async () => {
    await cleanup()
    await prisma.$disconnect()
  })

  it('per-app API keys: hashed, scoped, revocable', async () => {
    const k = await createApiKey(APP, 'test', null, ['sso', 'audit', 'heartbeat'])
    expect(k.key.startsWith('mpk_p6tapp_')).toBe(true)
    const stored = await prisma.appApiKey.findUnique({ where: { id: k.id } })
    expect(stored?.keyHash).not.toContain(k.key.slice(12)) // raw key never stored
    expect(await authenticateAppKey(k.key, 'sso')).toMatchObject({ applicationCode: APP })
    expect(await authenticateAppKey(k.key, 'entitlements')).toBeNull() // scope not granted
    expect(await authenticateAppKey(`${k.key}x`, 'sso')).toBeNull()
    expect(await authenticateAppKey('mpk_forged', 'sso')).toBeNull()
    await revokeApiKey(k.id)
    expect(await authenticateAppKey(k.key, 'sso')).toBeNull()
  })

  it('tenant without the app cannot open it; after subscription the owner can', async () => {
    await expect(createLaunchTicket(owner, APP)).rejects.toThrow('NOT_SUBSCRIBED')
    await setTenantApplication({ organizationId: ORG, applicationCode: APP, planId, status: 'TRIAL', endsAt: new Date(Date.now() + 86400000) })
    await expect(setTenantApplication({ organizationId: ORG, applicationCode: APP2, planId })).rejects.toThrow('Invalid plan')
    const ent = await getEntitlement(ORG, appId)
    expect(ent).toMatchObject({ entitled: true, status: 'TRIAL', plan: { code: 'PRO', userLimit: 5 } })
    const list = await listLaunchableApps(owner)
    expect(list.find((a) => a.code === APP)).toMatchObject({ canOpen: true })
    expect(list.find((a) => a.code === APP2)).toMatchObject({ canOpen: false, reason: 'NOT_SUBSCRIBED' })
  })

  it('staff need a role from their own owner; other tenants cannot grant it', async () => {
    expect(await resolveAppRole(staff, appId)).toBeNull()
    await expect(createLaunchTicket(staff, APP)).rejects.toThrow('NO_APP_ROLE')
    await expect(setUserAppAccess({ userId: STAFF, applicationCode: APP, role: 'USER', actingOrgId: ORG2 })).rejects.toThrow('another tenant')
    await setUserAppAccess({ userId: STAFF, applicationCode: APP, role: 'MANAGER', actingOrgId: ORG })
    expect(await resolveAppRole(staff, appId)).toBe('MANAGER')
    await setUserAppAccess({ userId: STAFF, applicationCode: APP, role: 'USER', isActive: false, actingOrgId: ORG })
    expect(await resolveAppRole(staff, appId)).toBeNull()
  })

  it('launch code works once, only for its own app, and returns user + tenant + plan', async () => {
    const t = await createLaunchTicket(owner, APP)
    const code = new URL(t.url).searchParams.get('code')!
    expect(t.url.startsWith('https://p6.example.com/sso/platform-callback?code=')).toBe(true)
    expect(await exchangeLaunchTicket(app2Id, code)).toBeNull() // another app's key cannot use it
    const id = await exchangeLaunchTicket(appId, code)
    expect(id).toMatchObject({
      user: { id: OWNER, appRole: 'ADMIN' },
      tenant: { id: ORG, name: 'P6 Chemist' },
      entitlement: { status: 'TRIAL', plan: { code: 'PRO' } },
    })
    expect(id!.tenant.legalEntities).toHaveLength(1)
    expect(await exchangeLaunchTicket(appId, code)).toBeNull() // single use
  })

  it('expired codes and codes for a tenant that lost the app are refused', async () => {
    const t = await createLaunchTicket(owner, APP)
    const code = new URL(t.url).searchParams.get('code')!
    await prisma.appLaunchTicket.updateMany({ where: { applicationId: appId, usedAt: null }, data: { expiresAt: new Date(Date.now() - 1000) } })
    expect(await exchangeLaunchTicket(appId, code)).toBeNull()
    const t2 = await createLaunchTicket(owner, APP)
    await setTenantApplication({ organizationId: ORG, applicationCode: APP, status: 'SUSPENDED' })
    expect(await exchangeLaunchTicket(appId, new URL(t2.url).searchParams.get('code')!)).toBeNull()
    await setTenantApplication({ organizationId: ORG, applicationCode: APP, status: 'ACTIVE' })
  })

  it('platform admins without a tenant do not get into tenant apps', async () => {
    await expect(createLaunchTicket({ id: 'x', organizationId: null, isSuperAdmin: true }, APP)).rejects.toThrow('support mode')
  })

  it('audit events land in the shared audit log under the app name', async () => {
    const n = await ingestAppAudit({ applicationId: appId, applicationCode: APP }, [
      { action: 'SALE_CREATED', entity: 'Sale', entityId: 's1', userId: OWNER, organizationId: ORG, data: { total: 10 } },
      { action: 'LOGIN', entity: 'Session', userId: 'app-local-user-7' },
    ])
    expect(n).toBe(2)
    const rows = await prisma.auditLog.findMany({ where: { entity: { startsWith: `${APP}:` } }, orderBy: { action: 'asc' } })
    expect(rows.map((r) => r.entity)).toEqual([`${APP}:Session`, `${APP}:Sale`])
    expect(rows[0].userId).toBeNull()
    expect(rows[0].metadata).toMatchObject({ applicationCode: APP, externalUserId: 'app-local-user-7' })
    expect(rows[1].userId).toBe(OWNER)
    await expect(ingestAppAudit({ applicationId: appId, applicationCode: APP }, [])).rejects.toThrow('no events')
    await expect(ingestAppAudit({ applicationId: appId, applicationCode: APP }, Array(101).fill({ action: 'A', entity: 'B' }))).rejects.toThrow('at most 100')
  })

  it('heartbeat from the app updates its health in the owner console', async () => {
    expect(await recordExternalHeartbeat({ code: APP, activeUsers: 4, latencyMs: 90, errorRatePct: 0.2, version: '1.0.0' })).toBe(true)
    const a = await prisma.application.findUnique({ where: { code: APP } })
    expect(a).toMatchObject({ activeUsers: 4, latencyMs: 90, status: 'HEALTHY', version: '1.0.0' })
  })
})
