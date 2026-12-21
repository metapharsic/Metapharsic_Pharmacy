'use client'

import { Loader2 } from 'lucide-react'
import { useRouter, useSearchParams } from 'next/navigation'
import { signIn } from 'next-auth/react'
import { Suspense, useEffect, useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'

/** Phase 7: enterprise SSO sign-in (company code → company identity provider → back here with a ticket). */
function SsoLogin() {
  const params = useSearchParams()
  const router = useRouter()
  const [company, setCompany] = useState('')
  const [error, setError] = useState<string | null>(params.get('error'))
  const [busy, setBusy] = useState(false)
  const done = useRef(false)

  useEffect(() => {
    const ticket = params.get('ticket')
    if (!ticket || done.current) return
    done.current = true
    setBusy(true)
    signIn('enterprise-sso', { ticket, redirect: false })
      .then((res) => {
        if (res?.ok) router.replace('/')
        else {
          setError(res?.error || 'Single sign-on failed')
          setBusy(false)
        }
      })
      .catch(() => {
        setError('Single sign-on failed')
        setBusy(false)
      })
  }, [params, router])

  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-4">
      <Card className="w-full max-w-sm">
        <CardHeader>
          <CardTitle>Company sign-in</CardTitle>
          <CardDescription>Use your company account (Microsoft, Google Workspace, Okta, …).</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {error && <p className="rounded-md border border-rose-400/50 bg-rose-500/5 p-2 text-xs text-rose-600">{error}</p>}
          {busy ? (
            <p className="flex items-center gap-2 text-sm">
              <Loader2 className="h-4 w-4 animate-spin" /> Signing you in…
            </p>
          ) : (
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault()
                if (!company.trim()) return
                window.location.href = `/api/auth/enterprise/start?org=${encodeURIComponent(company.trim())}`
              }}
            >
              <Input placeholder="Company code" value={company} onChange={(e) => setCompany(e.target.value)} autoFocus />
              <Button type="submit" className="w-full">
                Continue
              </Button>
              <a href="/login" className="block text-center text-xs text-muted-foreground hover:underline">
                Back to password sign-in
              </a>
            </form>
          )}
        </CardContent>
      </Card>
    </main>
  )
}

export default function SsoLoginPage() {
  return (
    <Suspense>
      <SsoLogin />
    </Suspense>
  )
}
