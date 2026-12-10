# Documentation & Implementation Gap Analysis

**Project:** Metapharsic PharmaCare — Multi-Tenant Enterprise Pharmacy Management System  
**Analysis Date:** December 10, 2026  
**Live Production URL:** `https://pharmacy.metapharsic.cloud` (VPS PM2 `metapharsic-pharmacy`, port `3005`)  
**Repository:** `metapharsic/Metapharsic_Pharmacy` (branch `main`)

---

## 1. Live Codebase Baseline (Verified Inventory)

| Metric | Live Codebase Count | Legacy Docs Claim | Gap Status |
|---|---:|---|---|
| **Next.js API Route Handlers** (`src/app/api/**/route.ts`) | **189** | ~30 generic `/v1/*` routes | Severely under-documented |
| **App Router Pages** (`src/app/**/page.tsx`) | **71** | Generic single-store screens | Missing POS2, Platform, Camera, Refills, GST, Finance |
| **Prisma Models** (`prisma/schema.prisma`) | **63** | ~12 generic SQL tables (`drugs`, etc.) | Schema mismatch in `Database_Design_ER_Diagrams.md` |
| **Prisma Enums** (`prisma/schema.prisma`) | **26** | 4–5 enums | Missing territory, tax, ledger, serialization enums |
| **Unit / Component Test Files** (`src/**/*.test.{ts,tsx}`) | **143** | Generic test templates | `TEST_READY.md` covers Purchase Scan only (53 tests) |
| **Domain Libraries** (`src/lib/*`) | **45 modules** | 6–8 core modules | Missing Cloud, Territory, Vision, Camera, Tally, WhatsApp |
| **Roles & Permissions** | **8 roles / 63 permissions** | 5 roles (`admin`, `pharmacist`, `nurse`, `procurement`, `auditor`) | `RBAC_Matrix.md` outdated |
| **SuperAdmin Login ID** | **`metapharsic@gmail.com`** | `admin@pharmacare.local` / `superadmin@pharmacare.local` | Updated in code/DB; stale in `.md` files |

---

## 2. Categorized Gap Summary Across All 68 `.md` Files

### Category A: Empty / Placeholder Stub Files (9 files, 67–110 bytes each)
1. `documentation/Project_Requirements_BRD.md` (80 B)
2. `documentation/Project_Requirements_SRS.md` (106 B)
3. `documentation/Scope_Statement.md` (103 B)
4. `documentation/Stakeholder_Analysis.md` (67 B)
5. `documentation/User_Stories_Product_Backlog.md` (101 B)
6. `documentation/Use_Case_Documents.md` (103 B)
7. `documentation/Data_Privacy_Policy.md` (79 B)
8. `documentation/FDA_21CFR_Part11_Compliance_Notes.md` (110 B)
9. `documentation/HIPAA_Compliance_Documentation.md` (79 B)

**Resolution:** Populate all 9 with real requirements, actors, compliance controls, and implemented system mappings.

### Category B: Implemented Features Missing or Marked "Future" in Docs
1. **Multi-Tenant Organizations & 6 Sovereign Territories (`IN`, `SA`, `OM`, `BH`, `QA`, `MV`):**
   - `Release_Notes_Changelog.md` listed multi-store support as "Upcoming Q1 2027", while multi-tenant `Organization` + `Branch` isolation, `GeoPoliticalZone`, `SovereignCloudNode`, ZATCA Phase 2 / GCC VAT, and Indian GST/DPCO are live.
2. **Authentication, Gmail Link & 2FA QR Setup:**
   - Implemented: NextAuth v4 JWT (`Credentials` + `email-otp` + dynamic `GoogleProvider`), Gmail SMTP via `system_settings` (`category: 'smtp'`) with `metapharsic@gmail.com`, Forgot Password OTP with HTTP `503` guard, and RFC 6238 TOTP 2FA QR Code setup (`GET/POST /api/user/mfa` + `MfaQrSetupCard`) for SuperAdmin and all onboarded chemist entities.
   - Docs Gap: `Security_Architecture_Document.md`, `README-DEPLOYMENT.md`, and `Environment_Setup_Documentation.md` referenced old `admin@pharmacare.local`, SendGrid/Twilio, and port `5888`.
3. **AI Purchase Bill Scanner & Strip Vision Pipeline:**
   - Implemented in `src/lib/scanner/`, `src/lib/vision/`, `/purchases/scan` (documented in `PROJECT.md`, `TEST_INFRA.md`, `TEST_READY.md`, but absent from `documentation/README.md`, `Release_Notes_Changelog.md`, and `API_Documentation.md`).
4. **POS2 Keyboard-First Split Matrix, Camera Cash-Drawer Audit & WhatsApp Refills:**
   - Implemented in `/pos2`, `/pos-camera`, `/settings/camera-drawer`, `/refills`, `src/lib/whatsapp/`, `src/lib/retention/`, `src/lib/camera/`. Absent from functional module docs.
5. **Double-Entry Finance, Receipt Vouchers (F6), Tally Export & Period Lock:**
   - Implemented in `/finance/*`, `src/lib/finance/`, `src/lib/tally/`, `src/lib/vouchers/`. Absent from `Database_Design_ER_Diagrams.md` and `API_Documentation.md`.
6. **Platform Control Plane (`/platform` — 12 Tabs):**
   - Monitoring, Users, IAM, Sidebar, GeoZones, Shops, Subscriptions, Financials, WhatsApp, Cloud, Gmail & Email SMTP, Global Drug Directory.

### Category C: Defect & Issue Logs Out of Sync
- `documentation/Bug_Defect_Reports.md` contained only an empty template row (`BUG-001 | [Title]`), missing the 7 `tests/BugList.xlsx` product/inventory defects (fixed in `e5cc15f` / `d1cf71e`) and the Forgot Password / Gmail SMTP / MFA QR fixes.
- `documentation/Known_Issues_Log.md` lacked current operational notes (Google Cloud OAuth Client ID/Secret requirement in `/platform?tab=smtp`, and 1 pre-existing test arg mismatch in `src/app/api/products/import/route.test.ts`).

### Category D: Architecture & Graphify Diagrams (`documentation/graphify/`)
- `documentation/graphify/README.md` and 11 graph files under `documentation/graphify/graphs/` reflect the October 25, 2026 snapshot prior to Sovereign Territories, Purchase Bill Scanning, Platform Gmail/OAuth/2FA QR, and Camera Drawer modules. Marked for incremental refresh alongside `PROGRESS.md`.

---

## 3. Updated Documentation Index (December 10, 2026)
- Added `documentation/GAP_ANALYSIS.md`.
- Populated all 9 stub files (`Project_Requirements_BRD.md`, `Project_Requirements_SRS.md`, `Scope_Statement.md`, `Stakeholder_Analysis.md`, `User_Stories_Product_Backlog.md`, `Use_Case_Documents.md`, `Data_Privacy_Policy.md`, `FDA_21CFR_Part11_Compliance_Notes.md`, `HIPAA_Compliance_Documentation.md`).
- Updated `README-DEPLOYMENT.md`, `documentation/README.md`, `documentation/Release_Notes_Changelog.md`, `documentation/Bug_Defect_Reports.md`, `documentation/Known_Issues_Log.md`, `documentation/Security_Architecture_Document.md`, `documentation/RBAC_Matrix.md`, `documentation/API_Documentation.md`, and `documentation/Database_Design_ER_Diagrams.md`.
