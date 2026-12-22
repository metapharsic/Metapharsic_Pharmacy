import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'

import { requirePermission } from '@/lib/auth/auth-helpers'
import { requireOrgId } from '@/lib/auth/require-org-id'
import { PERMISSIONS } from '@/lib/constants/permissions'
import {
  StructureValidationError,
  assignBranchToZone,
  createStructureNode,
  deleteStructureNode,
  getOrganizationStructure,
  updateStructureNode,
  type StructureLevel,
} from '@/lib/organization/territory-structure-service'
import { withService } from '@/lib/services/with-service'

const LEVELS: StructureLevel[] = ['region', 'territory', 'zone']

function fail(err: unknown) {
  const message = err instanceof Error ? err.message : 'Unknown error'
  const status =
    err instanceof StructureValidationError
      ? 400
      : message === 'Unauthorized'
        ? 401
        : message.startsWith('Forbidden')
          ? 403
          : (err as { code?: string })?.code === 'P2002'
            ? 409
            : 500
  const shown = status === 409 ? 'Code already used in this organization' : message
  return NextResponse.json({ success: false, error: { code: 'ERROR', message: shown } }, { status })
}

function parseLevel(value: unknown): StructureLevel {
  if (typeof value === 'string' && (LEVELS as string[]).includes(value)) return value as StructureLevel
  throw new StructureValidationError('Invalid level')
}

// GET /api/organization/structure — regions, territories, zones, branches of my organization
export async function GET() {
  try {
    const user = await requirePermission(PERMISSIONS.ORGANIZATION_READ)
    const data = await getOrganizationStructure(requireOrgId(user))
    return NextResponse.json({ success: true, data })
  } catch (err) {
    return fail(err)
  }
}

// POST /api/organization/structure — { level, code, name, parentId?, countryCode?, managerUserId? }
async function handlePost(req: NextRequest) {
  try {
    const user = await requirePermission(PERMISSIONS.BRANCHES_MANAGE)
    const body = (await req.json()) as Record<string, unknown>
    const node = await createStructureNode(requireOrgId(user), {
      level: parseLevel(body.level),
      code: String(body.code ?? ''),
      name: String(body.name ?? ''),
      parentId: (body.parentId as string) ?? null,
      countryCode: (body.countryCode as string) ?? null,
      managerUserId: (body.managerUserId as string) || null,
    })
    return NextResponse.json({ success: true, data: node }, { status: 201 })
  } catch (err) {
    return fail(err)
  }
}

// PATCH /api/organization/structure
//   { action: 'assignBranch', branchId, zoneId|null }
//   { level, id, name?, managerUserId? }
async function handlePatch(req: NextRequest) {
  try {
    const user = await requirePermission(PERMISSIONS.BRANCHES_MANAGE)
    const orgId = requireOrgId(user)
    const body = (await req.json()) as Record<string, unknown>
    if (body.action === 'assignBranch') {
      await assignBranchToZone(orgId, String(body.branchId ?? ''), (body.zoneId as string) || null)
    } else {
      await updateStructureNode(orgId, parseLevel(body.level), String(body.id ?? ''), {
        name: body.name === undefined ? undefined : String(body.name),
        managerUserId:
          body.managerUserId === undefined ? undefined : ((body.managerUserId as string) || null),
      })
    }
    return NextResponse.json({ success: true })
  } catch (err) {
    return fail(err)
  }
}

// DELETE /api/organization/structure?level=zone&id=...
async function handleDelete(req: NextRequest) {
  try {
    const user = await requirePermission(PERMISSIONS.BRANCHES_MANAGE)
    const { searchParams } = new URL(req.url)
    await deleteStructureNode(requireOrgId(user), parseLevel(searchParams.get('level')), searchParams.get('id') ?? '')
    return NextResponse.json({ success: true })
  } catch (err) {
    return fail(err)
  }
}

export const POST = withService('territories', handlePost)
export const PATCH = withService('territories', handlePatch)
export const DELETE = withService('territories', handleDelete)
