# Project Scope Statement
**Metapharsic PharmaCare**  
*Updated: December 10, 2026*

## In Scope (Implemented)
- **Platform Control Plane (`/platform`):** Multi-tenant chemist onboarding, user governance, IAM policy rules, sidebar delegation, geo-political zones, sovereign cloud nodes, subscriptions, WhatsApp provisioning, Gmail SMTP & Google OAuth setup, and 2FA QR management.
- **Store Operations:** Product master & HSN/GST catalog, batch/expiry/rack inventory, POS (`/pos`, `/pos2`), purchase orders & AI bill scanner (`/purchases/scan`), prescriptions, refills, doctors/commissions, customers/credit notes, double-entry finance, and statutory GST/compliance reports.
- **Security & Recovery:** Gmail SMTP OTP password recovery (`/reset-password`), passwordless Gmail OTP login (`/api/auth/email-otp`), Google OAuth, and per-user TOTP 2FA QR codes (`/settings` & `/platform`).

## Out of Scope (Current Release)
- Native iOS/Android mobile binaries (web responsive UI + PWA camera scanning are supported).
- Direct automated e-way bill government portal submission (GSTR-1/3B and ZATCA exports are generated for filing).
- Unattended hardware IoT MQTT broker provisioning (broker host/credentials require per-site configuration).
