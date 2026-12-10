# HIPAA Compliance Documentation (Patient & Prescription Safeguards)
**Metapharsic PharmaCare**  
*Updated: December 10, 2026*

## Technical & Administrative Safeguards Implemented
- **Access Control:** Role-based permissions (`prescriptions:read`, `prescriptions:create`, `customers:read`, `sales:create`) restrict PHI/prescription visibility to authorized branch staff within the same `organizationId`.
- **Authentication & Session Security:** Encrypted NextAuth JWT sessions (`NEXTAUTH_SECRET`), configurable IAM inactivity timeouts, account lockout after failed attempts, and TOTP 2FA QR authentication (`/api/user/mfa`).
- **Transport & Security Headers:** Production served over HTTPS (`https://pharmacy.metapharsic.cloud`) with `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, and `X-XSS-Protection`.
- **Audit Controls:** Prescription creation, dispensing, Schedule H/H1/X narcotics registers (`/reports/narcotics`), and patient refill reminders (`/refills`) are logged with user attribution.
