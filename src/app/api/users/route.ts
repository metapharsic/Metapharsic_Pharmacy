import bcrypt from 'bcryptjs'
import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'

import { requirePermission, assertAssignableRoles } from '@/lib/auth/auth-helpers'
import { generateTotpSecret } from '@/lib/auth/totp-service'
import { PERMISSIONS } from '@/lib/constants/permissions'
import prisma from '@/lib/db/prisma'
import { ensureTenantSaasRecords } from '@/lib/onboarding/tenant-saas-records'
import { TERRITORIES, type TerritoryCode } from '@/lib/territory/territory-config'
import { createUserSchema } from '@/lib/validations/user'

// GET /api/users
export async function GET(req: NextRequest) {
  try {
    const actor = await requirePermission(PERMISSIONS.USERS_READ)

    const { searchParams } = new URL(req.url)
    const rawPage = searchParams.get('page') ?? '1'
    const rawLimit = searchParams.get('limit') ?? '20'
    const page = parseInt(rawPage, 10)
    const limit = parseInt(rawLimit, 10)
    const search = searchParams.get('search') ?? ''
    const orgQuery = searchParams.get('organizationId')

    if (Number.isNaN(page) || page < 1) {
      return NextResponse.json(
        { success: false, error: { code: 'VALIDATION', message: 'Page must be a positive integer' } },
        { status: 400 }
      )
    }
    if (Number.isNaN(limit) || limit < 1 || limit > 100) {
      return NextResponse.json(
        { success: false, error: { code: 'VALIDATION', message: 'Limit must be between 1 and 100' } },
        { status: 400 }
      )
    }

    const skip = (page - 1) * limit

    const orgFilter = actor.isSuperAdmin
      ? orgQuery ? { organizationId: orgQuery } : {}
      : { organizationId: actor.organizationId }

    const where = {
      ...orgFilter,
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' as const } },
              { email: { contains: search, mode: 'insensitive' as const } },
            ],
          }
        : {}),
    }

    const [users, total] = await Promise.all([
      prisma.user.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
          isActive: true,
          mfaEnabled: true,
          lastLoginAt: true,
          createdAt: true,
          branchId: true,
          branch: { select: { id: true, name: true, code: true } },
          organization: { select: { id: true, name: true, country: true, currency: true } },
          userRoles: {
            include: { role: { select: { id: true, name: true, displayName: true } } },
          },
        },
      }),
      prisma.user.count({ where }),
    ])

    const userIds = users.map((u) => u.id)
    const govSettings = await prisma.systemSetting.findMany({
      where: {
        category: 'USER_GOVERNANCE',
        key: { in: userIds },
      },
    })
    const govMap = new Map<string, string>()
    for (const gs of govSettings) {
      try {
        const val = JSON.parse(gs.value)
        if (Array.isArray(val.territories) && val.territories[0]) {
          govMap.set(gs.key, val.territories[0])
        } else if (val.assignedPrivateNode) {
          govMap.set(gs.key, val.assignedPrivateNode)
        }
      } catch {}
    }

    const formattedUsers = users.map((u) => {
      const terr =
        govMap.get(u.id) ||
        (u.organization?.currency === 'SAR' || u.organization?.country === 'Saudi Arabia'
          ? 'SA'
          : u.organization?.country === 'Oman'
          ? 'OM'
          : 'IN')
      return {
        ...u,
        territory: terr,
      }
    })

    return NextResponse.json({
      success: true,
      data: formattedUsers,
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error'
    const status = message === 'Unauthorized' ? 401 : message.startsWith('Forbidden') ? 403 : 500
    return NextResponse.json({ success: false, error: { code: 'ERROR', message } }, { status })
  }
}

// POST /api/users
export async function POST(req: NextRequest) {
  try {
    const actor = await requirePermission(PERMISSIONS.USERS_CREATE)

    const body: unknown = await req.json()
    const data = createUserSchema.parse(body)
    await assertAssignableRoles(data.roleIds)

    // Check email uniqueness
    const existing = await prisma.user.findUnique({ where: { email: data.email } })
    if (existing) {
      return NextResponse.json(
        { success: false, error: { code: 'CONFLICT', message: 'Email already in use' } },
        { status: 409 }
      )
    }

    const hashedPassword = await bcrypt.hash(data.password, 12)

    // Determine the target organization strictly without leaking default-org
    let targetOrgId: string | null | undefined = data.organizationId
    if (!targetOrgId && data.branchId) {
      const branchRecord = await prisma.branch.findUnique({
        where: { id: data.branchId },
        select: { organizationId: true },
      })
      targetOrgId = branchRecord?.organizationId || null
    }
    if (!targetOrgId) {
      if (actor.organizationId && !actor.isSuperAdmin) {
        targetOrgId = actor.organizationId
      } else {
        // Auto-provision a clean isolated tenant organization so data never leaks to default-org
        const baseCode = data.name.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || 'PHARM'
        let finalCode = baseCode
        let attempt = 1
        while (await prisma.organization.findFirst({ where: { OR: [{ code: finalCode }, { slug: finalCode.toLowerCase() }] } })) {
          finalCode = `${baseCode.slice(0, 6)}${attempt++}`
        }
        const terr = TERRITORIES[(data.territory || 'IN').toUpperCase() as TerritoryCode] || TERRITORIES.IN
        const newOrg = await prisma.organization.create({
          data: {
            name: `${data.name.trim()} Pharmacy`,
            code: finalCode,
            slug: finalCode.toLowerCase(),
            country: terr.nameEn,
            currency: terr.currency.code,
            timezone: terr.timezone,
            status: 'ACTIVE',
            email: data.email,
            phone: data.phone,
          },
        })
        const newBranch = await prisma.branch.create({
          data: {
            organizationId: newOrg.id,
            name: `${newOrg.name} - Main Counter`,
            code: `${finalCode.slice(0, 4)}-01`,
            isHeadOffice: true,
            isActive: true,
          },
        })
        await ensureTenantSaasRecords({
          organizationId: newOrg.id,
          countryCode: terr.code,
          legalName: newOrg.name,
        })
        targetOrgId = newOrg.id
        data.branchId = newBranch.id
      }
    }

    const user = await prisma.user.create({
      data: {
        name: data.name,
        email: data.email,
        password: hashedPassword,
        phone: data.phone,
        branchId: data.branchId || null,
        organizationId: targetOrgId,
        isActive: data.isActive,
        mfaEnabled: Boolean(data.mfaEnabled),
        totpSecret: generateTotpSecret(),
        userRoles: {
          create: data.roleIds.map((roleId) => ({ roleId })),
        },
      },
      include: {
        branch: { select: { id: true, name: true, code: true } },
        organization: { select: { id: true, name: true, code: true } },
        userRoles: { include: { role: true } },
      },
    })

    // Auto-provision user sovereign territory matrix and private node binding
    const userOrg = actor.organizationId
      ? await prisma.organization.findUnique({ where: { id: actor.organizationId } })
      : null
    const orgTerritory =
      userOrg?.currency === 'SAR' || userOrg?.country === 'Saudi Arabia'
        ? 'SA'
        : userOrg?.currency === 'OMR'
        ? 'OM'
        : userOrg?.currency === 'BHD'
        ? 'BH'
        : userOrg?.currency === 'QAR'
        ? 'QA'
        : userOrg?.currency === 'MVR'
        ? 'MV'
        : 'IN'

    const assignedTerritory = (data.territory || orgTerritory || 'IN').toUpperCase()

    const userGovPayload = {
      territories: [assignedTerritory],
      assignedPrivateNode: assignedTerritory,
      ipRestrictionEnabled: false,
      mfaEnabled: Boolean(data.mfaEnabled),
      assignedBy: actor.email,
      assignedAt: new Date().toISOString(),
    }

    await prisma.systemSetting.upsert({
      where: {
        category_key: {
          category: 'USER_GOVERNANCE',
          key: user.id,
        },
      },
      create: {
        category: 'USER_GOVERNANCE',
        key: user.id,
        value: JSON.stringify(userGovPayload),
        dataType: 'json',
        label: `Sovereign Matrix for ${user.email}`,
      },
      update: {
        value: JSON.stringify(userGovPayload),
        updatedAt: new Date(),
      },
    })

    // Audit
    await prisma.auditLog.create({
      data: {
        userId: actor.id,
        action: 'CREATE_SOVEREIGN_USER',
        entity: 'User',
        entityId: user.id,
        newData: { email: user.email, name: user.name, branchId: user.branchId, territory: orgTerritory },
      },
    })

    return NextResponse.json({ success: true, data: user, message: 'User created successfully' }, { status: 201 })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error'
    return NextResponse.json({ success: false, error: { code: 'ERROR', message } }, { status: 400 })
  }
}
