import { NextResponse } from 'next/server'
import bcrypt from 'bcryptjs'
import prisma from '@/lib/db/prisma'
import { requireSuperAdmin } from '@/lib/auth/auth-helpers'
import { generateTotpSecret } from '@/lib/auth/totp-service'
import {
  provisionMainDispensary,
  provisionSovereignTenant,
  getTerritoryGeoZoneName,
} from '@/lib/cloud/sovereign-tenant-provisioner'
import { TerritoryCode, TERRITORIES } from '@/lib/territory/territory-config'

// System roles mapping for auto-provisioning
const SOVEREIGN_SYSTEM_ROLES = [
  { name: 'super_admin', displayName: 'Platform SuperAdmin', description: 'Global sovereign command & private cloud administration' },
  { name: 'territory_admin', displayName: 'Sovereign Territory Administrator', description: 'Dedicated in-country private cloud governor' },
  { name: 'compliance_officer', displayName: 'Regional Compliance Officer', description: 'NDMO, PDPL, ODP, NHRA & data residency compliance auditor' },
  { name: 'tax_auditor', displayName: 'Tax & Regulatory Auditor', description: 'ZATCA Phase 2 Fatoora clearance & cryptographic audit trails' },
  { name: 'chief_pharmacist', displayName: 'Chief Pharmacist', description: 'Controlled drug schedules, narcotics ledger & clinical oversight' },
  { name: 'owner', displayName: 'Pharmacy Owner / Director', description: 'Full commercial & organizational authority' },
  { name: 'manager', displayName: 'Store General Manager', description: 'Dispensary branch management & shift control' },
  { name: 'pharmacist', displayName: 'Pharmacist', description: 'Dispensing chemist & prescription validation' },
  { name: 'cashier', displayName: 'Cashier', description: 'Point of sale clearance & customer payments' },
]

export async function GET() {
  try {
    await requireSuperAdmin()

    // 1. Fetch all users with relations
    const users = await prisma.user.findMany({
      include: {
        organization: {
          select: { id: true, name: true, code: true, status: true, country: true, currency: true },
        },
        branch: {
          select: { id: true, name: true, city: true, state: true },
        },
        userRoles: {
          include: {
            role: { select: { id: true, name: true, displayName: true } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    })

    // 2. Fetch all governance settings and SuperAdmin credential vault entries
    const [governanceSettings, credentialSettings] = await Promise.all([
      prisma.systemSetting.findMany({
        where: { category: 'USER_GOVERNANCE' },
      }),
      prisma.systemSetting.findMany({
        where: { category: 'SUPERADMIN_CREDENTIAL_VAULT' },
      }),
    ])

    const governanceMap = new Map<string, any>()
    for (const setting of governanceSettings) {
      try {
        governanceMap.set(setting.key, JSON.parse(setting.value))
      } catch {
        // ignore parse error
      }
    }

    const credentialMap = new Map<string, string>()
    for (const cred of credentialSettings) {
      credentialMap.set(cred.key, cred.value)
    }

    const now = new Date()

    const mappedUsers = users.map((u) => {
      const isLocked = Boolean(u.lockedUntil && u.lockedUntil > now) || u.failedLoginCount >= 5
      let accountStatus: 'ACTIVE' | 'LOCKED' | 'DEACTIVATED' = 'ACTIVE'
      if (!u.isActive) {
        accountStatus = 'DEACTIVATED'
      } else if (isLocked) {
        accountStatus = 'LOCKED'
      }

      const gov = governanceMap.get(u.id)

      // Fallback default territories based on user status
      const currencyToTerr: Record<string, string> = {
        SAR: 'SA',
        OMR: 'OM',
        BHD: 'BH',
        QAR: 'QA',
        MVR: 'MV',
        INR: 'IN',
      }
      const countryToTerr: Record<string, string> = {
        'Saudi Arabia': 'SA',
        Oman: 'OM',
        'Sultanate of Oman': 'OM',
        Bahrain: 'BH',
        'Kingdom of Bahrain': 'BH',
        Qatar: 'QA',
        'State of Qatar': 'QA',
        Maldives: 'MV',
        'Republic of Maldives': 'MV',
        India: 'IN',
      }
      const inferredTerr =
        (u.organization?.currency && currencyToTerr[u.organization.currency]) ||
        (u.organization?.country && countryToTerr[u.organization.country]) ||
        'IN'
      const defaultTerritories = u.isSuperAdmin
        ? ['SA', 'OM', 'BH', 'QA', 'MV', 'IN']
        : [inferredTerr]

      const assignedPassword = credentialMap.get(u.id) || 'Stored securely in database'

      return {
        id: u.id,
        name: u.name,
        email: u.email,
        phone: u.phone,
        isActive: u.isActive,
        isSuperAdmin: u.isSuperAdmin,
        mfaEnabled: Boolean(u.mfaEnabled),
        mustChangePassword: Boolean(u.mustChangePassword),
        accountStatus,
        failedLoginCount: u.failedLoginCount,
        lockedUntil: u.lockedUntil ? u.lockedUntil.toISOString() : null,
        lastLoginAt: u.lastLoginAt ? u.lastLoginAt.toISOString() : null,
        createdAt: u.createdAt.toISOString(),
        organization: u.organization,
        branch: u.branch,
        roles: u.userRoles.map((ur) => ({
          name: ur.role.name,
          displayName: ur.role.displayName || ur.role.name,
        })),
        territories: gov?.territories || defaultTerritories,
        assignedPrivateNode: gov?.assignedPrivateNode || 'IN',
        ipRestrictionEnabled: Boolean(gov?.ipRestrictionEnabled),
        assignedPassword, // Visible ONLY to SuperAdmin
      }
    })

    return NextResponse.json({
      success: true,
      users: mappedUsers,
    })
  } catch (error: any) {
    const isAuth = error?.message === 'Unauthorized'
    const isForbidden = error?.message?.includes('Forbidden') || error?.message?.includes('privilege')

    return NextResponse.json(
      {
        success: false,
        error: error?.message || 'Failed to fetch users',
      },
      { status: isAuth ? 401 : isForbidden ? 403 : 500 }
    )
  }
}

export async function POST(req: Request) {
  try {
    const adminUser = await requireSuperAdmin()
    const body = await req.json()
    const { action, userId } = body

    // ─────────────────────────────────────────────────────────────
    // ACTION: PROVISION "THE MAIN" (DEFAULT-ORG) TO SOVEREIGN TERRITORY
    // ─────────────────────────────────────────────────────────────
    if (action === 'provision-main-organization') {
      const territoryCode: TerritoryCode = (body.territoryCode as TerritoryCode) || 'SA'
      const privateCloudVpcId = body.privateCloudVpcId

      const report = await provisionMainDispensary(territoryCode, privateCloudVpcId)

      return NextResponse.json({
        success: true,
        message: `Main Dispensary successfully provisioned to Sovereign Territory ${territoryCode} across all 5 phases.`,
        report,
      })
    }

    // ─────────────────────────────────────────────────────────────
    // ACTION: CREATE NEW SOVEREIGN USER & AUTO-PROVISION 5 PHASES
    // ─────────────────────────────────────────────────────────────
    if (action === 'create-and-provision' || action === 'create-user') {
      const {
        name,
        email,
        phone,
        password,
        organizationId,
        branchId,
        territoryCode = 'SA',
        assignedPrivateNode = 'SA',
        roleNames = ['pharmacist'],
        isSuperAdmin = false,
        mfaEnabled = false,
        mustChangePassword = false,
        ipRestrictionEnabled = false,
        autoProvision5Phases = true,
        privateCloudVpcId,
        isNewEntity,
        storeName,
        storeCode,
      } = body

      if (!name || !email) {
        return NextResponse.json({ error: 'Name and Email are required' }, { status: 400 })
      }

      const cleanEmail = email.trim().toLowerCase()
      const existingUser = await prisma.user.findUnique({
        where: { email: cleanEmail },
      })
      if (existingUser) {
        return NextResponse.json({ error: `User with email "${cleanEmail}" already exists` }, { status: 400 })
      }

      const terrCode = (territoryCode as TerritoryCode) || 'SA'
      const terr = TERRITORIES[terrCode] || TERRITORIES.SA

      // Determine organization and branch
      let targetOrgId = organizationId
      let targetBranchId = branchId

      // Determine if a new dedicated Chemist Shop entity must be provisioned
      const shouldProvisionNewEntity =
        isNewEntity === true ||
        !targetOrgId ||
        targetOrgId === 'NEW_ENTITY' ||
        targetOrgId === 'new_entity'

      if (shouldProvisionNewEntity) {
        // Auto-provision a dedicated, isolated sovereign Chemist Shop & Branch!
        const trimmedName = name.trim()
        const derivedStoreName = (storeName || `${trimmedName} Pharmacy & Healthcare`).trim()

        // Generate a clean, collision-free unique store code
        let baseCode = (storeCode || trimmedName.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8)).toUpperCase()
        if (!baseCode || baseCode.length < 2) baseCode = 'PHARM'
        let finalCode = baseCode
        let attempt = 1
        while (
          await prisma.organization.findFirst({
            where: { OR: [{ code: finalCode }, { slug: finalCode.toLowerCase() }] },
          })
        ) {
          finalCode = `${baseCode.slice(0, 6)}${attempt++}`
        }

        const newOrg = await prisma.organization.create({
          data: {
            name: derivedStoreName,
            code: finalCode,
            slug: finalCode.toLowerCase(),
            country: terr.nameEn,
            currency: terr.currency.code,
            timezone: terr.timezone,
            status: 'ACTIVE',
            subscriptionPlan: 'GROWTH',
            phone: phone ? phone.trim() : null,
            email: cleanEmail,
          },
        })

        const branchPrefix = finalCode.slice(0, 4).toUpperCase()
        const newBranch = await prisma.branch.create({
          data: {
            organizationId: newOrg.id,
            name: `${derivedStoreName} - Main Counter`,
            code: `${branchPrefix}-01`,
            phone: phone ? phone.trim() : null,
            email: cleanEmail,
            isHeadOffice: true,
            isActive: true,
            invoicePrefix: branchPrefix,
            invoiceCounter: 1,
          },
        })

        // Organization Settings
        await prisma.organizationSetting.createMany({
          data: [
            { organizationId: newOrg.id, key: 'pharmacy_name', value: newOrg.name },
            { organizationId: newOrg.id, key: 'GEO_ZONE', value: getTerritoryGeoZoneName(terrCode) },
            { organizationId: newOrg.id, key: 'invoice_header', value: newOrg.name },
            { organizationId: newOrg.id, key: 'low_stock_threshold', value: '10' },
            { organizationId: newOrg.id, key: 'thermal_printer_paper_width', value: '80mm' },
          ],
          skipDuplicates: true,
        })

        targetOrgId = newOrg.id
        targetBranchId = newBranch.id
      } else {
        // Specific existing organization was deliberately selected (e.g. adding staff to existing store)
        const existingOrg = await prisma.organization.findUnique({
          where: { id: targetOrgId },
          include: { branches: { where: { isActive: true }, orderBy: { isHeadOffice: 'desc' } } },
        })
        if (!existingOrg) {
          return NextResponse.json({ error: `Selected pharmacy organization does not exist` }, { status: 400 })
        }
        targetOrgId = existingOrg.id
        if (!targetBranchId) {
          targetBranchId = existingOrg.branches[0]?.id || null
        }
      }

      if (!password || password.trim().length < 8) {
        return NextResponse.json({ error: 'Password must be at least 8 characters long' }, { status: 400 })
      }
      const rawPassword = password.trim()
      const hashedPassword = await bcrypt.hash(rawPassword, 12)

      // Ensure system roles exist
      const targetRoleNames: string[] = Array.isArray(roleNames) && roleNames.length > 0 ? roleNames : ['pharmacist']
      for (const roleDef of SOVEREIGN_SYSTEM_ROLES) {
        if (targetRoleNames.includes(roleDef.name)) {
          await prisma.role.upsert({
            where: { name: roleDef.name },
            create: {
              name: roleDef.name,
              displayName: roleDef.displayName,
              description: roleDef.description,
              isSystem: true,
            },
            update: {
              displayName: roleDef.displayName,
              description: roleDef.description,
            },
          })
        }
      }

      const dbRoles = await prisma.role.findMany({
        where: { name: { in: targetRoleNames } },
      })

      const finalIsSuperAdmin = Boolean(isSuperAdmin || targetRoleNames.includes('super_admin'))

      // Create the user
      const newUser = await prisma.user.create({
        data: {
          name: name.trim(),
          email: cleanEmail,
          phone: phone ? phone.trim() : null,
          password: hashedPassword,
          organizationId: targetOrgId || null,
          branchId: targetBranchId || null,
          isSuperAdmin: finalIsSuperAdmin,
          mfaEnabled: Boolean(mfaEnabled),
          mustChangePassword: Boolean(mustChangePassword),
          isActive: true,
          userRoles: {
            create: dbRoles.map((r) => ({ roleId: r.id })),
          },
        },
        include: {
          organization: true,
          branch: true,
          userRoles: { include: { role: true } },
        },
      })

      // Store raw initial password in SuperAdmin Credential Vault
      await prisma.systemSetting.upsert({
        where: {
          category_key: {
            category: 'SUPERADMIN_CREDENTIAL_VAULT',
            key: newUser.id,
          },
        },
        create: {
          category: 'SUPERADMIN_CREDENTIAL_VAULT',
          key: newUser.id,
          value: rawPassword,
          dataType: 'string',
          label: `Initial Password for ${newUser.email}`,
        },
        update: {
          value: rawPassword,
          updatedAt: new Date(),
        },
      })

      // Store sovereign territory matrix in SystemSetting
      const govPayload = {
        territories: [terrCode],
        assignedPrivateNode: assignedPrivateNode || terrCode,
        ipRestrictionEnabled: Boolean(ipRestrictionEnabled),
        assignedBy: adminUser.email,
        assignedAt: new Date().toISOString(),
      }

      await prisma.systemSetting.upsert({
        where: {
          category_key: {
            category: 'USER_GOVERNANCE',
            key: newUser.id,
          },
        },
        create: {
          category: 'USER_GOVERNANCE',
          key: newUser.id,
          value: JSON.stringify(govPayload),
          dataType: 'json',
          label: `Sovereign Matrix for ${newUser.email}`,
        },
        update: {
          value: JSON.stringify(govPayload),
          updatedAt: new Date(),
        },
      })

      // Execute 5-Phase sovereign pipeline if requested and targetOrgId exists
      let sovereignReport = null
      if (autoProvision5Phases && targetOrgId && targetBranchId) {
        const orgRecord = await prisma.organization.findUnique({ where: { id: targetOrgId } })
        if (orgRecord) {
          sovereignReport = await provisionSovereignTenant({
            organizationId: targetOrgId,
            branchId: targetBranchId,
            adminUserId: newUser.id,
            territoryCode: terrCode,
            geoZoneName: getTerritoryGeoZoneName(terrCode),
            storeCode: orgRecord.code || 'MAIN',
            storeName: orgRecord.name,
            privateCloudVpcId,
            seedDemoProducts: false, // New users must never auto-inject products into empty shops
          })
        }
      }

      await prisma.auditLog.create({
        data: {
          userId: adminUser.id,
          action: 'SOVEREIGN_USER_CREATED_AND_PROVISIONED',
          entity: 'User',
          entityId: newUser.id,
          newData: {
            userName: newUser.name,
            userEmail: newUser.email,
            territoryCode: terrCode,
            assignedPrivateNode,
            roles: targetRoleNames,
            organizationId: targetOrgId,
            autoProvisioned5Phases: Boolean(sovereignReport),
            adminEmail: adminUser.email,
            timestamp: new Date().toISOString(),
          },
        },
      })

      return NextResponse.json({
        success: true,
        message: `Sovereign personnel ${newUser.name} (${newUser.email}) created and linked to ${terrCode} 5-phase sovereign cloud.`,
        user: {
          id: newUser.id,
          name: newUser.name,
          email: newUser.email,
          phone: newUser.phone,
          isActive: newUser.isActive,
          isSuperAdmin: newUser.isSuperAdmin,
          organization: newUser.organization,
          branch: newUser.branch,
          roles: newUser.userRoles.map((ur) => ({ name: ur.role.name, displayName: ur.role.displayName })),
          territories: govPayload.territories,
          assignedPrivateNode: govPayload.assignedPrivateNode,
        },
        sovereignReport,
      })
    }

    if (!userId) {
      return NextResponse.json({ error: 'User ID is required' }, { status: 400 })
    }

    const targetUser = await prisma.user.findUnique({
      where: { id: userId },
      include: {
        userRoles: { include: { role: true } },
      },
    })
    if (!targetUser) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 })
    }

    // ─────────────────────────────────────────────────────────────
    // ACTION 0: MODIFY / EDIT / UPDATE / APPEND ONBOARDED USER
    // ─────────────────────────────────────────────────────────────
    if (action === 'update-user') {
      const {
        name,
        email,
        phone,
        organizationId,
        branchId,
        isActive,
        isSuperAdmin,
        mfaEnabled,
        mustChangePassword,
        roleNames,
        appendRoles,
        territories,
        assignedPrivateNode,
        ipRestrictionEnabled,
        newPassword,
      } = body

      const updateData: any = {}

      if (typeof name === 'string' && name.trim().length > 0) {
        updateData.name = name.trim()
      }

      if (typeof email === 'string' && email.trim().length > 0) {
        const cleanEmail = email.trim().toLowerCase()
        if (cleanEmail !== targetUser.email.toLowerCase()) {
          const emailTaken = await prisma.user.findFirst({
            where: {
              email: { equals: cleanEmail, mode: 'insensitive' },
              id: { not: userId },
            },
          })
          if (emailTaken) {
            return NextResponse.json(
              { error: `Email "${cleanEmail}" is already assigned to another user.` },
              { status: 409 }
            )
          }
          updateData.email = cleanEmail
        }
      }

      if (phone !== undefined) {
        const cleanPhone = typeof phone === 'string' ? phone.trim() : ''
        updateData.phone = cleanPhone.length > 0 ? cleanPhone : null
      }

      if (organizationId !== undefined) {
        if (organizationId === null || organizationId === '' || organizationId === 'NONE') {
          updateData.organizationId = null
          updateData.branchId = null
        } else {
          const org = await prisma.organization.findUnique({
            where: { id: organizationId },
            include: { branches: { orderBy: { isHeadOffice: 'desc' } } },
          })
          if (!org) {
            return NextResponse.json({ error: 'Selected organization not found' }, { status: 404 })
          }
          updateData.organizationId = org.id
          if (branchId && branchId !== 'NONE') {
            const validBranch = org.branches.find((b) => b.id === branchId)
            updateData.branchId = validBranch ? validBranch.id : org.branches[0]?.id || null
          } else if (branchId === 'NONE') {
            updateData.branchId = null
          } else {
            updateData.branchId = org.branches[0]?.id || null
          }
        }
      } else if (branchId !== undefined) {
        updateData.branchId = branchId === 'NONE' || branchId === '' ? null : branchId
      }

      if (typeof isActive === 'boolean') {
        updateData.isActive = isActive
      }
      if (typeof mfaEnabled === 'boolean') {
        updateData.mfaEnabled = mfaEnabled
      }
      if (typeof mustChangePassword === 'boolean') {
        updateData.mustChangePassword = mustChangePassword
      }

      // Handle Role updates (replace or append)
      let finalRoleNames: string[] | null = null
      if (Array.isArray(roleNames) && roleNames.length > 0) {
        finalRoleNames = Array.from(new Set(roleNames.map(String)))
      } else if (Array.isArray(appendRoles) && appendRoles.length > 0) {
        const existingRoleNames = targetUser.userRoles.map((ur) => ur.role.name)
        finalRoleNames = Array.from(new Set([...existingRoleNames, ...appendRoles.map(String)]))
      }

      if (finalRoleNames) {
        const dbRoles = await prisma.role.findMany({
          where: { name: { in: finalRoleNames } },
        })
        if (dbRoles.length > 0) {
          await prisma.userRole.deleteMany({ where: { userId } })
          await prisma.userRole.createMany({
            data: dbRoles.map((r) => ({ userId, roleId: r.id })),
          })
          if (isSuperAdmin === undefined) {
            updateData.isSuperAdmin = finalRoleNames.includes('super_admin')
          }
        }
      }

      if (typeof isSuperAdmin === 'boolean') {
        updateData.isSuperAdmin = isSuperAdmin
      }

      // Optional inline password update + Credential Vault sync
      if (typeof newPassword === 'string' && newPassword.trim().length > 0) {
        if (newPassword.trim().length < 6) {
          return NextResponse.json({ error: 'Password must be at least 6 characters' }, { status: 400 })
        }
        const rawPwd = newPassword.trim()
        updateData.password = await bcrypt.hash(rawPwd, 12)
        updateData.failedLoginCount = 0
        updateData.lockedUntil = null
        updateData.isActive = typeof isActive === 'boolean' ? isActive : true

        await prisma.systemSetting.upsert({
          where: {
            category_key: {
              category: 'SUPERADMIN_CREDENTIAL_VAULT',
              key: userId,
            },
          },
          create: {
            category: 'SUPERADMIN_CREDENTIAL_VAULT',
            key: userId,
            value: rawPwd,
            dataType: 'string',
            label: `Assigned Password for ${updateData.email || targetUser.email}`,
          },
          update: {
            value: rawPwd,
            label: `Assigned Password for ${updateData.email || targetUser.email}`,
            updatedAt: new Date(),
          },
        })
      }

      const updatedUser = await prisma.user.update({
        where: { id: userId },
        data: updateData,
        include: {
          organization: { select: { id: true, name: true, code: true } },
          branch: { select: { id: true, name: true } },
          userRoles: { include: { role: { select: { name: true, displayName: true } } } },
        },
      })

      // Update USER_GOVERNANCE if territories/node/ipRestriction provided
      if (territories !== undefined || assignedPrivateNode !== undefined || ipRestrictionEnabled !== undefined) {
        const existingGov = await prisma.systemSetting.findUnique({
          where: { category_key: { category: 'USER_GOVERNANCE', key: userId } },
        })
        let parsedGov: any = {}
        try {
          parsedGov = existingGov?.value ? JSON.parse(existingGov.value) : {}
        } catch {}

        const govPayload = {
          ...parsedGov,
          territories: Array.isArray(territories) && territories.length > 0 ? territories : parsedGov.territories || ['SA'],
          assignedPrivateNode: assignedPrivateNode || parsedGov.assignedPrivateNode || 'SA',
          ipRestrictionEnabled: ipRestrictionEnabled !== undefined ? Boolean(ipRestrictionEnabled) : Boolean(parsedGov.ipRestrictionEnabled),
          updatedBy: adminUser.email,
          updatedAt: new Date().toISOString(),
        }

        await prisma.systemSetting.upsert({
          where: { category_key: { category: 'USER_GOVERNANCE', key: userId } },
          create: {
            category: 'USER_GOVERNANCE',
            key: userId,
            value: JSON.stringify(govPayload),
            dataType: 'json',
            label: `Governance Policy for User ${updatedUser.email}`,
          },
          update: {
            value: JSON.stringify(govPayload),
            updatedAt: new Date(),
          },
        })
      }

      await prisma.auditLog.create({
        data: {
          user: { connect: { id: adminUser.id } },
          action: 'USER_UPDATED_BY_SUPERADMIN',
          entity: 'User',
          entityId: userId,
          oldData: {
            name: targetUser.name,
            email: targetUser.email,
            phone: targetUser.phone,
            organizationId: targetUser.organizationId,
            branchId: targetUser.branchId,
            isActive: targetUser.isActive,
          },
          newData: {
            name: updatedUser.name,
            email: updatedUser.email,
            phone: updatedUser.phone,
            organizationId: updatedUser.organizationId,
            branchId: updatedUser.branchId,
            isActive: updatedUser.isActive,
            passwordChanged: Boolean(newPassword && newPassword.trim().length > 0),
            roles: updatedUser.userRoles.map((ur) => ur.role.name),
            adminEmail: adminUser.email,
          },
        },
      })

      return NextResponse.json({
        success: true,
        message: `User ${updatedUser.name} (${updatedUser.email}) updated successfully.`,
        user: updatedUser,
      })
    }

    // ─────────────────────────────────────────────────────────────
    // ACTION 1: ASSIGN ROLES, SOVEREIGN MATRIX & PRIVATE CLOUD NODE
    // ─────────────────────────────────────────────────────────────
    if (action === 'assign-governance') {
      const {
        roleNames,
        territories,
        assignedPrivateNode,
        isSuperAdmin,
        mfaEnabled,
        mustChangePassword,
        ipRestrictionEnabled,
      } = body

      const targetRoleNames: string[] = Array.isArray(roleNames) && roleNames.length > 0 ? roleNames : ['pharmacist']

      // Ensure system roles exist in DB
      for (const roleDef of SOVEREIGN_SYSTEM_ROLES) {
        if (targetRoleNames.includes(roleDef.name)) {
          await prisma.role.upsert({
            where: { name: roleDef.name },
            create: {
              name: roleDef.name,
              displayName: roleDef.displayName,
              description: roleDef.description,
              isSystem: true,
            },
            update: {
              displayName: roleDef.displayName,
              description: roleDef.description,
            },
          })
        }
      }

      // Fetch existing role records to get their IDs
      const dbRoles = await prisma.role.findMany({
        where: { name: { in: targetRoleNames } },
      })

      // Update User roles in junction table
      await prisma.userRole.deleteMany({ where: { userId } })
      if (dbRoles.length > 0) {
        await prisma.userRole.createMany({
          data: dbRoles.map((r) => ({
            userId,
            roleId: r.id,
          })),
        })
      }

      // Update User table attributes
      const newIsSuperAdmin = Boolean(isSuperAdmin || targetRoleNames.includes('super_admin'))
      await prisma.user.update({
        where: { id: userId },
        data: {
          isSuperAdmin: newIsSuperAdmin,
          mfaEnabled: mfaEnabled !== undefined ? Boolean(mfaEnabled) : undefined,
          mustChangePassword: mustChangePassword !== undefined ? Boolean(mustChangePassword) : undefined,
        },
      })

      // Store sovereign territory matrix and assigned node in SystemSetting
      const govPayload = {
        territories: Array.isArray(territories) && territories.length > 0 ? territories : ['SA'],
        assignedPrivateNode: assignedPrivateNode || 'SA',
        ipRestrictionEnabled: Boolean(ipRestrictionEnabled),
        assignedBy: adminUser.email,
        assignedAt: new Date().toISOString(),
      }

      await prisma.systemSetting.upsert({
        where: {
          category_key: {
            category: 'USER_GOVERNANCE',
            key: userId,
          },
        },
        create: {
          category: 'USER_GOVERNANCE',
          key: userId,
          value: JSON.stringify(govPayload),
          dataType: 'json',
          label: `Governance Policy for User ${targetUser.email}`,
        },
        update: {
          value: JSON.stringify(govPayload),
          updatedAt: new Date(),
        },
      })

      // Audit Log entry
      await prisma.auditLog.create({
        data: {
          userId: adminUser.id,
          action: 'USER_GOVERNANCE_ASSIGNED',
          entity: 'User',
          entityId: userId,
          newData: {
            targetUser: targetUser.email,
            roles: targetRoleNames,
            territories: govPayload.territories,
            assignedPrivateNode: govPayload.assignedPrivateNode,
            isSuperAdmin: newIsSuperAdmin,
            mfaEnabled,
            ipRestrictionEnabled,
            adminEmail: adminUser.email,
            timestamp: new Date().toISOString(),
          },
        },
      })

      return NextResponse.json({
        success: true,
        message: `Roles & sovereign territory matrix successfully deployed for ${targetUser.name} (${targetUser.email}).`,
        roles: dbRoles.map((r) => ({ name: r.name, displayName: r.displayName })),
        territories: govPayload.territories,
        assignedPrivateNode: govPayload.assignedPrivateNode,
      })
    }

    // ─────────────────────────────────────────────────────────────
    // ACTION 2: UNLOCK ACCOUNT
    // ─────────────────────────────────────────────────────────────
    if (action === 'unlock') {
      await prisma.user.update({
        where: { id: userId },
        data: {
          failedLoginCount: 0,
          lockedUntil: null,
          isActive: true,
        },
      })

      const vaultEntry = await prisma.systemSetting.findUnique({
        where: {
          category_key: {
            category: 'SUPERADMIN_CREDENTIAL_VAULT',
            key: userId,
          },
        },
      })
      const activePassword = vaultEntry?.value || 'Password stored securely in database'

      await prisma.auditLog.create({
        data: {
          userId: adminUser.id,
          action: 'ACCOUNT_UNLOCKED',
          entity: 'User',
          entityId: userId,
          newData: { unlockedUser: targetUser.email, passwordPreserved: true },
        },
      })

      return NextResponse.json({
        success: true,
        message: `Account for ${targetUser.email} has been unlocked successfully with the same password preserved.`,
        activePassword,
      })
    }

    // ─────────────────────────────────────────────────────────────
    // ACTION: TOGGLE MFA (MULTI-FACTOR AUTHENTICATION)
    // ─────────────────────────────────────────────────────────────
    if (action === 'toggle-mfa') {
      const { enabled } = body
      const newMfaState = Boolean(enabled)
      const nextTotpSecret =
        newMfaState && !targetUser.totpSecret ? generateTotpSecret() : targetUser.totpSecret

      await prisma.user.update({
        where: { id: userId },
        data: {
          mfaEnabled: newMfaState,
          ...(nextTotpSecret ? { totpSecret: nextTotpSecret } : {}),
        },
      })

      try {
        const gov = await prisma.systemSetting.findUnique({
          where: { category_key: { category: 'USER_GOVERNANCE', key: userId } },
        })
        const parsed = gov?.value ? JSON.parse(gov.value) : {}
        parsed.mfaEnabled = newMfaState
        await prisma.systemSetting.upsert({
          where: { category_key: { category: 'USER_GOVERNANCE', key: userId } },
          create: {
            category: 'USER_GOVERNANCE',
            key: userId,
            value: JSON.stringify(parsed),
            dataType: 'json',
            label: `Sovereign Matrix for ${targetUser.email}`,
          },
          update: {
            value: JSON.stringify(parsed),
            updatedAt: new Date(),
          },
        })
      } catch {}

      await prisma.auditLog.create({
        data: {
          userId: adminUser.id,
          action: newMfaState ? 'MFA_ENABLED_BY_SUPERADMIN' : 'MFA_DISABLED_BY_SUPERADMIN',
          entity: 'User',
          entityId: userId,
          newData: { targetUser: targetUser.email, mfaEnabled: newMfaState },
        },
      })

      return NextResponse.json({
        success: true,
        message: `Multi-Factor Authentication (MFA) has been ${newMfaState ? 'enabled' : 'disabled'} for ${targetUser.email}.`,
      })
    }

    // ─────────────────────────────────────────────────────────────
    // ACTION 3: LOCK ACCOUNT
    // ─────────────────────────────────────────────────────────────
    if (action === 'lock') {
      const lockDuration = new Date(Date.now() + 24 * 60 * 60 * 1000) // 24 hours lock
      await prisma.user.update({
        where: { id: userId },
        data: {
          lockedUntil: lockDuration,
          failedLoginCount: 5,
        },
      })

      await prisma.auditLog.create({
        data: {
          userId: adminUser.id,
          action: 'ACCOUNT_LOCKED',
          entity: 'User',
          entityId: userId,
          newData: { lockedUser: targetUser.email, lockedUntil: lockDuration.toISOString() },
        },
      })

      return NextResponse.json({
        success: true,
        message: `Account for ${targetUser.email} has been locked for 24 hours.`,
      })
    }

    // ─────────────────────────────────────────────────────────────
    // ACTION 4: RESET PASSWORD
    // ─────────────────────────────────────────────────────────────
    if (action === 'reset-password') {
      const cleanPwd = typeof body.newPassword === 'string' ? body.newPassword.trim() : ''
      if (!cleanPwd || cleanPwd.length < 6) {
        return NextResponse.json({ error: 'Password must be at least 6 characters' }, { status: 400 })
      }

      const hashedPassword = await bcrypt.hash(cleanPwd, 12)
      await prisma.user.update({
        where: { id: userId },
        data: {
          password: hashedPassword,
          failedLoginCount: 0,
          lockedUntil: null,
          mustChangePassword: false,
          isActive: true,
        },
      })

      // Store in SuperAdmin Credential Vault
      await prisma.systemSetting.upsert({
        where: {
          category_key: {
            category: 'SUPERADMIN_CREDENTIAL_VAULT',
            key: userId,
          },
        },
        create: {
          category: 'SUPERADMIN_CREDENTIAL_VAULT',
          key: userId,
          value: cleanPwd,
          dataType: 'string',
          label: `Assigned Password for ${targetUser.email}`,
        },
        update: {
          value: cleanPwd,
          updatedAt: new Date(),
        },
      })

      await prisma.auditLog.create({
        data: {
          userId: adminUser.id,
          action: 'PASSWORD_RESET',
          entity: 'User',
          entityId: userId,
          newData: { resetUser: targetUser.email },
        },
      })

      return NextResponse.json({
        success: true,
        message: `Password for ${targetUser.email} reset successfully to: ${cleanPwd}`,
      })
    }

    // ─────────────────────────────────────────────────────────────
    // ACTION 5: TOGGLE ACTIVE STATUS
    // ─────────────────────────────────────────────────────────────
    if (action === 'toggle-active') {
      const newActive = !targetUser.isActive
      await prisma.user.update({
        where: { id: userId },
        data: { isActive: newActive },
      })

      await prisma.auditLog.create({
        data: {
          userId: adminUser.id,
          action: newActive ? 'ACCOUNT_ACTIVATED' : 'ACCOUNT_DEACTIVATED',
          entity: 'User',
          entityId: userId,
        },
      })

      return NextResponse.json({
        success: true,
        message: `Account for ${targetUser.email} marked as ${newActive ? 'Active' : 'Deactivated'}.`,
        isActive: newActive,
      })
    }

    // ─────────────────────────────────────────────────────────────
    // ACTION 6: PERMANENTLY DELETE USER
    // ─────────────────────────────────────────────────────────────
    if (action === 'delete-user') {
      if (userId === adminUser.id) {
        return NextResponse.json({ error: 'You cannot delete your own active SuperAdmin account.' }, { status: 400 })
      }
      if (targetUser.isSuperAdmin) {
        return NextResponse.json({ error: 'SuperAdmin accounts cannot be permanently deleted. Revoke SuperAdmin privilege first.' }, { status: 403 })
      }

      await prisma.$transaction(async (tx) => {
        await tx.userRole.deleteMany({ where: { userId } })
        await tx.userSession.deleteMany({ where: { userId } }).catch(() => {})
        await tx.systemSetting.deleteMany({
          where: {
            category: { in: ['USER_GOVERNANCE', 'SUPERADMIN_CREDENTIAL_VAULT'] },
            key: userId,
          },
        })
        await tx.auditLog.updateMany({
          where: { userId },
          data: { userId: null },
        })
        await tx.user.delete({ where: { id: userId } })
      })

      await prisma.auditLog.create({
        data: {
          user: { connect: { id: adminUser.id } },
          action: 'USER_DELETED_COMPLETELY_BY_SUPERADMIN',
          entity: 'User',
          entityId: userId,
          oldData: {
            name: targetUser.name,
            email: targetUser.email,
            phone: targetUser.phone,
            organizationId: targetUser.organizationId,
          },
          newData: {
            deletedBy: adminUser.email,
            deletedAt: new Date().toISOString(),
          },
        },
      })

      return NextResponse.json({
        success: true,
        message: `User ${targetUser.name} (${targetUser.email}) has been permanently deleted.`,
      })
    }

    return NextResponse.json({ error: 'Invalid action' }, { status: 400 })
  } catch (error: any) {
    const isAuth = error?.message === 'Unauthorized'
    const isForbidden = error?.message?.includes('Forbidden') || error?.message?.includes('privilege')

    return NextResponse.json(
      {
        success: false,
        error: error?.message || 'Operation failed',
      },
      { status: isAuth ? 401 : isForbidden ? 403 : 500 }
    )
  }
}

export async function PATCH(req: Request) {
  return POST(req)
}
