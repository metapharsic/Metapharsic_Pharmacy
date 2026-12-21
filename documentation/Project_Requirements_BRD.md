# Business Requirements Document (BRD)
**Metapharsic PharmaCare — Enterprise Multi-Tenant Pharmacy Platform**  
*Updated: December 21, 2026*

## 1. Business Objectives
- Deliver a multi-tenant cloud pharmacy ERP and POS platform supporting independent chemist shops, multi-branch chains, and sovereign territory deployments (`IN`, `SA`, `OM`, `BH`, `QA`, `MV`).
- Eliminate manual data entry via AI-assisted purchase bill scanning (`/purchases/scan`), strip/barcode scanning, and automated FEFO batch inventory provisioning.
- Enforce statutory pharmaceutical compliance (Indian Schedule H/H1/X & GST/DPCO, Saudi SFDA/ZATCA Phase 2, Oman/Bahrain/Qatar/Maldives regulations) with tamper-evident audit trails.

- **Become a multi-application SaaS platform (Dec 2026):** one owner console hosting Pharmacy (first), SmartMart AI and ETP Project Management as separate apps, with per-app health and active-user visibility.
- **Territory-aware chemist onboarding** in core markets India, Oman, Bahrain and Saudi Arabia: tax (GST/IGST, VAT), currency (INR/OMR/BHD/SAR), invoicing and regulation applied per legal entity's country. Plan: `Project_Requirement/SaaS_Design_and_Roadmap.md`; decisions: `IMPLEMENTATION_BASELINE.md` §15.

## 2. Core Business Capabilities
1. **Multi-Tenant Governance & Sovereign Cloud (`/platform`):** Organization onboarding, geo-political zone isolation, subscription licensing, IAM policy enforcement, Gmail SMTP/OAuth, and Global Drug Directory.
2. **Dispensary POS & Billing (`/pos`, `/pos2`, `/pos-camera`):** Keyboard-first fast billing, split-matrix POS, receipt printing, sales returns, credit notes, and cash-drawer camera verification.
3. **Inventory, Batch & Expiry Control (`/inventory`, `/products`, `/expiry`):** Real-time stock per branch, FEFO batch allocation, rack/shelf mapping (`Rack`), expiry quarantine, and vendor returns.
4. **Procurement & AI Bill Ingestion (`/purchases`, `/purchases/scan`):** PO → GRN → 3-way match, PDF/image bill parsing (`pdf-parse`, `gemini-2.5-flash`, `tesseract.js`), and atomic stock/ledger posting.
5. **Financial Accounting & Tax (`/finance`, `/gst`):** Double-entry ledgers, receipt/payment vouchers (F6), period locking, Tally export, and GSTR-1 / GSTR-3B / ZATCA reporting.
6. **Patient Retention & Alerts (`/refills`, `/prescriptions`):** Prescription tracking, automated refill reminders, and WhatsApp/Gmail notifications.
