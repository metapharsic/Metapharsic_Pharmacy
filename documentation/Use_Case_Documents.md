# Use Case Documents
**Metapharsic PharmaCare**  
*Updated: December 10, 2026*

## UC-01: SuperAdmin Gmail & 2FA Authentication
- **Actor:** Global SuperAdmin (`metapharsic@gmail.com`)
- **Flows:**
  1. **Standard + 2FA:** Enter `metapharsic@gmail.com` + password → `/api/login-threads` validates bcrypt & prompts for 6-digit TOTP from Authenticator app (paired via `/platform?tab=smtp` QR code) → JWT session issued.
  2. **Gmail OTP Sign-In:** Click **Sign in with Gmail OTP Code** on `/login` → `POST /api/auth/email-otp` sends 6-digit code via Gmail SMTP → `signIn('email-otp')` verifies SHA-256 hash & expiry → JWT session issued.
  3. **Password Recovery:** On `/reset-password`, request Email OTP → `POST /api/reset-password` dispatches code via Gmail SMTP (or returns HTTP `503` if unconfigured) → verify OTP & reset password.

## UC-02: Add Product with Dynamic UOM & Initial Batch Ingestion
- **Actor:** Chemist Admin / Store Manager / Pharmacist
- **Flow:** Open `/products/new` → select `Unit of Measure` (`Strip`/`Bottle`/`Tube`/etc.) → enter `Tabs / Caps per Strip` (auto-formats `Pack Size`) or `Net Volume / Weight` → choose `Schedule H/H1/X` (`Prescription required (Rx)` auto-checks) → click **Load Initial Stock Now** (active branch auto-selected) → enter Batch, Expiry, Qty, Rack (`A1-SHELF-01`) → `POST /api/products` resolves `Rack.id` via `resolveProductRackId` and atomically creates `Product`, `Batch`, `Inventory`, and `InventoryMovement`.

## UC-03: AI Purchase Bill Scan & Atomic Provisioning
- **Actor:** Store Manager / Pharmacist
- **Flow:** Upload distributor PDF/image at `/purchases/scan` → `POST /api/purchases/scan` extracts supplier, invoice, GST slabs, and line items → user reviews/edits → confirms modal barrier → `POST /api/purchases/scan/commit` executes atomic `prisma.$transaction`.
