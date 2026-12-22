/**
 * Bulk provisioning: fills in what a shop is missing (settings, main branch, racks, user
 * preferences). It never changes a value that already exists, never invents a phone number
 * or WhatsApp token, and takes tax and currency from the shop's own country.
 */
import { getTerritoryGeoZoneName } from '@/lib/cloud/sovereign-tenant-provisioner'
import { prisma } from '@/lib/db/prisma'
import { ensureHomeLegalEntity } from '@/lib/onboarding/tenant-saas-records'
import { organizationCountryCode } from '@/lib/territory/country-code'
import { TERRITORIES } from '@/lib/territory/territory-config'

export interface ProvisioningReport {
  totalOrgs: number
  totalAdmins: number
  settingsUpserted: number
  racksCreated: number
  camerasMapped: number
  governanceEntriesCreated: number
  dashboardPrefsCreated: number
  whatsAppSettingsProvisioned: number
  details: string[]
}

interface ProvisionableOrg {
  id: string
  name: string
  phone: string | null
  country: string | null
  currency: string | null
}

/** Default settings of one shop. Values we do not know are left out, not guessed. */
export function defaultOrgSettings(org: ProvisionableOrg): Array<{ key: string; value: string }> {
  const code = organizationCountryCode(org)
  const phone = org.phone?.trim()
  const settings: Array<{ key: string; value: string }> = [
    { key: 'pharmacy_name', value: org.name },
    { key: 'TALLY_SYNC_ENABLED', value: 'true' },
    { key: 'CAMERA_DRAWER_ENABLED', value: 'true' },
    { key: 'CAMERA_PRIVILEGE_GRANTED', value: 'true' },
    { key: 'DRAWER_ALERT_THRESHOLD', value: '5' },
    { key: 'SURVEILLANCE_RETENTION_HOURS', value: '48' },
    { key: 'MFA_ENABLED', value: 'true' },
    { key: 'WHATSAPP_ENABLED', value: 'true' },
    { key: 'WHATSAPP_PROVIDER', value: 'simulation-and-wa-link' },
    { key: 'WHATSAPP_SENDER_NAME', value: org.name },
    { key: 'WHATSAPP_EOD_REPORT_ENABLED', value: 'true' },
    { key: 'WHATSAPP_REFILL_REMINDERS_ENABLED', value: 'true' },
    { key: 'WHATSAPP_INVOICE_BILLING_ENABLED', value: 'true' },
    { key: 'WHATSAPP_NOTIFICATIONS_ENABLED', value: 'true' },
    { key: 'SMS_NOTIFICATIONS_ENABLED', value: 'true' },
    { key: 'CUSTOMER_FOLLOWUPS_ENABLED', value: 'true' },
    { key: 'REFILL_SCHEDULING_ENABLED', value: 'true' },
    { key: 'REFILL_REMINDERS_ENABLED', value: 'true' },
    { key: 'STATUTORY_STATEMENTS_ENABLED', value: 'true' },
    { key: 'DASHBOARD_CUSTOMIZATION_ENABLED', value: 'true' },
  ]
  if (code) {
    const territory = TERRITORIES[code]
    settings.push(
      { key: 'GEO_ZONE', value: getTerritoryGeoZoneName(code) },
      { key: 'VAT_REGIME', value: territory.tax.regime },
      { key: 'VAT_RATE', value: String(territory.tax.standardVatRate) },
      { key: 'CURRENCY', value: territory.currency.code }
    )
  }
  if (phone) {
    settings.push({ key: 'WHATSAPP_STORE_PHONE', value: phone }, { key: 'WHATSAPP_OWNER_PHONE', value: phone })
  }
  return settings
}

/** Add only the settings the shop does not have yet. Returns the keys that were added. */
async function addMissingSettings(org: ProvisionableOrg): Promise<string[]> {
  const defaults = defaultOrgSettings(org)
  const existing = await prisma.organizationSetting.findMany({
    where: { organizationId: org.id, key: { in: defaults.map((s) => s.key) } },
    select: { key: true },
  })
  const have = new Set(existing.map((s) => s.key))
  const missing = defaults.filter((s) => !have.has(s.key))
  if (missing.length) {
    await prisma.organizationSetting.createMany({
      data: missing.map((s) => ({ organizationId: org.id, ...s })),
      skipDuplicates: true,
    })
  }
  return missing.map((s) => s.key)
}

export async function provisionAllAdmins(): Promise<ProvisioningReport> {
  const report: ProvisioningReport = {
    totalOrgs: 0,
    totalAdmins: 0,
    settingsUpserted: 0,
    racksCreated: 0,
    camerasMapped: 0,
    governanceEntriesCreated: 0,
    dashboardPrefsCreated: 0,
    whatsAppSettingsProvisioned: 0,
    details: [],
  }

  // 1. Fetch all organizations
  const organizations = await prisma.organization.findMany({
    include: {
      branches: true,
      users: {
        include: {
          userRoles: {
            include: {
              role: true,
            },
          },
        },
      },
    },
  })

  report.totalOrgs = organizations.length

  for (const org of organizations) {
    report.details.push(`Provisioning Organization: ${org.name} (${org.code || org.id})`)

    // A. Add missing OrganizationSettings
    const added = await addMissingSettings(org)
    report.settingsUpserted += added.length
    report.whatsAppSettingsProvisioned += added.filter((k) => k.startsWith('WHATSAPP')).length

    // B. Ensure Branch exists
    let primaryBranch = org.branches[0]
    if (!primaryBranch) {
      primaryBranch = await prisma.branch.create({
        data: {
          organizationId: org.id,
          legalEntityId: await ensureHomeLegalEntity(org.id),
          name: `${org.name} Main Dispensary`,
          code: `${(org.code || 'BR').slice(0, 4).toUpperCase()}-01`,
          phone: org.phone,
          isHeadOffice: true,
          isActive: true,
        },
      })
      report.details.push(`Created Main Branch for ${org.name}`)
    }

    // C. Ensure standard Racks exist for this Branch
    const defaultRacks = [
      { code: 'RACK-A', shelfNumber: 'S-01', description: 'Fast Moving & OTC Medicines' },
      { code: 'RACK-B', shelfNumber: 'S-01', description: 'Scheduled Prescription Drugs (Rx)' },
      { code: 'RACK-COLD', shelfNumber: 'C-01', description: 'Cold Chain Storage (2°C - 8°C)' },
    ]

    for (const rack of defaultRacks) {
      const existingRack = await prisma.rack.findUnique({
        where: {
          branchId_code_shelfNumber: {
            branchId: primaryBranch.id,
            code: rack.code,
            shelfNumber: rack.shelfNumber,
          },
        },
      })

      if (!existingRack) {
        await prisma.rack.create({
          data: {
            branchId: primaryBranch.id,
            code: rack.code,
            shelfNumber: rack.shelfNumber,
            description: rack.description,
          },
        })
        report.racksCreated++
      }
    }

    // D. Provision all users belonging to this organization
    for (const user of org.users) {
      const roles = user.userRoles.map((ur) => ur.role.name.toLowerCase())
      const isAdminOrOperator =
        user.isSuperAdmin ||
        roles.some((r) =>
          [
            'owner',
            'super_admin',
            'territory_admin',
            'manager',
            'pharmacist',
            'cashier',
            'chief_pharmacist',
            'compliance_officer',
          ].includes(r)
        )

      if (isAdminOrOperator) {
        report.totalAdmins++

        // 1. Provision CAMERA MAPPING in SystemSetting
        const existingCam = await prisma.systemSetting.findUnique({
          where: {
            category_key: {
              category: 'ADMIN_CAMERA_MAP',
              key: user.id,
            },
          },
        })

        if (!existingCam) {
          await prisma.systemSetting.create({
            data: {
              category: 'ADMIN_CAMERA_MAP',
              key: user.id,
              value: JSON.stringify({
                branchId: primaryBranch.id,
                branchName: primaryBranch.name,
                cameraUrl: `rtsp://admin:${(primaryBranch.code || 'br01').toLowerCase()}@192.168.1.120:554/ch0`,
                feedType: 'RTSP_H264',
                storageDays: 2,
                cashDrawerAutoTrigger: true,
                aiCashDetection: true,
                drawerOpeningsDetected: 0,
                cashCollectionsDetected: 0,
                lastStatus: 'ONLINE_ACTIVE',
                privilegedBy: 'SUPER_ADMIN_SYSTEM',
                grantedAt: new Date().toISOString(),
              }),
              dataType: 'json',
              label: `Dispensary Surveillance Camera for ${user.name || user.email}`,
            },
          })
          report.camerasMapped++
        }

        // 2. Provision USER_GOVERNANCE in SystemSetting
        const existingGov = await prisma.systemSetting.findUnique({
          where: {
            category_key: {
              category: 'USER_GOVERNANCE',
              key: user.id,
            },
          },
        })

        const territory = organizationCountryCode(org)
        if (!existingGov && territory) {
          await prisma.systemSetting.create({
            data: {
              category: 'USER_GOVERNANCE',
              key: user.id,
              value: JSON.stringify({
                roles: roles.length > 0 ? roles : ['owner'],
                territories: user.isSuperAdmin ? Object.keys(TERRITORIES) : [territory],
                assignedPrivateNode: territory,
                isSuperAdmin: user.isSuperAdmin,
                mfaEnabled: Boolean(user.mfaEnabled),
                ipRestrictionEnabled: false,
                lastProvisioned: new Date().toISOString(),
              }),
              dataType: 'json',
              label: `Governance Policy for ${user.email}`,
            },
          })
          report.governanceEntriesCreated++
        }

        // 3. Provision default DASHBOARD_PREFERENCE in SystemSetting
        const existingDash = await prisma.systemSetting.findUnique({
          where: {
            category_key: {
              category: 'DASHBOARD_PREFERENCE',
              key: user.id,
            },
          },
        })

        if (!existingDash) {
          const defaultWidgets = [
            'revenue_kpi',
            'low_stock',
            'expiry_critical',
            'refill_reminders',
            'whatsapp_sms',
            'customer_followups',
            'camera_drawer',
            'recent_sales',
            'pending_purchases',
            'staff_online',
            'tally_sync',
            'statutory_tax',
          ]
          await prisma.systemSetting.create({
            data: {
              category: 'DASHBOARD_PREFERENCE',
              key: user.id,
              value: JSON.stringify({
                widgets: defaultWidgets,
                layout: 'grid',
                updatedAt: new Date().toISOString(),
              }),
              dataType: 'json',
              label: `Dashboard Widgets for ${user.email}`,
            },
          })
          report.dashboardPrefsCreated++
        }
      }
    }
  }

  return report
}

export async function provisionSingleOrganization(organizationId: string) {
  const org = await prisma.organization.findUnique({ where: { id: organizationId } })
  if (!org) return null
  await addMissingSettings(org)
  return org
}
