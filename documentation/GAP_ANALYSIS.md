# Documentation & Implementation Gap Analysis

**Project:** Metapharsic PharmaCare — Multi-Tenant Enterprise Pharmacy Management System  
**Analysis Date:** December 10, 2026  
**Live Production URL:** `https://pharmacy.metapharsic.cloud` (VPS PM2 `metapharsic-pharmacy`, port `3005`)  
**Repository:** `metapharsic/Metapharsic_Pharmacy` (branch `main`)

---

## 1. Live Codebase Baseline (Verified Inventory)

| Metric                                                     |          Live Codebase Count | Legacy Docs Claim                                                  | Gap Status                                                |
| ---------------------------------------------------------- | ---------------------------: | ------------------------------------------------------------------ | --------------------------------------------------------- |
| **Next.js API Route Handlers** (`src/app/api/**/route.ts`) |                      **189** | ~30 generic `/v1/*` routes                                         | Severely under-documented                                 |
| **App Router Pages** (`src/app/**/page.tsx`)               |                       **71** | Generic single-store screens                                       | Missing POS2, Platform, Camera, Refills, GST, Finance     |
| **Prisma Models** (`prisma/schema.prisma`)                 |                       **63** | ~12 generic SQL tables (`drugs`, etc.)                             | Schema mismatch in `Database_Design_ER_Diagrams.md`       |
| **Prisma Enums** (`prisma/schema.prisma`)                  |                       **26** | 4–5 enums                                                          | Missing territory, tax, ledger, serialization enums       |
| **Unit / Component Test Files** (`src/**/*.test.{ts,tsx}`) |                      **143** | Generic test templates                                             | `TEST_READY.md` covers Purchase Scan only (53 tests)      |
| **Domain Libraries** (`src/lib/*`)                         |               **45 modules** | 6–8 core modules                                                   | Missing Cloud, Territory, Vision, Camera, Tally, WhatsApp |
| **Roles & Permissions**                                    | **8 roles / 63 permissions** | 5 roles (`admin`, `pharmacist`, `nurse`, `procurement`, `auditor`) | `RBAC_Matrix.md` outdated                                 |
| **SuperAdmin Login ID**                                    |  **`metapharsic@gmail.com`** | `admin@pharmacare.local` / `superadmin@pharmacare.local`           | Updated in code/DB; stale in `.md` files                  |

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
- `documentation/Known_Issues_Log.md` lacked current operational notes (Google Cloud OAuth Client ID/Secret requirement in `/platform?tab=smtp`; `import/route.test.ts` 3rd-arg assertion mismatch was subsequently fixed in `Known_Issues_Log.md` & `route.test.ts`).

### Category D: Architecture & Graphify Diagrams (`documentation/graphify/`)

- Regenerated `documentation/graphify/graphs/*.md` and `viewer.html` via `npm run graphify` directly from the live `src/**` and `prisma/schema.prisma` codebase.

---

## 3. Updated Documentation Index (December 10, 2026)

- Added `documentation/GAP_ANALYSIS.md`.
- Populated all 9 stub files (`Project_Requirements_BRD.md`, `Project_Requirements_SRS.md`, `Scope_Statement.md`, `Stakeholder_Analysis.md`, `User_Stories_Product_Backlog.md`, `Use_Case_Documents.md`, `Data_Privacy_Policy.md`, `FDA_21CFR_Part11_Compliance_Notes.md`, `HIPAA_Compliance_Documentation.md`).
- Updated `README-DEPLOYMENT.md`, `documentation/README.md`, `documentation/Release_Notes_Changelog.md`, `documentation/Bug_Defect_Reports.md`, `documentation/Known_Issues_Log.md`, `documentation/Security_Architecture_Document.md`, `documentation/RBAC_Matrix.md`, `documentation/API_Documentation.md`, and `documentation/Database_Design_ER_Diagrams.md`.

---

## 4. Chemist Onboarding + SuperAdmin Gap Analysis (22 December 2026)

Code read at commit `cb91ed7`. Found by reading code. Not clicked on live site. C1–C6 fixed and on live 22 Dec 2026. L1–L3 fixed and on live 22 Dec 2026. L6, L11, S1, S2, S3 fixed in code, not on live yet. The rest is open.

### 4.1 Critical (fix first)

| #   | Gap                                             | What happen                                                                                                                                                                                                                                                                                                                                                                                                                           | Where                                                                                                    |
| --- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| C1  | Password saved as plain text                    | Every password set or reset by admin is stored readable, and shown in Users tab. DB leak = all shops open. **FIXED 22 Dec 2026, on live.** Nothing stores or shows passwords now. Old saved rows: deleted on live 22 Dec (89 rows). On other DBs run `npx tsx scripts/purge-credential-vault.ts --confirm`.                                                                                                                           | `api/platform/users/route.ts`, `api/users/[id]/route.ts`, `api/platform/organizations/[id]/route.ts:202` |
| C2  | Login lockout not work from login page          | Login page checks password at `/api/login-threads` first. That route never counts wrong tries. Attacker can guess forever. **FIXED 22 Dec 2026, on live.** Login page, direct login and authenticator setup share one counter (`lib/auth/login-lockout.ts`). Locks SuperAdmin too; SuperAdmin can still enter with email code. Wrong 6-digit codes still not counted.                                                                 | `lib/auth/multi-thread-login-service.ts`, `components/auth/login-form.tsx`                               |
| C3  | "Auto-Provision All Admins" button is dangerous | One click sets ALL shops to INR / GST 18 / India zone settings, overwrites real WhatsApp token with fake one, invents phone numbers. WhatsApp "reprovision" does same. A shop **owner** can call the first one too, not only SuperAdmin. **FIXED 22 Dec 2026, on live.** SuperAdmin only. Adds missing settings only, tax and currency from shop country, no fake phone or token. EOD report no longer falls back to a sample number. | `lib/provisioning/bulk-admin-provisioner.ts`, `api/platform/provision-all-admins/route.ts:15`            |
| C4  | Gulf shop can get India GST                     | Shop country is saved as "Sultanate of Oman". Tax code only knows "Oman", so falls back to India. Hits any branch with no legal entity: new shop made from Users tab, and every 2nd branch a shop adds itself. **FIXED 22 Dec 2026, on live.** One country lookup (`lib/territory/country-code.ts`). New shops and new branches get legal entity in own country.                                                                      | `lib/tax/tax-rule-service.ts:40,71`, `api/branches/route.ts`                                             |
| C5  | `db:sync-saas` adds false India company         | Same name mismatch. Each sync gives Gulf shops an extra India legal entity. **FIXED 22 Dec 2026, on live.** Sync uses same lookup, never guesses India, warns when a Gulf shop has an India entity.                                                                                                                                                                                                                                   | `prisma/seeds/organization.ts:82,127`                                                                    |
| C6  | Staff logins on made-up emails                  | Creates `code.manager@`, `.pharmacist@`, `.cashier@` on owner's email domain. If owner uses gmail, that mailbox may belong to a stranger, who can request an email login code. All three share owner's first password. **FIXED 22 Dec 2026, on live.** Only owner login is created. Logins already made on live are still there.                                                                                                      | `lib/organization/org-service.ts:412`                                                                    |

### 4.2 Logic breakers

| #   | Gap                                                      | What happen                                                                                                                                                                                                                                                                                                               |
| --- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| L1  | "Must change password" is never checked                  | Flag is saved, no code reads it at login. Screen says owner must change. Not true. **FIXED 22 Dec 2026 and on live.** User with the flag must set own password on `/change-password` before any page or API works. SSO-only users skip it.                                                                                |
| L2  | Subscription expiry does nothing                         | Only SUSPENDED blocks login. Expired date or EXPIRED status = shop keep working free. **FIXED 22 Dec 2026 and on live.** Blocks login and open sessions 7 days after end date (`SUBSCRIPTION_GRACE_DAYS`), or at once when status is EXPIRED. Owner and manager see a warning from 7 days before. No end date = no block. |
| L3  | Suspend does not kick out logged-in users                | Status is checked only at login. Session lasts up to 30 days. **FIXED 22 Dec 2026 and on live.** Checked on every request (`lib/auth/account-access.ts`); open screens are sent to login within 1 minute. Forgot-password no longer switches a deactivated user back on.                                                  |
| L4  | Shop is open before "Activate"                           | Create tenant sets org ACTIVE, so login works before owner acceptance and go-live.                                                                                                                                                                                                                                        |
| L5  | Failed "Create tenant" gets stuck                        | Steps are not one transaction. Fail half way = shop row stays, retry says "store code already in use".                                                                                                                                                                                                                    |
| L6  | Turn on Geo-fencing = every shop locked out              | Compares "SULTANATE OF OMAN" with code "OM". Never match. SuperAdmin not affected. **FIXED 22 Dec 2026 in code, not on live.** Name is turned into code first. Unknown country is not blocked. Gate checks only the shop's registered country, not where the person sits.                                                 |
| L7  | Two side doors skip onboarding                           | "Onboard Chemist Shop" button and Users tab make live shop with no documents, no review, no country launch check.                                                                                                                                                                                                         |
| L8  | Document checks stop at approval                         | Document can be rejected or expire after approval, "Create tenant" still works.                                                                                                                                                                                                                                           |
| L9  | Plan limits only shown                                   | User and branch limits are not enforced on create.                                                                                                                                                                                                                                                                        |
| L10 | Same person can create, submit, approve                  | No second-person check.                                                                                                                                                                                                                                                                                                   |
| L11 | Recording payment or making licence key sets shop ACTIVE | Suspended or closed shop comes back by itself. **FIXED 22 Dec 2026 in code, not on live.** Payment on a suspended shop adds the days but shop stays suspended. Closed shop refuses payment and activate.                                                                                                                  |

### 4.3 Sync problems

| #   | Two places that disagree                                                                                                                                                                                                                               |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| S1  | Suspend / activate in Shops tab changes org only. Onboarding case and app subscription keep old status. **FIXED 22 Dec 2026 in code, not on live.** All `/platform` changes go through `lib/platform/tenant-subscription-service.ts`, one transaction. |
| S2  | Payment, licence key, +365 days change org expiry only. App subscription end date stays old, so Owner Console shows wrong renewals. **FIXED 22 Dec 2026 in code, not on live.** Same service.                                                          |
| S3  | Plan change in Shops tab does not change app plan. Revenue number wrong. **FIXED 22 Dec 2026 in code, not on live.** Plan row follows shop plan and country. Old mismatches stay until next change. Connect apps panel still changes the app only.     |
| S4  | Edit shop country / GSTIN / licence does not update legal entity. Tax keeps old value.                                                                                                                                                                 |
| S5  | Users tab "new entity" makes no legal entity and no subscription. Shop missing from revenue and country counts.                                                                                                                                        |
| S6  | "Online now" has two meanings: Owner Console uses last activity, Monitoring and Geo tab use last login.                                                                                                                                                |
| S7  | Create tenant writes zone name into branch State ("Oman", "India"). Real state from form lost on branch, and this goes into e-invoice and GST reports.                                                                                                 |

### 4.4 On screen but not real / not working

| #   | Item                                                                                                                                                        |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| N1  | IAM rules saved but never used: password rules, password expiry, idle timeout, force 2FA (SuperAdmin and owner), IP whitelist, single login, Ramadan hours. |
| N2  | Per-user "IP restriction" switch: saved, never checked.                                                                                                     |
| N3  | Sovereign Cloud tab: VPC, HSM key rotate, failover, quarantine only write text to DB. No real server changes.                                               |
| N4  | Cloud pilot and topology API open without login.                                                                                                            |
| N5  | 1-click form says "15+ drugs, batches" and success message says 14 medicines. Real number is 0.                                                             |
| N6  | `/platform?tab=onboarding` link opens Monitoring. Not in allowed list, and no sidebar link.                                                                 |
| N7  | WhatsApp tab badge "16 TENANTS" is hard-coded.                                                                                                              |
| N8  | "Trial (14 days)" gives 365 days.                                                                                                                           |
| N9  | Payment screen always INR 2999, also for Gulf shops.                                                                                                        |
| N10 | Business type Chain / Hospital is saved, then ignored.                                                                                                      |

### 4.5 Missing features

- Chemist self sign-up and upload of own documents.
- Email to chemist: login invite, "changes needed", approved, rejected.
- Owner accepts by own login. Today admin types owner's name.
- Licence expiry reminder after go-live, and new licence upload (upload locked once tenant is created).
- Country admin / reviewer role. Today only SuperAdmin.
- Add more branches or legal entities (second country) in onboarding.
- Screen to set plan prices. All start at 0.
- Real payment gateway, invoice to chemist, auto suspend after grace days.
- Fix a wrong admin email after tenant is created, inside the case.

### 4.6 Fix order

1. C1–C6 done. L1, L2, L3 done, on live. L6, L11, S1, S2, S3 done in code, live pending.
2. L4, L5, L7, L8 and S4–S5: one onboarding path, one status, one transaction.
3. N1–N10: make it real or remove from screen.
4. 4.5 features: emails and licence reminders first.
