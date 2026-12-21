/**
 * Phase 5 — central SaaS owner console (workbook §11): tenants, subscription revenue and the
 * security centre. Platform data only (subscriptions, users, legal entities, audit events):
 * no tenant sales or stock are read here (workbook §2 — platform admins do not get automatic
 * access to pharmacy business records; that needs logged support mode).
 *
 * Money rule (workbook §10.3): amounts stay in their own currency. A converted total is shown
 * only with the rate, rate date and source used, and amounts with no rate are listed as
 * "not converted" instead of being added as if they were the same unit.
 */
import prisma from '@/lib/db/prisma'
import { ACTIVE_USER_WINDOW_MS } from '@/lib/platform/app-heartbeat-service'
import { getFxRate, type FxQuote } from '@/lib/tax/fx-service'

const DAY = 24 * 60 * 60 * 1000

// ─── Tenants ─────────────────────────────────────────────────────────────

export async function getTenantsOverview() {
  const now = Date.now()
  const since = new Date(now - ACTIVE_USER_WINDOW_MS)
  const orgs = await prisma.organization.findMany({
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      name: true,
      code: true,
      status: true,
      onboardingStatus: true,
      createdAt: true,
      legalEntities: { select: { countryCode: true, legalName: true, currency: true, isActive: true } },
      tenantApplications: {
        select: {
          status: true,
          startsAt: true,
          endsAt: true,
          application: { select: { code: true, name: true } },
          plan: { select: { code: true, name: true, price: true, currency: true, billingCycle: true, userLimit: true, branchLimit: true } },
        },
      },
      onboardingCases: { select: { caseNo: true, status: true, isPilot: true }, orderBy: { createdAt: 'desc' }, take: 1 },
      _count: { select: { users: true, branches: true } },
    },
  })
  const online = await prisma.user.groupBy({
    by: ['organizationId'],
    where: { isActive: true, lastSeenAt: { gte: since } },
    _count: { _all: true },
  })
  const onlineBy = new Map(online.map((o) => [o.organizationId, o._count._all]))

  return orgs.map((o) => {
    const apps = o.tenantApplications.map((t) => {
      const daysLeft = t.endsAt ? Math.ceil((t.endsAt.getTime() - now) / DAY) : null
      return {
        code: t.application.code,
        name: t.application.name,
        status: t.status,
        plan: t.plan ? { code: t.plan.code, name: t.plan.name, price: Number(t.plan.price), currency: t.plan.currency, billingCycle: t.plan.billingCycle } : null,
        endsAt: t.endsAt?.toISOString() ?? null,
        daysLeft,
        renewalDue: daysLeft !== null && daysLeft <= 30,
        userLimit: t.plan?.userLimit ?? null,
        branchLimit: t.plan?.branchLimit ?? null,
      }
    })
    const userLimit = apps.find((a) => a.code === 'PHARMACY')?.userLimit ?? null
    const branchLimit = apps.find((a) => a.code === 'PHARMACY')?.branchLimit ?? null
    return {
      id: o.id,
      name: o.name,
      code: o.code,
      status: o.status,
      onboardingStatus: o.onboardingStatus,
      createdAt: o.createdAt.toISOString(),
      countries: [...new Set(o.legalEntities.map((l) => l.countryCode))],
      legalEntities: o.legalEntities.map((l) => ({ countryCode: l.countryCode, legalName: l.legalName, currency: l.currency, isActive: l.isActive })),
      apps,
      onboarding: o.onboardingCases[0] ?? null,
      usage: {
        users: o._count.users,
        branches: o._count.branches,
        onlineNow: onlineBy.get(o.id) ?? 0,
        userLimit,
        branchLimit,
        overUserLimit: userLimit !== null && o._count.users > userLimit,
        overBranchLimit: branchLimit !== null && o._count.branches > branchLimit,
      },
    }
  })
}

// ─── Subscription revenue ────────────────────────────────────────────────

/** Monthly recurring value of one plan price (yearly plans count 1/12 per month). */
export function monthlyValue(price: number, billingCycle: string): number {
  const v = billingCycle.toUpperCase() === 'YEARLY' ? price / 12 : price
  return Math.round(v * 1000) / 1000
}

export interface RevenueLine {
  application: string
  country: string
  currency: string
  activeSubscriptions: number
  trials: number
  mrr: number
}

/**
 * Recurring revenue from ACTIVE subscriptions by app and country, in the plan currency, plus a
 * converted total in `reportingCurrency` (rate source + date per currency, today's rate).
 */
export async function getSubscriptionRevenue(reportingCurrency = 'USD', on: Date = new Date()) {
  const rc = reportingCurrency.toUpperCase()
  const subs = await prisma.tenantApplication.findMany({
    where: { status: { in: ['ACTIVE', 'TRIAL'] } },
    select: {
      status: true,
      endsAt: true,
      application: { select: { code: true } },
      plan: { select: { price: true, currency: true, billingCycle: true, countryCode: true } },
      organization: { select: { country: true, legalEntities: { select: { countryCode: true }, take: 1, orderBy: { createdAt: 'asc' } } } },
    },
  })
  const lines = new Map<string, RevenueLine>()
  let noPlan = 0
  for (const s of subs) {
    if (!s.plan) {
      noPlan++
      continue
    }
    const country = s.plan.countryCode ?? s.organization.legalEntities[0]?.countryCode ?? 'UNSET'
    const key = `${s.application.code}|${country}|${s.plan.currency}`
    const line = lines.get(key) ?? { application: s.application.code, country, currency: s.plan.currency, activeSubscriptions: 0, trials: 0, mrr: 0 }
    if (s.status === 'TRIAL') line.trials++
    else {
      line.activeSubscriptions++
      line.mrr = Math.round((line.mrr + monthlyValue(Number(s.plan.price), s.plan.billingCycle)) * 1000) / 1000
    }
    lines.set(key, line)
  }
  const rows = [...lines.values()].sort((a, b) => a.application.localeCompare(b.application) || a.country.localeCompare(b.country))

  // Original-currency totals (never mixed)
  const byCurrency = new Map<string, number>()
  for (const r of rows) byCurrency.set(r.currency, Math.round(((byCurrency.get(r.currency) ?? 0) + r.mrr) * 1000) / 1000)

  const conversions: Array<{ currency: string; amount: number; converted: number | null; rate: FxQuote | null }> = []
  let convertedTotal = 0
  const notConverted: string[] = []
  for (const [currency, amount] of byCurrency) {
    const rate = await getFxRate(currency, rc, on)
    const converted = rate ? Math.round(amount * rate.rate * 100) / 100 : null
    if (converted === null) notConverted.push(currency)
    else convertedTotal += converted
    conversions.push({ currency, amount, converted, rate })
  }

  const renewalsDue = await prisma.tenantApplication.count({
    where: { status: { in: ['ACTIVE', 'TRIAL'] }, endsAt: { gte: on, lte: new Date(on.getTime() + 30 * DAY) } },
  })
  const expired = await prisma.tenantApplication.count({ where: { OR: [{ status: 'EXPIRED' }, { status: 'ACTIVE', endsAt: { lt: on } }] } })

  return {
    reportingCurrency: rc,
    asOf: on.toISOString(),
    rows,
    byCurrency: [...byCurrency.entries()].map(([currency, mrr]) => ({ currency, mrr })),
    conversions: conversions.map((c) => ({
      currency: c.currency,
      amount: c.amount,
      converted: c.converted,
      rate: c.rate ? c.rate.rate : null,
      rateDate: c.rate ? c.rate.rateDate.toISOString().slice(0, 10) : null,
      source: c.rate?.source ?? null,
    })),
    convertedTotal: Math.round(convertedTotal * 100) / 100,
    notConverted,
    subscriptionsWithoutPlan: noPlan,
    renewalsDue30d: renewalsDue,
    expired,
  }
}

// ─── Security centre ─────────────────────────────────────────────────────

const SECURITY_ACTIONS = [
  'LOGIN_FAILED',
  'ACCOUNT_LOCKED',
  'ACCESS_DENIED',
  'SUPERADMIN_SUPPORT_VIEW_START',
  'SUPERADMIN_SUPPORT_VIEW_END',
  'APP_MAINTENANCE_START',
  'APP_MAINTENANCE_END',
]

export async function getSecurityCentre(days = 7) {
  const since = new Date(Date.now() - Math.min(Math.max(days, 1), 90) * DAY)
  const now = new Date()
  const [counts, recent, locked, failingUsers, superAdmins] = await Promise.all([
    prisma.auditLog.groupBy({ by: ['action'], where: { action: { in: SECURITY_ACTIONS }, createdAt: { gte: since } }, _count: { _all: true } }),
    prisma.auditLog.findMany({
      where: { action: { in: SECURITY_ACTIONS }, createdAt: { gte: since } },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: {
        id: true,
        action: true,
        entity: true,
        entityId: true,
        ipAddress: true,
        createdAt: true,
        newData: true,
        user: { select: { email: true, organization: { select: { name: true } } } },
      },
    }),
    prisma.user.findMany({
      where: { lockedUntil: { gt: now } },
      select: { id: true, email: true, lockedUntil: true, organization: { select: { name: true } } },
      take: 50,
    }),
    prisma.user.findMany({
      where: { failedLoginCount: { gt: 0 } },
      orderBy: { failedLoginCount: 'desc' },
      select: { id: true, email: true, failedLoginCount: true, organization: { select: { name: true } } },
      take: 20,
    }),
    prisma.user.count({ where: { isSuperAdmin: true, isActive: true } }),
  ])
  const count = (a: string) => counts.find((c) => c.action === a)?._count._all ?? 0
  return {
    since: since.toISOString(),
    summary: {
      failedLogins: count('LOGIN_FAILED'),
      lockouts: count('ACCOUNT_LOCKED'),
      accessDenied: count('ACCESS_DENIED'),
      supportSessions: count('SUPERADMIN_SUPPORT_VIEW_START'),
      lockedNow: locked.length,
      activeSuperAdmins: superAdmins,
    },
    lockedUsers: locked.map((u) => ({ id: u.id, email: u.email, tenant: u.organization?.name ?? null, lockedUntil: u.lockedUntil?.toISOString() ?? null })),
    failingUsers: failingUsers.map((u) => ({ id: u.id, email: u.email, tenant: u.organization?.name ?? null, failedLoginCount: u.failedLoginCount })),
    events: recent.map((e) => ({
      id: e.id,
      action: e.action,
      entity: e.entity,
      entityId: e.entityId,
      ipAddress: e.ipAddress,
      at: e.createdAt.toISOString(),
      user: e.user?.email ?? null,
      tenant: e.user?.organization?.name ?? null,
      detail: e.newData ?? null,
    })),
  }
}
