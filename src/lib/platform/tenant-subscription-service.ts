/**
 * One place to change a shop's status, end date or plan from /platform.
 *
 * The same facts live in three tables: organizations (login and billing screens),
 * tenant_applications (Owner Console revenue and renewals, app entitlements) and
 * onboarding_cases. They change together here, in one transaction, so no screen shows an old value.
 */
import type { Organization, Prisma } from '@prisma/client'

import prisma from '@/lib/db/prisma'
import { toSaasPlanCode } from '@/lib/organization/org-service'
import { organizationCountryCode } from '@/lib/territory/country-code'

const DAY_MS = 24 * 60 * 60 * 1000

export class TenantClosedError extends Error {
  constructor() {
    super('This shop is closed. Onboard it again to reopen it.')
    this.name = 'TenantClosedError'
  }
}

export interface TenantSubscriptionChange {
  /** What the super admin picked for the shop. */
  status?: 'ACTIVE' | 'SUSPENDED' | 'EXPIRED'
  /** Organization plan name: TRIAL, STARTER, GROWTH, ENTERPRISE. */
  subscriptionPlan?: string
  /** New end date. Wins over extendDays. */
  expiresAt?: Date
  /** Days added to the end date, or to today when that date has passed. */
  extendDays?: number
  /** Money received or licence issued: a trial or expired shop becomes ACTIVE. A suspended shop stays suspended. */
  paid?: boolean
  /** Other organization columns to save in the same transaction. */
  data?: Prisma.OrganizationUncheckedUpdateInput
}

export async function changeTenantSubscription(
  organizationId: string,
  change: TenantSubscriptionChange,
  actorId: string | null
): Promise<Organization> {
  return prisma.$transaction(async (tx) => {
    // Two renewals at the same time must both count.
    await tx.$queryRaw`SELECT id FROM organizations WHERE id = ${organizationId} FOR UPDATE`
    const org = await tx.organization.findUnique({ where: { id: organizationId } })
    if (!org) throw new Error('Organization not found')

    const now = new Date()
    const renews = Boolean(change.extendDays || change.paid)
    if (
      org.onboardingStatus === 'CLOSED' &&
      (renews || (change.status && change.status !== org.status))
    ) {
      throw new TenantClosedError()
    }

    let expiresAt = change.expiresAt
    if (!expiresAt && change.extendDays) {
      const from =
        org.subscriptionExpiresAt && org.subscriptionExpiresAt > now
          ? org.subscriptionExpiresAt
          : now
      expiresAt = new Date(from.getTime() + change.extendDays * DAY_MS)
    }

    let status: string = change.status ?? org.status
    if (renews && status === 'EXPIRED') status = 'ACTIVE'
    if (change.paid && status === 'TRIAL') status = 'ACTIVE'
    const statusChanged = status !== org.status

    // Case and onboardingStatus follow only between ACTIVE and SUSPENDED; other steps belong to onboarding.
    const caseMove =
      statusChanged && status === 'SUSPENDED'
        ? { from: 'ACTIVE', to: 'SUSPENDED', action: 'SUSPEND' }
        : statusChanged && status === 'ACTIVE'
          ? { from: 'SUSPENDED', to: 'ACTIVE', action: 'REACTIVATE' }
          : null

    const updated = await tx.organization.update({
      where: { id: organizationId },
      data: {
        ...change.data,
        status,
        ...(change.subscriptionPlan ? { subscriptionPlan: change.subscriptionPlan } : {}),
        ...(expiresAt ? { subscriptionExpiresAt: expiresAt } : {}),
        ...(caseMove && org.onboardingStatus === caseMove.from
          ? { onboardingStatus: caseMove.to }
          : {}),
      },
    })

    const sub = await tx.tenantApplication.findFirst({
      where: { organizationId, application: { code: 'PHARMACY' } },
    })
    if (sub) {
      const data: Prisma.TenantApplicationUncheckedUpdateInput = {}
      if (statusChanged) data.status = status
      else if (
        renews &&
        status === 'ACTIVE' &&
        (sub.status === 'EXPIRED' || (change.paid && sub.status === 'TRIAL'))
      ) {
        data.status = 'ACTIVE'
      }
      if (expiresAt) data.endsAt = expiresAt

      // Plans are priced per country, so a new country needs its own plan row too.
      const country = organizationCountryCode(updated)
      if (
        updated.subscriptionPlan !== org.subscriptionPlan ||
        country !== organizationCountryCode(org)
      ) {
        const code = toSaasPlanCode(updated.subscriptionPlan)
        const plan = country
          ? await tx.plan.findFirst({
              where: { applicationId: sub.applicationId, countryCode: country, code },
            })
          : null
        // No plan row for that country: count it under "no plan" rather than at the old price.
        data.planId = plan?.id ?? null
      }
      if (Object.keys(data).length > 0)
        await tx.tenantApplication.update({ where: { id: sub.id }, data })
    }

    if (caseMove) {
      const cases = await tx.onboardingCase.findMany({
        where: { organizationId, status: caseMove.from },
        select: { id: true },
      })
      for (const { id } of cases) {
        await tx.onboardingCase.update({ where: { id }, data: { status: caseMove.to } })
        await tx.onboardingEvent.create({
          data: {
            caseId: id,
            action: caseMove.action,
            actorId,
            fromStatus: caseMove.from,
            toStatus: caseMove.to,
            note: 'Changed from the Shops or Subscriptions tab',
          },
        })
      }
    }
    return updated
  })
}
