/**
 * @jest-environment node
 */
/**
 * Suspend, payment, licence and plan changes from /platform reach the shop, its app subscription
 * and its onboarding case together, and geo-fencing reads the shop's country name correctly.
 * Real PostgreSQL; runs only when TEST_DATABASE_URL is set.
 */
jest.mock('@/lib/auth/email-service', () => ({ sendEmail: jest.fn() }))
jest.mock('@/lib/whatsapp/whatsapp-service', () => ({
  WhatsAppService: { sendMessage: jest.fn() },
}))
jest.mock('@/lib/auth/auth-helpers', () => ({
  requireSuperAdmin: jest.fn(async () => ({ id: null })),
}))

import type { NextRequest } from 'next/server'

import { PATCH } from '@/app/api/platform/organizations/[id]/route'
import { POST } from '@/app/api/platform/subscriptions/route'
import prisma from '@/lib/db/prisma'

import { DEFAULT_IAM_POLICY, evaluateGeopoliticalIAMGate } from './iam-service'
import { changeTenantSubscription } from './tenant-subscription-service'

const d = process.env.TEST_DATABASE_URL ? describe : describe.skip
const TAG = `SUB${Date.now().toString(36).toUpperCase()}`
const DAY = 86_400_000
const inDays = (n: number) => new Date(Date.now() + n * DAY)

d('shop status, payment and plan stay in sync', () => {
  let orgId = ''
  let caseId = ''
  let appId = ''
  let createdApp = false
  const createdCountries: string[] = []
  const planIds: Record<string, string> = {}
  const createdPlans: string[] = []

  beforeAll(async () => {
    let app = await prisma.application.findUnique({ where: { code: 'PHARMACY' } })
    if (!app) {
      app = await prisma.application.create({ data: { code: 'PHARMACY', name: 'Pharmacy' } })
      createdApp = true
    }
    appId = app.id
    for (const [countryCode, name, currency] of [
      ['OM', 'Oman', 'OMR'],
      ['IN', 'India', 'INR'],
    ] as const) {
      if (!(await prisma.country.findUnique({ where: { code: countryCode } }))) {
        await prisma.country.create({ data: { code: countryCode, name, currency } as never })
        createdCountries.push(countryCode)
      }
      for (const code of ['BASIC', 'PRO', 'ENTERPRISE']) {
        let plan = await prisma.plan.findFirst({
          where: { applicationId: appId, countryCode, code },
        })
        if (!plan) {
          plan = await prisma.plan.create({
            data: { applicationId: appId, countryCode, code, name: code, currency },
          })
          createdPlans.push(plan.id)
        }
        planIds[`${countryCode}-${code}`] = plan.id
      }
    }
    const org = await prisma.organization.create({
      data: {
        name: TAG,
        code: TAG,
        slug: TAG.toLowerCase(),
        country: 'Sultanate of Oman',
        currency: 'OMR',
      },
    })
    orgId = org.id
    await prisma.tenantApplication.create({ data: { organizationId: orgId, applicationId: appId } })
    const c = await prisma.onboardingCase.create({
      data: {
        caseNo: TAG,
        countryCode: 'OM',
        shopName: TAG,
        storeCode: TAG,
        legalName: TAG,
        organizationId: orgId,
        contactEmail: 'a@example.invalid',
        adminName: 'A',
        adminEmail: `${TAG.toLowerCase()}@example.invalid`,
      },
    })
    caseId = c.id
  })
  beforeEach(() => reset())
  afterAll(async () => {
    await prisma.auditLog.deleteMany({ where: { entityId: orgId } })
    await prisma.onboardingCase.delete({ where: { id: caseId } })
    await prisma.tenantApplication.deleteMany({ where: { organizationId: orgId } })
    await prisma.organizationSetting.deleteMany({ where: { organizationId: orgId } })
    await prisma.organization.delete({ where: { id: orgId } })
    await prisma.plan.deleteMany({ where: { id: { in: createdPlans } } })
    if (createdApp) await prisma.application.delete({ where: { id: appId } })
    await prisma.country.deleteMany({ where: { code: { in: createdCountries } } })
    await prisma.$disconnect()
  })

  async function reset(
    status = 'ACTIVE',
    step = 'ACTIVE',
    appStatus = status,
    endsAt: Date | null = inDays(10)
  ) {
    await prisma.organization.update({
      where: { id: orgId },
      data: {
        status,
        onboardingStatus: step,
        subscriptionPlan: 'STARTER',
        subscriptionExpiresAt: endsAt,
        country: 'Sultanate of Oman',
        currency: 'OMR',
      },
    })
    await prisma.tenantApplication.updateMany({
      where: { organizationId: orgId },
      data: { status: appStatus, planId: planIds['OM-BASIC'], endsAt: null },
    })
    await prisma.onboardingCase.update({ where: { id: caseId }, data: { status: step } })
    await prisma.onboardingEvent.deleteMany({ where: { caseId } })
  }
  async function state() {
    const org = await prisma.organization.findUniqueOrThrow({ where: { id: orgId } })
    const app = await prisma.tenantApplication.findFirstOrThrow({
      where: { organizationId: orgId },
    })
    const c = await prisma.onboardingCase.findUniqueOrThrow({ where: { id: caseId } })
    return { org, app, statuses: [org.status, org.onboardingStatus, app.status, c.status] }
  }
  const patch = (body: unknown) =>
    PATCH(
      new Request('http://localhost/x', {
        method: 'PATCH',
        body: JSON.stringify(body),
      }) as NextRequest,
      {
        params: { id: orgId },
      }
    )
  const pay = (body: object) =>
    POST(
      new Request('http://localhost/x', {
        method: 'POST',
        body: JSON.stringify({ organizationId: orgId, ...body }),
      })
    )
  const daysLeft = (x: Date | null) => Math.round((x!.getTime() - Date.now()) / DAY)

  it('suspends and activates everywhere, with history', async () => {
    expect((await patch({ status: 'SUSPENDED' })).status).toBe(200)
    expect((await state()).statuses).toEqual(['SUSPENDED', 'SUSPENDED', 'SUSPENDED', 'SUSPENDED'])
    expect((await patch({ status: 'ACTIVE' })).status).toBe(200)
    expect((await state()).statuses).toEqual(['ACTIVE', 'ACTIVE', 'ACTIVE', 'ACTIVE'])
    const events = await prisma.onboardingEvent.findMany({
      where: { caseId },
      orderBy: { createdAt: 'asc' },
    })
    expect(events.map((e) => e.action)).toEqual(['SUSPEND', 'REACTIVATE'])
  })

  it('does not finish an onboarding that is still running', async () => {
    await reset('SUSPENDED', 'PROVISIONING')
    await patch({ status: 'ACTIVE' })
    expect((await state()).statuses).toEqual(['ACTIVE', 'PROVISIONING', 'ACTIVE', 'PROVISIONING'])
  })

  it('keeps the audit record of status and plan', async () => {
    await patch({ status: 'SUSPENDED', subscriptionPlan: 'GROWTH' })
    const log = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: orgId },
      orderBy: { createdAt: 'desc' },
    })
    expect(log.newData).toMatchObject({ status: 'SUSPENDED', subscriptionPlan: 'GROWTH' })
  })

  it('+365 days, payment and licence move both end dates', async () => {
    await patch({ extendDays: 365 })
    let s = await state()
    expect(daysLeft(s.org.subscriptionExpiresAt)).toBe(375)
    expect(s.app.endsAt).toEqual(s.org.subscriptionExpiresAt)
    await pay({ action: 'process-payment', amount: 10, durationDays: 30 })
    await pay({ action: 'generate-license', durationDays: 30 })
    s = await state()
    expect(daysLeft(s.org.subscriptionExpiresAt)).toBe(435)
    expect(s.app.endsAt).toEqual(s.org.subscriptionExpiresAt)
  })

  it('two payments at once both count', async () => {
    await Promise.all(
      [1, 2].map(() => changeTenantSubscription(orgId, { extendDays: 30, paid: true }, null))
    )
    expect(daysLeft((await state()).org.subscriptionExpiresAt)).toBe(70)
  })

  it('payment revives an expired or trial shop', async () => {
    for (const old of ['EXPIRED', 'TRIAL']) {
      await reset(old, 'ACTIVE', old, inDays(-20))
      expect((await pay({ action: 'process-payment', durationDays: 30 })).status).toBe(200)
      const s = await state()
      expect(s.statuses).toEqual(['ACTIVE', 'ACTIVE', 'ACTIVE', 'ACTIVE'])
      expect(daysLeft(s.org.subscriptionExpiresAt)).toBe(30)
    }
  })

  it('payment does not lift a suspension, and says so', async () => {
    await reset('SUSPENDED', 'SUSPENDED')
    const res = await (await pay({ action: 'process-payment', durationDays: 30 })).json()
    expect(res.message).toMatch(/still suspended/)
    const s = await state()
    expect(s.statuses).toEqual(['SUSPENDED', 'SUSPENDED', 'SUSPENDED', 'SUSPENDED'])
    expect(daysLeft(s.app.endsAt)).toBe(40)
  })

  it('a closed shop cannot be paid for or activated, but can be edited', async () => {
    await reset('SUSPENDED', 'CLOSED', 'CLOSED')
    expect((await pay({ action: 'process-payment', durationDays: 30 })).status).toBe(409)
    expect((await patch({ status: 'ACTIVE' })).status).toBe(409)
    expect((await patch({ status: 'SUSPENDED', phone: '123' })).status).toBe(200)
    expect((await state()).statuses).toEqual(['SUSPENDED', 'CLOSED', 'CLOSED', 'CLOSED'])
  })

  it('plan follows the shop plan and country; other edits leave a custom plan alone', async () => {
    await patch({ subscriptionPlan: 'ENTERPRISE' })
    expect((await state()).app.planId).toBe(planIds['OM-ENTERPRISE'])
    await patch({ country: 'IN' })
    expect((await state()).app.planId).toBe(planIds['IN-ENTERPRISE'])
    await prisma.tenantApplication.updateMany({
      where: { organizationId: orgId },
      data: { planId: planIds['IN-BASIC'] },
    })
    await patch({ subscriptionPlan: 'ENTERPRISE', phone: '456' })
    expect((await state()).app.planId).toBe(planIds['IN-BASIC'])
  })

  describe('geo-fencing on', () => {
    const gate = (organization: object | null, policy: object = {}) => {
      jest.spyOn(prisma.systemSetting, 'findUnique').mockResolvedValue({
        value: JSON.stringify({ ...DEFAULT_IAM_POLICY, geoFencingEnforced: true, ...policy }),
      } as never)
      return evaluateGeopoliticalIAMGate({
        user: { id: 'u', email: 'e', organization: null, branch: { organization } },
        isSuperAdmin: false,
      })
    }
    afterEach(() => jest.restoreAllMocks())

    it('lets allowed countries in by formal or short name, blocks others', async () => {
      for (const country of [
        'Sultanate of Oman',
        'Oman',
        'India',
        'Kingdom of Saudi Arabia',
        'OM',
      ]) {
        expect((await gate({ country })).allowed).toBe(true)
      }
      const blocked = await gate({ country: 'Sultanate of Oman' }, { allowedTerritories: ['IN'] })
      expect(blocked).toMatchObject({ allowed: false, crossBorderViolation: true })
      expect(blocked.reason).toMatch(/Oman/)
    })
    it('does not lock out a shop whose country is unknown', async () => {
      expect((await gate({ country: 'Atlantis' })).allowed).toBe(true)
    })
  })
})
