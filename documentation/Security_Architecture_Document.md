# Security Architecture Document
**Metapharsic PharmaCare**  
*Version: 2.2 | Updated: December 10, 2026*

---

## 1. Security Objectives
- **Confidentiality & Tenant Isolation:** Strict `organizationId` and `branchId` scoping across API routes, database queries, and backups.
- **Integrity:** Atomic `prisma.$transaction` updates for inventory, batches, and double-entry ledgers; append-only `AuditLog`.
- **Availability & Recovery:** Secure Gmail SMTP OTP recovery (`/reset-password`), passwordless Gmail Login OTP (`/api/auth/email-otp`), and automated DB backups.
- **Accountability:** All logins, logouts, MFA changes, SMTP/OAuth updates, and clinical/financial mutations are audited.

---

## 2. Authentication (NextAuth v4 JWT)

| Mechanism | Implementation |
|---|---|
| **Credentials** | Email / username / phone + `bcryptjs` (cost 12) + optional TOTP MFA via `/api/login-threads` |
| **Gmail Login OTP** | `POST /api/auth/email-otp` + `email-otp` `CredentialsProvider` (6-digit SHA-256 hashed OTP, 10-min TTL, max 5 attempts) |
| **Google OAuth** | Dynamic `GoogleProvider` (`src/lib/auth/google-oauth-service.ts`), restricted to active existing users in `users` |
| **Two-Factor Auth (2FA)** | RFC 6238 TOTP (`src/lib/auth/totp-service.ts`), scannable QR setup via `/api/user/mfa` + `MfaQrSetupCard` |
| **Global SuperAdmin** | `metapharsic@gmail.com` (`isSuperAdmin: true`, `mfaEnabled: true`, IAM `enforceMfaForSuperAdmin: true`) |
| **Password & Lockout Policy** | Configurable via Platform IAM (`/api/platform/iam`), failed attempt counter (`failedLoginCount`), `lockedUntil` |

---

## 3. Authorization & Multi-Tenant Guards
- `requireAuth()`: Validates active NextAuth JWT session.
- `requirePermission(code)`: Enforces 8 roles / 63 permissions on API routes.
- `requireSuperAdmin()`: Restricts `/api/platform/*` to `isSuperAdmin === true`.
- `SystemSetting` secrets (`smtp_password`, `clientSecret`) are never returned in `GET` responses (`hasPassword` / `hasClientSecret` flags only).
