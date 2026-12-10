# Known Issues Log
**Metapharsic PharmaCare**  
*Updated: December 10, 2026*

---

## Active Known Issues

| Issue ID | Version | Module | Description | Severity | Workaround | Target Fix |
|---|---|---|---|---|---|---|
| KI-001 | v2.2.0 | Auth / Google OAuth | **Continue with Google (Gmail)** on `/login` requires a Google Cloud OAuth 2.0 Client ID & Client Secret configured by SuperAdmin | Medium | Use **Sign in with Gmail OTP Code** (already live via `metapharsic@gmail.com` SMTP) or Email + Password + 2FA QR until Google Cloud credentials are saved in `/platform?tab=smtp` | Config step |
| KI-002 | v2.2.0 | Tests (`products/import`) | Pre-existing unit test `src/app/api/products/import/route.test.ts` expects 2 arguments on `importProductsFromCsv` while route passes 3 (`file, userId, orgId`) | Low | Update mock expectation in `import/route.test.ts` to accept 3rd `organizationId` argument | v2.2.1 |
| KI-003 | v2.1.0 | Cold Chain / Hardware | Optional MQTT cold-chain sensors and WhatsApp Cloud API tokens require per-tenant credentials in Settings / Platform | Low | Configure per-store credentials in `/platform?tab=whatsapp` | Per-tenant setup |

---

## Resolved Issues (v2.2.0)
- **Forgot Password OTP silent failure:** Fixed placeholder `.env` SMTP simulation; Gmail SMTP (`metapharsic@gmail.com`) is now active in `system_settings` with HTTP `503` error reporting on failure.
- **Hardcoded 2FA secret:** Replaced `JBSWY3DPEHPK3PXP` in `/api/user/mfa` with cryptographic `generateTotpSecret()` and scannable QR codes across `/settings` and `/platform`.
- **Product creation `rack` Prisma error:** Fixed `createProduct` passing raw string to `rack` relation (`resolveProductRackId` -> `rackId`).
