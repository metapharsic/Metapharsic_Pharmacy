# Stakeholder Analysis
**Metapharsic PharmaCare**  
*Updated: December 10, 2026*

| Stakeholder | Role / System Actor | Primary Needs | Key Modules |
|---|---|---|---|
| **Global Platform SuperAdmin** (`metapharsic@gmail.com`) | Platform Owner & Cloud Governor | Tenant onboarding, IAM enforcement, Gmail/OAuth setup, billing/subscriptions, 2FA security | `/platform`, `/platform?tab=smtp`, `/platform?tab=users` |
| **Chemist Shop Owner / Org Admin** | Tenant Administrator | Multi-branch visibility, profit/GST reports, staff RBAC, period locks, 2FA QR enforcement | `/settings`, `/users`, `/finance`, `/reports` |
| **Store Manager** | Branch Supervisor | Purchase approvals, AI bill scanning, stock adjustments, expiry/vendor returns | `/purchases`, `/purchases/scan`, `/inventory`, `/expiry` |
| **Licensed Pharmacist** | Clinical Dispenser | Prescription validation, Schedule H/H1/X compliance, substitute lookup, refills | `/prescriptions`, `/pos`, `/refills`, `/reports/narcotics` |
| **POS Cashier** | Billing Operator | Fast keyboard-first billing, barcode scanning, cash drawer camera audit, receipt printing | `/pos`, `/pos2`, `/pos-camera`, `/sales` |
| **Auditor / Accountant** | Compliance & Finance | Immutable audit logs, double-entry ledgers, Tally sync, GSTR-1/3B filings | `/audit`, `/finance`, `/gst`, `/reports/compliance` |
