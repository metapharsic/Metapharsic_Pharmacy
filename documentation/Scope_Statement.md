# Project Scope Statement
**Metapharsic PharmaCare**  
*Updated: December 21, 2026*

## In Scope (Implemented)
- **Platform Control Plane (`/platform`):** Multi-tenant chemist onboarding, user governance, IAM policy rules, sidebar delegation, geo-political zones, sovereign cloud nodes, subscriptions, WhatsApp provisioning, Gmail SMTP & Google OAuth setup, and 2FA QR management.
- **Store Operations:** Product master & HSN/GST catalog, batch/expiry/rack inventory, POS (`/pos`, `/pos2`), purchase orders & AI bill scanner (`/purchases/scan`), prescriptions, refills, doctors/commissions, customers/credit notes, double-entry finance, and statutory GST/compliance reports.
- **Security & Recovery:** Gmail SMTP OTP password recovery (`/reset-password`), passwordless Gmail OTP login (`/api/auth/email-otp`), Google OAuth, and per-user TOTP 2FA QR codes (`/settings` & `/platform`).

## Planned Scope — Multi-App SaaS Roadmap (Phases 0–7)
See `Project_Requirement/SaaS_Design_and_Roadmap.md`. Phase 0 decisions: `IMPLEMENTATION_BASELINE.md` §15 (pending owner sign-off).
- **Phase 1 Foundation:** application registry, `LegalEntity`, Region/Territory/Zone, required tenant key + Postgres RLS, plans per app.
- **Phase 2 Tax engine:** versioned `TaxRule` + per-component tax lines (GST and VAT).
- **Phase 3 Onboarding:** chemist onboarding workflow with document review.
- **Phase 4 Country launch:** India baseline, then Oman pilot (approved), then Bahrain, then Saudi; ZATCA Phase 2 and India IRP integrations.
- **Phase 5 Owner console & finance:** per-app health/active users, FX rates, consolidated reports.
- **Phase 6 More apps:** SmartMart AI, ETP. **Phase 7 Scale:** dedicated DB, data residency, DR.
- Core markets IN, OM, BH, SA. Qatar and Maldives config retained but parked.

## Out of Scope (Current Release)
- Native iOS/Android mobile binaries (web responsive UI + PWA camera scanning are supported).
- Direct automated e-way bill government portal submission (GSTR-1/3B and ZATCA exports are generated for filing).
- Unattended hardware IoT MQTT broker provisioning (broker host/credentials require per-site configuration).
