# User Stories & Product Backlog
**Metapharsic PharmaCare**  
*Updated: December 10, 2026*

## Completed Epics & User Stories

### Epic 1: Authentication, Gmail Integration & 2FA Security
- **US-01:** As Platform SuperAdmin (`metapharsic@gmail.com`), I want to configure Gmail SMTP (`smtp.gmail.com`) and Google OAuth in `/platform?tab=smtp` without restarting the server. ✅ *Done*
- **US-02:** As any registered user, I want Forgot Password OTPs (`/reset-password`) and Gmail Login OTPs (`/api/auth/email-otp`) delivered reliably to my Gmail inbox, or return HTTP `503` if SMTP is misconfigured. ✅ *Done*
- **US-03:** As SuperAdmin or an onboarded chemist user, I want a scannable 2FA QR code (`/settings` and `/platform`) with 6-digit verification so I can pair Google Authenticator / Authy. ✅ *Done*

### Epic 2: Product Catalog, Dynamic UOM & Initial Stock
- **US-04:** As a pharmacist/manager, I want `Unit of Measure` as a dropdown (`Strip`, `Bottle`, `Tube`, `Vial`, etc.) that dynamically switches between `Tabs / Caps per Strip` and `Net Volume / Weight`. ✅ *Done*
- **US-05:** As a pharmacist, selecting `Schedule H`, `H1`, or `X` should automatically check `Prescription required (Rx)`, and initial batch loading should auto-select my active branch and resolve rack locations (`Rack.id`). ✅ *Done*

### Epic 3: AI Purchase Bill Scanning & POS
- **US-06:** As a store manager, I want to upload a PDF/photo of a distributor bill at `/purchases/scan`, review extracted items, confirm via modal barrier, and atomically update batches, inventory, payables, and GST ITC. ✅ *Done*
- **US-07:** As a cashier, I want a keyboard-first POS (`/pos2`) with barcode lookup, FEFO batch selection, and cash-drawer camera logging (`/pos-camera`). ✅ *Done*
