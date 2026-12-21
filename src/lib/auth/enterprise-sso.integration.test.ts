/**
 * @jest-environment node
 */
/**
 * Phase 7 — enterprise SSO (OIDC). A fake identity provider (discovery, JWKS,
 * token endpoint) signs real RS256/ES256 ID tokens; the service must accept only
 * the right issuer, audience, nonce, signature and e-mail domain, and the login
 * ticket must work once. Real PostgreSQL; runs only when TEST_DATABASE_URL is set.
 */
import { createSign, generateKeyPairSync, sign as signRaw, type KeyObject } from 'crypto'

import {
  consumeSsoTicket,
  emailFromClaims,
  finishSso,
  normaliseDomains,
  passwordLoginBlocked,
  readState,
  saveSsoConfig,
  signState,
  startSso,
  verifyIdToken,
} from '@/lib/auth/enterprise-sso-service'
import prisma from '@/lib/db/prisma'

const RUN = Boolean(process.env.TEST_DATABASE_URL)
const d = RUN ? describe : describe.skip

const ISSUER = 'https://idp.p7t.example'
const CLIENT = 'p7t-client'
const ORG = 'p7t-org'
const USER = 'p7t-user'
const REDIRECT = 'http://localhost:3999/api/auth/enterprise/callback'

process.env.NEXTAUTH_SECRET ||= 'p7t-secret'

const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 })
const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' })
const rogue = generateKeyPairSync('rsa', { modulusLength: 2048 })

function jwt(claims: Record<string, unknown>, opts: { alg?: 'RS256' | 'ES256'; key?: KeyObject; kid?: string } = {}) {
  const alg = opts.alg ?? 'RS256'
  const h = Buffer.from(JSON.stringify({ alg, kid: opts.kid ?? (alg === 'RS256' ? 'rsa1' : 'ec1'), typ: 'JWT' })).toString('base64url')
  const p = Buffer.from(JSON.stringify(claims)).toString('base64url')
  const data = `${h}.${p}`
  const sig =
    alg === 'RS256'
      ? createSign('sha256').update(data).sign(opts.key ?? rsa.privateKey)
      : signRaw('sha256', Buffer.from(data), { key: opts.key ?? ec.privateKey, dsaEncoding: 'ieee-p1363' })
  return `${data}.${sig.toString('base64url')}`
}

let nextIdToken = ''
const realFetch = global.fetch
beforeAll(() => {
  global.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
    if (url === `${ISSUER}/.well-known/openid-configuration`) {
      return json({ issuer: ISSUER, authorization_endpoint: `${ISSUER}/authorize`, token_endpoint: `${ISSUER}/token`, jwks_uri: `${ISSUER}/jwks` })
    }
    if (url === `${ISSUER}/jwks`) {
      return json({
        keys: [
          { ...(rsa.publicKey.export({ format: 'jwk' }) as object), kid: 'rsa1', use: 'sig' },
          { ...(ec.publicKey.export({ format: 'jwk' }) as object), kid: 'ec1', use: 'sig' },
        ],
      })
    }
    if (url === `${ISSUER}/token`) {
      const body = new URLSearchParams(String(init?.body))
      if (body.get('client_secret') !== 'p7t-secret-value' || !body.get('code_verifier')) return json({ error: 'invalid_client' }, 401)
      return json({ id_token: nextIdToken, access_token: 'x' })
    }
    return realFetch(input, init)
  }) as typeof fetch
})
afterAll(() => {
  global.fetch = realFetch
})

const now = () => Math.floor(Date.now() / 1000)
const base = (nonce: string, extra: Record<string, unknown> = {}) => ({
  iss: ISSUER,
  aud: CLIENT,
  sub: 'idp-user-1',
  exp: now() + 300,
  iat: now(),
  nonce,
  email: 'Asha@P7T-Pharma.example',
  email_verified: true,
  ...extra,
})

describe('Phase 7 SSO — pure rules', () => {
  it('ID token checks: signature, issuer, audience, nonce, expiry, algorithm', async () => {
    const o = { jwksUri: `${ISSUER}/jwks`, issuer: ISSUER, clientId: CLIENT, nonce: 'n1' }
    await expect(verifyIdToken(jwt(base('n1')), o)).resolves.toMatchObject({ sub: 'idp-user-1' })
    await expect(verifyIdToken(jwt(base('n1'), { alg: 'ES256' }), o)).resolves.toMatchObject({ sub: 'idp-user-1' })
    await expect(verifyIdToken(jwt(base('n1'), { key: rogue.privateKey }), o)).rejects.toThrow('signature')
    await expect(verifyIdToken(jwt(base('n2')), o)).rejects.toThrow('nonce')
    await expect(verifyIdToken(jwt(base('n1', { aud: 'someone-else' })), o)).rejects.toThrow('audience')
    await expect(verifyIdToken(jwt(base('n1', { iss: 'https://evil.example' })), o)).rejects.toThrow('issuer')
    await expect(verifyIdToken(jwt(base('n1', { exp: now() - 600 })), o)).rejects.toThrow('expired')
    const none = `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from(JSON.stringify(base('n1'))).toString('base64url')}.`
    await expect(verifyIdToken(none, o)).rejects.toThrow('Unsupported')
  })
  it('e-mail and domain rules', () => {
    expect(emailFromClaims({ ...base('x'), email: undefined, upn: 'Bob@Corp.example' } as never)).toBe('bob@corp.example')
    expect(emailFromClaims({ ...base('x'), email_verified: false } as never)).toBeNull()
    expect(normaliseDomains(['@Corp.example', 'corp.example', ' x.om '])).toEqual(['corp.example', 'x.om'])
    expect(() => normaliseDomains(['not a domain'])).toThrow('Invalid domain')
  })
  it('state cookie is signed and expires', () => {
    const s = signState({ organizationId: 'o', state: 's', nonce: 'n', verifier: 'v', exp: Date.now() + 1000 })
    expect(readState(s)).toMatchObject({ state: 's' })
    expect(readState(`${s.split('.')[0]}.AAAA`)).toBeNull()
    expect(readState(signState({ organizationId: 'o', state: 's', nonce: 'n', verifier: 'v', exp: Date.now() - 1 }))).toBeNull()
  })
})

async function cleanup() {
  await prisma.ssoLoginTicket.deleteMany({ where: { organizationId: ORG } })
  await prisma.tenantSsoConfig.deleteMany({ where: { organizationId: ORG } })
  await prisma.user.deleteMany({ where: { id: USER } })
  await prisma.organization.deleteMany({ where: { id: ORG } })
}

d('Phase 7 SSO — full round trip (real PostgreSQL)', () => {
  beforeAll(async () => {
    await cleanup()
    await prisma.organization.create({ data: { id: ORG, code: 'P7TCO', name: 'P7 Pharma' } })
    await prisma.user.create({ data: { id: USER, email: 'asha@p7t-pharma.example', name: 'Asha', organizationId: ORG, isActive: true } })
  })
  afterAll(async () => {
    await cleanup()
    await prisma.$disconnect()
  })

  async function roundTrip(claims: (nonce: string) => Record<string, unknown>) {
    const { url, cookie } = await startSso('p7tco', REDIRECT)
    const u = new URL(url)
    expect(u.origin + u.pathname).toBe(`${ISSUER}/authorize`)
    expect(u.searchParams.get('code_challenge_method')).toBe('S256')
    nextIdToken = jwt(claims(u.searchParams.get('nonce')!))
    return finishSso({ code: 'auth-code', state: u.searchParams.get('state') }, cookie, REDIRECT)
  }

  it('needs a saved config; secret is sealed and never returned', async () => {
    await expect(startSso('P7TCO', REDIRECT)).rejects.toThrow('not set up')
    const saved = await saveSsoConfig(ORG, {
      issuer: `${ISSUER}/`,
      clientId: CLIENT,
      clientSecret: 'p7t-secret-value',
      allowedDomains: ['p7t-pharma.example'],
      enforceSso: false,
      isActive: true,
    })
    expect(saved).toMatchObject({ issuer: ISSUER, hasSecret: true })
    expect(JSON.stringify(saved)).not.toContain('p7t-secret-value')
    const raw = await prisma.tenantSsoConfig.findUnique({ where: { organizationId: ORG } })
    expect(raw?.clientSecretSealed).not.toContain('p7t-secret-value')
  })

  it('valid sign-in gives a one-time ticket for the right user', async () => {
    const out = await roundTrip((n) => base(n))
    expect(out.userId).toBe(USER)
    expect(await consumeSsoTicket(out.ticket)).toBe(USER)
    expect(await consumeSsoTicket(out.ticket)).toBeNull()
  })

  it('refuses tampered state, other domains and unknown users', async () => {
    const { url, cookie } = await startSso('P7TCO', REDIRECT)
    nextIdToken = jwt(base(new URL(url).searchParams.get('nonce')!))
    await expect(finishSso({ code: 'c', state: 'forged' }, cookie, REDIRECT)).rejects.toThrow('state mismatch')
    await expect(finishSso({ code: 'c', state: new URL(url).searchParams.get('state') }, null, REDIRECT)).rejects.toThrow('expired')
    await expect(roundTrip((n) => base(n, { email: 'eve@gmail.example' }))).rejects.toThrow('not allowed')
    await expect(roundTrip((n) => base(n, { email: 'ghost@p7t-pharma.example' }))).rejects.toThrow('No account')
    await expect(finishSso({ code: null, state: null, error: 'access_denied' }, cookie, REDIRECT)).rejects.toThrow('access_denied')
  })

  it('force SSO turns off password login for tenant staff only', async () => {
    expect(await passwordLoginBlocked({ organizationId: ORG })).toBe(false)
    await saveSsoConfig(ORG, { issuer: ISSUER, clientId: CLIENT, allowedDomains: ['p7t-pharma.example'], enforceSso: true, isActive: true })
    expect(await passwordLoginBlocked({ organizationId: ORG })).toBe(true)
    expect(await passwordLoginBlocked({ organizationId: ORG, isSuperAdmin: true })).toBe(false)
    expect(await passwordLoginBlocked({ organizationId: null })).toBe(false)
  })
})
