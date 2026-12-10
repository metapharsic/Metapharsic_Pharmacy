# Database Design Document / ER Diagrams
**Metapharsic PharmaCare — PostgreSQL + Prisma ORM (63 Models, 26 Enums)**  
*Version: 2.2 | Updated: December 10, 2026*

---

## 1. Multi-Tenant & Identity Core (`prisma/schema.prisma`)
- **`Organization`**: Tenant chemist entity (`code`, `slug`, `country`, `gstin`, `dlNumber`, `subscriptionPlan`, `status`, `geoZoneId`).
- **`Branch`**: Store/branch under an `Organization` (`code`, `invoicePrefix`, `isActive`).
- **`User`**: Staff & SuperAdmin accounts (`email`, `password`, `isSuperAdmin`, `mfaEnabled`, `totpSecret`, `failedLoginCount`, `lockedUntil`, `organizationId`, `branchId`).
- **`Role`, `Permission`, `RolePermission`, `UserRole`**: 8 roles and 63 granular permissions.
- **`SystemSetting`**: Key-value store keyed by `@@unique([category, key])` — powers `smtp` (Gmail SMTP), `google_oauth`, `LOGIN_EMAIL_OTP`, `IAM_SECURITY`, `USER_GOVERNANCE`.
- **`AuditLog`**: Tamper-evident audit trail (`userId`, `action`, `entity`, `entityId`, `oldData`, `newData`, `metadata`).

## 2. Catalog, Racks & Inventory
- **`Product`**: SKU, barcode, `drugSchedule` (`NONE`, `H`, `H1`, `X`, `G`, `J`), `isPrescriptionRequired`, `unitOfMeasure`, `tabsPerStrip`, `packSize`, `mrp`, `ptr`, `costPrice`, `rackId` → `Rack`.
- **`Rack`**: Storage location scoped by `@@unique([branchId, code, shelfNumber])`.
- **`Batch`**: `@@unique([productId, batchNumber])` with `expiryDate`, `manufacturingDate`, `quantity`, `soldQuantity`, `reservedQuantity`, `status` (`ACTIVE`, `EXHAUSTED`, `EXPIRED`, `BLOCKED`), `branchId`.
- **`Inventory` & `InventoryMovement`**: Branch-level stock (`@@unique([productId, branchId])`) and movement ledger (`IN`, `OUT`, `ADJUSTMENT`, `INITIAL_STOCK`, `PURCHASE`, `SALE`).

## 3. Commerce, Clinical & Double-Entry Finance
- **Procurement:** `Supplier`, `Purchase`, `PurchaseItem`, `PurchaseReturn`, `SupplierLedger`.
- **Sales & Clinical:** `Customer`, `Doctor`, `Prescription`, `Sale`, `SaleItem`, `SalesReturn`, `CreditNote`, `RefillReminder`.
- **Finance & Tax:** `Ledger`, `LedgerEntry`, `Voucher`, `GstTransaction`, `FinancialPeriodLock`.
- **Sovereign Cloud & Hardware:** `GeoPoliticalZone`, `SovereignCloudNode`, `CameraDrawerEvent`, `WhatsAppMessageLog`.
