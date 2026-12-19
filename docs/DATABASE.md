# Database Integration Guide — Shared PostgreSQL Schema

The ZetaAssist Admin Panel shares the live **PostgreSQL** database with the existing ZetaAssist customer backend (`../backend/`).

---

## 1. Golden Rules for Shared Database Safety

1. **The customer backend (`../backend/`) owns migrations for all existing `public.*` customer tables.**
2. **Never run destructive Prisma commands** (`prisma migrate reset`, `prisma db push --force-reset`) or `ALTER`/`DROP` statements on customer tables from this repository.
3. **All queries must be parameterized** (`$1, $2, ...`) via `pg.Pool` (or Prisma Client).
4. **All new records inserted into `public.*` customer tables must use RFC 4122 UUIDs** (`crypto.randomUUID()`).

---

## 2. Existing Customer Tables (`public.*`) Mapped by Admin Panel

`prisma/schema.prisma` and `lib/db/postgres.ts` map directly to the live customer tables below:

| Customer Table | Primary Key | Admin Panel Usage |
| --- | --- | --- |
| `public.customers` | `uuid` | Read customer directory & profiles. Activation/deactivation updates `deleted_at` (`NULL` = `ACTIVE`, timestamp = `INACTIVE`) without altering `google_subject_id`. |
| `public.customer_addresses` | `uuid` | Read saved addresses shown on Customer Detail screen. |
| `public.product_categories` | `uuid` | Full create/edit/reorder/activate/deactivate. |
| `public.products` | `uuid` | Full create/edit/activate/deactivate; updates `is_available` when tracked stock reaches `0`. |
| `public.product_images` | composite | Links product display image to `public.file_assets`. |
| `public.service_categories` | `uuid` | Full create/edit/reorder/activate/deactivate. |
| `public.services` | `uuid` | Full create/edit/activate/deactivate. |
| `public.service_images` | composite | Links service display image to `public.file_assets`. |
| `public.bookings` | `uuid` | Reads bookings; writes status transitions (`BookingStatus`), rescheduled `preferred_date` & `preferred_time`. |
| `public.booking_cancellation_requests` | `uuid` | Reads pending cancellation requests; updates `status` & `reviewed_at` on approval/rejection. |
| `public.purchases` | `uuid` | Reads purchases; writes fulfilment status (`PurchaseStatus`) & `delivery_slot`. |
| `public.purchase_cancellation_requests` | `uuid` | Reads & reviews pending purchase cancellation requests. |
| `public.recurring_orders` | `uuid` | Reads schedules; writes `status` (`ACTIVE`, `PAUSED`, `CANCELLED`, `COMPLETED`). |
| `public.recurring_order_cancellation_requests` | `uuid` | Reads & reviews pending recurring order cancellation requests. |
| `public.custom_requests` | `uuid` | Reads customer requests; writes `status` (`CustomRequestStatus`). |
| `public.custom_request_cancellation_requests` | `uuid` | Present in customer DB; preserved without modification. |
| `public.promotional_banners` | `uuid` | Full create/edit/publish/unpublish/delete (`image_asset_id` is `NOT NULL` and auto-resolved against `file_assets`). |
| `public.offers` | `uuid` | Full create/edit/activate/deactivate/delete with `start_date`/`end_date` timestamps. |
| `public.offer_products`, `public.offer_services` | composite | Junction mappings maintained when editing offers. |
| `public.notifications` | `uuid` | Admin notification sends insert real per-customer rows (`type = 'GENERAL_ANNOUNCEMENT'`, `related_record_type = 'GENERAL'`). |
| `public.faqs` | `uuid` | Full create/edit/publish/unpublish/delete. |
| `public.support_configurations` | `uuid` | Reads and updates `phone_number` and `support_hours`. |
| `public.file_assets` | `uuid` | Reads existing assets; inserts new rows on admin media upload. |

Tables owned exclusively by customer auth/infrastructure (`customer_sessions`, `notification_settings`, `reference_sequences`, `_prisma_migrations`, `offer_product_categories`, `offer_service_categories`) are never modified by the Admin Panel.

---

## 3. Enum Translation Reference

Because the Admin Panel UI uses operational terminology while the existing PostgreSQL schema defines fixed customer enums, `lib/db/postgres.ts` performs deterministic bidirectional mapping:

### BookingStatus
| Admin UI (`types/index.ts`) | PostgreSQL `BookingStatus` |
| --- | --- |
| `PENDING` | `PENDING_CONFIRMATION` |
| `CONFIRMED` | `CONFIRMED` |
| `IN_PROGRESS` | `IN_PROGRESS` |
| `COMPLETED` | `COMPLETED` |
| `REJECTED` | `DECLINED` |
| `CANCELLED` | `CANCELLED` |

### PurchaseStatus / FulfilmentStatus
| Admin UI (`FulfilmentStatus`) | PostgreSQL `PurchaseStatus` | Notes |
| --- | --- | --- |
| `PENDING` | `PENDING_CONFIRMATION` (also reads `SUBMITTED`) | Initial state |
| `PACKED` | `CONFIRMED` | Exact `PACKED` stage stored in `admin_entity_meta` |
| `OUT_FOR_DELIVERY` | `OUT_FOR_DELIVERY` | Dispatched |
| `DELIVERED` | `DELIVERED` | Fulfilled |
| `FAILED` | `OUT_FOR_DELIVERY` | Exact `FAILED` stage + `failedReason` stored in `admin_entity_meta` |
| `CANCELLED` | `CANCELLED` (also reads `DECLINED`) | Cancelled |

### CustomRequestStatus
| Admin UI | PostgreSQL `CustomRequestStatus` | Notes |
| --- | --- | --- |
| `SUBMITTED` | `PENDING_CONFIRMATION` | Initial state |
| `UNDER_REVIEW` | `IN_PROGRESS` | Exact sub-stage preserved in `admin_entity_meta` |
| `QUOTED` | `IN_PROGRESS` | `proposedPrice` preserved in `admin_entity_meta` |
| `APPROVED` | `CONFIRMED` | Accepted |
| `COMPLETED` | `COMPLETED` | Closed |
| `REJECTED` | `DECLINED` (also reads `CANCELLED`) | Declined |

### CancellationRequestStatus
| Admin UI | PostgreSQL `CancellationRequestStatus` |
| --- | --- |
| `NONE` | *(no row)* |
| `REQUESTED` | `PENDING` |
| `APPROVED` | `APPROVED` |
| `REJECTED` | `DECLINED` |

### Product Quantity Model
| Admin UI (`ProductUnitType`) | PostgreSQL `QuantityModel` |
| --- | --- |
| `FIXED_UNIT` | `FIXED` |
| `QUANTITY_BASED` | `UNIT` (preserves `WEIGHT_VOLUME` when updating existing products) |

### Delivery Slots
PostgreSQL `DeliverySlot` accepts hourly values `'06:00'` through `'20:00'`. `normalizeDeliverySlotForPg()` extracts the leading `HH:00` slot cleanly before updating `purchases.delivery_slot`.

---

## 4. Additive Admin-Only Tables (`public.admin_*`)

Created idempotently via `CREATE TABLE IF NOT EXISTS` inside `ensureAdminTables()` (`lib/db/postgres.ts`):

| Table | Purpose |
| --- | --- |
| `public.admin_users` | Separate administrative accounts (`SUPER_ADMIN` / `OPERATIONS_MANAGER`), salted password hashes, status, and last login timestamp. |
| `public.admin_sessions` | HMAC-SHA256 hashed administrative session tokens, expiry timestamps, and revocation timestamps. |
| `public.admin_audit_logs` | Immutable append-only operational audit trail with automatic sensitive-field redaction. |
| `public.admin_stores` | Physical/operational stores and their mapped `product_ids` / `service_ids` availability arrays. |
| `public.admin_entity_meta` | Keyed JSONB sidecar (`entity_type`, `entity_id`) storing admin-only operational attributes (offline payment status/method/reference/refunds, tracked inventory counts & thresholds, service confirmation modes, internal notes, reschedule history, custom request quotes & communications) without altering existing customer tables. |
| `public.admin_stock_adjustments` | Immutable stock movement history (`ADDITION`, `REDUCTION`, `PURCHASE_DEDUCTION`, `CANCELLATION_RESTORATION`). |
| `public.admin_notification_campaigns` | Admin broadcast campaign history (audience type, recipient count, actor). |
| `public.admin_media_blobs` | SHA-256 deduplicated image preview storage for admin-uploaded assets linked 1:1 to `public.file_assets`. |
| `public.admin_settings` | Singleton (`singleton_key = 'default'`) storing delivery window rules, perishable cutoff, low-stock threshold, security limits, and support contact extras. |
