// ─────────────────────────────────────────────────────────────
// Product Master Service
// ─────────────────────────────────────────────────────────────
import type {
  Prisma,
  Product,
  Category,
  ProductBarcode,
  HsnCode,
  Batch,
  Inventory,
} from '@prisma/client'

import prisma from '@/lib/db/prisma'
import { isLegacyOrganization } from '@/lib/organization/legacy-check'

// ─── Types ────────────────────────────────────────────────────

export interface ProductWithRelations extends Product {
  categories: { category: Category }[]
  barcodes: ProductBarcode[]
  hsnCodeRef: HsnCode | null
  createdBy?: { id: string; name: string } | null
  batches?: Batch[]
  inventory?: (Inventory & { branch: { id: string; name: string; code: string | null } })[]
  rack?: { id: string; code: string; shelfNumber: string; description: string | null } | null
}

export interface CategoryNode extends Category {
  children: CategoryNode[]
  productCount: number
  directProductCount?: number
}

export interface ProductListParams {
  page?: number
  limit?: number
  search?: string
  categoryId?: string
  isActive?: boolean
  drugSchedule?: string
  stockStatus?: string
  sortBy?: 'name' | 'sku' | 'createdAt' | 'updatedAt'
  sortOrder?: 'asc' | 'desc'
  organizationId?: string
}

export interface ProductListResult {
  data: ProductWithRelations[]
  pagination: {
    page: number
    limit: number
    total: number
    pages: number
  }
}

// ─── Category Service ────────────────────────────────────────

async function getCategoryOrgWhere(organizationId?: string): Promise<Prisma.CategoryWhereInput> {
  if (!organizationId) return {}
  // Category.organizationId is NOT NULL since Phase 1: legacy null rows are backfilled to their org.
  return { organizationId }
}

export async function getCategories(params?: {
  parentId?: string | null
  isActive?: boolean
  includeChildren?: boolean
  organizationId?: string
}): Promise<Category[]> {
  const { parentId, isActive, includeChildren, organizationId } = params ?? {}
  const orgWhere = await getCategoryOrgWhere(organizationId)

  return prisma.category.findMany({
    where: {
      ...orgWhere,
      parentId: parentId ?? undefined,
      isActive: isActive ?? undefined,
    },
    include: {
      children: includeChildren
        ? {
            where: {
              ...orgWhere,
              isActive: isActive ?? undefined,
            },
            orderBy: { sortOrder: 'asc' },
          }
        : false,
      _count: {
        select: {
          products: organizationId
            ? { where: { product: { organizationId } } }
            : true,
        },
      },
    },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
  })
}

export async function getDescendantCategoryIds(rootCategoryId: string): Promise<string[]> {
  const allCategories = await prisma.category.findMany({
    where: { isActive: true },
    select: { id: true, parentId: true },
  })
  const descendants = new Set<string>([rootCategoryId])
  let added = true
  while (added) {
    added = false
    for (const cat of allCategories) {
      if (cat.parentId && descendants.has(cat.parentId) && !descendants.has(cat.id)) {
        descendants.add(cat.id)
        added = true
      }
    }
  }
  return Array.from(descendants)
}

export async function getCategoryTree(organizationId?: string): Promise<CategoryNode[]> {
  const catOrgWhere = await getCategoryOrgWhere(organizationId)
  const [categories, productCategoryRows] = await Promise.all([
    prisma.category.findMany({
      where: {
        isActive: true,
        ...catOrgWhere,
      },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    }),
    prisma.productCategory.findMany({
      where: {
        product: {
          isActive: true,
          ...(organizationId ? { organizationId } : {}),
        },
      },
      select: { categoryId: true, productId: true },
    }),
  ])

  // Map categoryId -> Set<productId> of directly mapped products
  const categoryProductsMap = new Map<string, Set<string>>()
  for (const pc of productCategoryRows) {
    let set = categoryProductsMap.get(pc.categoryId)
    if (!set) {
      set = new Set<string>()
      categoryProductsMap.set(pc.categoryId, set)
    }
    set.add(pc.productId)
  }

  const byParent = new Map<string | null, Category[]>()
  for (const category of categories) {
    const list = byParent.get(category.parentId) ?? []
    list.push(category)
    byParent.set(category.parentId, list)
  }

  // Recursive build computing unique product rollup across subtree
  const build = (parentId: string | null): { nodes: CategoryNode[]; subtreeProductIds: Set<string> } => {
    const children = byParent.get(parentId) ?? []
    const nodes: CategoryNode[] = []
    const allProductsInLevel = new Set<string>()

    for (const cat of children) {
      const childRes = build(cat.id)
      const directSet = categoryProductsMap.get(cat.id) ?? new Set<string>()
      const combinedSubtreeProducts = new Set<string>([...directSet, ...childRes.subtreeProductIds])

      for (const pid of combinedSubtreeProducts) {
        allProductsInLevel.add(pid)
      }

      nodes.push({
        ...cat,
        children: childRes.nodes,
        productCount: combinedSubtreeProducts.size,
        directProductCount: directSet.size,
      })
    }

    return { nodes, subtreeProductIds: allProductsInLevel }
  }

  return build(null).nodes
}

export async function getCategoryById(id: string): Promise<Category | null> {
  return prisma.category.findUnique({
    where: { id },
    include: {
      parent: true,
      children: { orderBy: { sortOrder: 'asc' } },
      _count: { select: { products: true } },
    },
  })
}

export async function getCategoryBySlug(slug: string): Promise<Category | null> {
  return prisma.category.findUnique({
    where: { slug },
    include: {
      parent: true,
      children: { orderBy: { sortOrder: 'asc' } },
    },
  })
}

export async function createCategory(data: Prisma.CategoryUncheckedCreateInput): Promise<Category> {
  return prisma.category.create({ data })
}

export async function updateCategory(
  id: string,
  data: Prisma.CategoryUncheckedUpdateInput
): Promise<Category> {
  if (data.parentId) {
    if (data.parentId === id) {
      throw new Error('A category cannot be its own parent')
    }
    const descendants = await getDescendantCategoryIds(id)
    if (descendants.includes(data.parentId as string)) {
      throw new Error('Cannot set a descendant category as parent (circular hierarchy)')
    }
  }
  return prisma.category.update({ where: { id }, data })
}

export async function deleteCategory(id: string): Promise<Category> {
  // Soft delete - mark inactive
  return prisma.category.update({
    where: { id },
    data: { isActive: false },
  })
}

export async function getCategoryOptions(organizationId?: string): Promise<
  { id: string; name: string; slug: string; parentId: string | null; parentName?: string | null }[]
> {
  const catOrgWhere = await getCategoryOrgWhere(organizationId)
  const categories = await prisma.category.findMany({
    where: {
      isActive: true,
      ...catOrgWhere,
    },
    select: {
      id: true,
      name: true,
      slug: true,
      parentId: true,
      parent: { select: { name: true } },
    },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
  })
  return categories.map((c) => ({
    id: c.id,
    name: c.name,
    slug: c.slug,
    parentId: c.parentId,
    parentName: c.parent?.name ?? null,
  }))
}

// ─── HSN Code Service ────────────────────────────────────────

type TenantHsnClaimMap = Record<
  string,
  {
    code: string
    description: string
    gstRate: number
    cgstRate: number
    sgstRate: number
    igstRate: number
    cessRate: number
    isActive: boolean
  }
>

async function readTenantHsnClaims(organizationId?: string): Promise<TenantHsnClaimMap> {
  if (!organizationId || organizationId === '__NO_ACCESS__') return {}
  try {
    const setting = await prisma.organizationSetting?.findUnique?.({
      where: { organizationId_key: { organizationId, key: 'TENANT_HSN_CLAIMS' } },
    })
    return setting?.value ? (JSON.parse(setting.value) as TenantHsnClaimMap) : {}
  } catch {
    return {}
  }
}

export async function getHsnCodes(organizationId?: string): Promise<HsnCode[]> {
  if (!organizationId) {
    return prisma.hsnCode.findMany({
      where: { isActive: true },
      orderBy: { code: 'asc' },
    })
  }
  if (organizationId === '__NO_ACCESS__') {
    return prisma.hsnCode.findMany({
      where: { isActive: true, organizationId: '__NO_ACCESS__' },
      orderBy: { code: 'asc' },
    })
  }
  const legacy = await isLegacyOrganization(organizationId)
  if (legacy) {
    return prisma.hsnCode.findMany({
      where: {
        isActive: true,
        OR: [{ organizationId: null }, { organizationId }],
      },
      orderBy: { code: 'asc' },
    })
  }
  const claims = await readTenantHsnClaims(organizationId)
  const claimedCodes = Object.keys(claims)
  return prisma.hsnCode.findMany({
    where: {
      isActive: true,
      OR: [
        { organizationId },
        ...(claimedCodes.length > 0 ? [{ code: { in: claimedCodes } }] : []),
      ],
    },
    orderBy: { code: 'asc' },
  })
}

export async function getHsnCodeByCode(code: string): Promise<HsnCode | null> {
  return prisma.hsnCode.findUnique({ where: { code } })
}

export async function listHsnCodesDetailed(query: {
  search?: string
  isActive?: boolean
  organizationId?: string
  isSuperAdmin?: boolean
} = {}): Promise<(HsnCode & { _count: { products: number } })[]> {
  const andClauses: Prisma.HsnCodeWhereInput[] = []

  if (query.search) {
    andClauses.push({
      OR: [
        { code: { contains: query.search, mode: 'insensitive' } },
        { description: { contains: query.search, mode: 'insensitive' } },
      ],
    })
  }

  if (query.isActive !== undefined) {
    andClauses.push({ isActive: query.isActive })
  }

  let claims: TenantHsnClaimMap = {}
  if (!query.isSuperAdmin) {
    const orgId = query.organizationId
    if (!orgId || orgId === '__NO_ACCESS__') {
      andClauses.push({ organizationId: '__NO_ACCESS__' })
    } else {
      const legacy = await isLegacyOrganization(orgId)
      if (legacy) {
        andClauses.push({ OR: [{ organizationId: null }, { organizationId: orgId }] })
      } else {
        claims = await readTenantHsnClaims(orgId)
        const claimedCodes = Object.keys(claims)
        if (claimedCodes.length > 0) {
          andClauses.push({
            OR: [{ organizationId: orgId }, { code: { in: claimedCodes } }],
          })
        } else {
          andClauses.push({ organizationId: orgId })
        }
      }
    }
  }

  const where: Prisma.HsnCodeWhereInput = andClauses.length > 0 ? { AND: andClauses } : {}

  const rows = await prisma.hsnCode.findMany({
    where,
    include: {
      _count: {
        select: {
          products:
            query.organizationId && query.organizationId !== '__NO_ACCESS__'
              ? { where: { organizationId: query.organizationId } }
              : true,
        },
      },
    },
    orderBy: { code: 'asc' },
  })

  if (Object.keys(claims).length === 0) return rows

  return rows.map((row) => {
    const override = claims[row.code]
    if (!override || row.organizationId === query.organizationId) return row
    return {
      ...row,
      description: override.description ?? row.description,
      gstRate: override.gstRate as any,
      cgstRate: override.cgstRate as any,
      sgstRate: override.sgstRate as any,
      igstRate: override.igstRate as any,
      cessRate: override.cessRate as any,
      isActive: override.isActive ?? row.isActive,
    }
  })
}

export async function createHsnCode(input: {
  code: string
  description: string
  gstRate: number
  cessRate?: number
  organizationId?: string
}): Promise<HsnCode> {
  const cleanCode = input.code.trim()
  const halfRate = input.gstRate / 2
  const cess = input.cessRate ?? 0

  if (input.organizationId) {
    const existing = await prisma.hsnCode.findUnique({ where: { code: cleanCode } })
    if (existing) {
      if (existing.organizationId === input.organizationId) {
        throw new Error('Unique constraint failed on the fields: (`code`)')
      }
      const claims = await readTenantHsnClaims(input.organizationId)
      if (claims[cleanCode]) {
        throw new Error('Unique constraint failed on the fields: (`code`)')
      }
      const nextClaims: TenantHsnClaimMap = {
        ...claims,
        [cleanCode]: {
          code: cleanCode,
          description: input.description.trim(),
          gstRate: input.gstRate,
          cgstRate: halfRate,
          sgstRate: halfRate,
          igstRate: input.gstRate,
          cessRate: cess,
          isActive: true,
        },
      }
      await prisma.organizationSetting.upsert({
        where: { organizationId_key: { organizationId: input.organizationId, key: 'TENANT_HSN_CLAIMS' } },
        create: {
          organizationId: input.organizationId,
          key: 'TENANT_HSN_CLAIMS',
          value: JSON.stringify(nextClaims),
        },
        update: {
          value: JSON.stringify(nextClaims),
        },
      })
      return {
        ...existing,
        description: input.description.trim(),
        gstRate: input.gstRate as any,
        cgstRate: halfRate as any,
        sgstRate: halfRate as any,
        igstRate: input.gstRate as any,
        cessRate: cess as any,
        isActive: true,
      }
    }
  }

  return prisma.hsnCode.create({
    data: {
      code: cleanCode,
      description: input.description.trim(),
      gstRate: input.gstRate,
      cgstRate: halfRate,
      sgstRate: halfRate,
      igstRate: input.gstRate,
      cessRate: cess,
      isActive: true,
      ...(input.organizationId ? { organizationId: input.organizationId } : {}),
    },
  })
}

export async function updateHsnCode(
  id: string,
  input: {
    description?: string
    gstRate?: number
    cessRate?: number
    isActive?: boolean
  },
  organizationId?: string
): Promise<HsnCode> {
  if (organizationId) {
    const existing = await prisma.hsnCode.findUnique({ where: { id } })
    if (!existing) throw new Error('Not Found: HSN Code not found')

    // If a non-owner tenant edits a claimed global HSN code, store override per-tenant
    if (existing.organizationId !== organizationId) {
      if (existing.organizationId && existing.organizationId !== organizationId) {
        throw new Error('Not Found: HSN Code not found')
      }
      if (!(await isLegacyOrganization(organizationId))) {
        const claims = await readTenantHsnClaims(organizationId)
        const prev = claims[existing.code] || {
          code: existing.code,
          description: existing.description,
          gstRate: Number(existing.gstRate),
          cgstRate: Number(existing.cgstRate),
          sgstRate: Number(existing.sgstRate),
          igstRate: Number(existing.igstRate),
          cessRate: Number(existing.cessRate),
          isActive: existing.isActive,
        }
        const nextGst = input.gstRate !== undefined ? input.gstRate : prev.gstRate
        const updatedClaim = {
          ...prev,
          ...(input.description !== undefined ? { description: input.description.trim() } : {}),
          ...(input.gstRate !== undefined
            ? { gstRate: nextGst, cgstRate: nextGst / 2, sgstRate: nextGst / 2, igstRate: nextGst }
            : {}),
          ...(input.cessRate !== undefined ? { cessRate: input.cessRate } : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        }
        await prisma.organizationSetting.upsert({
          where: { organizationId_key: { organizationId, key: 'TENANT_HSN_CLAIMS' } },
          create: {
            organizationId,
            key: 'TENANT_HSN_CLAIMS',
            value: JSON.stringify({ ...claims, [existing.code]: updatedClaim }),
          },
          update: {
            value: JSON.stringify({ ...claims, [existing.code]: updatedClaim }),
          },
        })
        return {
          ...existing,
          description: updatedClaim.description,
          gstRate: updatedClaim.gstRate as any,
          cgstRate: updatedClaim.cgstRate as any,
          sgstRate: updatedClaim.sgstRate as any,
          igstRate: updatedClaim.igstRate as any,
          cessRate: updatedClaim.cessRate as any,
          isActive: updatedClaim.isActive,
        }
      }
    }
  }

  const data: Prisma.HsnCodeUpdateInput = {}

  if (input.description !== undefined) {
    data.description = input.description.trim()
  }

  if (input.gstRate !== undefined) {
    const halfRate = input.gstRate / 2
    data.gstRate = input.gstRate
    data.cgstRate = halfRate
    data.sgstRate = halfRate
    data.igstRate = input.gstRate
  }

  if (input.cessRate !== undefined) {
    data.cessRate = input.cessRate
  }

  if (input.isActive !== undefined) {
    data.isActive = input.isActive
  }

  return prisma.hsnCode.update({
    where: { id },
    data,
  })
}

export async function deleteHsnCode(
  id: string,
  organizationId?: string
): Promise<{ deleted: boolean; deactivated?: boolean }> {
  const hsn = await prisma.hsnCode.findUnique({
    where: { id },
    include: {
      _count: {
        select: {
          products: organizationId ? { where: { organizationId } } : true,
        },
      },
    },
  })

  if (!hsn) {
    throw new Error('Not Found: HSN Code not found')
  }

  if (organizationId && hsn.organizationId !== organizationId) {
    if (hsn.organizationId) {
      throw new Error('Not Found: HSN Code not found')
    }
    if (!(await isLegacyOrganization(organizationId))) {
      const claims = await readTenantHsnClaims(organizationId)
      if (!claims[hsn.code]) {
        throw new Error('Not Found: HSN Code not found')
      }
      if (hsn._count.products > 0) {
        claims[hsn.code].isActive = false
        await prisma.organizationSetting.upsert({
          where: { organizationId_key: { organizationId, key: 'TENANT_HSN_CLAIMS' } },
          create: { organizationId, key: 'TENANT_HSN_CLAIMS', value: JSON.stringify(claims) },
          update: { value: JSON.stringify(claims) },
        })
        return { deleted: false, deactivated: true }
      }
      delete claims[hsn.code]
      await prisma.organizationSetting.upsert({
        where: { organizationId_key: { organizationId, key: 'TENANT_HSN_CLAIMS' } },
        create: { organizationId, key: 'TENANT_HSN_CLAIMS', value: JSON.stringify(claims) },
        update: { value: JSON.stringify(claims) },
      })
      return { deleted: true }
    }
  }

  if (hsn._count.products > 0) {
    // Cannot hard delete because products reference this HSN code; soft-deactivate instead
    await prisma.hsnCode.update({
      where: { id },
      data: { isActive: false },
    })
    return { deleted: false, deactivated: true }
  }

  await prisma.hsnCode.delete({ where: { id } })
  return { deleted: true }
}

// ─── Product Service ────────────────────────────────────────

export async function getProducts(params: ProductListParams = {}): Promise<ProductListResult> {
  const {
    page = 1,
    limit = 20,
    search,
    categoryId,
    isActive,
    drugSchedule,
    stockStatus,
    sortBy = 'name',
    sortOrder = 'asc',
  } = params

  const skip = (page - 1) * limit

  const where: Prisma.ProductWhereInput = {}

  if (params.organizationId) {
    where.organizationId = params.organizationId
  }

  if (search) {
    where.OR = [
      { name: { contains: search, mode: 'insensitive' } },
      { genericName: { contains: search, mode: 'insensitive' } },
      { sku: { contains: search, mode: 'insensitive' } },
      { barcode: { contains: search, mode: 'insensitive' } },
      { manufacturer: { contains: search, mode: 'insensitive' } },
      { rack: { code: { contains: search, mode: 'insensitive' } } },
    ]
  }

  if (categoryId && categoryId !== 'all') {
    const descendantIds = await getDescendantCategoryIds(categoryId)
    where.categories = {
      some: { categoryId: { in: descendantIds } },
    }
  }

  if (isActive !== undefined) {
    where.isActive = isActive
  }

  if (drugSchedule && drugSchedule !== 'all') {
    where.drugSchedule = drugSchedule as 'NONE' | 'H' | 'H1' | 'X' | 'G' | 'J'
  }

  const ninetyDaysFromNow = new Date()
  ninetyDaysFromNow.setDate(ninetyDaysFromNow.getDate() + 90)

  if (stockStatus && stockStatus !== 'all') {
    if (stockStatus === 'in_stock') {
      where.batches = { some: { status: 'ACTIVE', quantity: { gt: 0 } } }
    } else if (stockStatus === 'out_of_stock') {
      where.batches = { none: { status: 'ACTIVE', quantity: { gt: 0 } } }
    } else if (stockStatus === 'low_stock') {
      if (isActive === undefined) {
        where.isActive = true
      }
      where.batches = { some: { status: 'ACTIVE', quantity: { gt: 0 } } }
    } else if (stockStatus === 'near_expiry') {
      where.batches = { some: { status: 'ACTIVE', expiryDate: { lte: ninetyDaysFromNow }, quantity: { gt: 0 } } }
    }
  }

  const batchInclude = {
    categories: { include: { category: true } },
    barcodes: true,
    hsnCodeRef: true,
    rack: true,
    batches: {
      where: { status: 'ACTIVE' as const },
      select: {
        id: true,
        batchNumber: true,
        quantity: true,
        reservedQuantity: true,
        soldQuantity: true,
        expiryDate: true,
        mrp: true,
        purchasePrice: true,
        status: true,
        productId: true,
        createdAt: true,
        updatedAt: true,
        manufacturingDate: true,
        blockedReason: true,
        supplierRef: true,
        purchaseId: true,
        branchId: true,
      },
      orderBy: { expiryDate: 'asc' as const },
    },
  }

  let products: any[]
  let total: number

  if (stockStatus === 'low_stock') {
    const allCandidates = await prisma.product.findMany({
      where,
      orderBy: { [sortBy]: sortOrder },
      include: batchInclude,
    })
    const lowStockOnly = allCandidates.filter((p: any) => {
      const available = (p.batches || []).reduce(
        (sum: number, b: any) =>
          sum + Math.max(0, (b.quantity || 0) - (b.reservedQuantity || 0) - (b.soldQuantity || 0)),
        0
      )
      return available > 0 && available <= (p.minStockLevel ?? 10)
    })
    total = lowStockOnly.length
    products = lowStockOnly.slice(skip, skip + limit)
  } else {
    const [rows, count] = await Promise.all([
      prisma.product.findMany({
        where,
        skip,
        take: limit,
        orderBy: { [sortBy]: sortOrder },
        include: batchInclude,
      }),
      prisma.product.count({ where }),
    ])
    products = rows
    total = count
  }

  const mappedProducts = products.map((p: any) => ({
    ...p,
    rack: p.rack ? (p.rack.shelfNumber ? `${p.rack.code}-${p.rack.shelfNumber}` : p.rack.code) : null,
  }))

  return {
    data: mappedProducts as ProductWithRelations[],
    pagination: { page, limit, total, pages: Math.ceil(total / limit) },
  }
}

export async function getProductById(id: string): Promise<ProductWithRelations | null> {
  return prisma.product.findUnique({
    where: { id },
    include: {
      categories: { include: { category: true } },
      barcodes: true,
      hsnCodeRef: true,
      rack: true,
      createdBy: { select: { id: true, name: true } },
      batches: {
        orderBy: { expiryDate: 'asc' },
      },
      inventory: {
        include: {
          branch: { select: { id: true, name: true, code: true } },
        },
      },
    },
  }).then((p: any) => p ? ({ ...p, rack: p.rack ? (p.rack.shelfNumber ? `${p.rack.code}-${p.rack.shelfNumber}` : p.rack.code) : null }) : null) as Promise<ProductWithRelations | null>
}

export async function getProductBySku(sku: string): Promise<Product | null> {
  return prisma.product.findFirst({ where: { sku } })
}

export async function getProductByBarcode(barcode: string): Promise<Product | null> {
  // Check primary barcode
  const primaryProduct = await prisma.product.findFirst({ where: { barcode } })
  if (primaryProduct) return primaryProduct

  // Check additional barcodes
  const productBarcode = await prisma.productBarcode.findUnique({
    where: { barcode },
    include: { product: true },
  })
  return productBarcode?.product ?? null
}

export async function createProduct(
  data: Prisma.ProductUncheckedCreateInput & {
    categoryIds?: string[]
    barcodes?: { barcode: string; type?: string; isPrimary?: boolean }[]
    initialBatch?: {
      batchNumber: string
      expiryDate: string
      manufacturingDate?: string | null
      quantity: number
      purchasePrice?: number
      mrp?: number
      branchId?: string
      rack?: string
    }
  }
): Promise<ProductWithRelations> {
  const { categoryIds, barcodes, initialBatch, rack: rawRack, ...productData } = data as any

  let resolvedRackId = productData.rackId ?? null
  if (rawRack && typeof rawRack === 'string' && rawRack.trim().length > 0) {
    const trimmed = rawRack.trim().toUpperCase()
    const parts = trimmed.split('-')
    const code = parts[0] || trimmed
    const shelfNumber = parts[1] || 'S1'
    const defaultBranch = await prisma.branch.findFirst({ select: { id: true } })
    const branchId = defaultBranch?.id ?? 'default-branch'
    const rackRec = await prisma.rack.upsert({
      where: {
        branchId_code_shelfNumber: {
          branchId,
          code,
          shelfNumber,
        },
      },
      create: {
        branchId,
        code,
        shelfNumber,
        description: trimmed,
      },
      update: {},
    })
    resolvedRackId = rackRec.id
  }
  productData.rackId = resolvedRackId

  return prisma.$transaction(async (tx) => {
    const product = await tx.product.create({ data: productData })

    // Link categories
    if (categoryIds && categoryIds.length > 0) {
      await tx.productCategory.createMany({
        data: categoryIds.map((categoryId: string) => ({
          productId: product.id,
          categoryId,
        })),
        skipDuplicates: true,
      })
    }

    // Create additional barcodes
    if (barcodes && barcodes.length > 0) {
      await tx.productBarcode.createMany({
        data: barcodes.map((bc: any) => ({
          productId: product.id,
          barcode: bc.barcode,
          type: bc.type ?? 'EAN13',
          isPrimary: bc.isPrimary ?? false,
        })),
        skipDuplicates: true,
      })
    }

    // Create initial batch and inventory record if requested (e.g. from strip/barcode scan)
    if (initialBatch && initialBatch.batchNumber && initialBatch.quantity > 0) {
      let branchId = initialBatch.branchId
      if (!branchId) {
        const defaultBranch = await tx.branch.findFirst({
          where: {
            isActive: true,
            ...(product.organizationId ? { organizationId: product.organizationId } : {}),
          },
          select: { id: true },
        })
        branchId = defaultBranch?.id ?? 'default-branch'
      }

      const expiryDate = new Date(initialBatch.expiryDate)
      const manufacturingDate = initialBatch.manufacturingDate ? new Date(initialBatch.manufacturingDate) : null
      const purchasePrice = initialBatch.purchasePrice ?? (product.costPrice ? Number(product.costPrice) : 0)
      const batchMrp = initialBatch.mrp ?? Number(product.mrp)

      const batch = await tx.batch.create({
        data: {
          productId: product.id,
          batchNumber: initialBatch.batchNumber.trim().toUpperCase(),
          expiryDate,
          manufacturingDate,
          purchasePrice,
          mrp: batchMrp,
          quantity: initialBatch.quantity,
          status: 'ACTIVE',
          branchId,
        },
      })

      const inventory = await tx.inventory.upsert({
        where: {
          productId_branchId: {
            productId: product.id,
            branchId,
          },
        },
        create: {
          productId: product.id,
          branchId,
          totalQuantity: initialBatch.quantity,
          availableQuantity: initialBatch.quantity,
        },
        update: {
          totalQuantity: { increment: initialBatch.quantity },
          availableQuantity: { increment: initialBatch.quantity },
        },
      })

      // Log inventory movement
      await tx.inventoryMovement.create({
        data: {
          inventoryId: inventory.id,
          type: 'IN',
          quantity: initialBatch.quantity,
          quantityBefore: 0,
          quantityAfter: initialBatch.quantity,
          referenceType: 'INITIAL_STOCK',
          referenceId: batch.id,
          batchId: batch.id,
          notes: `Initial stock loaded during product creation via Strip/Barcode Scan (Batch: ${batch.batchNumber})`,
          createdById: product.createdById,
        },
      })

      if (initialBatch.rack && initialBatch.rack.trim().length > 0) {
        const resolvedRackId = await resolveProductRackId(tx, initialBatch.rack, branchId)
        if (resolvedRackId) {
          await tx.product.update({
            where: { id: product.id },
            data: { rackId: resolvedRackId },
          })
        }
      }
    }

    // Return with relations
    return tx.product.findUniqueOrThrow({
      where: { id: product.id },
      include: {
        categories: { include: { category: true } },
        barcodes: true,
        hsnCodeRef: true,
        rack: true,
      },
    })
  })
}

async function resolveProductRackId(
  db: Prisma.TransactionClient | typeof prisma,
  rawRack: string | null | undefined,
  preferredBranchId?: string | null
): Promise<string | null> {
  if (!rawRack || typeof rawRack !== 'string' || rawRack.trim().length === 0) {
    return null
  }
  const trimmed = rawRack.trim().toUpperCase()
  const parts = trimmed.split('-')
  const code = parts[0] || trimmed
  const shelfNumber = parts.slice(1).join('-') || 'S1'

  let branchId = preferredBranchId || undefined
  if (!branchId) {
    const defaultBranch = await db.branch.findFirst({
      where: { isActive: true },
      select: { id: true },
    })
    branchId = defaultBranch?.id ?? 'default-branch'
  }

  const rackRec = await db.rack.upsert({
    where: {
      branchId_code_shelfNumber: {
        branchId,
        code,
        shelfNumber,
      },
    },
    create: {
      branchId,
      code,
      shelfNumber,
      description: trimmed,
    },
    update: {},
  })

  return rackRec.id
}

export async function updateProduct(
  id: string,
  data: Prisma.ProductUncheckedUpdateInput & {
    categoryIds?: string[]
    barcodes?: { barcode: string; type?: string; isPrimary?: boolean }[]
  }
): Promise<ProductWithRelations> {
  const { categoryIds, barcodes, rack: rawRack, ...productData } = data as any

  if (rawRack !== undefined) {
    productData.rackId = await resolveProductRackId(prisma, rawRack, productData.branchId)
  }

  return prisma.$transaction(async (tx) => {
    await tx.product.update({
      where: { id },
      data: productData,
    })

    // Update categories if provided
    if (categoryIds !== undefined) {
      await tx.productCategory.deleteMany({ where: { productId: id } })
      if (categoryIds.length > 0) {
        await tx.productCategory.createMany({
          data: categoryIds.map((categoryId: string) => ({
            productId: id,
            categoryId,
          })),
          skipDuplicates: true,
        })
      }
    }

    // Update barcodes if provided
    if (barcodes !== undefined) {
      await tx.productBarcode.deleteMany({ where: { productId: id } })
      if (barcodes.length > 0) {
        await tx.productBarcode.createMany({
          data: barcodes.map((bc: any) => ({
            productId: id,
            barcode: bc.barcode,
            type: bc.type ?? 'EAN13',
            isPrimary: bc.isPrimary ?? false,
          })),
          skipDuplicates: true,
        })
      }
    }

    // Return with relations
    return tx.product.findUniqueOrThrow({
      where: { id },
      include: {
        categories: { include: { category: true } },
        barcodes: true,
        hsnCodeRef: true,
      },
    })
  })
}

export async function deleteProduct(id: string): Promise<Product> {
  // Soft delete product and clear active inventory & batch quantities atomically
  return prisma.$transaction(async (tx) => {
    const product = await tx.product.update({
      where: { id },
      data: { isActive: false, rackId: null },
    })

    await tx.inventory.updateMany({
      where: { productId: id },
      data: { availableQuantity: 0, totalQuantity: 0, reservedQuantity: 0 },
    })

    await tx.batch.updateMany({
      where: { productId: id },
      data: { status: 'EXHAUSTED', quantity: 0, reservedQuantity: 0 },
    })

    return product
  })
}

export async function toggleProductActive(id: string, isActive: boolean): Promise<Product> {
  return prisma.product.update({
    where: { id },
    data: { isActive },
  })
}

export async function checkSkuExists(sku: string, excludeId?: string): Promise<boolean> {
  const product = await prisma.product.findFirst({ where: { sku } })
  return !!product && product.id !== excludeId
}

export async function checkBarcodeExists(barcode: string, excludeId?: string): Promise<boolean> {
  const [product, productBarcode] = await Promise.all([
    prisma.product.findFirst({ where: { barcode } }),
    prisma.productBarcode.findUnique({ where: { barcode } }),
  ])
  return (
    (!!product && product.id !== excludeId) ||
    (!!productBarcode && productBarcode.productId !== excludeId)
  )
}

export async function updateProductRack(id: string, rackStr: string | null): Promise<Product & { rack: string | null }> {
  let resolvedRackId: string | null = null
  if (rackStr && rackStr.trim().length > 0) {
    const trimmed = rackStr.trim().toUpperCase()
    const parts = trimmed.split('-')
    const code = parts[0] || trimmed
    const shelfNumber = parts[1] || 'S1'
    const defaultBranch = await prisma.branch.findFirst({ select: { id: true } })
    const branchId = defaultBranch?.id ?? 'default-branch'
    const rackRec = await prisma.rack.upsert({
      where: {
        branchId_code_shelfNumber: {
          branchId,
          code,
          shelfNumber,
        },
      },
      create: {
        branchId,
        code,
        shelfNumber,
        description: trimmed,
      },
      update: {},
    })
    resolvedRackId = rackRec.id
  }

  const updated = await prisma.product.update({
    where: { id },
    data: { rackId: resolvedRackId },
    include: { rack: true },
  })

  return {
    ...updated,
    rack: updated.rack
      ? updated.rack.shelfNumber
        ? updated.rack.code + '-' + updated.rack.shelfNumber
        : updated.rack.code
      : null,
  } as any
}

export interface SubstituteProduct {
  id: string
  name: string
  genericName: string
  sku: string
  manufacturer: string | null
  rack: string | null
  mrp: string
  unitOfMeasure: string
  totalStock: number
  batchCount: number
  earliestExpiry: string | null
  matchReason?: string | null
  stockOnHand?: number
}

export async function getProductSubstitutes(productId: string): Promise<SubstituteProduct[]> {
  const current = await prisma.product.findUnique({
    where: { id: productId },
    select: {
      genericName: true,
      composition: true,
      categories: { select: { categoryId: true } },
    },
  })

  if (!current) return []

  const generic = current.genericName?.trim()
  const categoryIds = current.categories.map((c) => c.categoryId)

  if (!generic && categoryIds.length === 0) {
    return []
  }

  const whereConditions: Prisma.ProductWhereInput[] = []
  if (generic && generic.length > 0) {
    whereConditions.push({
      genericName: { equals: generic, mode: 'insensitive' },
    })
  }
  if (categoryIds.length > 0) {
    whereConditions.push({
      categories: { some: { categoryId: { in: categoryIds } } },
    })
  }

  const rawCandidates = await prisma.product.findMany({
    where: {
      id: { not: productId },
      isActive: true,
      OR: whereConditions,
    },
    include: {
      batches: {
        where: { status: 'ACTIVE' },
        orderBy: { expiryDate: 'asc' },
      },
      rack: true,
    },
    take: 15,
  })

  return rawCandidates
    .map((p) => {
      let totalStock = 0
      let earliestExpiry: string | null = null

      for (const b of p.batches) {
        const avail = Math.max(0, b.quantity - b.reservedQuantity - b.soldQuantity)
        totalStock += avail
        if (avail > 0 && !earliestExpiry && b.expiryDate) {
          earliestExpiry = new Date(b.expiryDate).toISOString()
        }
      }

      const isGenericMatch = Boolean(generic && p.genericName && p.genericName.toLowerCase() === generic.toLowerCase())
      const matchReason = isGenericMatch
        ? `Salt Equivalent (${p.genericName})`
        : 'Therapeutic Category Substitute'

      return {
        id: p.id,
        name: p.name,
        genericName: p.genericName ?? '',
        sku: p.sku,
        manufacturer: p.manufacturer,
        rack: (p as any).rack
          ? ((p as any).rack.shelfNumber
              ? `${(p as any).rack.code}-${(p as any).rack.shelfNumber}`
              : (p as any).rack.code)
          : null,
        mrp: p.mrp.toString(),
        unitOfMeasure: p.unitOfMeasure,
        totalStock,
        stockOnHand: totalStock,
        batchCount: p.batches.length,
        earliestExpiry,
        matchReason,
      }
    })
    .sort((a, b) => {
      const aSameGeneric = generic && a.genericName.toLowerCase() === generic.toLowerCase() ? 1 : 0
      const bSameGeneric = generic && b.genericName.toLowerCase() === generic.toLowerCase() ? 1 : 0
      if (aSameGeneric !== bSameGeneric) return bSameGeneric - aSameGeneric
      return b.totalStock - a.totalStock
    })
}

export async function executeBulkProductAction(
  action: 'ACTIVATE' | 'DEACTIVATE' | 'SET_RACK',
  productIds: string[],
  metadata?: { rack?: string }
): Promise<{ count: number }> {
  if (productIds.length === 0) return { count: 0 }

  if (action === 'ACTIVATE') {
    const res = await prisma.product.updateMany({
      where: { id: { in: productIds } },
      data: { isActive: true },
    })
    return { count: res.count }
  }

  if (action === 'DEACTIVATE') {
    const res = await prisma.product.updateMany({
      where: { id: { in: productIds } },
      data: { isActive: false },
    })
    return { count: res.count }
  }

  if (action === 'SET_RACK') {
    let resolvedRackId: string | null = null
    const rackStr = metadata?.rack?.trim()
    if (rackStr) {
      const trimmed = rackStr.toUpperCase()
      const parts = trimmed.split('-')
      const code = parts[0] || trimmed
      const shelfNumber = parts[1] || 'S1'
      const defaultBranch = await prisma.branch.findFirst({ select: { id: true } })
      const branchId = defaultBranch?.id ?? 'default-branch'
      const rackRec = await prisma.rack.upsert({
        where: {
          branchId_code_shelfNumber: {
            branchId,
            code,
            shelfNumber,
          },
        },
        create: {
          branchId,
          code,
          shelfNumber,
          description: trimmed,
        },
        update: {},
      })
      resolvedRackId = rackRec.id
    }
    const res = await prisma.product.updateMany({
      where: { id: { in: productIds } },
      data: { rackId: resolvedRackId },
    })
    return { count: res.count }
  }

  return { count: 0 }
}
