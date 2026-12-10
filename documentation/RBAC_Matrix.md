# Role-Based Access Control (RBAC) Matrix
**Metapharsic PharmaCare**  
*Version: 2.2 | Updated: December 10, 2026*

---

## Roles (8 Seeded Roles / 63 Permissions)

| Role | Scope | Primary Responsibilities |
|---|---|---|
| `super_admin` | Global Platform | Cross-tenant control plane (`/platform`), Gmail SMTP/OAuth, IAM policy, sovereign cloud nodes (`metapharsic@gmail.com`) |
| `territory_admin` | Sovereign Territory | Regional compliance & dedicated node administration (`IN`, `SA`, `OM`, `BH`, `QA`, `MV`) |
| `owner` | Organization | Full multi-branch chemist organization control, financials, GST, staff RBAC, 2FA QR |
| `admin` | Organization / Branch | Store administration, catalog, procurement, users, settings |
| `manager` | Branch | Purchase approvals, AI bill scan commits, stock adjustments, expiry/vendor returns |
| `pharmacist` | Branch | Prescription verification, Schedule H/H1/X dispensing, narcotics register, refills |
| `cashier` | Branch (POS) | Fast billing (`/pos`, `/pos2`), barcode lookup, receipt printing, cash drawer |
| `accountant` | Organization / Branch | Double-entry ledgers, receipt/payment vouchers, Tally export, GSTR-1/3B |

---

## Key Permission Domains (63 Permissions)
- `products:*` (`read`, `create`, `update`, `delete`, `import`)
- `inventory:*` (`read`, `adjust`, `audit`, `transfer`)
- `batches:*` (`read`, `block`, `dispose`, `relocate`, `vendor_return`)
- `purchases:*` (`read`, `create`, `approve`, `receive`, `return`)
- `sales:*` (`read`, `create`, `return`, `discount`)
- `prescriptions:*` (`read`, `create`, `dispense`)
- `finance:*` (`read`, `voucher`, `period_lock`, `tally_export`)
- `gst:*` (`read`, `file`, `sync`)
- `users:*` & `roles:*` (`read`, `create`, `update`, `delete`)
- `audit:read`, `reports:read`, `settings:update`
