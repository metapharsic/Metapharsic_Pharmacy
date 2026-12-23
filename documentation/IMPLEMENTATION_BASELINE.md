# Implementation Baseline

**Pharmacy Management System (PharmaCare)**
_Version: 1.0 | Date: September 2026 | Branch: `pharmacare-phase2`_

---

## 1. Purpose & Scope

This document captures the **authoritative baseline** of what is actually implemented in the codebase at this point in time, reconciled against the documentation suite in `documentation/`, the original project brief, the Prisma schema, and `PROGRESS.md`.

It exists so that future sessions and reviewers can distinguish:

- **Implemented and verified** behaviour (do not re-verify or contradict).
- **Documented-but-not-implemented** behaviour (future work; documents are aspirational, not false).
- **Active contradictions** between documents and code (marked `UNRESOLVED` where a decision is pending).

Scope: Modules 1–20 as covered by the docs and schema. **No source code was changed to produce this baseline.** The completed Product Master, Inventory, and Product CSV Import implementations are treated as a protected contract.

---

## 2. Source of Truth Hierarchy

When any two sources disagree, resolve in this order (highest wins):

1. **Original project assignment/PDF brief** (regulatory + functional intent).
2. **Working code + Prisma schema** (what the system actually does).
3. **`PROGRESS.md`** (what has been completed / what is planned).
4. **`documentation/IMPLMENTATION_BASELINE.md`** (this file).
5. **`documentation/*.md`** (design/spec docs are treated as _aspirational design intent_, checked against the schema and code before being treated as fact).

Rule: a documentation claim is only a _requirement_ if it is consistent with the schema or explicitly marked `FUTURE` in `PROGRESS.md`. A claim that contradicts the schema and code is a _conflict_ (never silently adopt it).

---

## 3. Confirmed Technology Stack

Verified from `package.json`, `prisma/schema.prisma`, and source:

| Layer     | Reality (this repo)                                                                                             | Docs claim                                                        | Verdict                                                         |
| --------- | --------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | --------------------------------------------------------------- |
| Framework | Next.js 14.2.5 App Router (SSR pages + route handlers)                                                          | React SPA + standalone Express REST API                           | **CONFLICT** — docs describe an API service that does not exist |
| Backend   | Next.js route handlers (`src/app/api/**`), no Express                                                           | Node/Express REST                                                 | **CONFLICT**                                                    |
| ORM / DB  | Prisma 5.17 + PostgreSQL (`prisma db push`; no `prisma/migrations/` dir)                                        | Knex migrations (`knex migrate:latest/rollback`)                  | **CONFLICT**                                                    |
| Auth      | NextAuth 4.24 CredentialsProvider; bcryptjs; session `strategy:'jwt'`, maxAge 30 days; lockout 5 fails → 15 min | JWT access 15 min + refresh 7 days; TOTP MFA mandatory for admins | **CONFLICT**                                                    |
| Cache     | None (no Redis client dependency)                                                                               | Redis 7 / ElastiCache                                             | **CONFLICT**                                                    |
| Email/SMS | `nodemailer` only (no Twilio/SendGrid client)                                                                   | Twilio SMS + SendGrid email                                       | **CONFLICT**                                                    |
| Real-time | None                                                                                                            | Socket-based alerting (implied)                                   | **CONFLICT**                                                    |
| UI        | Shadcn/UI (Radix) + Tailwind, React Query, Zustand, Zod                                                         | Shadcn-agnostic "React"                                           | **CONSISTENT**                                                  |
| Tests     | Jest 29 + ts-jest + RTL; Playwright configured                                                                  | Jest/Supertest + Playwright (k6 not used)                         | **PARTIAL**                                                     |
| Deploy    | GitHub Actions CI; no infra-as-code present                                                                     | AWS ECS/ECR/CodeDeploy, Docker, Terraform                         | **CONFLICT**                                                    |

---

## 4. Confirmed Architecture & Module Map

### 4.1 Actual runtime architecture

```
Browser ──> Next.js 14 App Router (SSR + Route Handlers /api/**)
                │
                ├─ NextAuth 4 (credentials, DB sessions via JWT strategy)
                ├─ Prisma Client 5 ──> PostgreSQL
                ├─ Middleware (src/middleware.ts) — route protection
                └─ Permission checks via src/lib/auth/auth-helpers.ts (can / requirePermission)
```

- Deployment: Node.js server (Next.js standalone/`next start`); Docker/ECS/K8s not present in repo.
- No Redis, no message broker, no WebSocket server, no external integrations wired.

### 4.2 Database models (Prisma `@@map` names)

`users, accounts, sessions, verification_tokens, password_reset_tokens, roles, permissions, role_permissions, user_roles, organizations, branches, organization_settings, categories, products, product_categories, product_barcodes, hsn_codes, inventory, inventory_movements, stock_adjustments, batches, batch_status_log, batch_disposals, sales, sale_items, sale_item_batches, payments, held_bills, prescriptions, prescription_images, purchases, purchase_items, purchase_returns, purchase_return_items, sale_returns, sale_return_items, credit_notes, customers, customer_ledgers, suppliers, supplier_ledgers, ledgers, ledger_entries, tax_rates, gst_transactions, notifications, notification_preferences, files, audit_logs, system_settings`

`DrugSchedule` enum: `NONE, H, H1, X, G, J`. `MovementType`: `IN, OUT, ADJUSTMENT, RETURN_IN, RETURN_OUT, TRANSFER, WRITE_OFF`. `AdjustmentType`: `PHYSICAL_COUNT, DAMAGE, THEFT, EXPIRY, CORRECTION, OPENING_STOCK`. `AdjustmentStatus`: `PENDING, APPROVED, REJECTED`. `BatchStatus`: `ACTIVE, BLOCKED, EXPIRED, DISPOSED, EXHAUSTED`. `DisposalReason`: `EXPIRED, DAMAGED, RECALLED, CONTAMINATED, OTHER`.

### 4.3 Roles seeded (`prisma/seeds/roles.ts`)

`owner` (ALL permissions), `manager`, `pharmacist`, `cashier`, `purchase_manager`, `accountant`. Permissions are granular codes (`src/lib/constants/permissions.ts`, e.g. `products:import`, `inventory:adjust`, `inventory:approve_adjustment`).

### 4.4 Sequence-of-record for completed modules

**Product Master:** `validate → product-service.ts (CRUD/search/tree) → prisma.products` + `product_barcodes` + `product_categories`; create/delete audit-logged.

**Inventory:** `validate (src/lib/validations/inventory.ts) → inventory-service.ts → inventory / inventory_movements / stock_adjustments`; adjustment apply guarded by optimistic CAS (`updateMany ... updatedAt + status=PENDING`), auto-approve `|qty| ≤ 10`, else `PENDING` → approve/reject by a user holding `inventory:approve_adjustment`.

**Product CSV Import:** `POST /api/products/import` (permission `products:import`) → `product-import.ts` all-or-nothing transaction, 2 MB / 1000 rows, duplicate guards, audit log.

**Batch Management:** lifecycle via `src/lib/batches/batch-service.ts` (create/update/block/dispose, lazy `expireDueBatches()` sweep, `BatchStatusLog`); list/detail/block/dispose APIs (`src/app/api/batches/**`); `/batches` server pages. No `batches:create` permission/seeds (creation arrives via future GRN).

**FEFO selection (reusable):** `src/lib/batches/fefo.ts` (pure eligibility/ordering/allocation) consumed by `src/lib/batches/fefo-service.ts`. Read-only advisory; POS/dispensing wiring is Phase 3.

**Expiry Detection:** `validate (src/lib/validations/expiry.ts) → expiry-service.ts (getExpiringBatches / getExpiredBatches / getExpirySummary) → prisma.batches`, always after `expireDueBatches()`; GET `/api/expiry/expiring` + `/api/expiry/expired` (permission `batches:read`, branch scope); server pages `/expiry`, `/expiry/expiring`, `/expiry/expired`.

**POS / Sales:** `validate (src/lib/validations/sale.ts) → sales-service.ts createSale (Serializable tx + P2033/P2034 retry) → prisma (sale + sale_items + sale_item_batches + payments + inventory_movements OUT/SALE + batch CAS→EXHAUSTED + BranchStatusLog + auditLog + per-branch invoiceCounter CAS)`. Read paths: `searchPosProducts` (name/sku/barcode/additionalBarcodes per branch), `listSales`/`getSaleById` (branch scope), held bills (`/api/pos/held-bills`). Money is **never** accepted from the client — every price/tax/total is recomputed server-side from `pricing.ts` using DB product rows + `getPosSettings` (tax mode, round-off, max discount, credit/customer policy). UI: `/pos` (billing grid + cart + payment dialog + held bills + printable receipt), `/sales` history + `/sales/[id]` detail.

---

## 5. Completed Feature Baseline (verified)

| Module                                                                       | Status (PROGRESS.md) | Key evidence                                                                                                                        |
| ---------------------------------------------------------------------------- | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Foundation (Next.js, TS, Tailwind, Shadcn)                                   | ✅ COMPLETE          | `package.json`, configs                                                                                                             |
| DB schema — all 20 modules of tables                                         | ✅ COMPLETE          | `prisma/schema.prisma` (69 model/enum defs)                                                                                         |
| Seed data (60 permissions, 6 roles, org, branches, HSN, categories, users)   | ✅ COMPLETE          | `prisma/seeds/*.ts`                                                                                                                 |
| Auth + users/roles + org/branches APIs + UI                                  | ✅ COMPLETE          | `src/lib/auth/auth-config.ts`, `src/app/api/users                                                                                   | roles | organization | branches` |
| Product Master (CRUD, categories, HSN, barcodes)                             | ✅ COMPLETE          | `src/lib/products/*`, products APIs + pages                                                                                         |
| Inventory (list, movements, adjustments, approve/reject)                     | ✅ COMPLETE          | `src/lib/inventory/*`, inventory APIs + pages                                                                                       |
| Product CSV Import                                                           | ✅ COMPLETE          | `src/lib/products/product-import.ts`, `src/app/api/products/import/route.ts`                                                        |
| Batch Management (list/detail/update/block/dispose, status logs, disposals)  | ✅ COMPLETE          | `src/lib/batches/batch-service.ts`, `src/app/api/batches/**`, `/batches` pages                                                      |
| FEFO selection (domain/service, reusable allocation)                         | ✅ COMPLETE          | `src/lib/batches/fefo.ts` (pure), `src/lib/batches/fefo-service.ts` (DB)                                                            |
| Expiry Detection (expiring/expired views, hub, severity classification)      | ✅ COMPLETE          | `src/lib/batches/expiry-service.ts`, `src/app/api/expiry/**`, `/expiry` pages                                                       |
| POS / Sales / Billing (serve, payments, discount/credit/Rx gates, stock CAS) | ✅ COMPLETE          | `src/lib/sales/{sales-service,pricing}.ts`, `/api/pos/*`, `/api/sales/*`, `/pos`, `/sales` pages                                    |
| Testing + CI                                                                 | ✅ FOUNDATION        | 57 suites / 591 tests (unit runs parallel; integration project runs `--runInBand`); `.github/workflows/ci.yml`; Husky + lint-staged |

## 6. Future / Not Implemented Features (documented, consistent with `PROGRESS.md`)

Marked `NOT STARTED` in `PROGRESS.md` (Phases 3–9) and NOT present in working route handlers:

- **Batch Management** — ✅ SHIPPED (§5; §14 D7). **FEFO selection service** — ✅ SHIPPED (`src/lib/batches/fefo.ts` + `fefo-service.ts`). **Expiry Detection** — ✅ SHIPPED (§5, §14 D9): expiring (30/60/90-day) + expired views + hub, reuses lazy sweep + `batches:read`. **POS wiring of FEFO** — ✅ SHIPPED in `createSale` (Phase 3, §5/§14 D10): sell-time allocation via `allocateFefo`/`allocateByCreationDate` with transactional CAS deduction, expiry-aware (ACTIVE + `expiryDate >= now` only).
- **POS / Sales / Billing** — ✅ SHIPPED (Phase 3, §5/§14 D10): transactionally recorded `sales/sale_items/sale_item_batches/payments/held_bills`; server-side pricing; discount/credit/prescription gates; held bills; printable receipt. Not implemented: A4/thermal PDF generation, returns/refunds (Phase 5), credit-note application, customer-ledger posting.
- **Purchases + GRN / PO / 3-way match** (schema exists: `purchases/purchase_items/purchase_returns`).
- **Prescriptions, Returns & Recall, Customers/Suppliers ledgers, Finance/ledgers, GST transaction posting, Reports, Notifications, Files** — some schema/models exist; no workflows implemented.
- **All external integrations** (EHR/HL7 FHIR, supplier EDI, barcode/RFID, MQTT cold-chain, SMS/email gateways) — none wired.
- **Recommendation/analytics, regulatory e-reporting** — none.

---

## 7. Critical Business Rules (documented vs actual)

### 7.1 From `Stock_Management_Module.md`

| #   | Rule (doc quote / summary)                                                                                     | Actual implementation                                                                                                                                                                                                                                                             | Class                                                                    |
| --- | -------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| 1   | Adjustment reason codes `BREAKAGE, SPILLAGE, THEFT, DATA_ERROR, EXPIRY_DISPOSAL, QUALITY_REJECT` (§2)          | Enum `AdjustmentType = PHYSICAL_COUNT, DAMAGE, THEFT, EXPIRY, CORRECTION, OPENING_STOCK`                                                                                                                                                                                          | **CONFLICT** (code is authoritative; docs must be updated)               |
| 2   | Approval: "≤ 10 units Pharmacist self-approval; 11–50 Pharmacy Manager; >50 Chief Pharmacist (+evidence)" (§4) | `AUTO_APPROVE_THRESHOLD = 10`; `>10 → PENDING`, approved/rejected by any holder of `inventory:approve_adjustment` (Manager role); no 11–50 / >50 split                                                                                                                            | **PARTIAL CONFLICT** (auto-approve ≤10 matches; escalation tiers differ) |
| 3   | Receiving via GRN (PO required, expiry <6 months rejected, cold-chain temp log)                                | Purchases/GRN not implemented                                                                                                                                                                                                                                                     | **FUTURE**                                                               |
| 4   | FEFO dispensing policy                                                                                         | `createSale` (Phase 3, §14 D10) allocates sell-time via `allocateFefo` (or `allocateByCreationDate` when `fefo_enabled` off), deducting batch stock with optimistic CAS; only ACTIVE + non-expired batches dispense-eligible. Optional batch override w/ justification **FUTURE** | **CONSISTENT**                                                           |
| 5   | Schedule X dual authorization on adjustments/disposals                                                         | No Schedule X gating anywhere                                                                                                                                                                                                                                                     | **FUTURE**                                                               |
| 6   | Weighted-average cost valuation                                                                                | `costPrice` on product, `purchasePrice` on batch; no costing algorithm                                                                                                                                                                                                            | **FUTURE**                                                               |
| 7   | Quarterly cycle count; >2% variance investigation                                                              | No cycle-count workflow                                                                                                                                                                                                                                                           | **FUTURE**                                                               |
| 8   | Near-expiry <30 days red highlight                                                                             | Expiry views shipped: expiring page classifies ≤30 CRITICAL (red/destructive badge), ≤60 WARNING, ≤90 INFO; expired blocked from dispense per FEFO/Batch rules                                                                                                                    | **CONSISTENT**                                                           |

### 7.2 Consistent rules already honoured by implementation

- Stock ledger integrity: every change records a movement with before/after quantities (`quantityBefore/quantityAfter`), reference type/id, and actor. **CONSISTENT** with docs' "before/after values" audit requirement.
- Audit logging on create/update/approve/reject of adjustments and product create/delete. **CONSISTENT** (events logged) but see §10 for the hash-chaining gap.
- Concurrency safety: optimistic CAS prevents double-apply (`409` on conflict).

---

## 8. Requirement Reconciliation (19 areas, A–F)

Legend: **A** Consistent · **B** New detail only (additive) · **C** Conflicting · **D** Placeholder (no spec) · **E** Implemented differently · **F** Future requirement (not implemented)

| #   | Area                                                             | Class                       | Evidence / note                                                                                                                                                                                                                                                 |
| --- | ---------------------------------------------------------------- | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Product master fields & uniqueness (SKU/barcode)                 | **A**                       | `products` model + guards + tests                                                                                                                                                                                                                               |
| 2   | Product CSV import                                               | **A**                       | Contract + 2MB/1000 rows + all-or-nothing + tests                                                                                                                                                                                                               |
| 3   | Inventory list/status per product–branch                         | **A**                       | `inventory` model (total/reserved/available), status derived in memory                                                                                                                                                                                          |
| 4   | Inventory movements ledger                                       | **A**                       | `inventory_movements` w/ before/after                                                                                                                                                                                                                           |
| 5   | Stock adjustments                                                | **E(partial)/C**            | Workflow + auto-approve ≤10 ✓; reason codes and approval tiers differ (§7.1)                                                                                                                                                                                    |
| 6   | Batch management & FEFO                                          | **A**                       | Batch lifecycle + FEFO selection shipped; POS sell-time auto-select + CAS deduction now shipped (Phase 3, §14 D10)                                                                                                                                              |
| 7   | Expiry detection & alerts                                        | **A (views) / F (alerts)**  | Detection shipped: lazy sweep flips `BatchStatus=EXPIRED`; expiring (≤30/≤60/≤90) + expired views + hub; POS dispense blocks expired batches. SMS/email/notification alerting remains **F**                                                                     |
| 8   | Reorder-level alerts / auto-reorder                              | **F**                       | `reorderLevel` field exists; no alert engine                                                                                                                                                                                                                    |
| 9   | Schedule H/H1/X compliance (dual auth, batch control)            | **F**                       | `drugSchedule` enum exists; no enforcement                                                                                                                                                                                                                      |
| 10  | GRN / PO / 3-way match (±2%)                                     | **F**                       | Purchases phase not started                                                                                                                                                                                                                                     |
| 11  | Audit trail (events logged)                                      | **A partial / F(chaining)** | Events logged; append-only + hash chain + retention not enforced                                                                                                                                                                                                |
| 12  | RBAC (permission-driven)                                         | **E**                       | Roles differ from `RBAC_Matrix.md`; enforcement is permission-based                                                                                                                                                                                             |
| 13  | Authentication                                                   | **C**                       | NextAuth JWT sessions vs doc JWT 15m/7d + TOTP                                                                                                                                                                                                                  |
| 14  | Cold chain monitoring & breach quarantine                        | **F**                       | No `storage_condition` field on `products`; no sensors                                                                                                                                                                                                          |
| 15  | Notifications (SMS/email)                                        | **F**                       | `notifications` schema; nodemailer only                                                                                                                                                                                                                         |
| 16  | Barcode/RFID scanning & GS1 parsing                              | **F**                       | `product_barcodes` only; no GS1/RFID                                                                                                                                                                                                                            |
| 17  | Returns & recall (7-day, disposal for Schedule X, CDSCO/FDA ack) | **F**                       | Schema present; no workflow                                                                                                                                                                                                                                     |
| 18  | POS / sales / invoices / held bills                              | **A**                       | POS shipped (Phase 3): transactional sales, server-side pricing, FEFO/CAS stock deduction, discount/credit/prescription gates, held bills, printable receipt (browser print). A4/thermal PDF generation, returns/refunds, credit-note application remain future |
| 19  | Deployment & ops (AWS/ECS, Redis, monitoring stack)              | **F**                       | Only GitHub Actions CI present                                                                                                                                                                                                                                  |

---

## 9. Critical Conflicts — Inventory (Stock_Management_Module vs implementation)

| Aspect                    | Document                                                                 | Implementation                                                            | Recommendation                                                                                                  |
| ------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Reason codes              | `BREAKAGE, SPILLAGE, THEFT, DATA_ERROR, EXPIRY_DISPOSAL, QUALITY_REJECT` | `DAMAGE, THEFT, EXPIRY, CORRECTION, PHYSICAL_COUNT, OPENING_STOCK`        | Keep code enum; mapping recorded in §14 D1 (RESOLVED — doc change). `QUALITY_REJECT` deferred to Purchases/GRN. |
| Approval tiers            | ≤10 self / 11–50 Manager / >50 Chief + evidence                          | ≤10 auto-approve; >10 PENDING → any `inventory:approve_adjustment` holder | Docs internally inconsistent (module vs FAQ vs Test_Cases). Owner decision pending — see §14 D2 (`UNRESOLVED`). |
| Self-approval opportunity | "≤10 self"                                                               | Auto-approve (no explicit self-approve step)                              | Semantically equivalent; doc wording differs. Documented as acceptable.                                         |
| Schedule X gating         | Required on adjustments                                                  | Absent                                                                    | **FUTURE** — defer to a future controlled task.                                                                 |

## 10. Critical Conflicts — Architecture (design docs vs repo)

| Doc                      | Document claim                                                                                                                                                         | Reality                                                                                                                                                             | Class                                                                  |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| HLD                      | React SPA + Express REST + Redis + JWT 15m/7d + Nginx + AWS                                                                                                            | Next.js 14 full-stack, Prisma, NextAuth (30-day JWT session), no Express/Redis/Nginx                                                                                | **C/E** — legacy architecture doc                                      |
| LLD                      | `AuthService/JWTHelper` (bcrypt cost 12, refresh), `StockService/StockRepository/AlertService`, tables `drugs/stock/batches/stock_transactions`                        | NextAuth + Prisma service modules; tables `products/inventory/batches/inventory_movements/stock_adjustments`; no AlertService                                       | **E** — names differ; pattern partially matches (service layer exists) |
| ER                       | `drugs(name, brand_name, form, strength, category, schedule OTC/H/H1/X/G, unit, reorder_level, storage_condition, is_active)`, `stock(drug_id, location_id, batch_id)` | `products` (no `storage_condition`, no `form/strength`; has GST, mrp, ptr); `inventory(product_id, branch_id)`; schedule enum has extra `NONE, J`                   | **E/C** — storage_condition missing (cold-chain will need it)          |
| API                      | Base `https://api.pms.example.com/v1`, Bearer JWT, `/auth/login /auth/refresh /auth/logout /drugs /stock/receive`                                                      | Next.js `/api/*` handlers, NextAuth cookie sessions, `/api/products`, `/api/inventory/...`                                                                          | **C** — different API surface                                          |
| DFD                      | Actors include Nurse, EHR/EMR; alert channels SMS/email                                                                                                                | No such actors/channels wired                                                                                                                                       | **F(clarify)** — conceptual                                            |
| UML                      | `Drug/Batch/StockTransaction`, `DispensingService`, `NarcoticsGate`                                                                                                    | No dispensing layer; `Product/Batch/StockAdjustment` naming                                                                                                         | **F** — conceptual, pre-POS                                            |
| Security Architecture    | TOTP MFA admin-mandatory; password policy (10 chars, complexity, no-reuse 5); JWT 15m/7d; bcrypt cost 12                                                               | No TOTP dep; no password-policy enforcement; NextAuth JWT 30d; bcrypt default cost (no explicit 12)                                                                 | **C/F** — auth enhancements future                                     |
| RBAC Matrix              | Roles `admin/pharmacist/nurse/procurement/auditor`; pharmacist can adjust stock; large adjustment admin-only                                                           | Roles `owner/manager/pharmacist/cashier/purchase_manager/accountant`; pharmacist has `inventory:read` only; `inventory:adjust/approve_adjustment` belong to manager | **E/C** — role set differs; permission model is authoritative          |
| Audit Trail Policy       | Append-only, hash-chained, NTP-signed, retention 5/7/10/3 yr                                                                                                           | `audit_logs` event table only                                                                                                                                       | **F** — hardening future                                               |
| Env/CICD/Deploy/Rollback | Knex migrations; Redis; ECS/ECR/CodeDeploy; AWS S3; Node 20; JWT env vars                                                                                              | Prisma (`db push`/`migrate deploy`); no Redis; GitHub Actions only; `NEXTAUTH_SECRET`                                                                               | **C** — ops docs outdated                                              |
| Integration              | HL7 FHIR, EDI, Twilio, SendGrid, MQTT, GS1/RFID, WebHID                                                                                                                | None implemented; `nodemailer` only                                                                                                                                 | **F**                                                                  |
| V&V Report               | Claims >85% coverage, pen-test done, k6 200 users, FEFO 10 scenarios, tamper-proof audit trail, all "Pass"                                                             | No k6, no pen-tests logged, no FEFO, no hash-chained audit trail; 194 Jest tests at baseline — now **308** (no coverage threshold enforced)                         | **C** — unverified claims                                              |

## 11. Documentation Integrity & Placeholder Files

- `documentation/README.md` index: lists 49 content files but states **"Total Documents: 38 files"** and the original commit message also says "38 files". Actual tracked count: **50** (49 content + README). **Discrepancy — update the count when the suite is next maintained.**
- **Placeholder/empty shells** (title-only, ~70–110 bytes, verified): `Project_Requirements_SRS.md`, `Project_Requirements_BRD.md`, `Use_Case_Documents.md`, `User_Stories_Product_Backlog.md`, `Scope_Statement.md`, `Stakeholder_Analysis.md`, `HIPAA_Compliance_Documentation.md`, `FDA_21CFR_Part11_Compliance_Notes.md`, `Data_Privacy_Policy.md` (9 files).
- **Templates with no completed data**: `Bug_Defect_Reports.md`, `UAT_Sign_Off_Document.md`, `Penetration_Testing_Reports.md` (self-declares example findings, no engagements).
- **Cross-doc inconsistency**: `Validation_Verification_Report.md` claims all items pass, but UAT sign-off rows and pentest engagements are empty and `Test_Cases_Test_Scripts.md` statuses are all `—`.
- Docs dated "September 2026" (v1.0) for a project in active development; several describe a _future/22-week target_ state.

## 12. Assumptions & Open Decisions

- **Code is the source of truth for implemented behaviour.** Where docs conflict with working, tested code, the code wins and the doc update is queued.
- **Unresolved (`UNRESOLVED`)**: **D2 (3-tier approval escalation)** remains open — see §14. Multi-app SaaS Phase 0 decisions **D11–D22** await owner sign-off — see §15. Decisions D1/D3/D4/D5 were analysed and resolved (documentation change / future implementation) in §14; no code change resulted.
- **Phase 3 POS was implemented as its own controlled task** (commit `feat: implement POS sales and billing`); it **shipped** server-authoritative pricing/credit/discount/prescription gates, FEFO/CAS stock consumption, held bills and the billing UI. It deliberately did **not** touch Purchases/GRN, Prescriptions, Returns, Finance, or Reporting. See §14 D10.
- **No source changes were made by this reconciliation.** Future controlled tasks (not this one) must implement: Purchases/GRN, POS, Prescriptions/Returns, notifications, deployments. Batch, FEFO, and Expiry Detection are now shipped (see §14 D7/D8/D9).

## 13. Documentation Maintenance Rules

1. **`docs/IMPLEMENTATION_BASELINE.md` is the first file to read when starting a new feature or investigation.**
2. Any change to schema, permissions, roles, or completed-module behaviour MUST be mirrored here (status/class/evidence) in the same task.
3. Before editing any `documentation/*.md` design doc to "match the code", confirm the intent against the original brief and `PROGRESS.md`; mark edits as reconciled.
4. Do NOT `INSERT` claims into implementation docs without verifying against schema/code.
5. Update `documentation/README.md` totals and the placeholder list whenever files are added/removed.
6. If a doc claim contradicts code and you are unsure, record it in §9/§10 as `UNRESOLVED` and raise it — never silently pick a winner.

**One-command maintenance rule for future sessions:**

> Before implementing any feature, run: `git status` (branch = `pharmacare-phase2`), read `documentation/IMPLEMENTATION_BASELINE.md` §5–§10, and update §8–§10 (`Class` + evidence) in the same commit as the feature.

---

## 14. Specification Decisions (Resolution Record) — Sept 2026

Controlled decision/gap-analysis on the five `UNRESOLVED` items from v1.0 of this file. **No source code, schema, permissions, or authentication were modified.** Evidence base: the initial-commit project tracker (`PROGRESS.md` at `f4cecee`), the docs suite, `prisma/schema.prisma` (unchanged since `f4cecee`), seeds, auth, and the inventory implementation. Original assignment PDFs are **not available** in the workspace; where a requirement relies only on inference it is labelled `INFERENCE`.

### D1 — Stock adjustment reason-code vocabulary — `RESOLVED — DOCUMENTATION CHANGE` (no code change)

- Evidence: `Stock_Management_Module.md` §4 lists 6 codes (`BREAKAGE, SPILLAGE, THEFT, DATA_ERROR, EXPIRY_DISPOSAL, QUALITY_REJECT`); implementation enum `AdjustmentType` = `PHYSICAL_COUNT, DAMAGE, THEFT, EXPIRY, CORRECTION, OPENING_STOCK`. All defined at initial commit.
- The two vocabularies describe the **same concept space with different labels**. Defensible correspondence: `BREAKAGE→DAMAGE`, `DATA_ERROR→CORRECTION`, `EXPIRY_DISPOSAL→EXPIRY`, `THEFT→THEFT`; `SPILLAGE→DAMAGE` (`INFERENCE` — no code concept; subsumed by DAMAGE). Code-only codes `PHYSICAL_COUNT` (cycle counts, doc §7) and `OPENING_STOCK` (initial balances) are additive and non-conflicting.
- Real gap: **`QUALITY_REJECT`** (failed quality check at GRN) has **no representation**. It is only consumed by receiving/quality workflows, which belong to the future Purchases/GRN module — not to completed Inventory.
- Migration: changing the enum would require a Prisma schema change + data re-map. Defer until a related enum (e.g., `DisposalReason` for Batch) is introduced, then do it in a single migration.
- Batch/FEFO dependency: **NONE** for FEFO. Batch disposal already has its own enum `DisposalReason = EXPIRED, DAMAGED, RECALLED, CONTAMINATED, OTHER` which covers the write-off needs.
- Decision: keep the current enum. Record the mapping doc-side. Add `QUALITY_REJECT` when Purchases/GRN is built (controlled task).

### D2 — Stock adjustment approval tiers — `REQUIRES PROJECT OWNER DECISION` (`UNRESOLVED`)

- Evidence of **internal contradiction** in the docs themselves, weakening any single doc's authority:
  - `Stock_Management_Module.md` §4: ≤10 self / 11–50 Pharmacy Manager / >50 Chief Pharmacist + documented evidence.
  - `FAQ_Troubleshooting_Guide.md`: "Pharmacy Manager ... must approve adjustments **over 50** units".
  - `Test_Cases_Test_Scripts.md` TC-STK-004: "manager notified if **> 10** units".
- No role named `chief_pharmacist` and no "Chief Pharmacist" concept exists in seeds, schema, or code; `UAT_Sign_Off_Document.md` and `Validation_Verification_Report.md` reference Chief Pharmacist only as **empty template sign-off rows**.
- Implementation: ≤10 auto-approved (applied immediately, recorded `APPROVED` with `approvedById = creator` — semantically equivalent to document tier 1 "self-approval"); >10 → `PENDING`, approved/rejected by any holder of `inventory:approve_adjustment` (Manager role).
- `PROGRESS.md` (the project's own tracker) records Inventory COMPLETE with exactly this rule — i.e., the implemented rule is the project's chosen spec.
- Verdict: the 3-tier workflow is **aspirational/unresolved in the docs**, not a violation by the implementation. No correction now. If the owner wants true 11–50 / >50 escalation, it is a controlled enhancement (add escalation level + evidence field) — not a Batch/FEFO blocker. **Leave `UNRESOLVED` pending owner sign-off.**

### D3 — `storage_condition` — `RESOLVED — FUTURE IMPLEMENTATION` (not a Batch/FEFO blocker)

- Evidence: `Cold_Chain_Storage_Monitoring.md` §2 — "Each drug in the master has a `storage_condition` field that maps to these classifications" (5 classes: Deep Freeze −25–−15 °C; Refrigerated +2–+8 °C; Cool +8–+15 °C; Room Temp +15–+25 °C; Controlled Room Temp +20–+25 °C). `Database_Design_ER_Diagrams.md` §2.1 `drugs` table: `storage_condition VARCHAR(100) | Room temp / Cold chain`.
- Intended location: **Product (drug master)** only. Not on Batch or Inventory in any source.
- Type/values: `VARCHAR(100)`, classified against the 5 temperature ranges above.
- Product Master: per the two docs it "should have" existed there; in practice nothing consumes it and `PROGRESS.md` Product Master scope never included it. Absent from schema (`products` model has no such field — confirmed). Adding it now = schema migration (nullable column + optional enum/check), no backfill required.
- FEFO: **not required** — FEFO is expiry ordering (`batches.expiryDate`). Batch: not required for batch creation/FEFO; useful for cold-chain quarantine UX in a later task.
- Decision: implement on `Product` **with the Cold Chain module** (future), not before Batch/FEFO.

### D4 — TOTP / password policy — `RESOLVED — FUTURE IMPLEMENTATION` (security hardening)

- Documented: `Security_Architecture_Document.md` §2 — "Multi-Factor Auth: TOTP (Google Authenticator) — **mandatory for admin roles**"; "Password Policy: Min 10 chars, uppercase, number, special char, **no reuse of last 5**"; "Account Lockout: 5 failed → 15 min"; "bcrypt (cost factor 12)". `User_Manual_Admin_Guide.md`: "If prompted, enter your MFA code from your authenticator app."
- Implemented: NextAuth CredentialsProvider; **lockout 5→15 min ✅**; **bcrypt cost 12 ✅** (`prisma/seeds/users.ts` uses `bcrypt.hash(u.password, 12)`). Not implemented: **TOTP** (no library in `package.json`), **password policy enforcement** (no rule; 2 of 4 seed passwords violate min-10: `Admin@123` = 8 chars, `Pharma@123` = 9 chars), and the documented 15-min access + 7-day refresh JWT model (NextAuth uses a 30-day session JWT instead).
- `PROGRESS.md` Phase 1 explicitly defers auth enhancements ("Password reset flow ⏳ Target: Auth enhancement", "Rate limiting ⏳ Target: Security hardening") and never lists TOTP. Verdict: a **security-hardening/future requirement**, not a Phase 1 correction.
- Batch/FEFO impact: **NONE** (orthogonal).

### D5 — Role taxonomy alignment — `RESOLVED — DOCUMENTATION CHANGE` (no code change)

- Implemented taxonomy (`owner, manager, pharmacist, cashier, purchase_manager, accountant`) is **the original project design**: it is present in the initial commit seeds (`prisma/seeds/roles.ts` at `f4cecee`) and in the original `PROGRESS.md` ("6 default roles (Owner, Manager, Pharmacist, Cashier, Purchase Mgr, Accountant)"). No schema change to roles since.
- Doc taxonomy (`admin, pharmacist, nurse, procurement, auditor`) appears in `RBAC_Matrix.md`, `Security_Architecture_Document.md`, `Training_Materials.md`, `User_Manual_Admin_Guide.md` — an **alternative/aspirational hospital-style design** (nurse, procurement officer audiences) not present in seeds, code, or the original tracker.
- The system is **permission-driven**, not role-name-driven: the only role-name reference in code is collecting names into the session token (`src/lib/auth/auth-config.ts`); every gate uses `permission` codes. Adding roles is therefore a **seeds-only change, no migration**.
- Roles required for Inventory/Batch/FEFO/future: current `manager` covers `inventory:*`, `batches:*`; `owner` is ALL; `accountant` holds `audit:read`. No new roles strictly required for Batch/FEFO; `nurse`/`procurement`/`auditor` become real requirements only if those user types are confirmed by the owner (e.g., for EHR dispensing or GRN officer workflows).
- Decision: **keep implemented role names unchanged**; classify the doc role model as stale/alternative and correct the docs (RBAC matrix, security doc, user-facing materials) separately. No migration.

### D7 — Batch Management implementation (Sept 2026) — `RESOLVED — SHIPPED`

- **Scope shipped** (commit `feat: implement batch management`): batch list/detail/update/block/dispose APIs (`batches:read|update|block|dispose` — no `batches:create` exists in seeds, and none added), lifecycle service in `src/lib/batches/batch-service.ts`, batch list + detail pages under `/batches`, unit + route tests (44 added; suite now 238 passing / 25 suites), PROGRESS.md updated.
- **No schema change** was required — the `Batch` / `BatchStatus` / `BatchStatusLog` / `BatchDisposal` / `DisposalReason` models (unchanged since `f4cecee`) fully covered the lifecycle.
- **FEFO confirmation:** `batches.expiryDate` + `productId` indexes exist and the list/detail responses expose `expiryDate`/`status`/`availableQuantity`; nearest-expiry **sell-time auto-selection** and the `/expiry/*` views remain in scope (POS phase + Expiry Detection task). D3's `storage_condition` confirmed **not** required here.
- **D1 cross-reference:** batch disposal uses its own `DisposalReason` enum (EXPIRED, DAMAGED, RECALLED, CONTAMINATED, OTHER); `QUALITY_REJECT` still deferred to Purchases/GRN.
- **Documented limitations:** batch creation is a service-level `createBatch` for the future GRN flow (no standalone API, per `Batch_Expiry_Tracking.md` §2 / `Stock_Management_Module.md` §2); disposal does **not** mutate product-level inventory (no linkage until GRN/Purchases); EXHAUSTED is terminal and reached programmatically by future POS consumption.

### D8 — FEFO selection implementation (Sept 2026) — `RESOLVED — SHIPPED`

- **Scope shipped** (commit `feat: implement fefo batch selection`): reusable FEFO domain logic + DB-backed selection service. **No public API, no UI, no schema change, no permissions, no POS.**
- **Architecture:** pure logic in `src/lib/batches/fefo.ts` (`filterEligibleBatches`, `compareFefoCandidates`, `allocateFefo`) consumed by `src/lib/batches/fefo-service.ts` (`selectFefoBatches(productId, requestedQuantity, { branchId? })`). Tests: `src/lib/batches/fefo.test.ts` (38 tests; suite now 276 passing / 26 suites).
- **Eligibility rule (documented):** only `status === ACTIVE` batches with available quantity (`quantity - reservedQuantity - soldQuantity`) `> 0` and `expiryDate >= now`. BLOCKED (quarantined), EXPIRED, DISPOSED, EXHAUSTED and zero-availability batches are **never** selected — per `Stock_Management_Module.md` §3 ("System blocks dispensing of expired batches"), `Batch_Expiry_Tracking.md` §5 ("removed from available stock display"), and `BatchStatus=BLOCKED` quarantine semantics.
- **Ordering:** earliest expiry date first (spec §5). No manufacturing/creation/cost/quantity key used. Equal expiry dates → deterministic tie-break by ascending batch id — an **implementation choice, not a business rule**.
- **Partial allocation:** pure greedy allocation across batches (A=40, B=35, C=50 → req 100 → 40/35/25). **Insufficient stock is never silently fulfilled**: result is a structured union (`success` / `insufficient` w/ shortfall / `no_stock`).
- **Expiry handling:** distinguishes expired (`expiryDate` passed / status EXPIRED) from near-expiry (no near-expiry alerting built — that is the Expiry Detection task, not FEFO). Uses the single existing Batch expiry model; no second model.
- **Concurrency boundary:** selection is **read-only advisory** — it does not reserve or deduct stock. POS/dispensing consumption must re-check and mutate batch rows transactionally with optimistic CAS (same pattern as `stock_adjustments`). The `fefo_enabled` organisation setting (seeds) is documented; POS decides whether to invoke FEFO.
- **Product isolation:** enforced by the DB query's `where.productId`; the pure layer re-checks status/availability/expiry defensively.

### D9 — Expiry Detection implementation (Sept 2026) — `RESOLVED — SHIPPED`

- **Scope shipped** (commit `feat: implement expiry detection`): `GET /api/expiry/expiring` + `GET /api/expiry/expired` (reuse `batches:read` + `resolveBranchScope`), service `src/lib/batches/expiry-service.ts`, server pages `/expiry` (hub with severity + expired summary cards), `/expiry/expiring`, `/expiry/expired`, validation in `src/lib/validations/expiry.ts`, client tables/filters/pagination in `src/components/expiry/*`. Tests: 32 added (service 22, routes 6 + 4); suite now **308 passing / 29 suites**.
- **Thresholds (from docs, verified):** `Batch_Expiry_Tracking.md` §3 → 90d Info, 60d Warning, 30d Critical; `FAQ_Troubleshooting_Guide.md`; `Data_Flow_Diagrams_DFD.md` L2 (`WHERE expiry_date <= NOW() + 90 days`); `Test_Cases_Test_Scripts.md` TC-EXP-001/002. Implemented as inclusive boundaries: `daysRemaining = ceil((expiryDate - now)/1 day)`; `≤30` CRITICAL, `≤60` WARNING, `≤90` INFO, `>90` excluded, `≤0` = expired.
- **Expiring view semantics:** status `ACTIVE`, available quantity `> 0`, expiry strictly after `now` and `≤ now + 90d`. Severity filter + pagination are in-memory (classification is derived from `now`, not stored). ORDER: `expiryDate asc, id asc` (same deterministic tie-break as FEFO).
- **Expired view semantics:** status `EXPIRED` **only**, kept current by reusing the single lazy `expireDueBatches()` before every read — the same expiry mechanism as Batch/FEFO §4.4. Oldest-expired first.
- **Explicitly out of scope (not implemented, matches task):** near-expiry **alerting** (no SMS/email/cron/notifications), any `projects`/schema change, new permissions, POS/Purchases/Returns/Finance changes, `storage_condition` (still D3/future), `/batches/expiring` orphan stub (left untouched, superseded by `/expiry/expiring`).
- **D8 cross-reference:** expiry severity uses the same eligibility family as FEFO (ACTIVE + available > 0 + not-yet-expired); a batch that FEFO would select is exactly a batch the expiring view can show, and vice-versa for expired — consistent surfaces over one model.

### D6 — Cross-cutting note

Only **D2** remains `UNRESOLVED` (owner decision). D1/D5 are documentation corrections; D3/D4 are scheduled future implementation; D7 (Batch), D8 (FEFO), D9 (Expiry Detection) and D10 (POS) are shipped. None of the decision items blocked Batch/FEFO/Expiry/POS delivery.

### D10 — POS / Sales implementation (Sept 2026) — `RESOLVED — SHIPPED`

- **Scope shipped** (commit `feat: implement POS sales and billing`): transactional `createSale` (Serializable + P2033/P2034 retry), pure server-side pricing (`pricing.ts`), FEFO-first (or oldest-first) sell-time batch allocation with optimistic-CAS deduction + `EXHAUSTED` flip + `BatchStatusLog`, inventory aggregate CAS (`updatedAt`) + `OUT`/`SALE` movement, per-branch invoice-counter CAS, policy gates (discount `sales:discount`/`sales:discount_override`, credit `sales:credit`/`allow_credit_sales`/`requireCustomerForCredit`, top-level `prescriptionId` gate for schedule H/X + prescription-only items, same-branch), held bills (save/load/delete over `/api/pos/held-bills`), `/api/pos/config` + product search (name/sku/barcode/additionalBarcodes), POS billing UI (`/pos`) + receipt print, sales history (`/sales`) + detail (`/sales/[id]`).
- **Server authority on money:** the client sends only `{productId/barcode, quantity, discountPercent}`; every amount is recomputed server-side from DB rows + `getPosSettings`. This matches the standing `Stock_Management_Module.md` dispensing/costing rules (docs say client sends product + qty; totals computed at terminal).
- **FEFO wiring (was §7.1 row 4 / §8 row 6 FUTURE):** now implemented — `allocateFefo(filterEligibleBatches(...), qty)` when `fefo_enabled`, otherwise `allocateByCreationDate`; only `ACTIVE` + `expiryDate >= now` batches are dispense-eligible, so expired stock is blocked at POS exactly as the docs require. Optional **batch override with justification** remains future.
- **Documented limitations:** intra-state GST only (tax split `cgst+sgst` from stored rates; IGST needs branch/org state resolution — noted in `pricing.ts`); receipt prints via browser print (no A4/thermal PDF generator yet); customer capture is credit-only by design; returns/refunds + credit-note application are Phase 5; no notifications/recall.
- **Delivery record:** pricing 30, sale-schema 16, sales-service 40, integration (real Postgres: FEFO/CAS, oversell, counter, rollback, concurrency) 26, POS routes 9, purchase integration (real Postgres: suppliers, PO/GRN, three-way match, payments, returns, isolation) 28, purchase routes 21 → suite 37 / 449 tests, `tsc`/`lint`/`next build` clean.

---

_Maintained by: PharmaCare Development | Baseline generated: September 13, 2026 | Specification decisions record §14 added September 13, 2026 | §14 maintained per feature — D7 (Batch Management) added September 13, 2026; D8 (FEFO selection) added September 13, 2026; D9 (Expiry Detection) added September 13, 2026; D10 (POS / Sales) added September 13, 2026._

---

## 15. Multi-App SaaS — Phase 0 Decision Register (Dec 21, 2026)

Phase 0 of the roadmap in `Project_Requirement/SaaS_Design_and_Roadmap.md` (source: `Project_Requirement/Metapharsic_Multi_Application_SaaS_Planning_Workbook.docx` §19, §22). **Planning only — no source, schema or permission change.** Each item is checked against live code so plan and app stay in sync. Status: `PROPOSED` = recommended start, waiting for owner sign-off; `APPROVED` once owner signs.

| ID  | Decision                            | Live code today (evidence)                                                                                                                                                                                        | Recommended position                                                                                                                                                 | Status                             |
| --- | ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| D11 | Database model                      | One shared PostgreSQL (`prisma/schema.prisma` datasource). No row-level security.                                                                                                                                 | Keep shared Postgres. Add `tenantId` NOT NULL + Postgres RLS. Dedicated DB only for enterprise (Phase 7).                                                            | **APPROVED** (owner, Dec 21, 2026) |
| D12 | Tenant definition                   | `Organization` = customer; `Branch` belongs to it. `organizationId` optional (`String?`) on several models (e.g. User, Product, Customer, Supplier, Ledger, HsnCode); sales/purchases scoped only via `branchId`. | Tenant = customer organisation (reuse `Organization`). Make tenant key required + backfill in Phase 1.                                                               | **APPROVED** (owner, Dec 21, 2026) |
| D13 | Legal entity / cross-country tenant | No `LegalEntity`. GSTIN/DL/country/currency stored on `Organization` (`country @default("India")`) and `Branch`.                                                                                                  | Add `LegalEntity` (country, tax ID, licence, currency). One tenant may span countries only via separate legal entities. Migrate each org → one entity.               | **APPROVED** (owner, Dec 21, 2026) |
| D14 | Territory hierarchy                 | Country profiles in TS (`src/lib/territory/territory-config.ts`, `src/lib/platform/geo-zones.ts`). `Branch` has no territory/zone field.                                                                          | Configurable `Region → Territory → Zone` tables per tenant. Legal jurisdiction kept separate from sales territory.                                                   | **APPROVED** (owner, Dec 21, 2026) |
| D15 | Application boundary                | Single Next.js app; `/platform` console is pharmacy-only. No app registry.                                                                                                                                        | Separate applications (Pharmacy, SmartMart AI, ETP) sharing identity, subscriptions, audit, monitoring via an `Application` registry.                                | **APPROVED** (owner, Dec 21, 2026) |
| D16 | Tax engine                          | Rates hard-coded (`sovereign-tax-service.ts`); sale/purchase lines carry only `cgst/sgst/igst` columns; POS intra-state only (see §14 D10).                                                                       | Versioned, effective-dated `TaxRule` + per-component `TransactionTaxLine` with rule ID. Country rules approved locally before go-live.                               | **APPROVED** (owner, Dec 21, 2026) |
| D17 | Markets in scope                    | Code supports IN, SA, OM, BH, QA, MV.                                                                                                                                                                             | Core markets: IN, OM, BH, SA. QA, MV parked (config kept, not launched).                                                                                             | **APPROVED** (owner, Dec 21, 2026) |
| D18 | First release / pilot market        | India live at `pharmacy.metapharsic.cloud`. ZATCA = simulator only (`zatca-sandbox-simulator.ts`).                                                                                                                | India = baseline market. **Gulf pilot = Oman (OMR, Oman VAT)**, owner chose Dec 21, 2026. Then BH, then SA (needs real ZATCA Phase 2 first).                         | **APPROVED**                       |
| D19 | First pharmacy scope (MVP)          | Product, POS, purchase/GRN, inventory, batch/FEFO, branch, users, reports shipped (§5, §14).                                                                                                                      | MVP = current shipped scope. New work starts at Phase 1 foundation, not new pharmacy features.                                                                       | **APPROVED** (owner, Dec 21, 2026) |
| D20 | Hosting / data residency            | Single VPS (PM2 `metapharsic-pharmacy`, port 3005). `SovereignCloudNode` topology in code only.                                                                                                                   | Approved: one shared server for all countries now. `Country.dataRegion` (default `SHARED`) added so a country can move to in-country hosting later without redesign. | **APPROVED** (owner, Dec 21, 2026) |
| D21 | Commercial model                    | Plan = string on `Organization.subscriptionPlan` (BASIC/PRO/ENTERPRISE); licence keys in `OrganizationSetting`.                                                                                                   | Approved: `Plan` per app × country × tier (BASIC/PRO/ENTERPRISE) in local currency, seeded at price 0. **Owner to enter real prices** in console/DB.                 | **APPROVED** (owner, Dec 21, 2026) |
| D22 | Compliance sign-off owners          | Workbook App. B sign-off rows empty.                                                                                                                                                                              | Approved: `Country.complianceReviewerName/Email/SignedOffAt` added. A country is not launched until signed off. **Owner to name reviewers** for IN, OM, BH, SA.      | **APPROVED** (owner, Dec 21, 2026) |

**Phase 0 status: CLOSED Dec 21, 2026** — all D11–D22 approved. Open data only: plan prices (D21) and reviewer names (D22).

### Phase 1 — Slice 1 shipped to working tree (Dec 21, 2026, not yet committed)

- `prisma/schema.prisma`: new models `Application`, `Country`, `Plan`, `TenantApplication`, `LegalEntity`, `Region`, `Territory`, `Zone`; `Organization.onboardingStatus`; optional `Branch.legalEntityId` / `Branch.zoneId`. **Additive only**, no column dropped or made required. Validated with `prisma validate` 5.17.0.
- `prisma/seeds/organization.ts` `seedSaasControlPlane()`: seeds 4 countries (IN launched; OM, BH, SA in launch order), 3 apps, 36 plan slots; backfills each org → one `LegalEntity` + Pharmacy subscription; links branches. Idempotent. Wired in `prisma/seed.ts`.
- To apply: `npx prisma db push` → `npx prisma generate` → `npm run db:seed`. Back up DB first.
- Next slices: territory UI, app heartbeat in `/platform`.

### Phase 1 — Slice 2: tenant key + row-level security (Dec 21, 2026, not yet committed)

- **Tenant key required:** `organizationId` is NOT NULL on `Product`, `Customer`, `Supplier`, `Doctor`, `Category`. Kept optional on purpose: `User` (platform super-admins), `Ledger` and `HsnCode` (shared system/reference rows).
- **Guard:** `src/lib/auth/require-org-id.ts` `requireOrgId(user)` → 403 when a user without an organization tries to create tenant data. Used by categories, products, product import, customers, customer lookup, doctors, supplier create, POS scan-dispense, strip-scan commit.
- **Cross-tenant leaks fixed:** `/api/pos/scan-dispense` and `/api/inventory/scan/commit` looked up branch / product / customer / category with no organization filter; `createSale` resolved barcodes/SKUs and customers across all organizations. All now scoped to the caller's (or selling branch's) organization.
- **Row-level security:** `prisma/rls/tenant-rls.sql` (STEP A backfills legacy NULL keys, STEP B enables + forces RLS on 14 tenant tables). `src/lib/db/tenant-db-context.ts` `setTenantDbContext(tx, orgId)` pins `app.current_org` per transaction; wired into `createSale`, scan-dispense, strip-scan commit. Unset context = unchanged access, so remaining routes keep working while they adopt it.
- **Important:** superuser / BYPASSRLS DB roles ignore RLS. Production `DATABASE_URL` must use a normal role.
- **Seeds:** removed `organizationId: null` lookups (`prisma/seed.ts`, `seeds/doctors|parties|products|realtime-transactions.ts`).
- **Verified (Dec 21, 2026):** upgrade path run end-to-end on PostgreSQL 16 (old schema + NULL-org rows → STEP A → `db push` → seed → STEP B). New tests: `src/lib/auth/__tests__/tenant-isolation.test.ts` (11 pass), `src/lib/db/tenant-rls.integration.test.ts` (5 pass on real Postgres: read, insert, update blocked across orgs; context is transaction-local). Full suite: no new failures vs. before (27 suites were already failing, unchanged). `tsc`: same 19 pre-existing errors, 0 new.
- **Apply order:** backup → `psql -f prisma/rls/tenant-rls.sql` → `npx prisma db push` → `npx prisma generate` → `npm run db:seed` → `psql -f prisma/rls/tenant-rls.sql` again.
- ~~Phase 1 still open: adopt `setTenantDbContext` in the remaining API routes; territory/zone management UI; per-app heartbeat.~~ Done in Slice 3.

### Phase 1 — Slice 3: close-out (Dec 21, 2026, not yet committed) — **PHASE 1 COMPLETE**

- **Tenant lock in every route, automatically:** `getSession()` binds the signed-in user's organization to the request (`src/lib/db/tenant-scope.ts`). The shared Prisma client (`src/lib/db/prisma.ts`) then runs every query of that request with `app.current_org` set; interactive and batch transactions set it once at the start. Covers all ~189 API routes and server pages with no per-route edits. Super admins outside support mode stay unscoped (support mode = scoped).
- **RLS on branch-owned tables:** `tenant-rls.sql` STEP C adds policies to `sales`, `purchases`, `batches`, `inventory`, `stock_adjustments`, `racks`, `held_bills`, `prescriptions`, `gst_transactions`, `narcotic_register`, `storage_locations`, `inventory_audits`, `vouchers`, `purchase_requisitions` (row visible only when its branch belongs to the current org). Total 28 tables.
- **Territories & zones:** Settings → _Territories & Zones_ (`territory-structure-card.tsx`) + `GET/POST/PATCH/DELETE /api/organization/structure` (`territory-structure-service.ts`). Create region (per country) → territory → zone, set managers, put branches in zones. A territory/zone manager (not owner/admin) is limited to the branches of the zones they manage (`getTenantContext` → `orgBranchIds`, `resolveBranchScopeForOrg`).
- **Owner console app registry:** `/platform` → Monitoring shows _Application registry_ (`application-registry-panel.tsx`, `GET /api/platform/applications`): status, online users (active last 15 min), active tenants, plans per app. Pharmacy beats itself (`app-heartbeat-service.ts`, `User.lastSeenAt` new column); other apps `POST /api/platform/applications/heartbeat` with header `x-heartbeat-key: $PLATFORM_HEARTBEAT_KEY` (new env var). No beat for 3 min → OFFLINE.
- **Launcher sync:** `scripts/mpharm-launcher.ps1` now, when `schema.prisma` or `tenant-rls.sql` changed, runs `prisma db push` (add-only; refuses data loss), `prisma generate`, `prisma db execute` of `tenant-rls.sql`, then rebuilds. Flag file `prisma/.last_schema_sync` (git-ignored). Earlier fix kept: build exit code read correctly, no false "self-healing" rebuild on normal stop.
- **Verified (Dec 21, 2026):** real Next.js server + PostgreSQL 16 (non-superuser role): logged-in tenant request emitted `set_config('app.current_org','default-org')` before each query; super-admin registry showed PHARMACY HEALTHY with live users, ETP turned HEALTHY after a keyed heartbeat, unkeyed heartbeat → 401; settings and platform pages 200. Integration tests: 14 pass (`tenant-rls` 10, `territory-structure` 4). Unit suite: 23 suites fail, all pre-existing (was 27), 0 new. `tsc`: same 19 pre-existing errors, 0 new.
- **Still required by owner:** production/local `DATABASE_URL` must use a normal DB role (not `postgres` superuser) or RLS is bypassed; set `PLATFORM_HEARTBEAT_KEY`; real plan prices (D21) and country reviewers (D22).

### Phase 2 — Tax engine (Dec 21, 2026, not yet committed) — **PHASE 2 COMPLETE**

- **New tables:** `TaxRule` (country + category + version, effective-dated, components JSON, source, local sign-off `approvedBy/approvedAt`), `TransactionTaxLine` (tax actually charged per line + component, with `taxRuleId`, currency, legal entity; RLS on), `FxRate` (dated rates with source). `Sale`, `Purchase`, `Voucher` gain `currency` + `legalEntityId`; `Sale.placeOfSupply`.
- **Rules as data:** `prisma/seeds/tax-rules.ts` — India GST 0/5/12/18/28/exempt (from 1 Jul 2017) + 40% (from 22 Sep 2025); Oman VAT 5% / zero-rated medicines (16 Apr 2021); Bahrain 5% → 10% (1 Jan 2022, two versions); Saudi 5% → 15% (1 Jul 2020, two versions). All `approvedBy = null` until the local reviewer signs (D22). GCC USD pegs seeded as FX; INR rates must be entered by the owner.
- **Engine:** `src/lib/tax/tax-engine.ts` (pure: category, rule by date, CGST+SGST vs IGST from seller vs buyer state/GSTIN, VAT, currency rounding 2/3 decimals) + `tax-rule-service.ts` (seller context from branch → legal entity → country/state/currency; writes tax lines; tax summary). Walk-in / unknown buyer = intra-state (supply at the counter).
- **Wired into every posting path:** POS `createSale`, POS scan-dispense, invoice edit (keeps the charged rates), sale returns (negative lines from the original), `createPurchase`, OCR bill provisioning, auto-PO, PR→PO, purchase returns. Old GST columns (`cgstAmount`…) still filled for India and stay read-only during migration; VAT is carried in `taxAmount` + tax lines. No rule found → legacy product rates (no behaviour change for un-synced DBs).
- **Backfill (idempotent):** currency + legal entity on existing sales/purchases/vouchers; historical sales get `LEGACY` tax lines from the old GST columns.
- **Owner console:** `/platform` → Monitoring → _Tax rules & exchange rates_: view versions per country, add a new version from a date (old one auto-closed; earlier start refused), reviewer sign-off, add FX rates. APIs: `/api/platform/tax-rules`, `/api/platform/fx-rates` (OMR→SAR via USD verified 9.7529), `/api/tax/rules`, `/api/tax/summary` (GST/VAT return basis, territory-scoped).
- **Sync:** `npm run db:sync-saas` (countries, apps, plans, tax rules, FX, backfills; no demo data). Launcher runs it after `db push`/`generate`/RLS whenever schema, RLS SQL or tax seed changes.
- **Verified (Dec 21, 2026):** 10 engine tests (India intra 12% → CGST 6 + SGST 6; inter-state 5% → IGST; GSTIN/state parsing; exempt; GST 40% date gate; BH 5%→10% and SA 5%→15% by date; OM zero-rated; OMR 3-decimal rounding). Real PostgreSQL: POS sale writes CGST+SGST lines with rule/currency/legal entity and totals match; customer with Maharashtra GSTIN at a Telangana branch → IGST 12, place of supply 27; sale return nets tax to 0; purchase from other-state supplier → IGST input tax. Fixed old DB test fixtures (tenant key): sales 23→26 of 29 pass, purchases 0→31 of 37 pass (remaining 3 + 6 failures pre-date this work: credit-sale settings, FEFO toggle, PO line MRP/GRN status). Unit suite: 0 new failures. `tsc`: 19 pre-existing errors, 0 new.
- **Not in Phase 2 (by plan):** e-invoice (India IRP, ZATCA Fatoora) and country invoice formats → Phase 4 country packs; POS money still rounds to 2 decimals (OMR/BHD 3-decimal POS = Phase 4); consolidated multi-currency reports → Phase 5.

### Phase 3 — Chemist onboarding (Dec 21, 2026, not yet committed) — **PHASE 3 COMPLETE**

- **New tables:** `OnboardingCase` (case no. `ONB-<country>-000001`, country, status, pilot flag, plan, legal/tax/licence/address fields, owner acceptance, reviewer note, link to the tenant once created), `OnboardingDocument` (type, file, SHA-256, document no., expiry, ACCEPTED/REJECTED + reason + reviewer), `OnboardingEvent` (full history). Platform-level tables (no tenant yet), so not under RLS; only platform admins outside support mode can use them.
- **Country forms (draft until local sign-off, D22):** `src/lib/onboarding/country-requirements.ts` — IN: GSTIN (format + state code must match), PAN, drug licence Form 20/21, PIN; docs: drug licence, pharmacist registration, PAN, address proof, GST certificate if GSTIN given. OM: CR, VATIN `OM`+10 digits, MOH licence; docs: CR, MOH pharmacy licence, pharmacist licence, owner civil ID, VAT certificate if VATIN. BH: CR (Sijilat), VAT 15 digits, NHRA licence; docs: CR, NHRA pharmacy licence, pharmacist licence, owner CPR, VAT certificate. SA: CR 10 digits, VAT `3…3` 15 digits, National Address postal code; docs: CR, MOH licence, SCFHS pharmacist licence, National Address, owner ID, VAT certificate.
- **Workflow (workbook §4.2):** DRAFT → SUBMITTED → UNDER_REVIEW → APPROVED → PROVISIONING → ACTIVE; ACTION_REQUIRED loops back; SUSPENDED / CLOSED (data kept, access stopped). Submit = form valid + every needed document uploaded + store code / admin email / tax no. free. Approve = every needed document ACCEPTED, dated if it expires, not expired. Create tenant = country launched **or** case marked pilot (Oman/Bahrain/Saudi are pilots until launched). Go live = owner acceptance recorded + legal entity + admin + tax rules (products, suppliers, sample sale shown as recommended). Reasons required to ask for changes, reject a document, suspend or close. Double-click safe (case is claimed before the tenant is created).
- **Create tenant:** reuses the 1-click service: org (country/currency/timezone), main branch, owner (no starter staff since Dec 22, 2026) with a random one-time password (`mustChangePassword`), settings, **legal entity in the case's country** (tax no., CR/PAN, licence, GST state code, currency), branches linked to it, **Pharmacy subscription on the chosen plan (TRIAL until go-live, then ACTIVE)**. Suspend / reactivate / close also update the org and its subscription.
- **Gap fixed:** the old 1-click onboarding (`/platform` → Tenant Chemist Shops) created no legal entity and no subscription until the next `db:sync-saas`; it now creates both at once (and refuses a tax no. already used in that country).
- **Documents:** PDF / PNG / JPEG / WEBP up to 10 MB, checked by file content; saved outside `public/` in `storage/onboarding/` (or `ONBOARDING_STORAGE_DIR`), shown only through the platform API. `storage/` added to `.gitignore`. **Back up this folder with the database.**
- **Owner console:** `/platform` → **Onboarding** tab: counts per status, filter by country/status/search, new application form that changes per country, case page with next-step buttons, document checklist (upload / view / accept / reject), go-live checklist, owner acceptance, history. APIs under `/api/platform/onboarding` (`/requirements`, `/:id`, `/:id/actions`, `/:id/documents`, `/:id/documents/:docId`).
- **Verified (Dec 21, 2026):** 6 unit tests (country formats, conditional VAT/GST certificate, expiry rules, status order). Real PostgreSQL exit-gate test: one test chemist each in **IN, OM, BH, SA** taken from application to live (submit blocked without documents, approve blocked until accepted, Gulf blocked until pilot, legal entity + currency + plan checked, go-live blocked without owner acceptance), suspend/reactivate, bad formats/duplicates/fake files refused, 1-click path now creates legal entity + subscription — 7/7 pass. Real Next server: Oman case run fully over HTTP (uploads, fake file 400, download, pilot gate, go-live). Unit suite: 0 new failures; `tsc`: 19 pre-existing errors, 0 new. Run DB tests with `--runInBand` (they share one test database).
- **Not in Phase 3:** chemist self-service sign-up page (today platform staff enter the application); Country Admin role for reviewers (today platform super admin); e-mail invites to staff; product/stock import wizard inside onboarding (existing import screens are used).

### Phase 4 — Country launch (Dec 21, 2026, not yet committed) — **PHASE 4 BUILD COMPLETE; each country still needs its own sign-off**

- **3-decimal money (OMR/BHD):** 55 money columns widened to 3 decimals (sales, items, payments, returns, credit notes, purchases, ledgers, vouchers, cash drawer, product + batch prices). Pricing rounds to the currency's minor unit (`roundTo`, `decimalsForCurrency`: OMR/BHD/KWD 3, others 2). Whole-unit round-off only for India. Edit, cancel, settle payment and returns keep the bill's currency decimals. POS and POS2 preview now use the branch's country, VAT rate and decimals (`getBranchMoneyContexts`), so the screen total equals the posted bill.
- **Invoice pack per country:** `src/lib/invoice/invoice-document-service.ts` + `GET /api/sales/:id/invoice-document`. Seller name, tax no., CR/PAN and licence come from the legal entity. SA: bilingual "Simplified tax invoice" (B2C) / "Tax invoice" (B2B); OM/BH: bilingual tax invoice with VATIN / VAT account no.; IN: GSTIN tax invoice. The receipt prints the tax **posted on the sale** (`breakdownFromSavedSale`), not a recalculation. Fake default GSTIN / VAT / licence / pharmacist values removed from receipt, PDF and Excel; scan-dispense no longer returns a hard-coded branch.
- **E-invoicing engine:** tables `EInvoiceConfig` (per legal entity; secrets sealed with AES-256-GCM, key `EINVOICE_SECRET_KEY`) and `EInvoiceDocument` (one per sale / return; under RLS). `src/lib/einvoice/`:
  - **Saudi ZATCA Phase 2:** secp256k1 key + CSR, compliance CSID (OTP from Fatoora portal), 6 compliance sample documents, production CSID; UBL 2.1 XML with XAdES signature, QR tags 1–9, invoice counter (ICV) + previous-hash chain locked per unit; simplified invoices reported, standard invoices cleared; credit notes for returns. Before onboarding: QR tags 1–5 and status NOT_CONFIGURED.
  - **India IRP (NIC direct API, schema 1.1):** only B2B bills with buyer GSTIN, only when the entity marks turnover above ₹5 crore and saves API credentials; IRN, ack no. and signed QR stored. Others: NOT_REQUIRED.
  - **Oman / Bahrain:** NOT_REQUIRED today (Oman Fawtara phase 1 covers ~100 large taxpayers from Aug 2026; Bahrain has no mandate). Re-check before each launch.
  - A signed / reported / IRN-issued bill cannot be edited or cancelled; use a return (credit note).
  - Failed sends stay queued: `POST /api/cron/einvoice` (header `x-cron-secret: $CRON_SECRET`, or super admin) retries up to the attempt limit.
- **Tenant screen:** Settings → **E-invoicing**: per legal entity status, ZATCA onboarding form, IRP settings, on/off, document counts, recent documents with Retry. Billing tab now shows the org's real base currency.
- **Owner console:** `/platform` → Monitoring → **Country launch gate**: per country checks (named reviewer sign-off D22, all tax rules in force approved, FX rate to USD, at least one tenant legal entity), record sign-off, **Launch** (only when all pass) or pause. Re-seeding no longer resets a launched country.
- **Verified (Dec 21, 2026):** 14 unit tests (decimals, secret box, CSR, signed XML verifies with the certificate key, QR tags, IRP payload, invoice pack, posted-tax receipt). 4 real-PostgreSQL tests: Oman sale stored as 1.296 OMR with no round-off; Saudi sale NOT_CONFIGURED with basic QR; Saudi onboarded unit signs two sales with ICV 1→2 and hash chain, bill locked; India without IRP NOT_REQUIRED. Real Next server: country gate API refuses Oman launch until checks pass; e-invoice config API; cron route refuses a wrong secret. Full suite: 0 new failing suites (failed tests 86 → 67); `tsc`: 19 pre-existing errors, 0 new.
- **Live ZATCA developer portal (Dec 21, 2026):** onboarding with OTP 123345 → compliance CSID → all 6 sample documents PASS → production CSID; two real POS sales signed and reported (ICV 1, 2) → ACCEPTED_WITH_WARNINGS. Warnings: seller national address must be complete (street, 4-digit building no., district, city, 5-digit postal code) — fill these on the Saudi branch/legal entity; certificate warning is a developer-portal quirk (it issues a fixed production certificate, so SANDBOX signs with the compliance certificate).
- **Not yet done:** IRP sandbox run (needs NIC sandbox API credentials from the owner); Arabic product names on invoices (product table has no Arabic name); India INR↔USD FX rate; reviewer sign-offs and Oman/Bahrain/Saudi launch (owner action).

### Phase 5 — Owner console & finance (Dec 21, 2026, not yet committed) — **PHASE 5 COMPLETE**

- **App health (workbook §11.1–11.2):** `Application` gained `latencyMs`, `errorRatePct`, `requestsPerMin`, `failedJobs`, `maintenanceNote`, `maintenanceUntil`. Heartbeat (`POST /api/platform/applications/heartbeat`) now takes those metrics; status is derived: error rate ≥ 5 % or latency > 2 s = DEGRADED, ≥ 25 % = MAJOR_INCIDENT, no beat for 3 min = OFFLINE. Owner can put an app into planned **Maintenance** (window + notice; heartbeats do not override it; it ends by itself). Pharmacy reports its own DB latency; its request error rate needs request-level metrics (Phase 7 observability).
- **Active users (definition shown on screen):** signed in with a request in the last 15 min. `/platform` → Monitoring → registry now also shows Pharmacy users online **by country and by tenant**, with window and measurement time.
- **Owner console panel** (`/platform` → Monitoring, `GET /api/platform/owner-console?view=…`), platform data only — no tenant sales (workbook §2; tenant data needs logged support mode):
  - **Tenants:** countries / legal entities, apps subscribed with plan, price and days to renewal (≤ 30 d flagged), onboarding case, users and branches against plan limits, users online.
  - **Subscription revenue:** MRR per app and country in the plan's own currency (yearly ÷ 12), per-currency totals, converted total in USD/INR/SAR/OMR/BHD with rate, rate date and source; a currency with no rate is listed and left out (never added raw). Renewals due in 30 d, expired.
  - **Security centre:** failed logins (new `LOGIN_FAILED` audit event), lockouts, accounts locked now, cross-tenant branch access denied (new `ACCESS_DENIED` event in `assertBranchAccess`), support-mode sessions, active super admins, last 100 events.
- **Consolidated sales & profit (tenant, workbook §10.1–10.3):** Reports → **Consolidated Sales & Profit** (`/reports/consolidated`, `GET /api/reports/consolidated`). Group by country, legal entity, region, territory, zone or branch; one row per group **and currency**; net sales, returns, net revenue, tax collected (apart, not revenue), COGS (batch cost, restocked returns added back), gross profit, margin; converted columns in the chosen reporting currency using **each transaction day's** FX rate, with every rate used listed. Territory / zone managers see only their branches. Super admin needs support mode.
- **Gap fixed:** `/platform` → Financials added INR, OMR, BHD and SAR shop revenue into one ₹ total. Totals now cover INR shops only and list the other-currency shops apart.
- **Verified (Dec 21, 2026):** 9 new tests on real PostgreSQL (status thresholds, maintenance window, MRR yearly/monthly, INR + OMR kept apart and converted per day, missing rate not added, return tax + restocked cost, territory and manager scope, tenant renewal + online count, heartbeat → DEGRADED → MAINTENANCE, security counts). Real Next server: all owner-console views, consolidated report, `/platform`, `/reports/consolidated` 200; a wrong password shows up as LOGIN_FAILED. Full suite: 0 new failing suites; `tsc`: 19 pre-existing errors, 0 new.
- **Still owed by owner:** real plan prices (subscriptions without a plan/price show as such), INR ↔ USD FX rate for converted totals, operating expenses for net profit (not modelled yet).

### Phase 6 — More apps on the shared platform (Dec 21, 2026, not yet committed) — **PHASE 6 PLATFORM SIDE COMPLETE**

- **Scope:** SmartMart AI and ETP run as their own deployments with their own databases (workbook §3, §13–14). The platform gives them identity, subscriptions, audit and monitoring. Their own product modules (POS + AI weighing, ETP project modules) are built in their own repos once requirements and owners are ready (workbook §19.1); each passes its own UAT + security review.
- **Per-app API keys** (`AppApiKey`, only the SHA-256 hash stored, shown once, scopes `heartbeat` / `sso` / `entitlements` / `audit`, revocable). `/platform` → Monitoring → **Connect apps** creates and revokes them. A per-app key can only report its own app's heartbeat; the old shared `PLATFORM_HEARTBEAT_KEY` still works.
- **Shared login (SSO into other apps):** top-bar grid button (`AppSwitcher`) → `GET /api/platform/apps/launch?code=SMARTMART` → one-time code (60 s, single use, `AppLaunchTicket`) → `<app address>/sso/platform-callback?code=…`. The app's server swaps it at `POST /api/platform/app-gateway/sso/exchange` (header `x-app-key`) for user, app role, tenant, legal entities and plan. Rechecked at swap time. Platform admins without a tenant are refused (support mode only, workbook §2).
- **Subscriptions:** `TenantApplication` per tenant per app (TRIAL/ACTIVE/SUSPENDED/EXPIRED/CLOSED, plan, end date), set in **Connect apps**. Apps read plan + limits at `GET /api/platform/app-gateway/entitlements?organizationId=`.
- **App roles:** tenant owner = ADMIN in every subscribed app; other staff need a role (ADMIN/MANAGER/USER/VIEWER, `UserApplicationAccess`) set by their own owner in Settings → **Apps & SSO**. Cross-tenant grants refused.
- **Audit:** `POST /api/platform/app-gateway/audit` (≤ 100 events) lands in the shared audit log as `<APP>:<entity>`.
- **Verified:** 10 tests on real PostgreSQL (key hash/scope/revoke, entitlement reasons, launch code single-use + bound to its app + recheck, owner vs staff roles, audit ingest, heartbeat). Live server: address → key → subscribe → launch redirect → exchange (once) → entitlement → audit → heartbeat (spoofing another app refused).

### Phase 7 — Scale (Dec 21, 2026, not yet committed) — **PHASE 7 COMPLETE (tools + tests); each enterprise move is an owner decision**

- **Dedicated database per tenant (D20):** `Organization.databaseMode` SHARED/DEDICATED, `databaseUrlEnv` (name of the env var holding the URL; the URL is never stored), `dataRegion`, `dbMovedAt`. The Prisma client sends a DEDICATED tenant's business data (products, stock, sales, purchases, accounts, …), raw SQL and transactions to its database; identity, branches, plans, tax rules and platform records stay on the shared DB and are mirrored one way into the dedicated DB (auto after each change, or **Sync mirror**). Missing URL = error, never stale shared data (fails closed).
- **Move tool:** `npm run db:tenant-move -- --org <code> --env TENANT_DB_<NAME> --region <REGION>` (`--dry-run` first; stop the app). Creates the schema, copies the tenant (worked out from the Prisma schema: org column → parent links → global reference tables), compares row counts table by table, only then switches. `--back` returns to SHARED (business rows upserted; control-plane never overwritten). `--orphans` lists rows that belong to no tenant. Shared rows are kept as a fallback copy.
- **Data residency:** `Country.dataRegion` (set in **Scale** panel). A country with an in-country region needs every tenant there on a DEDICATED DB in that region; shown per tenant and added as a 5th check in the country launch gate.
- **Enterprise SSO (OIDC):** per tenant (`TenantSsoConfig`, secret sealed with `EINVOICE_SECRET_KEY`) in Settings → **Apps & SSO** (issuer, client ID/secret, allowed e-mail domains, Test provider). Login page → **Sign in with company SSO** → company code → provider → back with a 60 s one-time ticket → NextAuth `enterprise-sso`. PKCE + state + nonce; ID token signature (RS/ES), issuer, audience, expiry checked with Node crypto (no new package). User must already exist in that tenant. **Force SSO** turns off password, e-mail code and Google login for that tenant's staff (platform admins exempt). Works with Microsoft Entra ID, Google Workspace, Okta, Keycloak.
- **Backup + restore test:** `npm run dr:test` (backup + restore into a temp DB + row-count compare + drop) and `npm run dr:backup`. Dumps in `backups/` (git-ignored, newest 14 kept; set `BACKUP_DIR`, `PG_BIN` on Windows e.g. `C:\Program Files\PostgreSQL\16\bin`). Uses `--enable-row-security` so the tenant lock does not block a non-superuser dump. Schedule daily in Windows Task Scheduler / cron; copy `backups/` off the server.
- **Load test:** `npm run load:test -- --url <site> --email <user> --password <pw> --concurrency 20 --seconds 30` (p95 limit `--p95`, default 1500 ms, < 1 % errors). Run on a test copy.
- **Owner console:** `/platform` → Monitoring → **Scale** shows last backup / restore test / load test (green only if passed and recent), country data regions, tenant database + region + residency + SSO.
- **Verified (Dec 21, 2026):** 13 tests on real PostgreSQL (copy only own tenant + counts match, routing business vs identity, transactions, mirror refresh, fail closed, residency rules, OIDC signature/issuer/audience/nonce/expiry/alg none, state tampering, domain + unknown user refused, ticket single use, force SSO). Live server: tenant moved to a second DB, app served its products from there, then moved back with new data kept; full OIDC sign-in against a local test provider; password login refused when forced. Restore test PASSED (89 tables); load test 10 users × 15 s: 38 req/s, p95 326 ms, 0 errors. Full suite: 0 new failing suites (25 pre-existing), 23 new tests pass; `tsc`: 19 pre-existing errors, 0 new.
- **Owner to do on live:** keep `EINVOICE_SECRET_KEY` set (SSO secrets), set `PG_BIN` if pg_dump is not in PATH, schedule `npm run dr:test` daily, register the SSO callback URL at each company's provider. Not covered here: hosting a dedicated DB inside a country (pick a provider per region when a country requires it).

**Phase 0 exit gate:** owner marks D11–D22 `APPROVED` (or changes them). Then Phase 1 (foundation) starts. Until approved, no schema change is made for these items.

### Shop data: 30 days on live, older on the owner's drive (Dec 22, 2026) — **CODE READY, NOT TURNED ON**

Owner decision 22 Dec 2026: each shop keeps 30 days on live. Older data goes to a 2 TB drive on the owner's PC and comes back when the customer asks.

- **Order, every night:** (1) `npm run shop:data -- nightly --apply` on the server writes finished bills older than 30 days to `moved-*.gz`. (2) `scripts/backup/pull-shop-data.ps1` on the PC copies the file, checks its SHA-256 and confirms. (3) The next nightly run deletes those rows from live. No confirmation = nothing deleted.
- **Moves:** bills with items, payments, returns, tax lines, e-invoice; stock movement history; audit log; notifications.
- **Stays on live:** unpaid bills, open credit notes and commissions, e-invoices not accepted yet, Schedule H1 bills, purchases, customer and supplier accounts, vouchers, stock, registers.
- **Give data back:** `npm run shop:data -- restore --org <code> --from 2026-03-01 --to 2026-03-31 --apply`. It stays on live 30 days (`--keep-days`). Live rows are never overwritten. Without `--apply` it only shows the count.
- **Whole shop file** (`full-*.gz`) also every night, 7 kept on the server, 30 on the drive. No passwords or keys inside, but patient names are: lock the drive (BitLocker).
- **`moved-*.gz` is the only copy of old bills.** Never delete. GST law: keep records 72 months after the annual return due date (CGST Act s. 36), so keep two copies (server folder + drive).
- **Effect on reports:** sales, GST and return screens only see what is on live. File GST before the days leave, or restore first.
- **Needs on live:** 7 new indexes (`prisma db push` as postgres), cron job, Windows scheduled task, `SHOP_DATA_DIR`.
- **Test, 30,000 bills with 4 items:** file 17.6 MB, delete 20 s, restore 84 s, sales table identical after the round trip.

### Services on / off per shop (Dec 22, 2026) — **ON LIVE since Dec 23, 2026**

SuperAdmin picks which services each chemist gets: `/platform` → **Services On / Off**, the **Services** button on a shop card, or the services step of an onboarding case (applied when the tenant is created).

- **List:** 28 services in `src/lib/services/service-catalog.ts` (label, pages, APIs, country law, what it needs). Add a new service there and nowhere else.
- **Levels:** country default, then shop. A shop setting beats the country. Region, territory, zone and branch can only turn a service **off** for their part. No row = standard (all on; cash drawer camera off), so old shops do not change.
- **Law locks:** a service a country requires cannot be turned off there (Saudi: e-invoice, and sales returns with credit notes). A service not made for a country cannot be turned on there.
- **Always on:** POS billing, sales, customers, products, stock, expiry, purchases, 3-way match (supplier dues are booked there), prescriptions, H1 / narcotics registers, tax, users, settings.
- **Off means:** menu, page, buttons, shortcut keys and API are all closed (`403 SERVICE_OFF`), and background jobs skip the shop. **No data is deleted.** Turn on = everything is back.
- **Wiring:** page `layout.tsx` uses `servicePage`, API routes use `withService`, screens use `useServices` / `ServiceGate`, jobs use `service-access.ts`. `service-wiring.test.ts` fails when a listed page or API has no check. Every change is in the audit log as `SERVICE_CHANGED`.
- **Data:** new table `service_settings` (RLS: a shop can read, only the platform can write) and `OnboardingCase.services`.
- **Deployed:** only the new table, column and STEP D of `prisma/rls/tenant-rls.sql` were run by hand as postgres, then grant, build, restart. `db push` and `db:sync-saas` were not run. The on/off screen was not clicked on live yet.
- **Verified (Dec 22, 2026):** 9 tests on real PostgreSQL (zone / territory / region, country default, law locks, tenant lock, onboarding). Real browser: 40 pages with all on, all off, all on again; menu and pages the same as at the start. A bill made with everything off has the same total and tax.

### Bill scan: no made-up data (Dec 23, 2026) — **ON LIVE (a0ac57d)**

Owner decision 23 Dec 2026: keep the Gemini key for bill scan, and stop the made-up bill.

- **Cannot read the bill:** the scan answers `422 BILL_UNREADABLE` and saves nothing. Before, it answered with a sample bill (Mahaveer Pharma) at 95 %.
- **Cannot read a value:** it stays empty and the screen lists it. Batch, expiry, MRP, rate, quantity, supplier, invoice number and date are never guessed. Before, three layers filled them in.
- **Auto-save to stock** only when every value was read, rate is not above MRP, and the lines match the printed total within 2.00 (`src/lib/scanner/bill-check.ts`). Otherwise the answer carries `needsReview`.
- **Also fixed:** strength cut from the name (TELMA 40 became TELMA), 0 % GST turned into 12 %, CSV and Excel expiry dates, counter camera showing sample medicines when it recognised nothing.
- **Tests:** `no-invented-bill-data.test.ts`, `scan-routes.test.ts`. Gemini answers are simulated; no real Gemini call was made.

### Strip scan: no made-up data (Dec 23, 2026) — **ON LIVE (d7c8ae2)**

Same rule as the bill scan, for the strip scanner (Products, Stock count) and the counter strip scanner (POS, F9).

- **Not read means empty.** Before, a missing batch became `BT-<time>`, expiry became 31 Dec two years ahead, MRP 100, cost 65-72 % of MRP, quantity 10. The manufacturing date could also be taken as expiry.
- **Saving to stock** needs name, batch, expiry, MRP, purchase price, tablets per strip, quantity, and drug schedule for a new medicine (`src/lib/scanner/strip-check.ts`, checked again in `/api/inventory/scan/commit`).
- **Right medicine:** stock goes to an existing medicine only on same barcode, same name, or same brand plus same batch. Before, a same-salt or same-first-word match was enough (DOLO 650 onto DOLO 500).
- **Counter strip scan** bills only a medicine and batch that are in stock, with the saved expiry. Before, `/api/pos/scan-dispense` created the medicine and a batch of 50.
- **Camera not available** shows an error. Before, it switched to a simulator that returned Augmentin 625. Samples stay for trying, and can never be saved or billed.
- One reader now: `pharma-ocr-engine.ts`. The copies in the web worker are gone.
- **Photo without Gemini** no longer hangs (tesseract worker path).
- **Tests:** `no-invented-strip-data.test.ts`, `scan-routes.test.ts`, `scan-dispense-route.test.ts`. No real Gemini call was made.

### SuperAdmin shop list and country safety (Dec 23, 2026) — **ON LIVE (d7c8ae2)**

- **Onboarding tab** also lists shops already onboarded, with an "Open shop" button. Before, it showed only applications, so shops made with "Onboard Chemist Shop" looked missing.
- **"Provision Main Store"** works only on the shop with code `DEFAULT`, and the button is hidden without one. Before, it took the oldest customer shop and rewrote its country, currency, timezone and tax settings. On live an Indian shop was moved to Oman, most likely by this button; it was set back on 23 Dec.
- **Create staff:** the shop list is filled again (it read the wrong field, so every new staff member got a new shop). Staff added to an existing shop never change that shop's country, currency or tax.
- Search on the shops tab no longer crashes when a shop has no code.
- **Tests:** `provision-main-dispensary.test.ts`, `onboarding-safety.integration.test.ts`.
