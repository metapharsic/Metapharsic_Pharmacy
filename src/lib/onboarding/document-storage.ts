/**
 * Phase 3 — onboarding document files on disk (server only).
 *
 * Files live OUTSIDE public/ so they are never served directly; the platform API streams them
 * to signed-in platform admins only. Root: ONBOARDING_STORAGE_DIR or <app>/storage/onboarding.
 */
import { createHash, randomBytes } from 'crypto'
import { promises as fs } from 'fs'
import path from 'path'

export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024

const ALLOWED: Record<string, { ext: string; magic: (b: Buffer) => boolean }> = {
  'application/pdf': { ext: '.pdf', magic: (b) => b.subarray(0, 5).toString('latin1') === '%PDF-' },
  'image/png': { ext: '.png', magic: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  'image/jpeg': { ext: '.jpg', magic: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  'image/webp': {
    ext: '.webp',
    magic: (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP',
  },
}

export function storageRoot(): string {
  return path.resolve(process.env.ONBOARDING_STORAGE_DIR || path.join(process.cwd(), 'storage', 'onboarding'))
}

function safeName(name: string): string {
  const base = path.basename(name || 'document').replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^\.+/, '')
  return (base || 'document').slice(0, 80)
}

export interface StoredDocument {
  storagePath: string
  fileName: string
  mimeType: string
  sizeBytes: number
  sha256: string
}

/** Validates type (by content, not just the browser's claim) and size, then writes the file. */
export async function saveDocumentFile(caseId: string, fileName: string, mimeType: string, bytes: Buffer): Promise<StoredDocument> {
  if (!/^[A-Za-z0-9_-]+$/.test(caseId)) throw new Error('Invalid case id')
  if (bytes.length === 0) throw new Error('File is empty')
  if (bytes.length > MAX_DOCUMENT_BYTES) throw new Error('File is larger than 10 MB')
  const type = ALLOWED[mimeType]
  if (!type) throw new Error('Only PDF, PNG, JPEG or WEBP files are allowed')
  if (!type.magic(bytes)) throw new Error('File content does not match its type')

  const cleanName = safeName(fileName)
  const stem = cleanName.replace(/\.[A-Za-z0-9]+$/, '')
  const rel = path.posix.join(caseId, `${Date.now()}-${randomBytes(4).toString('hex')}-${stem}${type.ext}`)
  const abs = resolveInside(rel)
  await fs.mkdir(path.dirname(abs), { recursive: true })
  await fs.writeFile(abs, bytes, { flag: 'wx' })
  return {
    storagePath: rel,
    fileName: cleanName,
    mimeType,
    sizeBytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  }
}

function resolveInside(rel: string): string {
  const root = storageRoot()
  const abs = path.resolve(root, rel)
  if (abs !== root && !abs.startsWith(root + path.sep)) throw new Error('Invalid document path')
  return abs
}

export async function readDocumentFile(storagePath: string): Promise<Buffer> {
  return fs.readFile(resolveInside(storagePath))
}
