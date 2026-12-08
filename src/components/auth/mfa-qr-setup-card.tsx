'use client'

import React, { useCallback, useEffect, useState } from 'react'
import {
  CheckCircle2,
  Copy,
  KeyRound,
  Loader2,
  QrCode,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'

interface MfaQrSetupCardProps {
  userId?: string
  title?: string
  description?: string
  onStatusChange?: (enabled: boolean) => void
}

export function MfaQrSetupCard({
  userId,
  title = 'Two-Factor Authentication (2FA QR Setup)',
  description = 'Scan this QR code with Google Authenticator, Microsoft Authenticator, or Authy to configure 6-digit login verification.',
  onStatusChange,
}: MfaQrSetupCardProps) {
  const [loading, setLoading] = useState(true)
  const [updating, setUpdating] = useState(false)
  const [regenerating, setRegenerating] = useState(false)
  const [verifying, setVerifying] = useState(false)

  const [mfaEnabled, setMfaEnabled] = useState(false)
  const [email, setEmail] = useState('')
  const [totpSecret, setTotpSecret] = useState('')
  const [qrCodeDataUrl, setQrCodeDataUrl] = useState('')
  const [verifyCode, setVerifyCode] = useState('')
  const [verifiedOk, setVerifiedOk] = useState(false)

  const fetchMfaState = useCallback(async () => {
    setLoading(true)
    try {
      const url = userId ? `/api/user/mfa?userId=${encodeURIComponent(userId)}` : '/api/user/mfa'
      const res = await fetch(url, { cache: 'no-store' })
      const data = await res.json()
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to load 2FA setup')
      }
      setMfaEnabled(Boolean(data.mfaEnabled))
      setEmail(data.email || '')
      setTotpSecret(data.totpSecret || '')
      setQrCodeDataUrl(data.qrCodeDataUrl || '')
    } catch (err: any) {
      toast.error(err?.message || 'Could not load 2FA QR code')
    } finally {
      setLoading(false)
    }
  }, [userId])

  useEffect(() => {
    fetchMfaState()
  }, [fetchMfaState])

  const handleToggleMfa = async (enabled: boolean) => {
    setUpdating(true)
    try {
      const res = await fetch('/api/user/mfa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled, ...(userId ? { userId } : {}) }),
      })
      const data = await res.json()
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to update MFA status')
      }
      setMfaEnabled(Boolean(data.mfaEnabled))
      setTotpSecret(data.totpSecret || totpSecret)
      setQrCodeDataUrl(data.qrCodeDataUrl || qrCodeDataUrl)
      onStatusChange?.(Boolean(data.mfaEnabled))
      toast.success(data.message || `2FA ${enabled ? 'enabled' : 'disabled'}`)
    } catch (err: any) {
      toast.error(err?.message || 'Unable to update MFA')
    } finally {
      setUpdating(false)
    }
  }

  const handleRegenerate = async () => {
    setRegenerating(true)
    setVerifiedOk(false)
    try {
      const res = await fetch('/api/user/mfa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enabled: mfaEnabled,
          regenerate: true,
          ...(userId ? { userId } : {}),
        }),
      })
      const data = await res.json()
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to regenerate QR code')
      }
      setTotpSecret(data.totpSecret || '')
      setQrCodeDataUrl(data.qrCodeDataUrl || '')
      toast.success(data.message || 'New 2FA QR code generated')
    } catch (err: any) {
      toast.error(err?.message || 'Unable to regenerate QR code')
    } finally {
      setRegenerating(false)
    }
  }

  const handleVerifyTestCode = async (e: React.FormEvent) => {
    e.preventDefault()
    if (verifyCode.trim().length !== 6) {
      toast.error('Enter the 6-digit code from your authenticator app')
      return
    }
    setVerifying(true)
    try {
      const res = await fetch('/api/user/mfa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          verifyCode: verifyCode.trim(),
          ...(userId ? { userId } : {}),
        }),
      })
      const data = await res.json()
      if (!res.ok || !data.verified) {
        setVerifiedOk(false)
        throw new Error(data.error || 'Invalid 6-digit code')
      }
      setVerifiedOk(true)
      setVerifyCode('')
      toast.success(data.message || 'Authenticator code verified!')
    } catch (err: any) {
      toast.error(err?.message || 'Code verification failed')
    } finally {
      setVerifying(false)
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-8 text-xs text-muted-foreground gap-2">
        <Loader2 className="h-4 w-4 animate-spin" />
        Generating 2FA QR code...
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg border bg-muted/20 p-3.5">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-teal-600" />
            <span className="text-sm font-semibold">{title}</span>
            <Badge
              variant={mfaEnabled ? 'default' : 'outline'}
              className={
                mfaEnabled
                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white text-[10px]'
                  : 'text-[10px]'
              }
            >
              {mfaEnabled ? 'MFA ACTIVE' : 'MFA OFF'}
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground">{description}</p>
          {email && (
            <p className="text-[11px] font-mono text-foreground/80 pt-0.5">Account: {email}</p>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Switch
            checked={mfaEnabled}
            disabled={updating}
            onCheckedChange={handleToggleMfa}
          />
          <span className="text-xs font-medium min-w-[56px]">
            {updating ? 'Saving...' : mfaEnabled ? 'Enabled' : 'Disabled'}
          </span>
        </div>
      </div>

      <div className="rounded-lg border border-teal-500/30 bg-teal-500/5 p-4 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-teal-700 dark:text-teal-400 font-semibold text-sm">
            <QrCode className="h-4 w-4" />
            <span>Scan QR Code in Authenticator App</span>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={handleRegenerate}
            disabled={regenerating}
            className="h-7 text-xs gap-1.5 w-fit"
          >
            {regenerating ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <RefreshCw className="h-3 w-3" />
            )}
            Regenerate QR Key
          </Button>
        </div>

        <div className="flex flex-col sm:flex-row items-center sm:items-start gap-5">
          {qrCodeDataUrl && (
            <div className="rounded-xl border bg-white p-2.5 shadow-sm shrink-0">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={qrCodeDataUrl}
                alt={`2FA QR Code for ${email || 'account'}`}
                width={180}
                height={180}
                className="h-[180px] w-[180px]"
              />
            </div>
          )}

          <div className="flex-1 space-y-3 w-full">
            <div className="space-y-1.5">
              <Label className="text-xs flex items-center gap-1.5">
                <KeyRound className="h-3.5 w-3.5 text-teal-600" />
                Manual Setup Key (if you cannot scan)
              </Label>
              <div className="flex items-center gap-2">
                <Input
                  readOnly
                  value={totpSecret}
                  className="font-mono text-xs h-8 bg-background"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    navigator.clipboard?.writeText(totpSecret)
                    toast.success('2FA setup key copied to clipboard')
                  }}
                  className="h-8 text-xs gap-1 shrink-0"
                >
                  <Copy className="h-3 w-3" />
                  Copy
                </Button>
              </div>
            </div>

            <form onSubmit={handleVerifyTestCode} className="space-y-1.5">
              <Label htmlFor={`verify-totp-${userId || 'self'}`} className="text-xs">
                Verify 6-Digit Code from App
              </Label>
              <div className="flex items-center gap-2">
                <Input
                  id={`verify-totp-${userId || 'self'}`}
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  placeholder="000000"
                  value={verifyCode}
                  onChange={(e) => setVerifyCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  className="font-mono text-sm tracking-widest h-8 max-w-[140px] bg-background"
                />
                <Button
                  type="submit"
                  size="sm"
                  variant="secondary"
                  disabled={verifying || verifyCode.length !== 6}
                  className="h-8 text-xs"
                >
                  {verifying ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Verify Code'}
                </Button>
                {verifiedOk && (
                  <span className="text-xs text-emerald-600 font-medium flex items-center gap-1">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Matched
                  </span>
                )}
              </div>
            </form>

            <div className="text-[11px] text-muted-foreground flex items-center gap-1.5">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
              <span>RFC 6238 TOTP &bull; SHA-1 &bull; 6 Digits &bull; 30s Window</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
