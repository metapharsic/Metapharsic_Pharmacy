'use client'

import { ArrowLeft, Loader2, Smartphone } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { CardContent, CardFooter } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

interface MfaEnrollStepProps {
  email: string
  password: string
  /** Called with a valid authenticator code once the phone is registered. */
  onDone: (code: string) => void | Promise<void>
  onBack: () => void
}

interface EnrollResponse {
  success: boolean
  error?: string
  maskedEmail?: string
  token?: string
  secret?: string
  uri?: string
  qrCodeDataUrl?: string
}

/** Register the authenticator app on a phone: email code → QR code → code from the phone. */
export function MfaEnrollStep({ email, password, onDone, onBack }: MfaEnrollStepProps) {
  const [busy, setBusy] = useState(false)
  const [maskedEmail, setMaskedEmail] = useState('')
  const [setup, setSetup] = useState<EnrollResponse | null>(null)
  const [code, setCode] = useState('')

  const call = async (payload: Record<string, string>): Promise<EnrollResponse | null> => {
    setBusy(true)
    try {
      const res = await fetch('/api/auth/mfa-enroll', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, ...payload }),
      })
      const data = (await res.json()) as EnrollResponse
      if (!data.success) {
        toast.error(data.error || 'Authenticator setup failed')
        // Expired or used up: go back to requesting an email code
        if (res.status === 410 || (res.status === 429 && payload.step !== 'send')) {
          setSetup(null)
          setMaskedEmail('')
          setCode('')
        }
        return null
      }
      return data
    } catch {
      toast.error('Network error. Please try again.')
      return null
    } finally {
      setBusy(false)
    }
  }

  const sendCode = async () => {
    const data = await call({ step: 'send' })
    if (data?.maskedEmail) {
      setMaskedEmail(data.maskedEmail)
      setCode('')
      toast.success(`Code sent to ${data.maskedEmail}`)
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (setup?.token) {
      if (await call({ step: 'confirm', token: setup.token, code })) {
        toast.success('Authenticator app is ready')
        await onDone(code)
      }
    } else if (maskedEmail) {
      const data = await call({ step: 'verify-email', code })
      if (data) {
        setSetup(data)
        setCode('')
      }
    } else {
      await sendCode()
    }
  }

  const needsCode = Boolean(maskedEmail || setup)

  return (
    <form onSubmit={(e) => void handleSubmit(e)}>
      <CardContent className="space-y-4 pt-2">
        <div className="flex items-start gap-3 rounded-xl border border-teal-500/20 bg-teal-500/10 p-3.5 text-xs text-teal-900 dark:text-teal-200">
          <Smartphone className="mt-0.5 h-5 w-5 shrink-0 text-teal-600 dark:text-teal-400" />
          <p className="leading-relaxed">
            {setup
              ? 'In the app tap +, scan this QR code, then type the 6-digit code the app shows.'
              : maskedEmail
                ? `Type the 6-digit code we sent to ${maskedEmail}.`
                : 'First install Google Authenticator or Microsoft Authenticator on your phone. We then email you a code to confirm it is you. Setting up a new phone stops the old one.'}
          </p>
        </div>

        {setup?.qrCodeDataUrl && (
          <div className="flex flex-col items-center gap-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={setup.qrCodeDataUrl}
              alt="QR code for the authenticator app"
              width={220}
              height={220}
              className="rounded-lg border bg-white"
            />
            <a href={setup.uri} className="text-xs font-medium text-teal-700 hover:underline dark:text-teal-400">
              On this phone? Open in authenticator app
            </a>
            <p className="text-center text-[11px] text-muted-foreground">
              Cannot scan? Type this key:
              <span className="mt-1 block break-all font-mono text-xs text-foreground">{setup.secret}</span>
            </p>
          </div>
        )}

        {needsCode && (
          <div className="space-y-2">
            <Label htmlFor="enrollCode" className="text-xs font-semibold text-foreground/80">
              {setup ? 'Code from the authenticator app' : 'Code from your email'}
            </Label>
            <Input
              key={setup ? 'app' : 'email'}
              id="enrollCode"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              autoFocus
              placeholder="000000"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              disabled={busy}
              className="h-12 text-center font-mono text-2xl font-bold tracking-[0.4em]"
            />
          </div>
        )}
      </CardContent>

      <CardFooter className="flex flex-col gap-2.5 pt-2">
        <Button
          type="submit"
          className="w-full bg-gradient-to-r from-teal-800 to-teal-700 font-medium text-white hover:from-teal-900 hover:to-teal-800"
          disabled={busy || (needsCode && code.length !== 6)}
        >
          {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          {setup ? 'Finish & Sign In' : maskedEmail ? 'Show QR Code' : 'Email Me a Code'}
        </Button>
        {maskedEmail && !setup && (
          <Button type="button" variant="ghost" size="sm" onClick={() => void sendCode()} disabled={busy} className="text-xs text-teal-600">
            Send code again
          </Button>
        )}
        <Button type="button" variant="ghost" onClick={onBack} disabled={busy} className="w-full text-xs text-muted-foreground">
          <ArrowLeft className="mr-1.5 h-3.5 w-3.5" />
          I already have a code
        </Button>
      </CardFooter>
    </form>
  )
}
