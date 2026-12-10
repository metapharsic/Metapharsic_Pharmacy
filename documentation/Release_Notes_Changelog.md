# Release Notes / Changelog
**Metapharsic PharmaCare**  
*Maintained in reverse chronological order (latest first)*

---

## [v2.2.0] — December 10, 2026 — Auth, Gmail Integration, 2FA QR & Product BugList Fixes
- **SuperAdmin Gmail Identity:** Unified Global Platform SuperAdmin login ID to `metapharsic@gmail.com` across production DB, seeds, cloud topology, and reports (`superadmin@pharmacare.local` deactivated).
- **Gmail SMTP & Forgot Password Fix:** `src/lib/auth/email-service.ts` resolves DB `system_settings` (`category: 'smtp'`) with `.env` fallback and returns real `503` errors in production instead of faking OTP delivery. Added `/platform?tab=smtp` UI (`GmailSmtpPanel`) and `/api/platform/email-config`.
- **Gmail Login OTP & Google OAuth:** Added passwordless Gmail Login OTP (`POST /api/auth/email-otp` + `email-otp` NextAuth provider) and dynamic `GoogleProvider` (`GET/PUT /api/platform/google-oauth`) with **Continue with Google (Gmail)** and **Sign in with Gmail OTP Code** on `/login`.
- **2FA QR Code Setup:** Replaced hardcoded `JBSWY3DPEHPK3PXP` in `/api/user/mfa` with real `generateTotpSecret()` + PNG QR code (`qrcode`), reusable `MfaQrSetupCard`, `/settings` Security tab, and `/platform?tab=users` per-user QR setup dialog.
- **Product Form & Inventory Ingestion (`BugList.xlsx`):** Fixed `createProduct` `rackId` relation (`resolveProductRackId`), converted `Unit of Measure *` to a standard pharmacy `<Select>` dropdown, dynamically toggled `Tabs / Caps per Strip` vs `Net Volume / Weight`, auto-formatted `Pack Size`, auto-checked `Prescription required (Rx)` for Schedule `H`/`H1`/`X`, auto-selected active store in initial batch loading, added 0-stock warning, and fixed `optionalNumberField` `NaN` validation.

## [v2.1.0] — November 2026 — AI Bill Scanner, Sovereign Territories & Multi-Tenant Hardening
- **AI Purchase Bill Scanner (`/purchases/scan`):** 4-tier parser (`pdf-parse`, `gemini-2.5-flash`, `tesseract.js`, deterministic mocks), interactive dual-pane review, confirmation barrier, and atomic `prisma.$transaction` stock/AP/GST ITC posting (53/53 E2E tests passing).
- **Sovereign Territories & Cloud Pilot (`/platform`):** Support for 6 territories (`IN`, `SA`, `OM`, `BH`, `QA`, `MV`), ZATCA Phase 2 / GCC VAT, Indian GST/DPCO, geo-political zones, and strict multi-tenant `organizationId` / `branchId` isolation.
- **POS2, Camera Drawer & Refills:** Keyboard-first `/pos2`, cash-drawer camera audit (`/pos-camera`, `/settings/camera-drawer`), WhatsApp provisioning, and automated patient refill retention (`/refills`).

## [v1.0.0] — September–October 2026 — Core Pharmacy ERP & POS Release
- Stock management with FEFO enforcement, batch/expiry tracking, procurement PO/GRN, double-entry finance, Tally export, receipt vouchers, RBAC (8 roles, 63 permissions), and immutable `AuditLog`.
