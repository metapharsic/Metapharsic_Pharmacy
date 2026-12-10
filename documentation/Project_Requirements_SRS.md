# Software Requirements Specification (SRS)
**Metapharsic PharmaCare**  
*Updated: December 10, 2026*

## 1. System Stack
- **Frontend:** Next.js 14.2.5 (App Router), React 18.3, TypeScript 5.5, Tailwind CSS, Radix UI, Lucide Icons.
- **Backend:** 189 Next.js API Route handlers under `src/app/api/`, Zod schema validation, Prisma ORM 5.17.
- **Database:** PostgreSQL (`prisma/schema.prisma` — 63 models, 26 enums) with strict `organizationId` / `branchId` tenant isolation.
- **Authentication & Security:** NextAuth v4 JWT (`Credentials`, `email-otp`, dynamic `GoogleProvider`), bcryptjs (cost 12), RFC 6238 TOTP 2FA QR codes (`qrcode`), and Gmail SMTP (`nodemailer`).

## 2. Functional Requirements Summary
- **FR-01 Identity & Access:** Role-based access (8 roles, 63 permissions), SuperAdmin (`metapharsic@gmail.com`) platform governance, Gmail OTP login, Google OAuth, Forgot Password OTP, and 2FA QR setup.
- **FR-02 Catalog & Inventory:** Dynamic unit-of-measure product creation (`Strip`, `Bottle`, `Tube`, `Vial`, `Ampoule`, `Sachet`, `Box`, `Piece`), automatic Rx toggle for Schedule H/H1/X, rack relation mapping (`Rack`), and initial batch ingestion.
- **FR-03 POS & Sales:** Multi-batch FEFO deduction, GST/VAT calculation, split tender payments, sales returns, and thermal/A4 invoice PDF generation.
- **FR-04 Procurement & Vision Scan:** Multi-tier bill parsing with mandatory human confirmation barrier (`POST /api/purchases/scan/commit`) before stock or supplier ledger mutation.
- **FR-05 Finance & Compliance:** Double-entry journal postings, period locks, immutable `AuditLog`, and statutory tax/narcotics registers.

## 3. Non-Functional Requirements
- **Tenant Isolation:** Zero cross-organization data leakage across API routes, queries, and reports.
- **Availability & Runtime:** Production hosted at `https://pharmacy.metapharsic.cloud` on PM2 (`metapharsic-pharmacy`, port `3005`).
- **Verification:** Automated Jest unit, component, and E2E suites (143 test files + `tests/` scripts).
