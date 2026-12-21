import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'
import { ZodError } from 'zod'

import { requirePermission } from '@/lib/auth/auth-helpers'
import { requireOrgId } from '@/lib/auth/require-org-id'
import { PERMISSIONS } from '@/lib/constants/permissions'
import {
  createCategory,
  getCategories,
  getCategoryBySlug,
  getCategoryTree,
} from '@/lib/products/product-service'
import { createCategorySchema } from '@/lib/validations/product'

// GET /api/categories?parentId=&isActive=&tree=
export async function GET(req: NextRequest) {
  try {
    const user = await requirePermission(PERMISSIONS.PRODUCTS_READ)

    const { searchParams } = new URL(req.url)
    const tree = searchParams.get('tree') === 'true'
    const parentId = searchParams.get('parentId')
    const isActiveRaw = searchParams.get('isActive')
    const orgId = user.isSuperAdmin ? undefined : user.organizationId || '__NO_ACCESS__'

    if (tree) {
      const data = await getCategoryTree(orgId)
      return NextResponse.json({ success: true, data })
    }

    const data = await getCategories({
      parentId: parentId ?? undefined,
      isActive: isActiveRaw === null ? undefined : isActiveRaw === 'true',
      includeChildren: parentId === null,
      organizationId: orgId,
    })

    return NextResponse.json({ success: true, data })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error'
    const status = message === 'Unauthorized' ? 401 : message.startsWith('Forbidden') ? 403 : 500
    return NextResponse.json({ success: false, error: { code: 'ERROR', message } }, { status })
  }
}

// POST /api/categories
export async function POST(req: NextRequest) {
  try {
    const user = await requirePermission(PERMISSIONS.CATEGORIES_MANAGE)

    const body: unknown = await req.json()
    const data = createCategorySchema.parse(body)

    // Slug uniqueness
    const existing = await getCategoryBySlug(data.slug)
    const slugToUse = existing && user.organizationId
      ? `${data.slug}-${user.organizationId.slice(-5).toLowerCase()}`
      : data.slug
    if (existing && (!user.organizationId || (existing as any).organizationId === user.organizationId)) {
      return NextResponse.json(
        { success: false, error: { code: 'CONFLICT', message: 'Category slug already in use' } },
        { status: 409 }
      )
    }

    const category = await createCategory({
      name: data.name,
      slug: slugToUse,
      description: data.description ?? null,
      parentId: data.parentId ?? null,
      imageUrl: data.imageUrl || null,
      sortOrder: data.sortOrder,
      isActive: data.isActive,
      organizationId: requireOrgId(user),
    })

    return NextResponse.json(
      { success: true, data: category, message: 'Category created successfully' },
      { status: 201 }
    )
  } catch (err) {
    if (err instanceof ZodError) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'VALIDATION',
            message: err.errors[0]?.message ?? 'Invalid input',
            issues: err.flatten(),
          },
        },
        { status: 400 }
      )
    }
    const message = err instanceof Error ? err.message : 'Unknown error'
    const status = message === 'Unauthorized' ? 401 : message.startsWith('Forbidden') ? 403 : 400
    return NextResponse.json({ success: false, error: { code: 'ERROR', message } }, { status })
  }
}
