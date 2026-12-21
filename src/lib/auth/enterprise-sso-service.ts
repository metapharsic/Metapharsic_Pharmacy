/**
 * Phase 7 — enterprise single sign-on per tenant (OpenID Connect).
 *
 * Works with Microsoft Entra ID (Azure AD), Google Workspace, Okta, Keycloak and
 * any OIDC provider. Flow:
 *   /login/sso (company code) → GET /api/auth/enterprise/start?org=<code>
 *   → provider sign-in → GET /api/auth/enterprise/callback
 *   → one-time ticket → /login/sso?ticket=… → NextAuth "enterprise-sso" provider.
 * The user must already exist in that tenant (same e-mail); SSO never creates users.
 * The ID token is checked here with Node crypto (RS256/ES256 against the
 * provider's JWKS): issuer, audience, expiry, nonce. PKCE (S256) is used.
 */
import { createHash, createHmac, createPublicKey, randomBytes, timingSafeEqual, verify as verifySig, type JsonWebKey } from 'crypto'

import prisma from '@/lib/db/prisma'
import { openSecret, sealSecret } from '@/lib/einvoice/secret-box'

export const SSO_STATE_COOKIE = 'mp_sso_state'
const STATE_TTL_MS = 10 * 60 * 1000
const TICKET_TTL_MS = 60 * 1000
const CLOCK_SKEW_S = 120

const b64url = (b: Buffer) => b.toString('base64url')
const sha256hex = (v: string) => createHash('sha256').update(v).digest('hex')

function stateSecret(): string {
  const s = process.env.NEXTAUTH_SECRET
  if (!s) throw new Error('NEXTAUTH_SECRET is not set')
  return s
}

// ─── Config (tenant owner or platform admin) ────────────────────────────────

export interface SsoConfigInput {
  issuer: string
  clientId: string
  clientSecret?: string // omitted = keep current
  allowedDomains: string[]
  enforceSso: boolean
  isActive: boolean
}

export function normaliseIssuer(raw: string): string {
  let u: URL
  try {
    u = new URL(raw.trim())
  } catch {
    throw new Error('Invalid issuer URL')
  }
  const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1'
  if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) throw new Error('Invalid issuer URL: must be https')
  return u.toString().replace(/\/$/, '')
}

export function normaliseDomains(list: string[]): string[] {
  const out = [...new Set(list.map((d) => d.trim().toLowerCase().replace(/^@/, '')).filter(Boolean))]
  for (const d of out) if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(d)) throw new Error(`Invalid domain: ${d}`)
  return out
}

export async function getSsoConfig(organizationId: string) {
  const c = await prisma.tenantSsoConfig.findUnique({ where: { organizationId } })
  if (!c) return null
  const { clientSecretSealed, ...rest } = c
  return { ...rest, hasSecret: Boolean(clientSecretSealed) }
}

export async function saveSsoConfig(organizationId: string, input: SsoConfigInput) {
  const issuer = normaliseIssuer(input.issuer)
  const clientId = input.clientId.trim()
  if (!clientId) throw new Error('Invalid client ID')
  const allowedDomains = normaliseDomains(input.allowedDomains)
  if (allowedDomains.length === 0) throw new Error('Invalid: add at least one e-mail domain')
  const existing = await prisma.tenantSsoConfig.findUnique({ where: { organizationId } })
  const secret = input.clientSecret?.trim()
  if (!existing && !secret) throw new Error('Invalid: client secret is required')
  const data = {
    issuer,
    clientId,
    allowedDomains,
    enforceSso: input.enforceSso,
    isActive: input.isActive,
    ...(secret ? { clientSecretSealed: sealSecret(secret) } : {}),
  }
  const row = existing
    ? await prisma.tenantSsoConfig.update({ where: { organizationId }, data })
    : await prisma.tenantSsoConfig.create({ data: { organizationId, ...data, clientSecretSealed: sealSecret(secret!) } })
  return getSsoConfig(row.organizationId)
}

/** True when this tenant forces SSO: password and e-mail code login are refused (platform admins exempt). */
export async function passwordLoginBlocked(user: { organizationId?: string | null; isSuperAdmin?: boolean | null }): Promise<boolean> {
  if (user.isSuperAdmin || !user.organizationId) return false
  const c = await prisma.tenantSsoConfig.findUnique({
    where: { organizationId: user.organizationId },
    select: { enforceSso: true, isActive: true },
  })
  return Boolean(c?.isActive && c.enforceSso)
}

// ─── Discovery + JWKS ───────────────────────────────────────────────────────

interface Discovery {
  issuer: string
  authorization_endpoint: string
  token_endpoint: string
  jwks_uri: string
}
const discoveryCache = new Map<string, { at: number; doc: Discovery }>()
const jwksCache = new Map<string, { at: number; keys: (JsonWebKey & { kid?: string; alg?: string })[] }>()
const CACHE_MS = 10 * 60 * 1000

export async function discover(issuer: string): Promise<Discovery> {
  const hit = discoveryCache.get(issuer)
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.doc
  const res = await fetch(`${issuer}/.well-known/openid-configuration`, { cache: 'no-store' })
  if (!res.ok) throw new Error(`SSO discovery failed (${res.status})`)
  const doc = (await res.json()) as Discovery
  if (!doc.authorization_endpoint || !doc.token_endpoint || !doc.jwks_uri) throw new Error('SSO discovery document is incomplete')
  if (normaliseIssuer(doc.issuer) !== issuer) throw new Error('SSO issuer mismatch in discovery document')
  discoveryCache.set(issuer, { at: Date.now(), doc })
  return doc
}

async function jwks(uri: string, forceRefresh = false) {
  const hit = jwksCache.get(uri)
  if (!forceRefresh && hit && Date.now() - hit.at < CACHE_MS) return hit.keys
  const res = await fetch(uri, { cache: 'no-store' })
  if (!res.ok) throw new Error(`SSO key fetch failed (${res.status})`)
  const keys = ((await res.json()) as { keys?: (JsonWebKey & { kid?: string })[] }).keys ?? []
  jwksCache.set(uri, { at: Date.now(), keys })
  return keys
}

const ALG: Record<string, { hash: string; kty: string; dsa?: boolean }> = {
  RS256: { hash: 'sha256', kty: 'RSA' },
  RS384: { hash: 'sha384', kty: 'RSA' },
  RS512: { hash: 'sha512', kty: 'RSA' },
  ES256: { hash: 'sha256', kty: 'EC', dsa: true },
  ES384: { hash: 'sha384', kty: 'EC', dsa: true },
}

export interface IdTokenClaims {
  iss: string
  aud: string | string[]
  sub: string
  exp: number
  iat?: number
  nonce?: string
  email?: string
  email_verified?: boolean | string
  preferred_username?: string
  upn?: string
  name?: string
}

/** Verify a compact JWS ID token against the provider JWKS. Throws on any failure. */
export async function verifyIdToken(
  idToken: string,
  opts: { jwksUri: string; issuer: string; clientId: string; nonce: string; now?: number }
): Promise<IdTokenClaims> {
  const parts = idToken.split('.')
  if (parts.length !== 3) throw new Error('Malformed ID token')
  const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')) as { alg?: string; kid?: string }
  const alg = ALG[header.alg ?? '']
  if (!alg) throw new Error(`Unsupported ID token algorithm: ${header.alg}`)
  const pick = (keys: (JsonWebKey & { kid?: string })[]) =>
    keys.find((k) => k.kty === alg.kty && (!header.kid || k.kid === header.kid))
  let jwk = pick(await jwks(opts.jwksUri))
  if (!jwk) jwk = pick(await jwks(opts.jwksUri, true)) // provider rotated keys
  if (!jwk) throw new Error('No matching signing key')
  const key = createPublicKey({ key: jwk, format: 'jwk' })
  const ok = verifySig(
    alg.hash,
    Buffer.from(`${parts[0]}.${parts[1]}`),
    alg.dsa ? { key, dsaEncoding: 'ieee-p1363' } : key,
    Buffer.from(parts[2], 'base64url')
  )
  if (!ok) throw new Error('ID token signature is invalid')
  const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as IdTokenClaims
  const now = Math.floor((opts.now ?? Date.now()) / 1000)
  if (normaliseIssuer(claims.iss) !== opts.issuer) throw new Error('ID token issuer mismatch')
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud]
  if (!aud.includes(opts.clientId)) throw new Error('ID token audience mismatch')
  if (typeof claims.exp !== 'number' || claims.exp + CLOCK_SKEW_S < now) throw new Error('ID token expired')
  if (claims.iat && claims.iat - CLOCK_SKEW_S > now) throw new Error('ID token issued in the future')
  if (!claims.nonce || claims.nonce !== opts.nonce) throw new Error('ID token nonce mismatch')
  return claims
}

// ─── Signed state cookie ────────────────────────────────────────────────────

interface SsoState {
  organizationId: string
  state: string
  nonce: string
  verifier: string
  exp: number
}

export function signState(s: SsoState): string {
  const body = b64url(Buffer.from(JSON.stringify(s)))
  const mac = b64url(createHmac('sha256', stateSecret()).update(body).digest())
  return `${body}.${mac}`
}

export function readState(raw: string | undefined | null): SsoState | null {
  if (!raw) return null
  const [body, mac] = raw.split('.')
  if (!body || !mac) return null
  const expected = createHmac('sha256', stateSecret()).update(body).digest()
  const given = Buffer.from(mac, 'base64url')
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
  const s = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as SsoState
  return s.exp > Date.now() ? s : null
}

// ─── Start + callback ───────────────────────────────────────────────────────

async function activeConfigForOrgRef(orgRef: string) {
  const ref = orgRef.trim()
  const org = await prisma.organization.findFirst({
    where: { OR: [{ id: ref }, { code: { equals: ref, mode: 'insensitive' } }, { slug: { equals: ref, mode: 'insensitive' } }] },
    select: { id: true, status: true },
  })
  if (!org) throw new Error('Company code not found')
  if (org.status === 'SUSPENDED' || org.status === 'CLOSED') throw new Error('This company account is suspended')
  const cfg = await prisma.tenantSsoConfig.findUnique({ where: { organizationId: org.id } })
  if (!cfg || !cfg.isActive) throw new Error('Single sign-on is not set up for this company')
  return cfg
}

export async function startSso(orgRef: string, redirectUri: string) {
  const cfg = await activeConfigForOrgRef(orgRef)
  const d = await discover(cfg.issuer)
  const state = b64url(randomBytes(24))
  const nonce = b64url(randomBytes(24))
  const verifier = b64url(randomBytes(32))
  const challenge = b64url(createHash('sha256').update(verifier).digest())
  const url = new URL(d.authorization_endpoint)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('client_id', cfg.clientId)
  url.searchParams.set('redirect_uri', redirectUri)
  url.searchParams.set('scope', 'openid email profile')
  url.searchParams.set('state', state)
  url.searchParams.set('nonce', nonce)
  url.searchParams.set('code_challenge', challenge)
  url.searchParams.set('code_challenge_method', 'S256')
  return {
    url: url.toString(),
    cookie: signState({ organizationId: cfg.organizationId, state, nonce, verifier, exp: Date.now() + STATE_TTL_MS }),
  }
}

export function emailFromClaims(c: IdTokenClaims): string | null {
  if (c.email_verified === false || c.email_verified === 'false') return null
  const e = (c.email || c.upn || c.preferred_username || '').trim().toLowerCase()
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) ? e : null
}

/** Finish the provider round trip. Returns a one-time ticket for the NextAuth provider. */
export async function finishSso(params: { code: string | null; state: string | null; error?: string | null }, cookie: string | null | undefined, redirectUri: string) {
  if (params.error) throw new Error(`Identity provider refused sign-in: ${params.error}`)
  const st = readState(cookie)
  if (!st) throw new Error('Sign-in session expired. Start again.')
  if (!params.state || params.state !== st.state || !params.code) throw new Error('Sign-in state mismatch. Start again.')
  const cfg = await prisma.tenantSsoConfig.findUnique({ where: { organizationId: st.organizationId } })
  if (!cfg || !cfg.isActive) throw new Error('Single sign-on is not set up for this company')
  const d = await discover(cfg.issuer)
  const tokenRes = await fetch(d.token_endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: params.code,
      redirect_uri: redirectUri,
      client_id: cfg.clientId,
      client_secret: openSecret(cfg.clientSecretSealed),
      code_verifier: st.verifier,
    }).toString(),
  })
  const tokens = (await tokenRes.json().catch(() => ({}))) as { id_token?: string; error?: string }
  if (!tokenRes.ok || !tokens.id_token) throw new Error(`Token exchange failed${tokens.error ? `: ${tokens.error}` : ''}`)
  const claims = await verifyIdToken(tokens.id_token, { jwksUri: d.jwks_uri, issuer: cfg.issuer, clientId: cfg.clientId, nonce: st.nonce })
  const email = emailFromClaims(claims)
  if (!email) throw new Error('Identity provider did not send a verified e-mail')
  const domain = email.split('@')[1]
  if (!cfg.allowedDomains.includes(domain)) throw new Error(`E-mail domain ${domain} is not allowed for this company`)
  const user = await prisma.user.findFirst({
    where: { email: { equals: email, mode: 'insensitive' }, organizationId: cfg.organizationId },
    select: { id: true, isActive: true, lockedUntil: true },
  })
  if (!user) throw new Error('No account with this e-mail in this company. Ask your owner to add you.')
  if (!user.isActive) throw new Error('Your account has been deactivated')
  const ticket = b64url(randomBytes(32))
  await prisma.ssoLoginTicket.create({
    data: { userId: user.id, organizationId: cfg.organizationId, ticketHash: sha256hex(ticket), expiresAt: new Date(Date.now() + TICKET_TTL_MS) },
  })
  await prisma.tenantSsoConfig.update({ where: { id: cfg.id }, data: { lastLoginAt: new Date() } })
  return { ticket, userId: user.id, organizationId: cfg.organizationId, subject: claims.sub }
}

/** Single use. Returns the user id, or null. */
export async function consumeSsoTicket(ticket: string | undefined | null): Promise<string | null> {
  if (!ticket || ticket.length > 100) return null
  const hash = sha256hex(ticket)
  const now = new Date()
  const claimed = await prisma.ssoLoginTicket.updateMany({
    where: { ticketHash: hash, usedAt: null, expiresAt: { gt: now } },
    data: { usedAt: now },
  })
  if (claimed.count !== 1) return null
  const row = await prisma.ssoLoginTicket.findUnique({ where: { ticketHash: hash } })
  return row?.userId ?? null
}
