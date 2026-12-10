# FDA 21 CFR Part 11 Compliance Notes
**Metapharsic PharmaCare**  
*Updated: December 10, 2026*

## Electronic Records & Signatures Alignment
1. **Audit Trails (§11.10(e)):** Append-only `AuditLog` records `userId`, `action`, `entity`, `entityId`, `oldData`, `newData`, `metadata`, and timestamps for inventory, batch, prescription, finance, and security events.
2. **Access & Authority Checks (§11.10(d),(g)):** Enforced via NextAuth JWT sessions, `requireAuth()`, `requirePermission()` (8 roles, 63 permissions), and `requireSuperAdmin()`.
3. **Authentication & 2FA (§11.200):** Unique user IDs (`email`), bcrypt-12 password hashing, IAM lockout policies (`failedLoginCount`, `lockedUntil`), and RFC 6238 TOTP 2FA QR pairing (`/api/user/mfa`).
4. **Controlled Inventory Traceability:** Every batch (`Batch`) tracks `batchNumber`, `expiryDate`, `manufacturingDate`, status (`ACTIVE`, `BLOCKED`, `EXPIRED`, `EXHAUSTED`), and `InventoryMovement` history.
