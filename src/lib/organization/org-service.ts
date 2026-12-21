// ─────────────────────────────────────────────────────────────
// Organization Service — Multi-Tenant Architecture
// ─────────────────────────────────────────────────────────────
import type { Organization, Branch, OrganizationSetting, Prisma } from '@prisma/client'
import bcrypt from 'bcryptjs'

import prisma from '@/lib/db/prisma'
import { generateTotpSecret } from '@/lib/auth/totp-service'
import { ensureTenantSaasRecords, type TenantSaasResult } from '@/lib/onboarding/tenant-saas-records'
import { TerritoryCode, TERRITORIES } from '@/lib/territory/territory-config'
import {
  provisionSovereignTenant,
  resolveTerritoryFromZone,
  SovereignProvisioningReport,
} from '@/lib/cloud/sovereign-tenant-provisioner'

// ── Organization ──────────────────────────────────────────────

export async function getOrganization(organizationId?: string): Promise<Organization | null> {
  if (!organizationId) {
    return null
  }
  return prisma.organization.findUnique({ where: { id: organizationId } })
}

export async function getOrganizationByCode(code: string): Promise<Organization | null> {
  const cleanCode = code.trim().toUpperCase()
  return prisma.organization.findFirst({
    where: {
      OR: [
        { code: cleanCode },
        { slug: code.trim().toLowerCase() },
      ],
    },
  })
}

export async function getOrganizationWithBranches(organizationId?: string) {
  if (!organizationId) {
    return null
  }

  return prisma.organization.findUnique({
    where: { id: organizationId },
    include: {
      branches: {
        where: { isActive: true },
        orderBy: { isHeadOffice: 'desc' },
      },
      settings: true,
    },
  })
}

export async function updateOrganization(
  id: string,
  data: Prisma.OrganizationUpdateInput
): Promise<Organization> {
  return prisma.organization.update({ where: { id }, data })
}

export interface ChemistHealthScorecard {
  activeUsersCount: number
  totalUsersCount: number
  lockedUsersCount: number
  activeBranchesCount: number
  lastActiveAt: string | null
  monthlySalesCount: number
  monthlyAuditCount: number
  prescriptionsCount: number
  productsCount: number
  userQuotaPercent: number
  branchQuotaPercent: number
  licenseDaysRemaining: number | null
  healthScore: number
  healthStatus: 'HEALTHY' | 'IDLE' | 'EXPIRING_SOON' | 'SUSPENDED_OR_EXPIRED'
}

export async function listAllOrganizations() {
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
  const now = new Date()

  const [orgs, salesByBranch, rxByBranch, auditsByUser] = await Promise.all([
    prisma.organization.findMany({
      orderBy: { createdAt: 'desc' },
      include: {
        _count: {
          select: {
            users: true,
            branches: true,
            products: true,
          },
        },
        branches: {
          select: {
            id: true,
            name: true,
            code: true,
            phone: true,
            city: true,
            state: true,
            address: true,
            pincode: true,
            isHeadOffice: true,
            isActive: true,
          },
          orderBy: { isHeadOffice: 'desc' },
        },
        settings: {
          select: {
            key: true,
            value: true,
          },
        },
        users: {
          select: {
            id: true,
            name: true,
            email: true,
            phone: true,
            isActive: true,
            lastLoginAt: true,
            failedLoginCount: true,
            lockedUntil: true,
            userRoles: {
              include: { role: { select: { name: true, displayName: true } } },
            },
          },
          orderBy: { createdAt: 'asc' },
        },
      },
    }),
    prisma.sale.groupBy({
      by: ['branchId'],
      where: {
        createdAt: { gte: thirtyDaysAgo },
        status: { not: 'CANCELLED' },
      },
      _count: { id: true },
    }),
    prisma.prescription.groupBy({
      by: ['branchId'],
      _count: { id: true },
    }),
    prisma.auditLog.groupBy({
      by: ['userId'],
      where: {
        createdAt: { gte: thirtyDaysAgo },
        userId: { not: null },
      },
      _count: { id: true },
    }),
  ])

  const salesMap = new Map(salesByBranch.map((r) => [r.branchId, r._count.id]))
  const rxMap = new Map(rxByBranch.map((r) => [r.branchId, r._count.id]))
  const auditUserMap = new Map(
    auditsByUser
      .filter((r): r is { userId: string; _count: { id: number } } => Boolean(r.userId))
      .map((r) => [r.userId, r._count.id])
  )

  return orgs.map((org) => {
    const activeUsersCount = org.users.filter((u) => u.isActive).length
    const totalUsersCount = org._count.users
    const lockedUsersCount = org.users.filter(
      (u) => (u.lockedUntil && new Date(u.lockedUntil) > now) || (u.failedLoginCount ?? 0) >= 5
    ).length
    const activeBranchesCount = org.branches.filter((b) => b.isActive).length
    const lastLoginTs = org.users.reduce<number | null>((latest, u) => {
      if (!u.lastLoginAt) return latest
      const ts = new Date(u.lastLoginAt).getTime()
      return latest === null || ts > latest ? ts : latest
    }, null)
    const monthlySalesCount = org.branches.reduce((sum, b) => sum + (salesMap.get(b.id) ?? 0), 0)
    const monthlyAuditCount = org.users.reduce((sum, u) => sum + (auditUserMap.get(u.id) ?? 0), 0)
    const prescriptionsCount = org.branches.reduce((sum, b) => sum + (rxMap.get(b.id) ?? 0), 0)
    const licenseDaysRemaining = org.subscriptionExpiresAt
      ? Math.ceil((new Date(org.subscriptionExpiresAt).getTime() - Date.now()) / (24 * 3600 * 1000))
      : null

    let healthStatus: ChemistHealthScorecard['healthStatus'] = 'HEALTHY'
    if (org.status !== 'ACTIVE' || (licenseDaysRemaining !== null && licenseDaysRemaining <= 0)) {
      healthStatus = 'SUSPENDED_OR_EXPIRED'
    } else if (licenseDaysRemaining !== null && licenseDaysRemaining <= 15) {
      healthStatus = 'EXPIRING_SOON'
    } else if (lastLoginTs === null && monthlySalesCount === 0) {
      healthStatus = 'IDLE'
    }

    let healthScore = 100
    if (healthStatus === 'SUSPENDED_OR_EXPIRED') healthScore -= 60
    else if (healthStatus === 'EXPIRING_SOON') healthScore -= 25
    else if (healthStatus === 'IDLE') healthScore -= 20
    if (activeUsersCount === 0) healthScore -= 20
    if (lockedUsersCount > 0) healthScore -= Math.min(20, lockedUsersCount * 10)
    if (activeBranchesCount === 0) healthScore -= 15
    healthScore = Math.max(0, Math.min(100, healthScore))

    const planLimits: Record<string, { maxUsers: number; maxBranches: number }> = {
      TRIAL: { maxUsers: 5, maxBranches: 1 },
      BASIC: { maxUsers: 10, maxBranches: 2 },
      STARTER: { maxUsers: 10, maxBranches: 2 },
      PRO: { maxUsers: 25, maxBranches: 5 },
      GROWTH: { maxUsers: 25, maxBranches: 5 },
      ENTERPRISE: { maxUsers: 100, maxBranches: 25 },
    }
    const defaultLimits = planLimits[(org.subscriptionPlan || 'PRO').toUpperCase()] ?? { maxUsers: 25, maxBranches: 5 }
    const settingMaxUsers = Number(org.settings.find((s) => s.key === 'LICENSE_MAX_USERS')?.value)
    const settingMaxBranches = Number(org.settings.find((s) => s.key === 'LICENSE_MAX_BRANCHES')?.value)
    const maxUsers = Number.isFinite(settingMaxUsers) && settingMaxUsers > 0 ? settingMaxUsers : defaultLimits.maxUsers
    const maxBranches = Number.isFinite(settingMaxBranches) && settingMaxBranches > 0 ? settingMaxBranches : defaultLimits.maxBranches

    const userQuotaPercent = maxUsers > 0 ? Math.min(100, Math.round((totalUsersCount / maxUsers) * 100)) : 0
    const branchQuotaPercent = maxBranches > 0 ? Math.min(100, Math.round((activeBranchesCount / maxBranches) * 100)) : 0

    const healthScorecard: ChemistHealthScorecard = {
      activeUsersCount,
      totalUsersCount,
      lockedUsersCount,
      activeBranchesCount,
      lastActiveAt: lastLoginTs ? new Date(lastLoginTs).toISOString() : null,
      monthlySalesCount,
      monthlyAuditCount,
      prescriptionsCount,
      productsCount: org._count.products,
      userQuotaPercent,
      branchQuotaPercent,
      licenseDaysRemaining,
      healthScore,
      healthStatus,
    }

    return {
      ...org,
      maxUsers,
      maxBranches,
      healthScorecard,
    }
  })
}

export interface OnboardChemistShopInput {
  name: string
  code: string
  legalName?: string
  gstin?: string
  dlNumber?: string
  phone?: string
  adminPhone?: string
  email?: string
  address?: string
  city?: string
  state?: string
  pincode?: string
  zone?: string
  territoryCode?: TerritoryCode
  privateCloudVpcId?: string
  subscriptionPlan?: string
  validityDays?: number
  adminName: string
  adminEmail: string
  adminPassword?: string
  // Phase 3: legal entity + subscription details (from an onboarding case or the 1-click form)
  businessRegNo?: string
  stateCode?: string
  saasPlanCode?: string
  onboardingStatus?: string
  tenantAppStatus?: 'TRIAL' | 'ACTIVE'
  mustChangePassword?: boolean
}

/** Old org plan names → SaaS plan tiers (Plan.code). */
function toSaasPlanCode(orgPlan?: string): string {
  switch ((orgPlan || '').toUpperCase()) {
    case 'ENTERPRISE':
      return 'ENTERPRISE'
    case 'GROWTH':
    case 'PRO':
      return 'PRO'
    default:
      return 'BASIC'
  }
}

/**
 * 1-Click Chemist Shop Onboarding Service:
 * Provisions Organization, default Branch, and Shop Admin user atomically,
 * then executes the 5-Phase Sovereign Provisioning Pipeline.
 */
export async function onboardChemistShop(input: OnboardChemistShopInput) {
  const cleanCode = input.code.trim().toUpperCase()
  const cleanSlug = cleanCode.toLowerCase()

  // Verify unique code / slug
  const existing = await prisma.organization.findFirst({
    where: {
      OR: [{ code: cleanCode }, { slug: cleanSlug }],
    },
  })
  if (existing) {
    throw new Error(`Store Code "${cleanCode}" is already registered to another Chemist Shop.`)
  }

  // Verify unique admin email
  const existingEmail = await prisma.user.findUnique({
    where: { email: input.adminEmail.trim().toLowerCase() },
  })
  if (existingEmail) {
    throw new Error(`User with email "${input.adminEmail}" already exists on the platform.`)
  }

  const validityDays = input.validityDays || 365
  const expiresAt = new Date(Date.now() + validityDays * 24 * 60 * 60 * 1000)

  // Resolve sovereign territory from explicit territoryCode or zone string
  const resolvedTerritory: TerritoryCode =
    input.territoryCode ||
    resolveTerritoryFromZone(input.zone || input.state || input.city || 'KSA - Central Region (Riyadh)')
  const terr = TERRITORIES[resolvedTerritory] || TERRITORIES.SA

  // Phase 3: a tax number belongs to one customer per country
  const cleanTaxId = input.gstin?.trim()
  if (cleanTaxId) {
    const taken = await prisma.legalEntity.findFirst({
      where: { countryCode: resolvedTerritory, taxId: cleanTaxId },
      select: { id: true },
    })
    if (taken) throw new Error(`Tax number ${cleanTaxId} is already registered to another customer in ${resolvedTerritory}`)
  }

  // 1. Create Organization with Sovereign Country, Currency & Timezone
  const org = await prisma.organization.create({
    data: {
      name: input.name.trim(),
      code: cleanCode,
      slug: cleanSlug,
      legalName: input.legalName?.trim() || input.name.trim(),
      gstin: input.gstin?.trim() || null,
      dlNumber: input.dlNumber?.trim() || null,
      phone: input.phone?.trim() || null,
      email: input.email?.trim() || input.adminEmail.trim().toLowerCase(),
      address: input.address?.trim() || null,
      city: input.city?.trim() || null,
      state: input.state?.trim() || null,
      pincode: input.pincode?.trim() || null,
      country: terr.nameEn,
      currency: terr.currency.code,
      timezone: terr.timezone,
      status: 'ACTIVE',
      subscriptionPlan: input.subscriptionPlan || 'PRO',
      subscriptionExpiresAt: expiresAt,
      onboardingStatus: input.onboardingStatus || 'ACTIVE',
    },
  })

  // 2. Create Default Branch (Main Dispensary)
  const branchPrefix = cleanCode.slice(0, 3).toUpperCase()
  const branch = await prisma.branch.create({
    data: {
      organizationId: org.id,
      name: `${input.name.trim()} - Main Counter`,
      code: `${branchPrefix}-01`,
      gstin: input.gstin?.trim() || null,
      dlNumber: input.dlNumber?.trim() || null,
      phone: input.phone?.trim() || null,
      email: input.email?.trim() || input.adminEmail.trim().toLowerCase(),
      address: input.address?.trim() || null,
      city: input.city?.trim() || null,
      state: input.state?.trim() || null,
      pincode: input.pincode?.trim() || null,
      isHeadOffice: true,
      isActive: true,
      invoicePrefix: branchPrefix,
      invoiceCounter: 1,
    },
  })

  // 3. Create Shop Admin User and default starter child staff (Manager, Pharmacist, Cashier)
  const rawPassword = input.adminPassword || 'Chemist@123'
  const hashedPassword = await bcrypt.hash(rawPassword, 12)

  const [ownerRole, managerRole, pharmacistRole, cashierRole] = await Promise.all([
    prisma.role.findUnique({ where: { name: 'owner' } }),
    prisma.role.findUnique({ where: { name: 'manager' } }),
    prisma.role.findUnique({ where: { name: 'pharmacist' } }),
    prisma.role.findUnique({ where: { name: 'cashier' } }),
  ])

  const resolvedPhone = (input.adminPhone || input.phone)?.trim() || null

  const adminUser = await prisma.user.create({
    data: {
      name: (input.adminName || ((input as unknown as Record<string, unknown>).adminFullName as string) || 'Chemist Admin').trim(),
      email: input.adminEmail.trim().toLowerCase(),
      password: hashedPassword,
      organizationId: org.id,
      branchId: branch.id,
      phone: resolvedPhone,
      isActive: true,
      mustChangePassword: Boolean(input.mustChangePassword),
      totpSecret: generateTotpSecret(),
      userRoles: ownerRole
        ? {
            create: { roleId: ownerRole.id },
          }
        : undefined,
    },
  })

  // Starter child staff: Manager, Pharmacist, Cashier
  const emailDomain = input.adminEmail.includes('@') ? input.adminEmail.split('@')[1] : 'pharmacare.local'
  const lowerCode = cleanCode.toLowerCase()

  try {
    if (managerRole) {
      await prisma.user.create({
        data: {
          name: `${input.name} - Store Manager`,
          email: `${lowerCode}.manager@${emailDomain}`,
          password: hashedPassword,
          organizationId: org.id,
          branchId: branch.id,
          isActive: true,
          totpSecret: generateTotpSecret(),
          userRoles: { create: { roleId: managerRole.id } },
        },
      })
    }
    if (pharmacistRole) {
      await prisma.user.create({
        data: {
          name: `${input.name} - Chief Pharmacist`,
          email: `${lowerCode}.pharmacist@${emailDomain}`,
          password: hashedPassword,
          organizationId: org.id,
          branchId: branch.id,
          isActive: true,
          totpSecret: generateTotpSecret(),
          userRoles: { create: { roleId: pharmacistRole.id } },
        },
      })
    }
    if (cashierRole) {
      await prisma.user.create({
        data: {
          name: `${input.name} - Cashier Counter 01`,
          email: `${lowerCode}.cashier@${emailDomain}`,
          password: hashedPassword,
          organizationId: org.id,
          branchId: branch.id,
          isActive: true,
          totpSecret: generateTotpSecret(),
          userRoles: { create: { roleId: cashierRole.id } },
        },
      })
    }
  } catch {
    // Non-blocking fallback for child staff creation
  }

  // 4. Create default organization settings
  const defaultSettings: Record<string, string> = {
    pharmacy_name: org.name,
    gstin: org.gstin || '',
    dl_number: org.dlNumber || '',
    invoice_header: org.name,
    invoice_footer: 'Thank you for choosing us for your healthcare needs. Get well soon!',
    low_stock_threshold: '10',
    thermal_printer_paper_width: '80mm',
  }

  if (input.zone) {
    defaultSettings.GEO_ZONE = input.zone
  }

  await upsertSettings(org.id, defaultSettings)

  // 5. Execute 5-Phase Sovereign Provisioning Pipeline
  let sovereignReport: SovereignProvisioningReport | null = null
  try {
    sovereignReport = await provisionSovereignTenant({
      organizationId: org.id,
      branchId: branch.id,
      adminUserId: adminUser.id,
      territoryCode: resolvedTerritory,
      geoZoneName: input.zone || 'KSA - Central Region (Riyadh)',
      storeCode: cleanCode,
      storeName: org.name,
      privateCloudVpcId: input.privateCloudVpcId,
      seedDemoProducts: false, // Brand new chemist shops must start 100% EMPTY!
    })
  } catch (err) {
    console.error('Failed to auto-provision sovereign pipeline', err)
  }

  // 6. Phase 3: legal entity in the tenant's country + Pharmacy subscription on a plan
  const saas: TenantSaasResult = await ensureTenantSaasRecords({
    organizationId: org.id,
    countryCode: resolvedTerritory,
    legalName: org.legalName || org.name,
    taxId: input.gstin,
    businessRegNo: input.businessRegNo,
    licenceNo: input.dlNumber,
    stateCode: input.stateCode,
    address: input.address,
    planCode: input.saasPlanCode || toSaasPlanCode(input.subscriptionPlan),
    appStatus: input.tenantAppStatus || (input.subscriptionPlan === 'TRIAL' ? 'TRIAL' : 'ACTIVE'),
    endsAt: expiresAt,
  })

  return {
    success: true,
    organization: org,
    branch,
    adminUser: {
      id: adminUser.id,
      name: adminUser.name,
      email: adminUser.email,
    },
    credentials: {
      userId: adminUser.id,
      storeCode: cleanCode,
      email: adminUser.email,
      initialPassword: rawPassword,
      loginUrl: '/login',
    },
    sovereignReport,
    saas,
  }
}

// ── Organization Settings ─────────────────────────────────────

export async function getSettings(organizationId: string): Promise<Record<string, string>> {
  const rows = await prisma.organizationSetting.findMany({ where: { organizationId } })
  return Object.fromEntries(rows.map((r) => [r.key, r.value]))
}

export async function upsertSetting(
  organizationId: string,
  key: string,
  value: string
): Promise<OrganizationSetting> {
  return prisma.organizationSetting.upsert({
    where: { organizationId_key: { organizationId, key } },
    update: { value },
    create: { organizationId, key, value },
  })
}

export async function upsertSettings(
  organizationId: string,
  settings: Record<string, string>
): Promise<void> {
  await Promise.all(
    Object.entries(settings).map(([key, value]) =>
      prisma.organizationSetting.upsert({
        where: { organizationId_key: { organizationId, key } },
        update: { value },
        create: { organizationId, key, value },
      })
    )
  )
}

// ── Branches ─────────────────────────────────────────────────

export async function getBranches(organizationId: string) {
  return prisma.branch.findMany({
    where: { organizationId },
    orderBy: [{ isHeadOffice: 'desc' }, { name: 'asc' }],
  })
}

export async function getBranchById(id: string): Promise<Branch | null> {
  return prisma.branch.findUnique({ where: { id } })
}

export async function createBranch(
  organizationId: string,
  data: Omit<Prisma.BranchCreateInput, 'organization'>
): Promise<Branch> {
  return prisma.branch.create({
    data: { ...data, organization: { connect: { id: organizationId } } },
  })
}

export async function updateBranch(
  id: string,
  data: Prisma.BranchUpdateInput
): Promise<Branch> {
  return prisma.branch.update({ where: { id }, data })
}

export async function deleteBranch(id: string): Promise<Branch> {
  return prisma.branch.update({ where: { id }, data: { isActive: false } })
}
