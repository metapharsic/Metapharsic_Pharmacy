import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'

import { MAX_DOCUMENT_BYTES } from '@/lib/onboarding/document-storage'
import { onboardingFail, requireOnboardingAdmin } from '@/lib/onboarding/http'
import { addDocument, OnboardingError } from '@/lib/onboarding/onboarding-service'

export const dynamic = 'force-dynamic'

// POST /api/platform/onboarding/:id/documents — multipart: file, docType, documentNo?, expiresAt? (YYYY-MM-DD)
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const admin = await requireOnboardingAdmin()
    const len = Number(req.headers.get('content-length') || 0)
    if (len > MAX_DOCUMENT_BYTES + 64 * 1024) throw new OnboardingError('File is larger than 10 MB', 'VALIDATION')
    const form = await req.formData()
    const file = form.get('file')
    if (!file || typeof file === 'string') throw new OnboardingError('Attach a file', 'VALIDATION')
    const doc = await addDocument(
      params.id,
      {
        docType: String(form.get('docType') || ''),
        fileName: file.name,
        mimeType: file.type,
        bytes: Buffer.from(await file.arrayBuffer()),
        documentNo: (form.get('documentNo') as string | null) || null,
        expiresAt: (form.get('expiresAt') as string | null) || null,
      },
      admin.id
    )
    return NextResponse.json({ success: true, data: doc }, { status: 201 })
  } catch (err) {
    return onboardingFail(err)
  }
}
