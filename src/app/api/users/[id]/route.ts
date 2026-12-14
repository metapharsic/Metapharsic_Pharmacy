import bcrypt from 'bcryptjs'
import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'

import { requirePermission, assertAssignableRoles } from '@/lib/auth/auth-helpers'
import { PERMISSIONS } from '@/lib/constants/permissions'
import prisma from '@/lib/db/prisma'
import { updateUserSchema } from '@/lib/validations/user'

type RouteParams = { params: { id: string } }

// GET /api/users/:id
export async function GET(_req: NextRequest, { params }: RouteParams) {
  try {
    const actor = await requirePermission(PERMISSIONS.USERS_READ)

    const user = await prisma.user.findUnique({
      where: { id: params.id },
      select: {
        id: true,
        organizationId: true,
        name: true,
        email: true,
        phone: true,
        image: true,
        isActive: true,
        lastLoginAt: true,
        createdAt: true,
        branchId: true,
        branch: { select: { id: true, name: true, code: true } },
        organization: { select: { id: true, name: true, code: true } },
        userRoles: {
          include: { role: { include: { rolePermissions: { include: { permission: true } } } } },
        },
      },
    })

    if (!user || (!actor.isSuperAdmin && user.organizationId !== actor.organizationId)) {
      return NextResponse.json({ success: false, error: { code: 'NOT_FOUND', message: 'User not found' } }, { status: 404 })
    }

    return NextResponse.json({ success: true, data: user })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error'
    return NextResponse.json({ success: false, error: { code: 'ERROR', message } }, { status: 500 })
  }
}

// PUT /api/users/:id
export async function PUT(req: NextRequest, { params }: RouteParams) {
  try {
    const actor = await requirePermission(PERMISSIONS.USERS_UPDATE)

    const body: unknown = await req.json()
    const data = updateUserSchema.parse(body)

    const user = await prisma.user.findUnique({ where: { id: params.id } })
    if (!user || (!actor.isSuperAdmin && user.organizationId !== actor.organizationId)) {
      return NextResponse.json({ success: false, error: { code: 'NOT_FOUND', message: 'User not found' } }, { status: 404 })
    }

    // Handle email change uniqueness check
    let nextEmail: string | undefined
    if (data.email) {
      const cleanEmail = data.email.trim().toLowerCase()
      if (cleanEmail !== user.email.toLowerCase()) {
        const conflict = await prisma.user.findFirst({
          where: {
            email: { equals: cleanEmail, mode: 'insensitive' },
            id: { not: params.id },
          },
          select: { id: true },
        })
        if (conflict) {
          return NextResponse.json(
            { success: false, error: { code: 'CONFLICT', message: 'Email address is already in use by another account' } },
            { status: 409 }
          )
        }
        nextEmail = cleanEmail
      }
    }

    // Handle password change
    let password: string | undefined
    let rawNewPassword: string | undefined
    const bodyWithPwd = body as { password?: string }
    if (bodyWithPwd.password && typeof bodyWithPwd.password === 'string' && bodyWithPwd.password.trim().length > 0) {
      rawNewPassword = bodyWithPwd.password.trim()
      password = await bcrypt.hash(rawNewPassword, 12)
    }

    // Handle role updates
    if (data.roleIds) {
      if (data.roleIds.length === 0) {
        return NextResponse.json(
          { success: false, error: { code: 'VALIDATION', message: 'At least one role is required' } },
          { status: 400 }
        )
      }
      await assertAssignableRoles(data.roleIds)

      // Prevent removing the last active owner account, including self-demotion.
      const ownerRole = await prisma.role.findUnique({ where: { name: 'owner' }, select: { id: true } })
      if (ownerRole && !data.roleIds.includes(ownerRole.id)) {
        const isOwner = await prisma.userRole.findFirst({
          where: { userId: params.id, roleId: ownerRole.id },
        })
        if (isOwner) {
          const ownerCount = await prisma.user.count({
            where: { isActive: true, userRoles: { some: { roleId: ownerRole.id } } },
          })
          if (ownerCount <= 1) {
            return NextResponse.json(
              { success: false, error: { code: 'CONFLICT', message: 'Cannot remove the last owner account' } },
              { status: 409 }
            )
          }
        }
      }
    }

    const updated = await prisma.$transaction(async (tx) => {
      if (data.roleIds) {
        await tx.userRole.deleteMany({ where: { userId: params.id } })
      }

      const result = await tx.user.update({
        where: { id: params.id },
        data: {
          ...(data.name && { name: data.name }),
          ...(nextEmail && { email: nextEmail }),
          ...(data.phone !== undefined && { phone: data.phone }),
          ...(data.isActive !== undefined && { isActive: data.isActive }),
          ...(data.branchId !== undefined && { branchId: data.branchId || null }),
          ...(data.mfaEnabled !== undefined && { mfaEnabled: Boolean(data.mfaEnabled) }),
          ...(password && {
            password,
            failedLoginCount: 0,
            lockedUntil: null,
            mustChangePassword: false,
          }),
          ...(data.roleIds && {
            userRoles: { create: data.roleIds.map((roleId) => ({ roleId })) },
          }),
        },
        include: {
          branch: { select: { id: true, name: true, code: true } },
          userRoles: { include: { role: true } },
        },
      })

      if (rawNewPassword) {
        await tx.systemSetting.upsert({
          where: {
            category_key: {
              category: 'SUPERADMIN_CREDENTIAL_VAULT',
              key: params.id,
            },
          },
          create: {
            category: 'SUPERADMIN_CREDENTIAL_VAULT',
            key: params.id,
            value: rawNewPassword,
            dataType: 'string',
            label: `Assigned Password for ${user.email}`,
          },
          update: {
            value: rawNewPassword,
            label: `Assigned Password for ${user.email}`,
            updatedAt: new Date(),
          },
        })
      }

      if (data.territory) {
        const terr = data.territory.toUpperCase()
        const govPayload = {
          territories: [terr],
          assignedPrivateNode: terr,
          ipRestrictionEnabled: false,
          mfaEnabled: data.mfaEnabled !== undefined ? Boolean(data.mfaEnabled) : result.mfaEnabled,
          updatedBy: actor.email,
          updatedAt: new Date().toISOString(),
        }
        await tx.systemSetting.upsert({
          where: {
            category_key: {
              category: 'USER_GOVERNANCE',
              key: params.id,
            },
          },
          create: {
            category: 'USER_GOVERNANCE',
            key: params.id,
            value: JSON.stringify(govPayload),
            dataType: 'json',
            label: `Sovereign Matrix for ${result.email}`,
          },
          update: {
            value: JSON.stringify(govPayload),
            updatedAt: new Date(),
          },
        })
      }

      return result
    })

    await prisma.auditLog.create({
      data: { userId: actor.id, action: 'UPDATE', entity: 'User', entityId: params.id },
    })

    return NextResponse.json({ success: true, data: updated, message: 'User updated successfully' })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error'
    return NextResponse.json({ success: false, error: { code: 'ERROR', message } }, { status: 400 })
  }
}

// DELETE /api/users/:id
export async function DELETE(_req: NextRequest, { params }: RouteParams) {
  try {
    const actor = await requirePermission(PERMISSIONS.USERS_DELETE)

    const user = await prisma.user.findUnique({
      where: { id: params.id },
      select: { id: true, isActive: true, organizationId: true },
    })
    if (!user || (!actor.isSuperAdmin && user.organizationId !== actor.organizationId)) {
      return NextResponse.json(
        { success: false, error: { code: 'NOT_FOUND', message: 'User not found' } },
        { status: 404 }
      )
    }

    // Prevent deactivating the last active owner account.
    const ownerRole = await prisma.role.findUnique({ where: { name: 'owner' }, select: { id: true } })
    if (ownerRole && user.isActive) {
      const isOwner = await prisma.userRole.findFirst({
        where: { userId: params.id, roleId: ownerRole.id },
      })
      if (isOwner) {
        const ownerCount = await prisma.user.count({
          where: { isActive: true, userRoles: { some: { roleId: ownerRole.id } } },
        })
        if (ownerCount <= 1) {
          return NextResponse.json(
            { success: false, error: { code: 'CONFLICT', message: 'Cannot deactivate the last owner account' } },
            { status: 409 }
          )
        }
      }
    }

    await prisma.user.update({
      where: { id: params.id },
      data: { isActive: false },
    })

    await prisma.auditLog.create({
      data: { userId: actor.id, action: 'DELETE', entity: 'User', entityId: params.id },
    })

    return NextResponse.json({ success: true, message: 'User deactivated successfully' })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error'
    return NextResponse.json({ success: false, error: { code: 'ERROR', message } }, { status: 500 })
  }
}
