/** Callback address registered at the company's identity provider. */
export function ssoRedirectUri(reqUrl: string): string {
  const base = process.env.NEXTAUTH_URL || new URL(reqUrl).origin
  return new URL('/api/auth/enterprise/callback', base).toString()
}

export function appOrigin(reqUrl: string): string {
  return process.env.NEXTAUTH_URL || new URL(reqUrl).origin
}
