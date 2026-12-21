/**
 * Password login must enforce the authenticator code on the server, because
 * /api/auth/callback/credentials can be called without the login page.
 */
import bcrypt from 'bcryptjs'

import { generateTotp, generateTotpSecret } from '../totp-service'

const mockFindFirst = jest.fn()
const mockUpdate = jest.fn()

jest.mock('@/lib/db/prisma', () => ({
  __esModule: true,
  default: {
    user: {
      findFirst: (...a: unknown[]) => mockFindFirst(...a),
      update: (...a: unknown[]) => mockUpdate(...a),
    },
    systemSetting: { findUnique: jest.fn().mockResolvedValue(null) },
    legalEntity: { findMany: jest.fn().mockResolvedValue([]) },
    auditLog: { create: jest.fn().mockResolvedValue({}) },
  },
}))
jest.mock('@auth/prisma-adapter', () => ({ PrismaAdapter: jest.fn() }))
jest.mock('@/lib/platform/iam-service', () => ({
  getPlatformIAMPolicy: jest.fn().mockResolvedValue({
    allowDispensaryAfterHours: true,
    maxFailedAttempts: 5,
    lockoutDurationMinutes: 15,
  }),
}))
jest.mock('@/lib/auth/enterprise-sso-service', () => ({
  consumeSsoTicket: jest.fn(),
  passwordLoginBlocked: jest.fn().mockResolvedValue(false),
}))

import { buildAuthOptions } from '../auth-config'

const PASSWORD = 'unit-test-password'
const SECRET = generateTotpSecret()
const hash = bcrypt.hashSync(PASSWORD, 4)

type Authorize = (c: Record<string, string>) => Promise<{ id: string } | null>
const provider = buildAuthOptions().providers[0] as unknown as { options: { authorize: Authorize } }

const login = (extra: Record<string, string> = {}, user: Record<string, unknown> = {}) => {
  mockFindFirst.mockResolvedValue({
    id: 'u1',
    email: 'user@example.test',
    password: hash,
    isActive: true,
    isSuperAdmin: false,
    failedLoginCount: 0,
    lockedUntil: null,
    mfaEnabled: true,
    totpSecret: SECRET,
    organization: null,
    branch: null,
    userRoles: [],
    ...user,
  })
  return provider.options.authorize({ email: 'user@example.test', password: PASSWORD, ...extra })
}

describe('password login with two-factor authentication', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockUpdate.mockResolvedValue({})
  })

  it.each([{}, { mfaCode: '' }, { mfaCode: 'undefined' }])('rejects a missing code (%j)', async (extra) => {
    await expect(login(extra as Record<string, string>)).rejects.toThrow('code required')
    expect(mockUpdate).not.toHaveBeenCalled()
  })

  it('rejects a wrong code', async () => {
    const valid = [-1, 0, 1, 2].map((s) => generateTotp(SECRET, 30, Date.now() + s * 30_000))
    const wrong = ['000000', '111111', '222222', '333333', '444444'].find((c) => !valid.includes(c))!
    await expect(login({ mfaCode: wrong })).rejects.toThrow('Invalid 6-digit')
    expect(mockUpdate).not.toHaveBeenCalled()
  })

  it('rejects any code when the user has no authenticator secret', async () => {
    await expect(login({ mfaCode: '123456' }, { totpSecret: null })).rejects.toThrow('Invalid 6-digit')
  })

  it('enforces the code for super admins too', async () => {
    await expect(login({}, { isSuperAdmin: true })).rejects.toThrow('code required')
  })

  it('accepts the right code', async () => {
    await expect(login({ mfaCode: generateTotp(SECRET) })).resolves.toMatchObject({ id: 'u1' })
  })

  it('does not ask users without two-factor authentication', async () => {
    await expect(login({}, { mfaEnabled: false, totpSecret: null })).resolves.toMatchObject({ id: 'u1' })
  })
})
