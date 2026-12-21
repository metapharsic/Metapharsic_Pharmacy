import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'

import prisma from '@/lib/db/prisma'
import { readDocumentFile } from '@/lib/onboarding/document-storage'
import { onboardingFail, requireOnboardingAdmin } from '@/lib/onboarding/http'
import { OnboardingError, reviewDocument } from '@/lib/onboarding/onboarding-service'

export const dynamic = 'force-dynamic'

type Ctx = { params: { id: string; docId: string } }

// GET /api/platform/onboarding/:id/documents/:docId — view the file (platform admins only)
export async function GET(_req: NextRequest, { params }: Ctx) {
  try {
    await requireOnboardingAdmin()
    const doc = await prisma.onboardingDocument.findFirst({ where: { id: params.docId, caseId: params.id } })
    if (!doc) throw new OnboardingError('Document not found', 'NOT_FOUND')
    const bytes = await readDocumentFile(doc.storagePath)
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        'Content-Type': doc.mimeType,
        'Content-Disposition': `inline; filename="${doc.fileName.replace(/"/g, '')}"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  } catch (err) {
    return onboardingFail(err)
  }
}

// PATCH /api/platform/onboarding/:id/documents/:docId — { status: ACCEPTED | REJECTED, note?, expiresAt?, documentNo? }
export async function PATCH(req: NextRequest, { params }: Ctx) {
  try {
    const admin = await requireOnboardingAdmin()
    const b = (await req.json()) as { status?: string; note?: string; expiresAt?: string; documentNo?: string }
    const doc = await reviewDocument(
      params.id,
      params.docId,
      {
        status: String(b.status || '').toUpperCase() as 'ACCEPTED' | 'REJECTED',
        note: b.note,
        expiresAt: b.expiresAt,
        documentNo: b.documentNo,
      },
      admin.id
    )
    return NextResponse.json({ success: true, data: doc })
  } catch (err) {
    return onboardingFail(err)
  }
}
