# API Reference — ZetaAssist Admin Panel

All endpoints are implemented as Next.js App Router Route Handlers under `app/api/v1/`.

---

## 1. Authentication & Request Conventions

- **Auth Mechanism:** Every protected route under `/api/v1/admin/*` validates either:
  - `Authorization: Bearer <session-token>` header (held in React/JS memory by `lib/api-client.ts`), OR
  - `zeta_admin_session` `HttpOnly` cookie (`Secure; SameSite=None; Partitioned` over HTTPS; `SameSite=Lax` on HTTP localhost).
- **CSRF Protection:** Cookie-authenticated mutating requests (`POST`, `PUT`, `PATCH`, `DELETE`) must supply either `X-Requested-With: ZetaAssist-Admin` or a same-host `Origin` header.
- **Pagination Query Params:** Standard list routes accept `page` (default `1`), `pageSize` (default `15`, max `100`), and `search`.
- **Error Format:** `{ "error": "Human-readable error message" }` with standard HTTP status codes (`400`, `401`, `403`, `404`, `409`, `429`, `500`).

---

## 2. Authentication Endpoints

| Endpoint | Methods | Access | Description |
| --- | --- | --- | --- |
| `/api/v1/admin/auth/status` | `GET` | Public | Returns `{ authenticated, user, bootstrapRequired, envConfigured }`. |
| `/api/v1/admin/auth/login` | `POST` | Public | Rate-limited email/password sign-in. Returns `{ user, token, expiresAt }` and sets `zeta_admin_session` cookie. Rejects inactive accounts (`403`). |
| `/api/v1/admin/auth/bootstrap` | `POST` | Public (Locked) | One-time first-run Super Admin setup. Strictly returns `403` whenever `ADMIN_SUPER_EMAIL` + `ADMIN_SUPER_PASSWORD_HASH` are configured or once claimed. |
| `/api/v1/admin/auth/logout` | `POST` | Any Admin | Revokes active session token, clears cookie, and writes `ADMIN_LOGOUT` audit entry. |

---

## 3. Overview & User Management

| Endpoint | Methods | Role | Description |
| --- | --- | --- | --- |
| `/api/v1/admin/dashboard` | `GET` | Any Admin | Returns operational alert counters (pending bookings, pending purchases, cancellation requests, custom requests, recurring requests, low-stock items) and recent audit activity. |
| `/api/v1/admin/customers` | `GET` | Any Admin | Paginated customer list with `status` and `search` filters + transaction counts. |
| `/api/v1/admin/customers/[id]` | `GET`, `PATCH` | Any Admin | Customer profile, addresses, and full booking/purchase/recurring/custom-request history (`GET`). Activate/deactivate customer (`PATCH`). |
| `/api/v1/admin/users` | `GET` | **Super Admin** | Paginated list of administrative users (`role`, `status`, `search`). Password hashes are stripped. |
| `/api/v1/admin/users/[id]` | `GET`, `PATCH` | **Super Admin** | Fetch or update existing admin (`name`, `role`, `status`, optional `newPassword`). Prevents self-deactivation or demoting the last active Super Admin. Revokes all active sessions immediately on deactivation or password update. |

---

## 4. Operational Workflows

| Endpoint | Methods | Role | Description |
| --- | --- | --- | --- |
| `/api/v1/admin/bookings` | `GET` | Any Admin | Paginated bookings with `status`, `serviceId`, `storeId`, `date`, `cancellation=REQUESTED`, and `search`. |
| `/api/v1/admin/bookings/[id]` | `GET`, `PATCH` | Any Admin | Booking detail + status history (`GET`). Actions (`PATCH`): `CONFIRM`, `REJECT`, `UPDATE_STATUS` (`IN_PROGRESS`/`COMPLETED`), `RESCHEDULE` (preserves `previousPreferredTime`), `APPROVE_CANCELLATION`, `REJECT_CANCELLATION`, `UPDATE_NOTES`. |
| `/api/v1/admin/purchases` | `GET` | Any Admin | Paginated purchases with `fulfilmentStatus`, `paymentStatus`, `date`, `pending=true`, `cancellation=REQUESTED`, and `search`. |
| `/api/v1/admin/purchases/[id]` | `GET`, `PATCH` | Any Admin | Purchase detail (`GET`). Actions (`PATCH`): `UPDATE_FULFILMENT`, `RECORD_PAYMENT` (offline methods only, independent of fulfilment), `RECORD_REFUND`, `CANCEL` (optional one-time `restoreStock`), `APPROVE_CANCELLATION`, `REJECT_CANCELLATION`, `UPDATE_NOTES`. |
| `/api/v1/admin/recurring-orders` | `GET` | Any Admin | Paginated recurring schedules (`status`, `schedule`, `pendingRequest=true`, `search`). |
| `/api/v1/admin/recurring-orders/[id]` | `GET`, `PATCH` | Any Admin | Recurring schedule + delivery history (`GET`). Actions (`PATCH`): `PAUSE`, `RESUME`, `CANCEL`, `APPROVE_REQUEST`, `REJECT_REQUEST`, `GENERATE_DELIVERY` (duplicate-date guarded), `UPDATE_NOTES`. |
| `/api/v1/admin/custom-requests` | `GET` | Any Admin | Paginated custom requests (`status`, `date`, `pending=true`, `search`). |
| `/api/v1/admin/custom-requests/[id]` | `GET`, `PATCH` | Any Admin | Request detail + communication log (`GET`). Update status, proposed price, rejection reason, internal notes, or append communication (`PATCH`). |

---

## 5. Catalogue, Stores & Inventory

| Endpoint | Methods | Role | Description |
| --- | --- | --- | --- |
| `/api/v1/admin/stores` | `GET`, `POST` | Any Admin | List or create stores (name, code, contact info, address, coordinates, status). |
| `/api/v1/admin/stores/[id]` | `PATCH` | Any Admin | Edit store details, toggle `isActive`, or update mapped `productIds` / `serviceIds` availability arrays. |
| `/api/v1/admin/product-categories` | `GET`, `POST` | Any Admin | List or create product categories. |
| `/api/v1/admin/product-categories/[id]` | `PATCH` | Any Admin | Edit, reorder, or toggle product category status. |
| `/api/v1/admin/products` | `GET`, `POST` | Any Admin | List or create products (`categoryId`, pricing, unit model, perishable flag, optional inventory tracking & low-stock threshold). |
| `/api/v1/admin/products/[id]` | `PATCH` | Any Admin | Update product details, pricing, active status, or inventory tracking settings. |
| `/api/v1/admin/service-categories` | `GET`, `POST` | Any Admin | List or create service categories. |
| `/api/v1/admin/service-categories/[id]` | `PATCH` | Any Admin | Edit, reorder, or toggle service category status. |
| `/api/v1/admin/services` | `GET`, `POST` | Any Admin | List or create services with `INSTANT` or `MANUAL_REVIEW` confirmation mode. |
| `/api/v1/admin/services/[id]` | `PATCH` | Any Admin | Edit service details, pricing, duration, confirmation mode, or active status. |
| `/api/v1/admin/inventory` | `GET`, `POST` | Any Admin | List tracked/untracked products (`filter=LOW_STOCK|OUT_OF_STOCK|TRACKED|ALL`) + stock adjustment history (`GET`). Record manual `ADDITION` or `REDUCTION` (`POST`) — blocks negative stock, auto-marks unavailable at `0`, and never auto-reactivates manually deactivated products. |

---

## 6. Content, Media & Communications

| Endpoint | Methods | Role | Description |
| --- | --- | --- | --- |
| `/api/v1/admin/banners` | `GET`, `POST` | Any Admin | List or create homepage banners (`DRAFT`/`PUBLISHED`, display order, start/end dates). |
| `/api/v1/admin/banners/[id]` | `PATCH`, `DELETE` | Any Admin | Edit, publish/unpublish, reorder, or delete a banner. |
| `/api/v1/admin/offers` | `GET`, `POST` | Any Admin | List or create promotional offers linked to products and/or services. |
| `/api/v1/admin/offers/[id]` | `PATCH`, `DELETE` | Any Admin | Edit, activate/deactivate, or delete an offer. |
| `/api/v1/admin/notifications` | `GET`, `POST` | Any Admin | Broadcast campaign history (`GET`). Send a new announcement to `ALL_CUSTOMERS` or `SELECTED_CUSTOMERS` (`POST`) — writes live rows to `public.notifications`. |
| `/api/v1/admin/faqs` | `GET`, `POST`, `PUT` | Any Admin | List FAQs + contact info (`GET`), create FAQ (`POST`), or update Contact Info (`PUT`). |
| `/api/v1/admin/faqs/[id]` | `PATCH`, `DELETE` | Any Admin | Edit, publish/unpublish, reorder, or delete an FAQ entry. |
| `/api/v1/admin/media` | `GET`, `POST` | Any Admin | List reusable media assets (`GET`). Upload validated image (`PNG`/`JPEG`/`WEBP`/`GIF`, `<= 3 MB`) with SHA-256 deduplication (`POST`). |

---

## 7. Reports, Audit Logs, Settings & Storefront

| Endpoint | Methods | Role | Description |
| --- | --- | --- | --- |
| `/api/v1/admin/reports` | `GET` | Any Admin | Query 7 reports via `type=bookings|purchases|payments|recurring|inventory|custom_requests|fulfilment` with `from`, `to`, `status`, `search`. Pass `format=csv` for formula-sanitized CSV download. |
| `/api/v1/admin/audit-logs` | `GET` | Any Admin | **Read-only** immutable audit log with `module`, `from`, `to`, `search`, and pagination. |
| `/api/v1/admin/settings` | `GET`, `PATCH` | Any Admin / **Super Admin** (critical) | Fetch settings (`GET`). Operational fields (`deliveryWindowStart`, `deliveryWindowEnd`, `perishableCutoffTime`, `defaultLowStockThreshold`) editable by any admin; critical security/system fields (`sessionExpiryHours`, `maxLoginAttempts`, `rateLimitWindowMinutes`, `maintenanceBannerEnabled`, `maintenanceBannerText`) restricted to **Super Admin** (`403` otherwise). |
| `/api/v1/public/storefront` | `GET` | Public | Customer-facing compatibility feed returning only active stores, active categories, active & available products/services, published & date-valid banners/offers, published FAQs, published contact info, and delivery rules. |
