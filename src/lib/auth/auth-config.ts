import crypto from 'crypto'
import { PrismaAdapter } from '@auth/prisma-adapter'
import bcrypt from 'bcryptjs'
import type { NextAuthOptions } from 'next-auth'
import CredentialsProvider from 'next-auth/providers/credentials'
import GoogleProvider from 'next-auth/providers/google'

import prisma from '@/lib/db/prisma'
import { getPlatformIAMPolicy } from '@/lib/platform/iam-service'
import { verifyTotp } from '@/lib/auth/totp-service'
import { consumeSsoTicket, passwordLoginBlocked } from '@/lib/auth/enterprise-sso-service'

const authUserInclude = {
  organization: true,
  branch: {
    include: {
      organization: true,
      legalEntity: { select: { countryCode: true, currency: true } },
    },
  },
  userRoles: {
    include: {
      role: {
        include: {
          rolePermissions: {
            include: { permission: true },
          },
        },
      },
    },
  },
} as const

async function buildAuthenticatedUserPayload(user: any) {
  const org = user.organization || user.branch?.organization || null
  const permissions = (user.userRoles || []).flatMap((ur: any) =>
    ur.role.rolePermissions.map((rp: any) => rp.permission.code)
  )
  const roles = (user.userRoles || []).map((ur: any) => ur.role.name)

  const resolveTerritoryCode = (country?: string | null): string => {
    if (!country) return 'IN'
    const c = country.toLowerCase()
    if (c.includes('saudi') || c === 'sa') return 'SA'
    if (c.includes('oman') || c === 'om') return 'OM'
    if (c.includes('bahrain') || c === 'bh') return 'BH'
    if (c.includes('qatar') || c === 'qa') return 'QA'
    if (c.includes('maldives') || c === 'mv') return 'MV'
    if (c.includes('india') || c === 'in') return 'IN'
    return 'IN'
  }

  let userTerritory = 'IN'
  try {
    const govSetting = await prisma.systemSetting.findUnique({
      where: {
        category_key: {
          category: 'USER_GOVERNANCE',
          key: user.id,
        },
      },
    })
    if (govSetting?.value) {
      const parsedGov = JSON.parse(govSetting.value)
      if (Array.isArray(parsedGov.territories) && parsedGov.territories[0]) {
        userTerritory = parsedGov.territories[0]
      } else if (parsedGov.assignedPrivateNode) {
        userTerritory = parsedGov.assignedPrivateNode
      }
    }
  } catch {
    // Fallback to org country
  }

  // Currency/tax country follows where the user actually sells: the legal entity of
  // their branch first, then the tenant's only legal-entity country, then org.country.
  // (Before: org.country, default "India", won → Gulf branches showed INR and vice versa.)
  const branchCountry: string | null = user.branch?.legalEntity?.countryCode ?? null
  if (branchCountry) {
    userTerritory = resolveTerritoryCode(branchCountry)
  } else if (userTerritory === 'IN' && org?.id) {
    try {
      const countries = await prisma.legalEntity.findMany({
        where: { organizationId: org.id, isActive: true },
        select: { countryCode: true },
        distinct: ['countryCode'],
      })
      if (countries.length === 1) userTerritory = resolveTerritoryCode(countries[0].countryCode)
      else if (org.country) userTerritory = resolveTerritoryCode(org.country)
    } catch {
      if (org.country) userTerritory = resolveTerritoryCode(org.country)
    }
  }

  const orgPayload = org
    ? {
        id: org.id,
        name: org.name,
        code: org.code,
        slug: org.slug,
        logoUrl: org.logoUrl,
        watermarkUrl: org.watermarkUrl,
        gstin: org.gstin,
        dlNumber: org.dlNumber,
        phone: org.phone,
        address: org.address,
        city: org.city,
        state: org.state,
        country: org.country,
        currency: org.currency,
        timezone: org.timezone,
        territoryCode: userTerritory,
        status: org.status,
        subscriptionPlan: org.subscriptionPlan,
        subscriptionExpiresAt: org.subscriptionExpiresAt ? org.subscriptionExpiresAt.toISOString() : null,
      }
    : null

  const branchPayload = user.branch
    ? {
        id: user.branch.id,
        name: user.branch.name,
        code: user.branch.code,
        invoicePrefix: user.branch.invoicePrefix,
        city: user.branch.city,
      }
    : null

  return {
    id: user.id,
    name: user.name,
    email: user.email,
    image: user.image,
    permissions: [...new Set(permissions)] as string[],
    roles: roles as string[],
    branchId: user.branchId,
    branch: branchPayload,
    territoryCode: userTerritory,
    organizationId: user.organizationId || org?.id || null,
    organization: orgPayload,
    isSuperAdmin: Boolean(user.isSuperAdmin),
  }
}

async function loadAuthenticatedUserById(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: authUserInclude,
  })
  if (!user) return null
  return buildAuthenticatedUserPayload(user)
}

export function buildAuthOptions(
  googleConfig?: { clientId: string; clientSecret: string } | null
): NextAuthOptions {
  const providers: NextAuthOptions['providers'] = [
    CredentialsProvider({
      name: 'credentials',
      credentials: {
        email: { label: 'Email', type: 'email' },
        password: { label: 'Password', type: 'password' },
        mfaCode: { label: 'MFA Code', type: 'text' },
      },
      async authorize(credentials) {
        if (!credentials?.email || !credentials?.password) {
          throw new Error('Email and password are required')
        }

        const cleanIdentifier = credentials.email.trim().toLowerCase()
        let user = await prisma.user.findFirst({
          where: {
            email: {
              equals: cleanIdentifier,
              mode: 'insensitive',
            },
          },
          include: authUserInclude,
        })

        if (!user) {
          // Mobile convenience: allow logging in by username (e.g. 'amjad') or phone number
          const digitsOnly = cleanIdentifier.replace(/[^0-9]/g, '')
          const orConditions: any[] = [
            { email: { startsWith: `${cleanIdentifier}@`, mode: 'insensitive' } },
            { phone: { contains: cleanIdentifier } },
          ]
          if (digitsOnly.length >= 6) {
            orConditions.push({ phone: { contains: digitsOnly } })
          }
          user = await prisma.user.findFirst({
            where: {
              OR: orConditions,
            },
            orderBy: { createdAt: 'desc' },
            include: authUserInclude,
          })
        }

        if (!user) {
          throw new Error('Invalid email or password')
        }

        if (!user.isActive) {
          throw new Error('Your account has been deactivated')
        }

        const org = user.organization || user.branch?.organization || null
        if (org && org.status === 'SUSPENDED' && !user.isSuperAdmin) {
          throw new Error('This Chemist Shop subscription has been suspended. Please contact platform support.')
        }

        if (await passwordLoginBlocked(user)) {
          throw new Error('Your company uses single sign-on. Use "Sign in with company SSO".')
        }

        if (!user.password) {
          throw new Error('Please use the password reset flow to set a password')
        }

        const iamPolicy = await getPlatformIAMPolicy()

        // Check after-hours lockout if enabled (06:00 to 23:00 allowed)
        if (!iamPolicy.allowDispensaryAfterHours && !user.isSuperAdmin && !user.userRoles.some(r => r.role.name === 'owner')) {
          const currentHour = new Date().getHours()
          if (currentHour < 6 || currentHour >= 23) {
            throw new Error('Dispensary after-hours restriction is enforced by SuperAdmin IAM. Logins permitted only 06:00 - 23:00.')
          }
        }

        const isValidPassword = await bcrypt.compare(credentials.password, user.password)

        if (!isValidPassword) {
          // Increment failed login count according to IAM policy
          const nextCount = (user.failedLoginCount || 0) + 1
          const shouldLock = nextCount >= iamPolicy.maxFailedAttempts
          const lockTime = shouldLock
            ? new Date(Date.now() + iamPolicy.lockoutDurationMinutes * 60 * 1000)
            : undefined

          await prisma.user.update({
            where: { id: user.id },
            data: {
              failedLoginCount: { increment: 1 },
              lockedUntil: lockTime,
            },
          })

          if (shouldLock) {
            try {
              await prisma.auditLog.create({
                data: {
                  action: 'ACCOUNT_LOCKED',
                  entity: 'User',
                  entityId: user.id,
                  userId: user.id,
                  newData: { reason: `Exceeded ${iamPolicy.maxFailedAttempts} failed login attempts.` },
                },
              })
            } catch {}
            throw new Error(`Account locked for ${iamPolicy.lockoutDurationMinutes} minutes due to excessive failed attempts.`)
          }

          // Phase 5 security centre: record every failed password attempt (no password data stored)
          try {
            await prisma.auditLog.create({
              data: {
                action: 'LOGIN_FAILED',
                entity: 'User',
                entityId: user.id,
                userId: user.id,
                newData: { attempt: nextCount },
              },
            })
          } catch {}

          throw new Error('Invalid email or password')
        }

        // Check account lockout ONLY if not super admin
        if (user.lockedUntil && user.lockedUntil > new Date() && !user.isSuperAdmin) {
          const remMinutes = Math.max(1, Math.ceil((user.lockedUntil.getTime() - Date.now()) / (60 * 1000)))
          throw new Error(`Account temporarily locked by IAM security rules. Try again in ${remMinutes} minute(s).`)
        }

        // Two-factor authentication, enforced here as well as in /api/login-threads: this
        // endpoint can be called directly, so the login page check alone is not enough.
        // Email-code (OTP) login stays available to users who lost their authenticator.
        if (user.mfaEnabled) {
          const mfaCode = credentials.mfaCode?.trim()
          // next-auth serialises a missing value as the string "undefined"
          if (!mfaCode || mfaCode === 'undefined') {
            throw new Error('Two-factor authentication code required')
          }
          if (!user.totpSecret || !verifyTotp(mfaCode, user.totpSecret)) {
            throw new Error('Invalid 6-digit authentication code. Please check your authenticator app.')
          }
        }

        // Reset failed login count and update last login
        await prisma.user.update({
          where: { id: user.id },
          data: {
            failedLoginCount: 0,
            lockedUntil: null,
            lastLoginAt: new Date(),
          },
        })

        return buildAuthenticatedUserPayload(user)
      },
    }),
    CredentialsProvider({
      id: 'email-otp',
      name: 'email-otp',
      credentials: {
        email: { label: 'Email', type: 'email' },
        otp: { label: 'OTP', type: 'text' },
      },
      async authorize(credentials) {
        const cleanEmail = credentials?.email?.trim().toLowerCase()
        const otp = credentials?.otp?.trim()
        if (!cleanEmail || !otp) {
          throw new Error('Email and 6-digit OTP code are required')
        }

        const user = await prisma.user.findFirst({
          where: { email: { equals: cleanEmail, mode: 'insensitive' } },
          include: authUserInclude,
        })
        if (!user) {
          throw new Error('No account found for this email')
        }
        if (!user.isActive) {
          throw new Error('Your account has been deactivated')
        }

        const org = user.organization || user.branch?.organization || null
        if (org && org.status === 'SUSPENDED' && !user.isSuperAdmin) {
          throw new Error('This Chemist Shop subscription has been suspended.')
        }
        if (user.lockedUntil && user.lockedUntil > new Date() && !user.isSuperAdmin) {
          throw new Error('Account is temporarily locked.')
        }
        if (await passwordLoginBlocked(user)) {
          throw new Error('Your company uses single sign-on. Use "Sign in with company SSO".')
        }

        const otpRecord = await prisma.systemSetting.findUnique({
          where: {
            category_key: {
              category: 'LOGIN_EMAIL_OTP',
              key: user.id,
            },
          },
        })
        if (!otpRecord?.value) {
          throw new Error('No active login OTP found. Please request a new code.')
        }

        const parsed = JSON.parse(otpRecord.value) as {
          hash: string
          expiresAt: string
          attempts: number
        }
        if (new Date(parsed.expiresAt) < new Date()) {
          await prisma.systemSetting.delete({ where: { id: otpRecord.id } }).catch(() => {})
          throw new Error('Login OTP has expired. Please request a new code.')
        }
        if ((parsed.attempts || 0) >= 5) {
          await prisma.systemSetting.delete({ where: { id: otpRecord.id } }).catch(() => {})
          throw new Error('Too many invalid attempts. Please request a new OTP code.')
        }

        const submittedHash = crypto.createHash('sha256').update(otp).digest('hex')
        if (submittedHash !== parsed.hash) {
          await prisma.systemSetting.update({
            where: { id: otpRecord.id },
            data: {
              value: JSON.stringify({
                ...parsed,
                attempts: (parsed.attempts || 0) + 1,
              }),
            },
          })
          throw new Error('Invalid 6-digit OTP code')
        }

        // Consume OTP and update login timestamps
        await prisma.systemSetting.delete({ where: { id: otpRecord.id } }).catch(() => {})
        await prisma.user.update({
          where: { id: user.id },
          data: {
            failedLoginCount: 0,
            lockedUntil: null,
            lastLoginAt: new Date(),
          },
        })

        return buildAuthenticatedUserPayload(user)
      },
    }),
    // Phase 7: enterprise SSO (OIDC per tenant). The ticket comes from
    // /api/auth/enterprise/callback after the company's identity provider
    // verified the user; it works once, for 60 seconds.
    CredentialsProvider({
      id: 'enterprise-sso',
      name: 'enterprise-sso',
      credentials: {
        ticket: { label: 'Ticket', type: 'text' },
      },
      async authorize(credentials) {
        const userId = await consumeSsoTicket(credentials?.ticket)
        if (!userId) {
          throw new Error('Single sign-on link expired. Please sign in again.')
        }
        const user = await prisma.user.findUnique({ where: { id: userId }, include: authUserInclude })
        if (!user || !user.isActive) {
          throw new Error('Your account has been deactivated')
        }
        const org = user.organization || user.branch?.organization || null
        if (org && org.status === 'SUSPENDED' && !user.isSuperAdmin) {
          throw new Error('This Chemist Shop subscription has been suspended.')
        }
        await prisma.user.update({
          where: { id: user.id },
          data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() },
        })
        return buildAuthenticatedUserPayload(user)
      },
    }),
  ]

  if (googleConfig?.clientId && googleConfig?.clientSecret) {
    providers.push(
      GoogleProvider({
        clientId: googleConfig.clientId,
        clientSecret: googleConfig.clientSecret,
        allowDangerousEmailAccountLinking: true,
      })
    )
  }

  return {
    adapter: PrismaAdapter(prisma) as NextAuthOptions['adapter'],
    session: {
      strategy: 'jwt',
      maxAge: 30 * 24 * 60 * 60, // 30 days
    },
    pages: {
      signIn: '/login',
      error: '/login',
    },
    providers,
    callbacks: {
      async signIn({ user, account, profile }) {
        if (account?.provider === 'google') {
          const email = (user?.email || (profile as any)?.email || '').trim().toLowerCase()
          if (!email || (profile as any)?.email_verified === false) {
            return '/login?error=GoogleEmailNotVerified'
          }

          const dbUser = await prisma.user.findFirst({
            where: { email: { equals: email, mode: 'insensitive' } },
            include: {
              organization: true,
              branch: { include: { organization: true } },
            },
          })

          if (!dbUser) {
            return '/login?error=NoAccountForGoogle'
          }
          if (!dbUser.isActive) {
            return '/login?error=AccountInactive'
          }

          const org = dbUser.organization || dbUser.branch?.organization || null
          if (org && org.status === 'SUSPENDED' && !dbUser.isSuperAdmin) {
            return '/login?error=OrganizationSuspended'
          }
          if (dbUser.lockedUntil && dbUser.lockedUntil > new Date() && !dbUser.isSuperAdmin) {
            return '/login?error=AccountLocked'
          }
          if (await passwordLoginBlocked(dbUser)) {
            return '/login?error=UseCompanySso'
          }

          await prisma.user.update({
            where: { id: dbUser.id },
            data: {
              failedLoginCount: 0,
              lockedUntil: null,
              lastLoginAt: new Date(),
            },
          })
        }
        return true
      },
      async jwt({ token, user, account }) {
        if (user) {
          const needsHydration =
            account?.provider === 'google' ||
            (user as { permissions?: string[] }).permissions === undefined
          const hydrated = needsHydration ? await loadAuthenticatedUserById(user.id) : null
          const source = hydrated || (user as any)

          token.id = source.id || user.id
          token.permissions = source.permissions ?? []
          token.roles = source.roles ?? []
          token.branchId = source.branchId ?? null
          token.branch = source.branch ?? null
          token.territoryCode = source.territoryCode ?? 'SA'
          token.organizationId = source.organizationId ?? null
          token.organization = source.organization ?? null
          token.isSuperAdmin = Boolean(source.isSuperAdmin)
        }
        return token
      },
      async session({ session, token }) {
        if (token && session.user) {
          session.user.id = token.id
          session.user.permissions = token.permissions
          session.user.roles = token.roles
          session.user.branchId = token.branchId
          session.user.branch = token.branch as any
          session.user.territoryCode = token.territoryCode as any
          session.user.organizationId = token.organizationId
          session.user.organization = token.organization
          session.user.isSuperAdmin = token.isSuperAdmin
        }
        return session
      },
    },
    events: {
      async signIn({ user }) {
        if (user?.id) {
          await prisma.auditLog.create({
            data: {
              userId: user.id,
              action: 'LOGIN',
              entity: 'User',
              entityId: user.id,
              metadata: {
                loginTime: new Date().toISOString(),
                status: 'SUCCESS',
              },
            },
          })
        }
      },
      async signOut({ token }) {
        // Audit log the sign out
        if (token?.id) {
          await prisma.auditLog.create({
            data: {
              userId: token.id,
              action: 'LOGOUT',
              entity: 'User',
              entityId: token.id,
            },
          })
        }
      },
    },
  }
}

export const authOptions: NextAuthOptions = buildAuthOptions(
  process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET
    ? {
        clientId: process.env.GOOGLE_CLIENT_ID,
        clientSecret: process.env.GOOGLE_CLIENT_SECRET,
      }
    : null
)
