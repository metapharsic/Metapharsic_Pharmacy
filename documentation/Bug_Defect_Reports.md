# Bug / Defect Reports
**Metapharsic PharmaCare**  
*Updated: December 10, 2026*

---

## Resolved Defects Log (December 2026)

| Bug ID | Title | Module | Severity | Status | Commit / Fix |
|---|---|---|---|---|---|
| BUG-001 | `createProduct` crashes with `Invalid prisma.product.update() ... Argument rack: Expected RackUpdateOneWithoutProductsNestedInput, provided String` when `initialBatch.rack` is set | Products / Inventory | Critical (P0) | Resolved | `e5cc15f` (`resolveProductRackId` in `product-service.ts`) |
| BUG-002 | `Unit of Measure *` missing dropdown arrow (plain text input instead of standard pharmacy units) | Product Form | High (P1) | Resolved | `e5cc15f` (`<Select>` in `product-form.tsx`) |
| BUG-003 | `Tabs per Strip` always visible even for Syrups, Bottles, Tubes, Vials & Drops | Product Form | Medium (P1) | Resolved | `e5cc15f` (dynamic `Tabs / Caps per Strip` vs `Net Volume / Weight`) |
| BUG-004 | Pack Size vs. Tabs per Strip duplication | Product Form | Low (P1) | Resolved | `e5cc15f` (auto-formatted `Packaging Label (Pack Size)`) |
| BUG-005 | Active store not auto-selected inside expanded `Load Initial Stock into Inventory` section | Product Form / API | High (P1) | Resolved | `e5cc15f` (`branchId` auto-selected + org-scoped fallback) |
| BUG-006 | Creating product with `Load batch into inventory` unchecked silently leaves 0 stock (Out of Stock) | Product Form | Medium (P1) | Resolved | `e5cc15f` (amber 0-stock warning + 1-click **Load Initial Stock Now**) |
| BUG-007 | Selecting Schedule H / H1 / X does not auto-check `Prescription required (Rx)` | Product Form / Compliance | High (P1) | Resolved | `e5cc15f` (auto-checks `isPrescriptionRequired` on H/H1/X) |
| BUG-008 | Empty optional numeric inputs (`maxStockLevel`, `ptr`, `costPrice`, `tabsPerStrip`) produced `NaN` blocking `zodResolver` submit | Product Form | High (P1) | Resolved | `d1cf71e` (`optionalNumberField`) |
| BUG-009 | `/api/reset-password` returned HTTP `200` when Gmail SMTP had placeholder credentials (`BadCredentials`) | Auth / Recovery | Critical (P0) | Resolved | `2d39d36` (`email-service.ts` + HTTP `503` guard) |
| BUG-010 | `/api/user/mfa` used hardcoded `JBSWY3DPEHPK3PXP` secret and lacked scannable QR code image | Auth / 2FA | High (P1) | Resolved | `da3ff1b` (`MfaQrSetupCard` + `qrcode`) |

---

## Defect Metrics (Summary)

| Period | Total | Critical | High | Medium | Low | Resolved | Open |
|---|---:|---:|---:|---:|---:|---:|---:|
| Dec 2026 (`BugList.xlsx` + Auth/MFA) | 10 | 2 | 5 | 2 | 1 | 10 | 0 |
