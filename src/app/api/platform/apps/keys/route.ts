import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'

import { requireSuperAdmin } from '@/lib/auth/auth-helpers'
import prisma from '@/lib/db/prisma'
import { createApiKey, listApiKeys, revokeApiKey } from '@/lib/platform/app-integration-service'

import { fail } from '../_shared'

// GET /api/platform/apps/keys?code=SMARTMART — keys (prefix only) per app
export async function GET(req: NextRequest) {
  try {
    await requireSuperAdmin()
    const data = await listApiKeys(req.nextUrl.searchParams.get('code') ?? undefined)
    return NextResponse.json({ success: true, data })
  } catch (err) {
    return fail(err)
  }
}

// POST /api/platform/apps/keys — { code, name, scopes? } → the raw key, shown once
export async function POST(req: NextRequest) {
  try {
    const admin = await requireSuperAdmin()
    const b = (await req.json()) as { code?: string; name?: string; scopes?: string[] }
    if (!b.code) throw new Error('Invalid: code is required')
    const created = await createApiKey(b.code, b.name ?? 'default', admin.id, b.scopes)
    await prisma.auditLog
      .create({
        data: {
          action: 'APP_API_KEY_CREATED',
          entity: 'AppApiKey',
          entityId: created.id,
          userId: admin.id,
          newData: { code: created.applicationCode, keyPrefix: created.keyPrefix, scopes: created.scopes },
        },
      })
      .catch(() => null)
    return NextResponse.json({ success: true, data: created })
  } catch (err) {
    return fail(err)
  }
}

// DELETE /api/platform/apps/keys?id=... — revoke
export async function DELETE(req: NextRequest) {
  try {
    const admin = await requireSuperAdmin()
    const id = req.nextUrl.searchParams.get('id')
    if (!id) throw new Error('Invalid: id is required')
    const row = await revokeApiKey(id)
    await prisma.auditLog
      .create({ data: { action: 'APP_API_KEY_REVOKED', entity: 'AppApiKey', entityId: row.id, userId: admin.id } })
      .catch(() => null)
    return NextResponse.json({ success: true })
  } catch (err) {
    return fail(err)
  }
}
