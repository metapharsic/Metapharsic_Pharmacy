# Data Privacy Policy (GDPR / India DPDP Act 2023)
**Metapharsic PharmaCare**  
*Updated: December 10, 2026*

## 1. Scope & Data Residency
- Applies to all tenant organizations, branch staff, prescriber records, and patient/customer records processed in Metapharsic PharmaCare.
- Sovereign territory routing (`IN`, `SA`, `OM`, `BH`, `QA`, `MV`) enforces regional data residency and cross-border egress policies via `GeoPoliticalZone` and `SovereignCloudNode`.

## 2. Data Minimization & Isolation
- Strict multi-tenant isolation (`organizationId` and `branchId`) enforced on API queries, reports, and backups.
- Sensitive credentials (SMTP passwords, Google OAuth secrets, TOTP secrets, bcrypt password hashes) are never returned in public API responses (`hasPassword` / `hasClientSecret` booleans only).
- OTP tokens (`passwordResetToken`, `LOGIN_EMAIL_OTP`) are stored as SHA-256 hashes with short expirations (10–15 minutes) and attempt limits.

## 3. Audit & Retention
- All authentication, password reset, MFA changes, clinical dispensing, and financial mutations are recorded in `AuditLog` (`src/app/api/audit`).
- SuperAdmin support access (`support-mode`) is explicitly audited.
