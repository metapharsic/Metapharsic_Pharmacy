import crypto from 'crypto'

export const SUPPORT_MODE_COOKIE = 'mpharm_support_ctx'
export const SUPPORT_MODE_TTL_MS = 30 * 60 * 1000 // 30 minutes

export interface SupportSessionContext {
  active: true
  originalSuperAdminId: string
  organizationId: string
  organizationName: string
  branchId: string | null
  territoryCode: string
  mode?: 'READ_ONLY' | 'TROUBLESHOOT'
  reason: string
  startedAt: number
  expiresAt: number
}

function getSecret(): string {
  return process.env.NEXTAUTH_SECRET || process.env.AUTH_SECRET || 'metapharsic-support-fallback-secret'
}

export function signSupportContext(payload: SupportSessionContext): string {
  const data = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
  const sig = crypto.createHmac('sha256', getSecret()).update(data).digest('base64url')
  return `${data}.${sig}`
}

export function verifySupportContext(
  token: string | undefined | null,
  expectedSuperAdminId: string
): SupportSessionContext | null {
  if (!token || !expectedSuperAdminId) return null
  const parts = token.split('.')
  if (parts.length !== 2) return null

  const [data, sig] = parts
  if (!data || !sig) return null

  const expectedSig = crypto.createHmac('sha256', getSecret()).update(data).digest('base64url')
  const sigBuf = Buffer.from(sig, 'utf8')
  const expectedBuf = Buffer.from(expectedSig, 'utf8')
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null
  }

  try {
    const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')) as SupportSessionContext
    if (
      !parsed?.active ||
      parsed.originalSuperAdminId !== expectedSuperAdminId ||
      !parsed.organizationId ||
      typeof parsed.expiresAt !== 'number' ||
      parsed.expiresAt <= Date.now()
    ) {
      return null
    }
    return parsed
  } catch {
    return null
  }
}
