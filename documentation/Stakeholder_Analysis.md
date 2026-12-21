# Stakeholder Analysis
**Metapharsic PharmaCare**  
*Updated: December 21, 2026*

| Stakeholder | Role / System Actor | Primary Needs | Key Modules |
|---|---|---|---|
| **Global Platform SuperAdmin** (`metapharsic@gmail.com`) | Platform Owner & Cloud Governor | Tenant onboarding, IAM enforcement, Gmail/OAuth setup, billing/subscriptions, 2FA security | `/platform`, `/platform?tab=smtp`, `/platform?tab=users` |
| **Chemist Shop Owner / Org Admin** | Tenant Administrator | Multi-branch visibility, profit/GST reports, staff RBAC, period locks, 2FA QR enforcement | `/settings`, `/users`, `/finance`, `/reports` |
| **Store Manager** | Branch Supervisor | Purchase approvals, AI bill scanning, stock adjustments, expiry/vendor returns | `/purchases`, `/purchases/scan`, `/inventory`, `/expiry` |
| **Licensed Pharmacist** | Clinical Dispenser | Prescription validation, Schedule H/H1/X compliance, substitute lookup, refills | `/prescriptions`, `/pos`, `/refills`, `/reports/narcotics` |
| **POS Cashier** | Billing Operator | Fast keyboard-first billing, barcode scanning, cash drawer camera audit, receipt printing | `/pos`, `/pos2`, `/pos-camera`, `/sales` |
| **Auditor / Accountant** | Compliance & Finance | Immutable audit logs, double-entry ledgers, Tally sync, GSTR-1/3B filings | `/audit`, `/finance`, `/gst`, `/reports/compliance` |
| **Territory / Zone Manager** *(planned, Phase 1)* | Scoped operations lead | See only assigned territory/zone branches, territory sales & stock reports | `/platform` territories (planned) |
| **Country Compliance Reviewer** *(planned, Phase 4)* | Tax & regulatory sign-off per country (IN/OM/BH/SA) | Approve tax rules, invoice formats, e-invoicing before country go-live | `IMPLEMENTATION_BASELINE.md` §15 D22 |
| **App Product Owners** *(planned, Phase 6)* | SmartMart AI, ETP owners | Own app scope, UAT, release in shared SaaS console | Application registry (planned) |
