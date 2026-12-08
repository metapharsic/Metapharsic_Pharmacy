'use client'

import React, { useCallback, useEffect, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Mail,
  RefreshCw,
  Send,
  Server,
  ShieldCheck,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useToast } from '@/lib/hooks/use-toast'
import { MfaQrSetupCard } from '@/components/auth/mfa-qr-setup-card'

interface PublicEmailSmtpConfig {
  host: string
  port: number
  user: string
  from: string
  fromName: string
  enabled: boolean
  hasPassword: boolean
  isConfigured: boolean
  source: 'database' | 'env' | 'none'
}

interface PublicGoogleOAuthConfig {
  clientId: string
  enabled: boolean
  hasClientSecret: boolean
  isConfigured: boolean
  source: 'database' | 'env' | 'none'
}

export function GmailSmtpPanel() {
  const toast = useToast()
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [savingOAuth, setSavingOAuth] = useState(false)
  const [showClientSecret, setShowClientSecret] = useState(false)

  const [config, setConfig] = useState<PublicEmailSmtpConfig | null>(null)
  const [oauthConfig, setOauthConfig] = useState<PublicGoogleOAuthConfig | null>(null)
  const [oauthClientId, setOauthClientId] = useState('')
  const [oauthClientSecret, setOauthClientSecret] = useState('')
  const [oauthEnabled, setOauthEnabled] = useState(true)
  const [host, setHost] = useState('smtp.gmail.com')
  const [port, setPort] = useState('587')
  const [user, setUser] = useState('')
  const [password, setPassword] = useState('')
  const [from, setFrom] = useState('')
  const [fromName, setFromName] = useState('Metapharsic PharmaCare')
  const [enabled, setEnabled] = useState(true)
  const [testTo, setTestTo] = useState('')
  const [testResult, setTestResult] = useState<{
    success: boolean
    message: string
    error?: string
  } | null>(null)

  const loadConfig = useCallback(async () => {
    setLoading(true)
    try {
      const [smtpRes, oauthRes] = await Promise.all([
        fetch('/api/platform/email-config', { cache: 'no-store' }),
        fetch('/api/platform/google-oauth', { cache: 'no-store' }),
      ])
      const data = await smtpRes.json()
      if (!smtpRes.ok || !data.success) {
        throw new Error(data.error || 'Failed to load Gmail SMTP configuration')
      }
      const cfg: PublicEmailSmtpConfig = data.config
      setConfig(cfg)
      setHost(cfg.host || 'smtp.gmail.com')
      setPort(String(cfg.port || 587))
      setUser(cfg.user || '')
      setFrom(cfg.from || '')
      setFromName(cfg.fromName || 'Metapharsic PharmaCare')
      setEnabled(cfg.enabled)
      setPassword('')

      const oauthData = await oauthRes.json().catch(() => null)
      if (oauthRes.ok && oauthData?.success && oauthData.config) {
        const oc: PublicGoogleOAuthConfig = oauthData.config
        setOauthConfig(oc)
        setOauthClientId(oc.clientId || '')
        setOauthEnabled(oc.enabled)
        setOauthClientSecret('')
      }
    } catch (err: any) {
      toast.error('Failed to load SMTP config', err?.message || 'Could not fetch email settings')
    } finally {
      setLoading(false)
    }
  }, [toast])

  const handleSaveOAuth = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!oauthClientId.trim()) {
      toast.error('Client ID Required', 'Enter your Google Cloud OAuth 2.0 Client ID.')
      return
    }
    if (!oauthConfig?.hasClientSecret && !oauthClientSecret.trim()) {
      toast.error('Client Secret Required', 'Enter your Google OAuth Client Secret.')
      return
    }

    setSavingOAuth(true)
    try {
      const res = await fetch('/api/platform/google-oauth', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientId: oauthClientId.trim(),
          clientSecret: oauthClientSecret.trim() || undefined,
          enabled: oauthEnabled,
        }),
      })
      const data = await res.json()
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to save Google OAuth settings')
      }
      setOauthConfig(data.config)
      setOauthClientSecret('')
      toast.success(
        'Google Sign-In Saved',
        data.message || 'Continue with Google is now active on /login.'
      )
    } catch (err: any) {
      toast.error('Save Failed', err?.message || 'Unable to save Google OAuth configuration')
    } finally {
      setSavingOAuth(false)
    }
  }

  useEffect(() => {
    loadConfig()
  }, [loadConfig])

  const handleApplyGmailPreset = () => {
    setHost('smtp.gmail.com')
    setPort('587')
    setEnabled(true)
    if (user && !from) {
      setFrom(user)
    }
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!user.trim()) {
      toast.error('Gmail Address Required', 'Enter your Gmail or SMTP username email address.')
      return
    }
    if (!config?.hasPassword && !password.trim()) {
      toast.error(
        'App Password Required',
        'Enter your 16-character Gmail App Password to enable email delivery.'
      )
      return
    }

    setSaving(true)
    setTestResult(null)
    try {
      const res = await fetch('/api/platform/email-config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          host: host.trim() || 'smtp.gmail.com',
          port: Number(port) || 587,
          user: user.trim(),
          password: password.trim() || undefined,
          from: (from.trim() || user.trim()),
          fromName: fromName.trim() || 'Metapharsic PharmaCare',
          enabled,
        }),
      })
      const data = await res.json()
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to save SMTP configuration')
      }
      setConfig(data.config)
      setPassword('')
      toast.success(
        'Gmail SMTP Saved',
        data.message || 'SMTP settings updated. Run Verify & Send Test Email below.'
      )
    } catch (err: any) {
      toast.error('Save Failed', err?.message || 'Unable to save SMTP configuration')
    } finally {
      setSaving(false)
    }
  }

  const handleVerifyAndTest = async () => {
    setTesting(true)
    setTestResult(null)
    try {
      const res = await fetch('/api/platform/email-config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          testTo: testTo.trim() || undefined,
        }),
      })
      const data = await res.json()
      setTestResult({
        success: Boolean(data.success),
        message: data.message || (data.success ? 'SMTP verified' : 'SMTP verification failed'),
        error: data.error,
      })
      if (res.ok && data.success) {
        toast.success('SMTP Verified', data.message)
      } else {
        toast.error(
          'SMTP Verification Failed',
          data.error || data.message || 'Check Gmail address and App Password'
        )
      }
    } catch (err: any) {
      const msg = err?.message || 'Network error while testing SMTP'
      setTestResult({ success: false, message: msg, error: msg })
      toast.error('Test Failed', msg)
    } finally {
      setTesting(false)
    }
  }

  if (loading) {
    return (
      <Card>
        <CardContent className="flex items-center justify-center py-12 text-sm text-muted-foreground gap-2">
          <Loader2 className="h-4 w-4 animate-spin" />
          Loading Gmail & SMTP configuration...
        </CardContent>
      </Card>
    )
  }

  const sourceLabel =
    config?.source === 'database'
      ? 'Database (Platform Settings)'
      : config?.source === 'env'
        ? 'Environment (.env)'
        : 'Not Configured'

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-semibold tracking-tight flex items-center gap-2">
            <Mail className="h-5 w-5 text-emerald-600" />
            Gmail & Outbound Email (OTP Recovery)
          </h2>
          <p className="text-sm text-muted-foreground">
            Configure the platform Gmail SMTP relay used for Forgot Password OTPs, security alerts, and account unlock emails.
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {config?.isConfigured ? (
            <Badge className="bg-emerald-600 hover:bg-emerald-700 text-white gap-1.5 py-1 px-2.5">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Configured & Active
            </Badge>
          ) : (
            <Badge variant="destructive" className="gap-1.5 py-1 px-2.5">
              <AlertTriangle className="h-3.5 w-3.5" />
              Not Configured — Action Required
            </Badge>
          )}
          <Badge variant="outline" className="py-1 px-2.5">
            Source: {sourceLabel}
          </Badge>
          <Button variant="outline" size="sm" onClick={loadConfig} disabled={loading}>
            <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
            Refresh
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card className="lg:col-span-2">
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <div>
                <CardTitle className="text-base flex items-center gap-2">
                  <Server className="h-4 w-4 text-emerald-600" />
                  Gmail SMTP Credentials
                </CardTitle>
                <CardDescription>
                  Stored securely in PostgreSQL platform settings and immediately active for all OTP & recovery emails without restarting the server.
                </CardDescription>
              </div>
              <Button type="button" variant="outline" size="sm" onClick={handleApplyGmailPreset}>
                Use Gmail Preset
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSave} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="sm:col-span-2 space-y-1.5">
                  <Label htmlFor="smtp-host">SMTP Host</Label>
                  <Input
                    id="smtp-host"
                    value={host}
                    onChange={(e) => setHost(e.target.value)}
                    placeholder="smtp.gmail.com"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="smtp-port">SMTP Port</Label>
                  <Input
                    id="smtp-port"
                    type="number"
                    value={port}
                    onChange={(e) => setPort(e.target.value)}
                    placeholder="587"
                  />
                  <p className="text-[11px] text-muted-foreground">587 (STARTTLS) or 465 (SSL)</p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label htmlFor="smtp-user">Gmail Address (SMTP Username)</Label>
                  <Input
                    id="smtp-user"
                    type="email"
                    value={user}
                    onChange={(e) => {
                      const val = e.target.value
                      setUser(val)
                      if (!from || from === user) setFrom(val)
                    }}
                    placeholder="your-pharmacy@gmail.com"
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="smtp-password" className="flex items-center justify-between">
                    <span>Gmail App Password (16 characters)</span>
                    {config?.hasPassword && (
                      <span className="text-[11px] font-normal text-emerald-600">
                        Password saved
                      </span>
                    )}
                  </Label>
                  <div className="relative">
                    <Input
                      id="smtp-password"
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={
                        config?.hasPassword
                          ? 'Leave blank to keep existing App Password'
                          : 'xxxx xxxx xxxx xxxx'
                      }
                      className="pr-10"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label htmlFor="smtp-from">Sender &ldquo;From&rdquo; Email</Label>
                  <Input
                    id="smtp-from"
                    type="email"
                    value={from}
                    onChange={(e) => setFrom(e.target.value)}
                    placeholder={user || 'your-pharmacy@gmail.com'}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="smtp-from-name">Sender Display Name</Label>
                  <Input
                    id="smtp-from-name"
                    value={fromName}
                    onChange={(e) => setFromName(e.target.value)}
                    placeholder="Metapharsic PharmaCare"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between rounded-lg border p-3 bg-muted/30">
                <div>
                  <p className="text-sm font-medium">Enable Outbound Email Delivery</p>
                  <p className="text-xs text-muted-foreground">
                    When disabled, Forgot Password email OTPs are blocked instead of silently failing.
                  </p>
                </div>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={enabled}
                    onChange={(e) => setEnabled(e.target.checked)}
                    className="h-4 w-4 accent-emerald-600 rounded"
                  />
                  <span className="text-sm font-medium">{enabled ? 'Enabled' : 'Disabled'}</span>
                </label>
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <Button type="submit" disabled={saving} className="bg-emerald-600 hover:bg-emerald-700 text-white">
                  {saving ? (
                    <>
                      <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                      Saving...
                    </>
                  ) : (
                    <>
                      <ShieldCheck className="h-4 w-4 mr-2" />
                      Save Gmail SMTP Settings
                    </>
                  )}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2">
                <Send className="h-4 w-4 text-emerald-600" />
                Verify &amp; Send Test Email
              </CardTitle>
              <CardDescription>
                Authenticate against Gmail SMTP and optionally deliver a real test email.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="smtp-test-to">Test Recipient Email (Optional)</Label>
                <Input
                  id="smtp-test-to"
                  type="email"
                  value={testTo}
                  onChange={(e) => setTestTo(e.target.value)}
                  placeholder="mmubeenmohd@gmail.com"
                />
                <p className="text-[11px] text-muted-foreground">
                  Leave empty to verify SMTP login only, or enter an email to receive a live test message.
                </p>
              </div>

              <Button
                type="button"
                variant="outline"
                className="w-full"
                onClick={handleVerifyAndTest}
                disabled={testing || saving}
              >
                {testing ? (
                  <>
                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                    Testing Gmail Connection...
                  </>
                ) : (
                  <>
                    <Send className="h-4 w-4 mr-2" />
                    {testTo.trim() ? 'Verify & Send Test Email' : 'Verify SMTP Connection'}
                  </>
                )}
              </Button>

              {testResult && (
                <div
                  className={`rounded-lg border p-3 text-xs space-y-1 ${
                    testResult.success
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-200'
                      : 'border-red-200 bg-red-50 text-red-900 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-200'
                  }`}
                >
                  <p className="font-semibold flex items-center gap-1.5">
                    {testResult.success ? (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    )}
                    {testResult.success ? 'Connection Verified' : 'Verification Failed'}
                  </p>
                  <p>{testResult.message}</p>
                  {testResult.error && testResult.error !== testResult.message && (
                    <p className="font-mono text-[11px] opacity-90 break-all">{testResult.error}</p>
                  )}
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-amber-600" />
                How to Get a Gmail App Password
              </CardTitle>
            </CardHeader>
            <CardContent className="text-xs text-muted-foreground space-y-2.5">
              <p>
                Google blocks regular Gmail passwords for SMTP. You must generate a 16-character App Password:
              </p>
              <ol className="list-decimal pl-4 space-y-1.5">
                <li>
                  Open your Google Account Security page and ensure <strong>2-Step Verification</strong> is turned <strong>ON</strong>.
                </li>
                <li>
                  Search for <strong>App passwords</strong> (or visit{' '}
                  <span className="font-mono text-foreground">myaccount.google.com/apppasswords</span>).
                </li>
                <li>
                  Create a new App Password named <span className="font-mono text-foreground">Metapharsic Pharmacy</span>.
                </li>
                <li>
                  Copy the generated 16-character password (spaces are stripped automatically) and paste it into <strong>Gmail App Password</strong> on the left.
                </li>
                <li>
                  Click <strong>Save Gmail SMTP Settings</strong>, then run <strong>Verify &amp; Send Test Email</strong>.
                </li>
              </ol>
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Google OAuth (Continue with Google on /login) */}
      <Card>
        <CardHeader>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle className="text-base flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-blue-600" />
                Sign in with Google (Gmail OAuth for SuperAdmin &amp; Staff)
              </CardTitle>
              <CardDescription>
                Allows existing SuperAdmin and pharmacy staff accounts to sign in on{' '}
                <span className="font-mono text-foreground">/login</span> using their verified Gmail account.
              </CardDescription>
            </div>
            {oauthConfig?.isConfigured ? (
              <Badge className="bg-emerald-600 hover:bg-emerald-700 text-white gap-1.5 py-1 px-2.5 w-fit">
                <CheckCircle2 className="h-3.5 w-3.5" />
                Google Sign-In Active
              </Badge>
            ) : (
              <Badge variant="outline" className="gap-1.5 py-1 px-2.5 w-fit">
                <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
                OAuth Not Configured
              </Badge>
            )}
          </div>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSaveOAuth} className="space-y-4">
            <div className="rounded-lg border bg-muted/30 p-3 text-xs space-y-1">
              <p className="font-medium text-foreground">Authorized Redirect URI (copy into Google Cloud Console):</p>
              <p className="font-mono text-[11px] break-all select-all text-emerald-700 dark:text-emerald-400">
                {typeof window !== 'undefined'
                  ? `${window.location.origin}/api/auth/callback/google`
                  : 'https://pharmacy.metapharsic.cloud/api/auth/callback/google'}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="google-client-id">Google OAuth Client ID</Label>
                <Input
                  id="google-client-id"
                  value={oauthClientId}
                  onChange={(e) => setOauthClientId(e.target.value)}
                  placeholder="xxxxxxxxxxxx-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx.apps.googleusercontent.com"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="google-client-secret" className="flex items-center justify-between">
                  <span>Google OAuth Client Secret</span>
                  {oauthConfig?.hasClientSecret && (
                    <span className="text-[11px] font-normal text-emerald-600">Secret saved</span>
                  )}
                </Label>
                <div className="relative">
                  <Input
                    id="google-client-secret"
                    type={showClientSecret ? 'text' : 'password'}
                    value={oauthClientSecret}
                    onChange={(e) => setOauthClientSecret(e.target.value)}
                    placeholder={
                      oauthConfig?.hasClientSecret
                        ? 'Leave blank to keep existing Client Secret'
                        : 'GOCSPX-...'
                    }
                    className="pr-10"
                  />
                  <button
                    type="button"
                    onClick={() => setShowClientSecret((prev) => !prev)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    aria-label={showClientSecret ? 'Hide secret' : 'Show secret'}
                  >
                    {showClientSecret ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-1">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={oauthEnabled}
                  onChange={(e) => setOauthEnabled(e.target.checked)}
                  className="h-4 w-4 accent-emerald-600 rounded"
                />
                <span className="text-sm font-medium">Enable &ldquo;Continue with Google&rdquo; on Login</span>
              </label>

              <Button type="submit" disabled={savingOAuth} variant="outline">
                {savingOAuth ? (
                  <>
                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                    Saving Google OAuth...
                  </>
                ) : (
                  <>
                    <ShieldCheck className="h-4 w-4 mr-2" />
                    Save Google Sign-In Settings
                  </>
                )}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* SuperAdmin 2FA QR Setup */}
      <Card>
        <CardContent className="pt-6">
          <MfaQrSetupCard
            title="SuperAdmin Two-Factor Authentication (2FA QR Code)"
            description="Scan this QR code with Google Authenticator, Microsoft Authenticator, or Authy for your SuperAdmin account."
          />
        </CardContent>
      </Card>
    </div>
  )
}
