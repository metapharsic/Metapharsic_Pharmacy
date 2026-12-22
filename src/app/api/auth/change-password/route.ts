import bcrypt from 'bcryptjs'
import { NextResponse } from 'next/server'
import { z } from 'zod'

import { getAccessState } from '@/lib/auth/auth-helpers'
import prisma from '@/lib/db/prisma'
import { createUserSchema } from '@/lib/validations/user'

export const dynamic = 'force-dynamic'

const bodySchema = z.object({ newPassword: createUserSchema.shape.password })
const fail = (error: string, status: number) => NextResponse.json({ success: false, error }, { status })

/**
 * POST /api/auth/change-password: replace a temporary password. Works only while the account is
 * marked "must change password", which is why the current password is not asked for again.
 */
export async function POST(req: Request) {
  try {
    const { session, block } = await getAccessState()
    if (!session) return fail('Please sign in again.', 401)
    if (block?.code !== 'PasswordChangeRequired') {
      return fail(block?.message ?? 'No password change is due for this account.', 403)
    }

    const parsed = bodySchema.safeParse(await req.json().catch(() => null))
    if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? 'Invalid password', 400)
    const { newPassword } = parsed.data

    const userId = session.user.id
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { password: true } })
    if (user.password && (await bcrypt.compare(newPassword, user.password))) {
      return fail('Choose a password different from the temporary one.', 400)
    }

    await prisma.user.update({
      where: { id: userId },
      data: { password: await bcrypt.hash(newPassword, 12), mustChangePassword: false },
    })
    await prisma.auditLog.create({
      data: {
        userId,
        action: 'PASSWORD_CHANGED',
        entity: 'User',
        entityId: userId,
        newData: { method: 'FORCED_FIRST_LOGIN' },
      },
    })
    return NextResponse.json({ success: true })
  } catch (err) {
    console.error('[change-password]', err)
    return fail('Could not change the password. Please try again.', 500)
  }
}
