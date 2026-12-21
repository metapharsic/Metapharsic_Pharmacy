# Metapharsic Multi-App SaaS — Design, Gaps & Roadmap

*Prepared: 21 December 2026. Sources: `Project_Requirement/Metapharsic_Multi_Application_SaaS_Planning_Workbook.docx` + audit of the live codebase.*

This doc turns the planning workbook into concrete work. It says what exists in the code today, what is missing, the target design, and the phased list of points to work on.

> Tax rates, e-invoice rules and pharmacy regulations named here are **planning assumptions**. Each country must be confirmed with local advisers before go-live (workbook §5, §25).

---

## 0. Status check vs workbook §1–§2 (updated 21 Dec 2026, 20:30 IST — Phases 0–7 built)

Legend: ✅ done · 🟡 partly · ❌ missing

### 0.1 Objectives (workbook §1)

| Objective | Status | What exists | What we lack |
|---|---|---|---|
| One SaaS ecosystem | ✅ | `Application` registry; per-app API keys, shared login (launch code), subscriptions per app, audit + heartbeat gateway; `/platform` → Connect apps; app switcher in top bar | SmartMart AI / ETP product code itself is built in their own repos (not started) |
| Country readiness | 🟡 | `Country` table, plans in local currency; versioned tax rules for IN/OM/BH/SA with rate history; engine tests for all 4 | Rules await local reviewer sign-off; ZATCA/IRP built but not yet tested against the live sandboxes; OM/BH/SA not launched (gate in /platform) |
| Customer separation | ✅ | Tenant key required on 5 tables; RLS on 28 tables (org + branch-owned); tenant lock set automatically for every request of a signed-in tenant user; 25 isolation tests pass; 3 leaks fixed | DB login must be a normal role, not `postgres` superuser, or RLS is skipped |
| Territory operations | ✅ | Settings → Territories & Zones: build region → territory → zone, set managers, put branches in zones; managers see only their zones' branches | Done: Reports → Consolidated groups by region / territory / zone / branch (Phase 5) |
| Operational completeness | 🟡 | POS, purchase, stock, batches, finance, GST reports work (India) | 27 test suites + 19 type errors failing (old); no UAT sign-off |
| Extensibility | ✅ | New app/country/rate = add rows (country, tax rule version, FX) — no code change | Country invoice packs and e-invoice providers are code (one per country); new country = new pack |
| Reliability | 🟡 | Monitoring, per-app heartbeat, security centre; `npm run dr:test` backup + restore test and `npm run load:test`, results in `/platform` → Scale | Schedule dr:test daily on live; no push alert (e-mail/WhatsApp) when an app goes OFFLINE |

### 0.2 Principles (workbook §2)

| Principle | Status | Gap |
|---|---|---|
| Shared platform, separate apps | ✅ | Each app = own deployment + DB; platform gives login (one-time launch code), plans, audit, health via `/api/platform/app-gateway/*` with per-app keys |
| Tenant owns many legal entities/branches | ✅ | `LegalEntity` model, each org backfilled |
| Country ≠ tenant | ✅ | Country sits on legal entity, not org |
| Territory/zone configurable | ✅ | Done (Settings → Territories & Zones) |
| Tax rules versioned, rule stamped on each transaction | ✅ | `TaxRule` versions + `TransactionTaxLine` with `taxRuleId` on every sale, purchase and return |
| Platform admins no automatic access to business data | 🟡 | Support-mode exists, but `isSuperAdmin` bypasses scope in 117 API checks |
| Currency + legal entity on every financial record, FX for consolidation | 🟡 | Done on `Sale`, `Purchase`, `Voucher` + tax lines; `FxRate` with source/date; consolidated report converts per day and never adds currencies raw | INR↔USD rate still to be entered by owner |
| No compliance claim without local review | ✅ | Country launch blocked until reviewer signs (D22) |

### 0.3 New risks found today

| Risk | Status |
|---|---|
| Old integration tests wiped the dev database (likely why users vanished) | ✅ fixed — now run only with `TEST_DATABASE_URL` |
| `schema.prisma` was behind the real DB (4 tables, 17 columns missing) | ✅ fixed — added, no data lost |
| Default passwords in a **public** GitHub repo | ❌ change passwords on live; consider making repo private |
| Launcher marks good build as failed → slow dev mode | ✅ fixed; launcher now also syncs schema, Prisma client and RLS |
| Old scripts use `superadmin@pharmacare.local` (does not exist) | ❌ clean up scripts; real login is `metapharsic@gmail.com` |

### 0.4 Next work, in order
1. ~~Phase 1 close-out~~ ✅ done 21 Dec: tenant lock in all routes, territory/zone UI, app registry + heartbeat, launcher.
2. Super-admin scope: read business data only through logged support-mode.
3. ~~Phase 2 tax engine~~ ✅ done 21 Dec: versioned rules, tax lines on all postings, currency/legal entity, FX.
4. ~~Phase 3 onboarding~~ ✅ done 21 Dec: onboarding cases, country forms + documents, review workflow, tenant creation with legal entity + plan, `/platform` → Onboarding.
5. ~~Phase 4 country launch build~~ ✅ done 21 Dec: 3-decimal OMR/BHD, bilingual country invoices, ZATCA Phase 2 + IRP e-invoicing, Settings → E-invoicing, `/platform` country launch gate.
6. ~~Phase 5 owner console & finance~~ ✅ done 21 Dec: app health/maintenance, users by app/tenant/country, tenants, subscription MRR (FX), security centre, consolidated profit by country/territory.
7. ~~Phase 6 + 7~~ ✅ done 21 Dec: app integration kit (keys, shared login, entitlements, audit), tenant app roles; dedicated DB per tenant + move tool, data residency, enterprise SSO (OIDC), backup/restore test, load test.
8. Oman pilot: onboard first Oman chemist, reviewer sign-off, approve OM tax rules, then press Launch. Then Bahrain, then Saudi (ZATCA onboarding per unit).
9. Start SmartMart AI / ETP in their own repos using the app gateway (see IMPLEMENTATION_BASELINE §15 Phase 6).

| Phase | Progress |
|---|---|
| 0 Decide | ✅ 100% |
| 1 Foundation | ✅ 100% (needs non-superuser DB role in prod) |
| 2 Tax engine | ✅ 100% (rules await local sign-off) |
| 3 Onboarding | ✅ 100% (country forms await local sign-off; no self-service sign-up yet) |
| 4 Country launch | 🟡 build 100%; India live; OM/BH/SA wait for sign-off + pilot |
| 5 Owner console & finance | ✅ 100% (app health + maintenance, tenants, MRR, security centre, consolidated profit) |
| 6 More apps | ✅ platform side 100% (keys, shared login, plans, audit, health); app products themselves not started |
| 7 Scale | ✅ 100% tools + tests (dedicated DB + move, residency, enterprise SSO, backup/restore test, load test); schedule backups on live |

---

## 1. Where we are today (audit)

| Area | Status in code | Where |
|---|---|---|
| Pharmacy app (POS, purchases, OCR bill scan, batches, expiry, returns, GST, finance, Tally, WhatsApp) | **Built** — 63 Prisma models, ~189 API routes | `src/app`, `src/lib`, `prisma/schema.prisma` |
| Owner console | **Partial** — orgs, subscriptions, IAM, monitoring, geo-zones; pharmacy-only | `src/app/(dashboard)/platform`, `src/lib/platform` |
| Country config (IN, SA, OM, BH, QA, MV) | **Partial** — currency + VAT/GST profiles, but hard-coded in TypeScript | `src/lib/territory/territory-config.ts`, `sovereign-tax-service.ts` |
| Saudi ZATCA | **Simulator only** | `src/lib/cloud/zatca-sandbox-simulator.ts` |
| Subscriptions / licence | **Partial** — plan is a string on `Organization`; licence in `OrganizationSetting` keys | `platform-licensing-service.ts` |
| Tenant isolation | **Weak** — `organizationId` is optional on many models; no DB row-level security | `prisma/schema.prisma` |

## 2. Gaps vs. workbook (points to work on)

| # | Gap | Why it matters | Workbook ref |
|---|---|---|---|
| G1 | No **Application registry** (Pharmacy, SmartMart AI, ETP) | Owner can't see apps side by side, health or users per app | §3, §11 |
| G2 | No **LegalEntity** model; country/tax IDs sit on `Organization` and `Branch` | One tenant can't own entities in two countries cleanly | §4 |
| G3 | No **Region → Territory → Zone** tables; `Branch` has no territory/zone | Territory managers can't be scoped; no territory reports | §4, §12 |
| G4 | Tax rules **hard-coded**, not versioned/effective-dated | Rate change breaks history; no audit of which rule was used | §5, §5.2 |
| G5 | Sale/purchase lines store **only CGST/SGST/IGST** columns | GCC VAT lines don't fit; no rule-version stamp per transaction | §5.2 |
| G6 | `organizationId` optional; **no RLS** | Cross-tenant data leak risk | §16, App. A |
| G7 | No **onboarding workflow** (Draft → Review → Approved → Active) or document verification | Chemist onboarding is manual | §4.2 |
| G8 | Subscriptions not modelled (plans, entitlements, per-app limits, billing) | Can't sell per app/country | §11, §22 |
| G9 | No **FX rates / consolidated multi-currency** reporting | Owner can't see total revenue across INR/OMR/BHD/SAR | §10.3 |
| G10 | E-invoicing: ZATCA simulator only; India IRP/e-way bill not connected | Required for live Saudi; needed for India above thresholds | §5.1, §17 |
| G11 | No per-app **health + active-user** counters for the owner dashboard | Core ask: "which app works fine, how many users logged in" | §11.1–11.2 |
| G12 | Docs out of date with code (see `GAP_ANALYSIS.md`) | New devs and auditors read wrong info | — |

## 3. Target design

### 3.1 Hierarchy

```
Platform (Metapharsic)
 └─ Application (Pharmacy | SmartMart AI | ETP | …)
     └─ Tenant (customer org)            ← subscription per application
         └─ LegalEntity (country, tax ID, licence, currency)
             └─ Branch (pharmacy outlet)  ← legal address + operational territory
Operational scope (separate from legal):  Country → Region → Territory → Zone → Branch
Users: platform roles  |  tenant roles scoped by entity / territory / zone / branch
```

Rule: **tax comes from the LegalEntity + place of supply, never from the user's location.**

### 3.2 New / changed data model (Prisma)

| Model | Key fields | Notes |
|---|---|---|
| `Application` | code, name, status (Healthy/Degraded/…/NotDeployed), version, baseUrl, healthUrl | registry for G1/G11 |
| `Tenant` (rename/extend `Organization`) | status, onboardingStatus | keep table, add fields |
| `TenantApplication` | tenantId, applicationId, planId, status, limits JSON, startsAt, endsAt | subscription per app (G8) |
| `Plan` / `Entitlement` | applicationId, countryCode, price, currency, featureFlags, userLimit, branchLimit | country-specific pricing |
| `Country` | code, currency, decimals, timezone, languages, taxRegime | replaces TS constants |
| `LegalEntity` | tenantId, countryCode, legalName, taxId (GSTIN/VAT TRN), licenceNo, stateCode, financialYearStart | G2 |
| `Region`, `Territory`, `Zone` | tenantId, parentId, code, name, managerUserId | configurable per tenant (G3) |
| `Branch` (extend) | legalEntityId, zoneId, legalAddress | keep legal vs. operational separate |
| `TaxRule` | countryCode, taxCategory, components JSON (e.g. CGST/SGST or VAT), rate, effectiveFrom, effectiveTo, version, source, approvedBy | G4 |
| `TransactionTaxLine` | txnType, txnId, component (CGST/SGST/IGST/VAT/…), base, rate, amount, taxRuleId | replaces fixed GST columns (G5) |
| `FxRate` | from, to, rate, date, source | G9 |
| `OnboardingCase` / `OnboardingDocument` | tenantId, legalEntityId, status, reviewer, docType, expiry | G7 |
| `AppSessionStat` | applicationId, tenantId, activeUsers, at | G11 |

All tenant-owned tables: `tenantId` **NOT NULL** + Postgres RLS policy (G6).

### 3.3 Country tax engine

1. Resolve seller LegalEntity → country.
2. Resolve buyer/place of supply (India: same state → CGST+SGST, other state → IGST).
3. Product tax category (HSN in India; zero-rated/standard medicine category in GCC).
4. Pick `TaxRule` valid on invoice date → compute components.
5. Save `TransactionTaxLine` rows with `taxRuleId` (history never changes).
6. Country plug-in for invoice format + e-invoice (India IRP, Saudi ZATCA Fatoora; Oman/Bahrain per local rule).

Existing `sovereign-tax-service.ts` logic moves behind this interface; country profiles move from TS to `Country` + `TaxRule` seed data.

| Market | Currency (decimals) | Tax to configure (verify locally) | E-invoice |
|---|---|---|---|
| India | INR (2) | GST: CGST+SGST / IGST, HSN slabs | IRP + e-way bill where applicable |
| Oman | OMR (3) | VAT, medicine treatment to confirm | Check current OTA mandate |
| Bahrain | BHD (3) | VAT, medicine treatment to confirm | Check NBR rules |
| Saudi Arabia | SAR (2) | VAT, medicine treatment to confirm | ZATCA Phase 2 integration |

### 3.4 Owner console (one SaaS view)

- **Apps tab:** each Application → status, version, error rate, latency, **active users now / today**, tenants subscribed.
- **Tenants tab:** tenant → apps subscribed, legal entities by country, onboarding status, plan, renewal.
- **Onboarding tab:** queue of chemists by country awaiting docs / review / activation.
- **Revenue tab:** subscription revenue by app and country, shown in local currency + consolidated (FX).
- **Security tab:** cross-tenant attempts, failed logins, privileged access log.

Each app reports health + active sessions to a shared endpoint (`/api/platform/apps/:code/heartbeat`). Pharmacy does this first; SmartMart and ETP plug in later the same way.

## 4. Phased roadmap

| Phase | Work points | Closes gaps | Exit gate |
|---|---|---|---|
| **0 — Decide** | Approve decision register (workbook §22): DB model, first pilot market, hosting/residency, pricing | — | Owner signs decisions |
| **1 — Foundation** | Add Application, Plan, TenantApplication, Country, LegalEntity, Region/Territory/Zone; make `organizationId` required + backfill; add RLS; migrate existing orgs to one LegalEntity each | G1, G2, G3, G6, G8 | Cross-tenant tests pass; existing pharmacy still works |
| **2 — Tax engine** | TaxRule + TransactionTaxLine; move TS profiles to seed data; switch POS/purchase/returns to engine; keep old GST columns read-only during migration | G4, G5 | India intra/inter-state scenarios pass (App. A) |
| **3 — Onboarding** | OnboardingCase + documents + status workflow; owner-console onboarding queue; country-specific forms | G7 | Onboard a test chemist per country end-to-end |
| **4 — Country launch** | One pilot market at a time. India first (live today), then Gulf: VAT config, OMR/BHD 3-decimal rounding, Arabic invoices, ZATCA Phase 2 real integration, India IRP | G10 | Each country signed off separately |
| **5 — Owner console & finance** | App heartbeat + active users; per-app dashboard; FxRate + consolidated reports; profit by country/territory | G9, G11 | Owner sees all apps + revenue in one view |
| **6 — More apps** | Register SmartMart AI and ETP as separate Applications sharing identity, subscriptions, audit, monitoring | G1 | Each app passes own UAT + security review |
| **7 — Scale** | Dedicated DB option for enterprise, data residency per country, DR tests, enterprise SSO | — | Load + recovery tests pass |
| **Ongoing** | Refresh stale docs listed in `GAP_ANALYSIS.md` with each phase | G12 | Docs match code at each release |

## 5. Open decisions (need owner answer)

1. First Gulf pilot country: Oman, Bahrain or Saudi?
2. Hosting / data residency per country (single region vs. in-country).
3. Subscription pricing per country and per app.
4. Keep QA and MV in scope, or park them until after the 4 core markets?
5. Who signs off tax/regulatory config in each country?
