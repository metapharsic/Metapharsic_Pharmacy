import prisma from '@/lib/db/prisma'

const GOOGLE_OAUTH_CATEGORY = 'google_oauth'

export interface ResolvedGoogleOAuthConfig {
  clientId: string
  clientSecret: string
  enabled: boolean
  source: 'database' | 'env' | 'none'
}

export interface PublicGoogleOAuthConfig {
  clientId: string
  enabled: boolean
  hasClientSecret: boolean
  isConfigured: boolean
  source: 'database' | 'env' | 'none'
}

function isPlaceholder(val?: string | null): boolean {
  if (!val) return true
  const v = val.trim().toLowerCase()
  return (
    v.length === 0 ||
    v.includes('your-google-client') ||
    v.includes('your-client-id') ||
    v.includes('your-client-secret') ||
    v === 'changeme'
  )
}

export async function getResolvedGoogleOAuthConfig(): Promise<ResolvedGoogleOAuthConfig> {
  const rows = await prisma.systemSetting
    .findMany({ where: { category: GOOGLE_OAUTH_CATEGORY } })
    .catch(() => [])

  const dbMap = new Map<string, string>()
  for (const row of rows) {
    dbMap.set(row.key, row.value)
  }

  const hasDb = dbMap.size > 0
  if (hasDb) {
    const enabled = dbMap.get('enabled') !== 'false'
    const clientId = (dbMap.get('clientId') || '').trim()
    const clientSecret = (dbMap.get('clientSecret') || '').trim()
    return {
      clientId,
      clientSecret,
      enabled,
      source: 'database',
    }
  }

  const envId = (process.env.GOOGLE_CLIENT_ID || '').trim()
  const envSecret = (process.env.GOOGLE_CLIENT_SECRET || '').trim()
  const hasEnv = !isPlaceholder(envId) && !isPlaceholder(envSecret)

  return {
    clientId: hasEnv ? envId : '',
    clientSecret: hasEnv ? envSecret : '',
    enabled: hasEnv,
    source: hasEnv ? 'env' : 'none',
  }
}

export async function getPublicGoogleOAuthConfig(): Promise<PublicGoogleOAuthConfig> {
  const cfg = await getResolvedGoogleOAuthConfig()
  const hasClientSecret = !isPlaceholder(cfg.clientSecret)
  const isConfigured = cfg.enabled && !isPlaceholder(cfg.clientId) && hasClientSecret
  return {
    clientId: cfg.clientId,
    enabled: cfg.enabled,
    hasClientSecret,
    isConfigured,
    source: cfg.source,
  }
}

export async function saveGoogleOAuthConfig(input: {
  clientId: string
  clientSecret?: string
  enabled: boolean
}): Promise<PublicGoogleOAuthConfig> {
  const existing = await getResolvedGoogleOAuthConfig()
  const trimmedSecret = input.clientSecret?.trim()
  const finalSecret =
    trimmedSecret && trimmedSecret.length > 0 ? trimmedSecret : existing.clientSecret

  const entries: Array<{ key: string; value: string }> = [
    { key: 'clientId', value: input.clientId.trim() },
    { key: 'clientSecret', value: finalSecret },
    { key: 'enabled', value: input.enabled ? 'true' : 'false' },
  ]

  await prisma.$transaction(
    entries.map((entry) =>
      prisma.systemSetting.upsert({
        where: {
          category_key: {
            category: GOOGLE_OAUTH_CATEGORY,
            key: entry.key,
          },
        },
        update: {
          value: entry.value,
        },
        create: {
          category: GOOGLE_OAUTH_CATEGORY,
          key: entry.key,
          value: entry.value,
          description: `Platform Google OAuth setting: ${entry.key}`,
        },
      })
    )
  )

  return getPublicGoogleOAuthConfig()
}
