import type { NextRequest } from 'next/server'
import NextAuth from 'next-auth'

import { buildAuthOptions } from '@/lib/auth/auth-config'
import { getResolvedGoogleOAuthConfig } from '@/lib/auth/google-oauth-service'

async function handler(req: NextRequest, context: { params: { nextauth: string[] } }) {
  const googleCfg = await getResolvedGoogleOAuthConfig().catch(() => null)
  const activeGoogle =
    googleCfg && googleCfg.enabled && googleCfg.clientId && googleCfg.clientSecret
      ? { clientId: googleCfg.clientId, clientSecret: googleCfg.clientSecret }
      : null

  return NextAuth(req as any, context as any, buildAuthOptions(activeGoogle))
}

export { handler as GET, handler as POST }
