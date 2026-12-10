# Metapharsic PharmaCare — Deployment & Operations Guide

A multi-tenant enterprise pharmacy ERP, POS, and sovereign territory platform built with **Next.js 14.2.5 (App Router)**, **TypeScript**, **Tailwind CSS**, **PostgreSQL**, and **Prisma ORM**.

---

## 🌐 Live Production Environment (VPS)

- **Public URL:** `https://pharmacy.metapharsic.cloud`
- **Local App Port:** `3005` (`pm2` process `5` — `metapharsic-pharmacy`)
- **App Directory:** `/u01/apps/metapharsic_pharmacy`
- **Database:** PostgreSQL (`pharmacare_dev` / configured `DATABASE_URL`)
- **Global Platform SuperAdmin:** `metapharsic@gmail.com` (2FA TOTP enabled + Gmail OTP + Google OAuth ready)

### Standard VPS Deployment Commands
```bash
cd /u01/apps/metapharsic_pharmacy
git pull origin main
npm run build
pm2 reload 5
pm2 status 5
```

---

## 🚀 Local Development Setup

### 1. Install Dependencies
```bash
npm install
```

### 2. Environment Variables (`.env`)
```env
DATABASE_URL="postgresql://postgres:postgres@localhost:5432/pharmacare_dev?schema=public"
NEXTAUTH_SECRET="your-32char-minimum-secret"
NEXTAUTH_URL="http://localhost:3005"

# Optional .env fallback for Gmail SMTP (can also be configured in /platform?tab=smtp)
EMAIL_SERVER_HOST="smtp.gmail.com"
EMAIL_SERVER_PORT=587
EMAIL_SERVER_USER="metapharsic@gmail.com"
EMAIL_SERVER_PASSWORD="your-16-char-app-password"
EMAIL_FROM="metapharsic@gmail.com"

# Optional .env fallback for Google OAuth (can also be configured in /platform?tab=smtp)
GOOGLE_CLIENT_ID=""
GOOGLE_CLIENT_SECRET=""
```

### 3. Initialize Database & Seed
```bash
npx prisma generate
npx prisma db push
npm run db:seed
```

### 4. Start Development Server
```bash
npm run dev
```

---

## 🔐 Gmail SMTP, Google OAuth & 2FA Configuration
1. **Gmail SMTP (Forgot Password & Gmail Login OTP):** Configured in `/platform?tab=smtp` (stored in `system_settings` under `category: 'smtp'`) with `.env` fallback. Supports live connection verification and test email delivery.
2. **Google Sign-In (OAuth):** Add `https://pharmacy.metapharsic.cloud/api/auth/callback/google` as an Authorized Redirect URI in Google Cloud Console and save Client ID & Secret in `/platform?tab=smtp`.
3. **2FA Authenticator QR Code:** Available in `/settings` (Security tab) for all entities and in `/platform?tab=smtp` & `/platform?tab=users` for SuperAdmin and onboarded chemist users.
