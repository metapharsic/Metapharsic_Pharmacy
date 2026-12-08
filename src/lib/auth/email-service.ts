import nodemailer from 'nodemailer'

import prisma from '@/lib/db/prisma'

export interface SendEmailOptions {
  to: string
  subject: string
  html: string
  text?: string
  attachments?: Array<{
    filename: string
    content: Buffer | string
    contentType?: string
  }>
}

export interface EmailSmtpConfig {
  host: string
  port: number
  user: string
  password: string
  from: string
  fromName: string
  enabled: boolean
  source: 'database' | 'env' | 'unconfigured'
}

export interface PublicEmailSmtpConfig {
  host: string
  port: number
  user: string
  hasPassword: boolean
  from: string
  fromName: string
  enabled: boolean
  isConfigured: boolean
  source: 'database' | 'env' | 'unconfigured'
}

function isPlaceholderValue(val?: string | null): boolean {
  if (!val) return true
  const lower = val.trim().toLowerCase()
  return (
    lower.length === 0 ||
    lower.includes('your-email') ||
    lower.includes('your-app-password') ||
    lower.includes('changeme') ||
    lower === 'placeholder'
  )
}

export async function getResolvedSmtpConfig(): Promise<EmailSmtpConfig> {
  let dbMap: Record<string, string> = {}
  try {
    const rows = await prisma.systemSetting.findMany({
      where: { category: 'smtp' },
      select: { key: true, value: true },
    })
    dbMap = Object.fromEntries(rows.map((r) => [r.key, r.value]))
  } catch {
    // Fallback to env if DB is unavailable
  }

  const hasDbUser = !isPlaceholderValue(dbMap.smtp_user)
  const hasDbPass = !isPlaceholderValue(dbMap.smtp_password)

  if (hasDbUser && hasDbPass) {
    return {
      host: dbMap.smtp_host?.trim() || 'smtp.gmail.com',
      port: Number(dbMap.smtp_port) || 587,
      user: dbMap.smtp_user.trim(),
      password: dbMap.smtp_password.trim(),
      from: dbMap.smtp_from?.trim() || dbMap.smtp_user.trim(),
      fromName: dbMap.smtp_from_name?.trim() || 'Metapharsic PharmaCare',
      enabled: dbMap.smtp_enabled !== 'false',
      source: 'database',
    }
  }

  const envHost = process.env.EMAIL_SERVER_HOST?.trim() || 'smtp.gmail.com'
  const envPort = Number(process.env.EMAIL_SERVER_PORT) || 587
  const envUser = process.env.EMAIL_SERVER_USER?.trim() || ''
  const envPass = process.env.EMAIL_SERVER_PASSWORD?.trim() || ''
  const envFrom = process.env.EMAIL_FROM?.trim() || envUser || 'noreply@metapharsic.cloud'

  if (!isPlaceholderValue(envUser) && !isPlaceholderValue(envPass)) {
    return {
      host: envHost,
      port: envPort,
      user: envUser,
      password: envPass,
      from: envFrom,
      fromName: 'Metapharsic PharmaCare',
      enabled: true,
      source: 'env',
    }
  }

  return {
    host: dbMap.smtp_host?.trim() || envHost,
    port: Number(dbMap.smtp_port) || envPort,
    user: dbMap.smtp_user?.trim() || '',
    password: '',
    from: dbMap.smtp_from?.trim() || envFrom,
    fromName: dbMap.smtp_from_name?.trim() || 'Metapharsic PharmaCare',
    enabled: false,
    source: 'unconfigured',
  }
}

export async function getPublicSmtpConfig(): Promise<PublicEmailSmtpConfig> {
  const cfg = await getResolvedSmtpConfig()
  const isConfigured =
    cfg.enabled && !isPlaceholderValue(cfg.user) && !isPlaceholderValue(cfg.password)

  return {
    host: cfg.host,
    port: cfg.port,
    user: cfg.user,
    hasPassword: !isPlaceholderValue(cfg.password),
    from: cfg.from,
    fromName: cfg.fromName,
    enabled: cfg.enabled,
    isConfigured,
    source: cfg.source,
  }
}

export async function saveSmtpConfig(input: {
  host: string
  port: number
  user: string
  password?: string
  from: string
  fromName: string
  enabled: boolean
}): Promise<PublicEmailSmtpConfig> {
  const entries: Array<{ key: string; value: string; dataType: string; label: string }> = [
    { key: 'smtp_host', value: input.host.trim(), dataType: 'string', label: 'SMTP Host' },
    { key: 'smtp_port', value: String(input.port), dataType: 'number', label: 'SMTP Port' },
    { key: 'smtp_user', value: input.user.trim(), dataType: 'string', label: 'Gmail / SMTP Username' },
    { key: 'smtp_from', value: input.from.trim(), dataType: 'string', label: 'Sender Email Address' },
    { key: 'smtp_from_name', value: input.fromName.trim(), dataType: 'string', label: 'Sender Display Name' },
    { key: 'smtp_enabled', value: input.enabled ? 'true' : 'false', dataType: 'boolean', label: 'SMTP Enabled' },
  ]

  if (input.password && input.password.trim().length > 0) {
    entries.push({
      key: 'smtp_password',
      value: input.password.trim().replace(/\s+/g, ''),
      dataType: 'string',
      label: 'Gmail App Password',
    })
  }

  await prisma.$transaction(
    entries.map((entry) =>
      prisma.systemSetting.upsert({
        where: { category_key: { category: 'smtp', key: entry.key } },
        create: {
          category: 'smtp',
          key: entry.key,
          value: entry.value,
          dataType: entry.dataType,
          label: entry.label,
        },
        update: {
          value: entry.value,
        },
      })
    )
  )

  return getPublicSmtpConfig()
}

export async function verifySmtpAndSendTest(testTo?: string): Promise<{
  success: boolean
  message: string
  error?: string
}> {
  const cfg = await getResolvedSmtpConfig()
  if (isPlaceholderValue(cfg.user) || isPlaceholderValue(cfg.password)) {
    return {
      success: false,
      message: 'Gmail SMTP credentials are not configured yet.',
      error: 'Missing Gmail address or 16-character App Password.',
    }
  }

  try {
    const transporter = nodemailer.createTransport({
      host: cfg.host,
      port: cfg.port,
      secure: cfg.port === 465,
      auth: {
        user: cfg.user,
        pass: cfg.password,
      },
    })

    await transporter.verify()

    if (testTo && testTo.trim()) {
      await transporter.sendMail({
        from: `"${cfg.fromName}" <${cfg.from || cfg.user}>`,
        to: testTo.trim(),
        subject: 'Metapharsic PharmaCare — Gmail SMTP Test Successful',
        html: `
          <div style="font-family: Arial, sans-serif; max-width: 520px; margin: 0 auto; padding: 20px; border: 1px solid #e2e8f0; border-radius: 8px;">
            <h2 style="color: #0f766e; margin-top: 0;">Gmail SMTP Verified</h2>
            <p>Your Gmail SMTP configuration is active and ready to deliver Password Reset OTPs and platform alerts.</p>
            <p style="font-size: 12px; color: #64748b;">Sender: ${cfg.from || cfg.user} via ${cfg.host}:${cfg.port}</p>
          </div>
        `,
      })
      return {
        success: true,
        message: `SMTP verified and test email sent to ${testTo.trim()}.`,
      }
    }

    return {
      success: true,
      message: `SMTP connection verified for ${cfg.user}.`,
    }
  } catch (err: any) {
    return {
      success: false,
      message: 'Gmail SMTP authentication failed.',
      error: err?.message || String(err),
    }
  }
}

export async function sendEmail({
  to,
  subject,
  html,
  text,
  attachments,
}: SendEmailOptions): Promise<{ success: boolean; simulated?: boolean; error?: string }> {
  const cfg = await getResolvedSmtpConfig()

  if (!cfg.enabled || isPlaceholderValue(cfg.user) || isPlaceholderValue(cfg.password)) {
    console.warn(`[EmailService] Gmail SMTP is not configured. Cannot deliver email to ${to}.`)
    return {
      success: false,
      simulated: true,
      error: 'Gmail SMTP is not configured yet. Please configure a Gmail account and App Password in Platform Control Plane → Gmail & Email Setup.',
    }
  }

  try {
    const transporter = nodemailer.createTransport({
      host: cfg.host,
      port: cfg.port,
      secure: cfg.port === 465,
      auth: {
        user: cfg.user,
        pass: cfg.password,
      },
    })

    await transporter.sendMail({
      from: `"${cfg.fromName}" <${cfg.from || cfg.user}>`,
      to,
      subject,
      text: text || html.replace(/<[^>]+>/g, ''),
      html,
      attachments,
    })

    return { success: true }
  } catch (error: any) {
    console.error('[EmailService] SMTP delivery error:', error?.message || error)
    return {
      success: false,
      error: error?.message || 'SMTP server rejected credentials or failed to send email.',
    }
  }
}
