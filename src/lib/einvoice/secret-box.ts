/**
 * Phase 4 — encryption for e-invoicing secrets at rest (private keys, CSID secrets, IRP passwords).
 * AES-256-GCM. Key: EINVOICE_SECRET_KEY (32 bytes as 64 hex chars or base64). Without it, the key is
 * derived from NEXTAUTH_SECRET so development works; production must set EINVOICE_SECRET_KEY and keep it
 * backed up — losing it means re-onboarding every e-invoicing unit.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto'

function key(): Buffer {
  const raw = process.env.EINVOICE_SECRET_KEY
  if (raw) {
    const buf = /^[0-9a-fA-F]{64}$/.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64')
    if (buf.length !== 32) throw new Error('EINVOICE_SECRET_KEY must be 32 bytes (64 hex chars or base64)')
    return buf
  }
  const fallback = process.env.NEXTAUTH_SECRET
  if (!fallback) throw new Error('Set EINVOICE_SECRET_KEY to store e-invoicing secrets')
  return createHash('sha256').update(`einvoice:${fallback}`).digest()
}

export function usingFallbackKey(): boolean {
  return !process.env.EINVOICE_SECRET_KEY
}

export function sealSecret(plain: string): string {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', key(), iv)
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()])
  return `v1:${iv.toString('base64')}:${c.getAuthTag().toString('base64')}:${enc.toString('base64')}`
}

export function openSecret(sealed: string): string {
  const [v, iv, tag, data] = sealed.split(':')
  if (v !== 'v1' || !iv || !tag || !data) throw new Error('Unknown secret format')
  const d = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64'))
  d.setAuthTag(Buffer.from(tag, 'base64'))
  return Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]).toString('utf8')
}
