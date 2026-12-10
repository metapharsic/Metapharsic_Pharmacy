# API Documentation
**Metapharsic PharmaCare — Next.js App Router REST API (189 Route Handlers)**  
*Version: 2.2 | Production Base URL: `https://pharmacy.metapharsic.cloud/api`*

---

## 1. Authentication, Recovery & 2FA
| Endpoint | Methods | Auth | Description |
|---|---|---|---|
| `/api/auth/[...nextauth]` | `GET, POST` | Public | NextAuth v4 (`credentials`, `email-otp`, dynamic `google` OAuth) |
| `/api/auth/email-otp` | `POST` | Public | Sends 6-digit Gmail Login OTP via active Gmail SMTP |
| `/api/reset-password` | `POST` | Public | Forgot Password OTP request (`email` / `mobile`) & reset (`503` if SMTP unconfigured) |
| `/api/auth/reset-password` | `POST` | Public | Auth-namespaced Forgot Password OTP request & reset with `AuditLog` |
| `/api/user/mfa` | `GET, POST` | Authenticated | Get/toggle 2FA status, generate PNG QR code (`qrCodeDataUrl`), regenerate key, verify 6-digit TOTP |
| `/api/login-threads` | `POST` | Public | Multi-thread credential + TOTP verification pre-flight |

## 2. Platform Control Plane (`/api/platform/*` — SuperAdmin Only)
| Endpoint | Methods | Description |
|---|---|---|
| `/api/platform/email-config` | `GET, PUT, POST` | Read/save Gmail SMTP config (`system_settings` `category: 'smtp'`) & send test email |
| `/api/platform/google-oauth` | `GET, PUT` | Read/save Google OAuth Client ID & Secret (`category: 'google_oauth'`) |
| `/api/platform/users` | `GET, POST, PATCH, DELETE` | User governance, `toggle-mfa`, lock/unlock, password reset |
| `/api/platform/organizations` | `GET, POST` | Multi-tenant chemist shop onboarding & geo-zone assignment |
| `/api/platform/iam` | `GET, PUT` | Global IAM password, lockout & MFA enforcement policy |

## 3. Products, Inventory & Batches
| Endpoint | Methods | Description |
|---|---|---|
| `/api/products` | `GET, POST` | List/create products with `initialBatch` & `resolveProductRackId` |
| `/api/products/[id]` | `GET, PUT, DELETE` | Update/deactivate product (`Rack` relation safe) |
| `/api/products/[id]/rack` | `PATCH` | Update product rack/shelf assignment |
| `/api/products/import` | `POST` | Bulk CSV product import |
| `/api/batches` & `/api/batches/[id]/*` | `GET, POST` | Batch lifecycle (`block`, `dispose`, `relocate`, `vendor-return`, `expire`) |
| `/api/branches` | `GET, POST` | Active store/branch listing & management |

## 4. Purchases, AI Bill Scan, POS & Finance
| Endpoint | Methods | Description |
|---|---|---|
| `/api/purchases/scan` | `POST` | Multipart PDF/image wholesale bill extraction |
| `/api/purchases/scan/commit` | `POST` | Atomic `prisma.$transaction` stock, batch, AP & GST ITC provisioning |
| `/api/sales` & `/api/pos/*` | `GET, POST` | FEFO billing, returns, credit notes |
| `/api/finance/*` & `/api/gst/*` | `GET, POST` | Ledgers, vouchers, payables/receivables, period lock, GSTR-1/3B |
| `/api/camera/*` | `GET, POST` | Cash-drawer kick events & camera audit mapping |
