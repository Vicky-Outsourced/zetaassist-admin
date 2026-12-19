# ZetaAssist Phase 2.0 — Admin Panel Architecture Assessment

**Project:** ZetaAssist Admin Panel  
**Assessment Target:** Existing Next.js Integrated Admin Panel (V1)  
**Target Scope:** Phase 2 — Store Ecosystem Preparation  
**Assessment Mode:** Read-Only Architectural Assessment (No application code, database schema, dependency, or configuration changes performed)  
**Revision Status:** Final Targeted Revision — Preserving Existing Application Architecture  
**Date:** 2026-12-16  

---

## Table of Contents

1. [Mandatory Project Context & Scope Verification](#1-mandatory-project-context--scope-verification)
2. [Phase 2 — Store Ecosystem Scope Mapping](#2-phase-2--store-ecosystem-scope-mapping)
3. [Confirmed Business Rules Alignment](#3-confirmed-business-rules-alignment)
4. [Existing Admin Panel Assessment](#4-existing-admin-panel-assessment)
5. [Phase 2 Data Model Assessment](#5-phase-2-data-model-assessment)
6. [Backend API Gap Assessment](#6-backend-api-gap-assessment)
7. [Pricing and Business Logic Assessment](#7-pricing-and-business-logic-assessment)
8. [Admin Panel UX and Navigation Assessment](#8-admin-panel-ux-and-navigation-assessment)
9. [Security and Data Integrity Assessment](#9-security-and-data-integrity-assessment)
10. [Performance and Scalability Assessment](#10-performance-and-scalability-assessment)
11. [Testing and Quality Assurance Plan](#11-testing-and-quality-assurance-plan)
12. [Risks, Blockers, and Unverified Assumptions](#12-risks-blockers-and-unverified-assumptions)
13. [Dependency-Aware Implementation Roadmap](#13-dependency-aware-implementation-roadmap)
14. [Final Assessment and Readiness Recommendation](#14-final-assessment-and-readiness-recommendation)

---

## 1. Mandatory Project Context & Scope Verification

### 1.1 Verified Application Architecture & Non-Negotiable Preservation Rules **[VERIFIED]**

Inspection of this repository confirms the established V1 production architecture, which **must be strictly preserved** throughout Phase 2 implementation:

- **Single Integrated Next.js Application:** Both frontend pages (`app/(admin)/**/page.tsx`, `app/login/page.tsx`) and backend API Route Handlers (`app/api/v1/**/route.ts`) live inside a single **Next.js `15.4.9`** (App Router) + **React `19.2.1`** + **TypeScript `5.9.3`** codebase (`package.json`).
- **Existing PostgreSQL Persistence Architecture:** The application connects directly to a shared PostgreSQL database via `DATABASE_URL` using `pg.Pool` (`lib/db/postgres.ts`), loading and synchronizing domain state through the existing persistence layer (`lib/db/postgres.ts`, `lib/db/store.ts`, `lib/db/seed-data.ts`). When `DATABASE_URL` is unset (local preview/development only), it falls back to `/tmp/zetaassist-admin-v1-store.json` seeded by `lib/db/seed-data.ts`.
- **Existing Authentication, Session & RBAC Layer:** All protected routes use `requireAdmin(req)` (`lib/auth/session.ts`) with existing Bearer token and `HttpOnly` cookie handling, CSRF protection (`X-Requested-With: ZetaAssist-Admin` / same-host `Origin`), and the fixed two-role model (`SUPER_ADMIN`, `OPERATIONS_MANAGER`).
- **Existing UI & Design System:** All Admin screens use Tailwind CSS v4 (`app/globals.css`), `lucide-react` icons, `motion/react` transitions, `AdminShell.tsx`, `ToastProvider.tsx`, and shared primitives in `components/ui/Primitives.tsx`.
- **Database Ownership Guardrail:** Existing `public.*` customer tables (`customers`, `products`, `product_images`, `services`, `service_images`, `bookings`, `purchases`, `recurring_orders`, `custom_requests`, `promotional_banners`, `offers`, `notifications`, `faqs`, `support_configurations`, `file_assets`, etc.) must **never** be destructively altered, renamed, dropped, or reset from this repository (`docs/DATABASE.md`, `AGENTS.md`). Admin-owned additions use additive `public.admin_*` tables and columns initialized idempotently via `ensureAdminTables()` in `lib/db/postgres.ts`.

**Hard Architectural Boundary:** Phase 2 must fit cleanly into the existing architecture. This assessment **explicitly excludes**:
- Replacing or bypassing the existing `lib/db/store.ts` + `lib/db/postgres.ts` persistence and snapshot-synchronization architecture.
- Introducing a parallel Direct SQL Repository layer or hybrid persistence model.
- Introducing a separate authentication helper or replacing `requireAdmin(req)`.
- Requiring Prisma Client adoption, Prisma package upgrades, or full Prisma-to-SQL schema synchronization as a Phase 2 prerequisite.
- Introducing separate backend services, databases, queues, microservices, or new UI component libraries.

### 1.2 Strict Project Scope & Evidence Boundaries

- This assessment is scoped **exclusively** to this Admin Panel repository and the database tables/models directly visible from this codebase.
- No external repositories or external APIs were inspected, and no cross-repository implementation work, external API calls, or approvals from other project teams are proposed or required.
- Where Customer-Store Membership data is not yet present in the inspected Admin Panel database structures, that visibility feature is explicitly marked **deferred** until the required membership data exists within the Admin Panel's existing database scope (without inventing a disconnected table or assuming an external integration).

### 1.3 Evidence Classification Convention

Throughout this report:
- **[VERIFIED]** denotes behavior, schemas, routes, or components directly observed in the repository with exact file paths.
- **[PROPOSED]** denotes recommended additive Phase 2 tables, columns, APIs, services, and UI components compatible with the existing architecture.
- **[DEFERRED]** denotes capabilities whose underlying data is not present in this codebase's verified database scope and that should wait until that data is available inside the existing database scope.

---

## 2. Phase 2 — Store Ecosystem Scope Mapping

| # | Phase 2 Capability | V1 Status **[VERIFIED]** | Additive Phase 2 Scope **[PROPOSED]** |
|---|---|---|---|
| 1 | **Store Management** | Partial (`public.admin_stores`, `/api/v1/admin/stores`, `StoresView.tsx`). Supports `name`, `code`, `phone`, `email`, `address`, `latitude`, `longitude`, `description`, boolean `is_active`, and JSONB `product_ids`/`service_ids`. | Extend `public.admin_stores` additively with branch/area identifier, owner/authorized contact name, store type/category, optional registration info, status defaulting to `DRAFT` for new Stores (`DRAFT → ACTIVE → TEMPORARILY_DISABLED / INACTIVE`, preserving existing V1 rows as `ACTIVE`/`INACTIVE`), and Store Detail page (`/stores/[id]`). Preserve `product_ids`/`service_ids` during controlled rollout. |
| 2 | **QR Code Management** | Not implemented. | Add `public.admin_qr_codes` (persisting token hashes only, never plaintext tokens), pre-printed batch registration returning raw tokens once for printing, lifecycle (`AVAILABLE`, `ASSIGNED`, `ACTIVE`, `REVOKED`), assignment with practical single-instance serialization safeguards, revocation, replacement, and audit trail. |
| 3 | **Store Onboarding** | Not implemented (only basic Create Store modal). | Add guided 5-step onboarding stepper (`/stores/onboarding`): QR validation (camera + manual fallback), `DRAFT` store details, product mapping & pricing, service mapping, review + T&C display & manual acceptance + final 6-point activation validation. |
| 4 | **Master Product Catalogue Management** | Exists (`public.products`, `public.product_images`, `/api/v1/admin/products`, `ProductsView.tsx`), coupled with global `price`, stock, and store checkbox IDs. | Add additive `public.admin_product_catalog_ext` (brand, variant, pack size, explicit `mrp_applicable` & `mrp_value`, structured attributes), multi-image support on `product_images`, pre-create duplicate detection search, and clear separation between legacy global `products.price` and Store-specific prices. |
| 5 | **Master Service Catalogue Management** | Exists (`public.services`, `public.service_images`, `/api/v1/admin/services`, `ServicesView.tsx`), coupled with global `service_charge` and store checkboxes. Note: `public.services` already has `inclusions` and `requirements` columns in DB schema, currently ignored by `lib/db/postgres.ts`. | Expose existing `inclusions` / `requirements` columns safely, add additive `public.admin_service_catalog_ext` (`scope`, `exclusions`, `conditions`, structured attributes), scope-aware pre-create duplicate detection, and clear separation between legacy global `service_charge` and Store-specific prices. |
| 6 | **Store Product Management** | Partial (flat `product_ids` JSONB array on `admin_stores` — availability toggle only, no per-store pricing). | Add normalized `public.admin_store_product_offerings` linking Store + Master Product with `store_selling_price`, 3-state `availability_status` (`AVAILABLE`, `UNAVAILABLE`, `TEMPORARILY_DISABLED`), store-specific attributes, and timestamps. Derive MRP compliance from Master Product + Offering values. |
| 7 | **Store Service Management** | Partial (flat `service_ids` JSONB array on `admin_stores`). | Add normalized `public.admin_store_service_offerings` linking Store + Master Service with `store_price`, 3-state `availability_status`, `offering_notes`, store-specific config, and timestamps (independent of product MRP rules). |
| 8 | **Store-Specific Pricing and Availability** | Not implemented (V1 uses global `products.price` and `services.service_charge`). | Add centralized server-side pricing & MRP validation service (`lib/services/pricing.ts`) using deterministic integer-paise arithmetic: connected store = base price; non-connected eligible = +5% fixed markup (500 bps) capped at MRP; block saving/publishing when base price > MRP; select cheapest eligible price. |
| 9 | **Store Terms and Conditions** | Not implemented. | Add `public.admin_store_terms_versions` and append-only `public.admin_store_terms_acceptances` recording version, authorized person name, manual acceptance, timestamp, and recording admin without overwriting prior acceptances when active terms change. |
| 10 | **Store Activation and Deactivation** | Partial (simple `isActive` boolean toggle on `admin_stores`). | Support lifecycle `DRAFT → ACTIVE → TEMPORARILY_DISABLED / INACTIVE`, full 6-step activation prerequisite validation, and non-destructive historical retention (keeping `is_active` synchronized with `status === 'ACTIVE'`). |
| 11 | **Customer-Store Membership Visibility** | Not implemented (`CustomersView.tsx` shows addresses, bookings, purchases, recurring orders, custom requests only). No membership table exists in inspected DB scope. | **[DEFERRED]** Deferred until Customer-Store Membership data is available within the Admin Panel's existing PostgreSQL database scope. Do not invent a disconnected table or assume external integrations; keep outside Stage A–D requirements. |
| 12 | **Internal Order and Sourcing Operations** | Partial (`BookingsView.tsx` reads `storeId`/`storeName` from `admin_entity_meta`; `PurchasesView.tsx` has no store/source reference, while `PurchaseRecord.items` models multi-item `PurchaseItem[]`). | Add **item-level** Purchase sourcing (`public.admin_purchase_item_sources`) and **booking-level** Booking sourcing (`public.admin_booking_sources`), plus `public.admin_order_price_approvals` tracking original/current source Store, selected Offering, explicit unit/quantity/line/order snapshots, alternative comparison, immediate switch (when price does not increase), and price-approval recording. |
| 13 | **Price and Availability Audit History** | Not implemented (only coarse `admin_audit_logs` exist; no offering-specific timeline). | Add append-only `public.admin_offering_audit_history` storing previous/new price, previous/new availability, actor admin, timestamp, and reason/note; retain 100% in PostgreSQL with a bounded snapshot UI display window. |
| 14 | **Order Source Change History** | Not implemented. | Add append-only `public.admin_order_sourcing_history` recording before/after store, offering, unit/line/order price snapshots, price delta, reason, approval linkage, and actor timestamps; retain 100% in PostgreSQL with a bounded snapshot UI display window. |

---

## 3. Confirmed Business Rules Alignment

| Domain | Confirmed Phase 2 Rule | Verified V1 Behavior | Required Phase 2 Enforcement (Within Existing Architecture) |
|---|---|---|---|
| **3.1 Store Structure** | 1 physical branch = 1 Store record; distinct branch names (e.g., `Sri Murugan Stores — Gandhipuram`); unique store code, branch/area, owner/contact name, phone, email, full address, lat/lng, store type/category, optional registration info, lifecycle starting at `DRAFT`. | `admin_stores` has `name`, `code` (unique), `phone`, `email`, `address`, `latitude`, `longitude`, `description`, `is_active`. Missing branch/area, owner contact name, store type/category, registration info, and lifecycle `status`. | Extend `public.admin_stores` additively (`ALTER TABLE ... ADD COLUMN IF NOT EXISTS`) with new records defaulting to `DRAFT` (`is_active = FALSE`) and existing V1 rows backfilled from `is_active` (`TRUE → ACTIVE`, `FALSE → INACTIVE`); retain records permanently. |
| **3.2 QR Code Onboarding** | Pre-printed QRs registered before printing; lifecycle `AVAILABLE` → `ASSIGNED` → `ACTIVE` → `REVOKED`; secure non-sequential token; 1 QR → max 1 Store; replacement supported; camera + manual fallback; auditable. | No QR tables, routes, or UI exist. | Add `public.admin_qr_codes` storing **token hash only** (never plaintext token); generate tokens via `crypto.randomBytes`; return raw tokens once at registration for printing; enforce server-side validation + in-process serialization + DB constraints + single-instance operational restriction for QR assignment; confirm single-vs-multiple active QRs per store before Stage B; log events without raw tokens. |
| **3.3 Store Terms & Conditions** | Maintain versioned terms; onboarding displays active terms & version, captures authorized person's name, manual acceptance, timestamp, and recording admin; immutable acceptance history; no OTP or mandatory uploads. | Not implemented. | Add `public.admin_store_terms_versions` + append-only `public.admin_store_terms_acceptances`. Updating active terms creates/activates a new version and never mutates prior acceptances. |
| **3.4 Master Catalogue vs Store Offerings** | Strict separation between Master Product/Service and Store Offering; stores cannot create independent catalogue definitions; pre-create duplicate search showing possible matches. | V1 couples global catalogue creation with `storeIds` checkboxes in `ProductsView.tsx` and `ServicesView.tsx`. No duplicate search exists. | Decouple Master Catalogue from Store Offerings; add duplicate-candidate search endpoints for products (name/category/brand/variant/unit/pack/MRP/attributes) and services (name/scope/inclusions/exclusions/duration/conditions). |
| **3.5 Product Catalogue** | Brand, variant, unit, pack size, explicit MRP applicability & value, category, attributes, images, active/inactive; no hardcoded food/meat restrictions; category & product availability controllable. | `public.products` has `name`, `description`, `price`, `unit`, `quantity_model`, `is_perishable`, `is_available`, `is_active`. No hardcoded food/meat blocks exist. Missing brand, variant, pack size, MRP applicability/value, attributes, and multi-image UI. | Add `public.admin_product_catalog_ext` without altering `public.products`; represent `mrp_applicable` (`BOOLEAN`) and `mrp_value` (`NUMERIC(12,2) \| NULL`) explicitly; keep food/meat unrestricted in code and controllable via activation/availability flags. |
| **3.6 Service Catalogue** | Scope, inclusions, exclusions, duration, conditions, other attributes; same Master Service offered by multiple stores with different prices/availability. | `public.services` already has `inclusions` (`String[]`) and `requirements` (`String?`) columns in PostgreSQL, currently unread/unwritten in `lib/db/postgres.ts`. | Read/write existing `inclusions` and `requirements` cleanly on `public.services` and add `public.admin_service_catalog_ext` for `scope`, `exclusions`, `conditions`, and structured attributes. |
| **3.7 Store Offerings** | Store Product & Service Offerings with selling price, 3-state availability (`AVAILABLE`, `UNAVAILABLE`, `TEMPORARILY_DISABLED`), store attributes/notes, timestamps; prevent duplicate `(store_id, master_id)`. | V1 stores flat `product_ids` and `service_ids` arrays in `admin_stores` with global pricing. | Normalized `public.admin_store_product_offerings` and `public.admin_store_service_offerings` with `UNIQUE (store_id, product_id)` / `UNIQUE (store_id, service_id)` and single simplified `availability_status` column (deriving MRP eligibility dynamically). |
| **3.8 Pricing Rules** | Backend-only product pricing: connected store = base price; non-connected eligible = base price + 5% (non-configurable), capped at MRP if MRP applies; `basePrice === mrp` → MRP; `basePrice > mrp` → blocked from save/publication; cheapest eligible wins. Services assessed separately. | V1 has no pricing service; displays global `products.price` directly. | Centralize deterministic integer-paise product pricing & MRP validation in `lib/services/pricing.ts` (`500` bps integer calculation, half-up rounding). Reject `basePrice > mrpValue` with `422` without silently modifying input. Keep service 5% markup as an open business decision (does not block Stage A or B). |
| **3.9 Price & Availability History** | Preserve previous/new price, previous/new availability, responsible admin, timestamp, and reason/note; chronological UI timeline. | Only global `admin_audit_logs` exist (DB retains all rows; snapshot loads latest `LIMIT 1000`). | Append-only `public.admin_offering_audit_history` written alongside mutations and `recordAuditLog()`; all records retained in PostgreSQL with a bounded snapshot display window in the Admin UI. |
| **3.10 Store Status Management** | Lifecycle `DRAFT → ACTIVE → TEMPORARILY_DISABLED / INACTIVE`; activation requires all 6 onboarding checks; preserve all historical store and offering records; no hard deletes. | V1 uses boolean `is_active` only. | Add `status` column defaulting to `'DRAFT'` for new onboarding stores; backfill V1 rows from `is_active` (`TRUE → ACTIVE`, `FALSE → INACTIVE`); keep `is_active = (status === 'ACTIVE')` synchronized. |
| **3.11 Internal Order & Sourcing Operations** | Purchases & Bookings display original/current source store, selected offering, explicit unit/quantity/line/order accepted & proposed price snapshots, availability, source history; switch to eligible alternative store; never silently increase accepted price; record customer price approval decisions. | `BookingRecord` (`serviceId`) is single-service (`admin_entity_meta.storeId`); `PurchaseRecord` (`items: PurchaseItem[]`) models multi-item lines (`seed-data.ts` has 2-item purchases; PG `public.purchases` currently stores 1 product per row). Neither has source history or price approvals. | Add **item-level** `public.admin_purchase_item_sources` + **booking-level** `public.admin_booking_sources` + `public.admin_order_sourcing_history` + `public.admin_order_price_approvals` in Stage E; operate Purchase switching/approvals at line-item granularity while preserving the overall Purchase. |
| **3.12 Customer-Store Membership** | Customers may belong to multiple stores; visibility of customer, store, date, source, status where applicable to Admin Panel. | Not implemented (`public.customers` has no store association or membership table in inspected codebase). | **[DEFERRED]** Defer implementation until Customer-Store Membership data exists within the Admin Panel's existing database scope; do not invent a disconnected table or assume external integrations. |
| **3.13 Permissions** | Both `SUPER_ADMIN` and `OPERATIONS_MANAGER` access all Phase 2 Store Ecosystem operations; `SUPER_ADMIN`-only boundaries preserved for Admin Users & Critical Settings; backend-enforced. | `requireAdmin(req)` permits both roles; `requireAdmin(req, { requireSuperAdmin: true })` protects `/api/v1/admin/users/**`; `/api/v1/admin/settings` blocks `OPERATIONS_MANAGER` on 5 critical keys. | Reuse `requireAdmin(req)` verbatim on every Phase 2 Route Handler; preserve all existing `SUPER_ADMIN`-only boundaries unchanged. |

---

## 4. Existing Admin Panel Assessment

### 4.1 Project Structure **[VERIFIED]**

| Dimension | Verified Implementation | Evidence |
|---|---|---|
| **Framework & Version** | Next.js `15.4.9` (App Router), React `19.2.1`, TypeScript `5.9.3` (strict mode enabled) | `package.json`, `tsconfig.json` |
| **Output & Build** | `output: 'standalone'`, `typescript.ignoreBuildErrors: false`, `eslint.ignoreDuringBuilds: true`, `transpilePackages: ['motion']` | `next.config.ts` |
| **Styling & Motion** | Tailwind CSS `4.1.11` (`@tailwindcss/postcss`), `tw-animate-css`, `motion` `12.23.24` (`motion/react`), `lucide-react` `0.553.0` | `package.json`, `app/globals.css`, `postcss.config.mjs` |
| **Validation & Auth** | `zod` `4.6.7`, `bcryptjs` `3.0.3`, Node.js `crypto` (`scryptSync`, `createHmac`, `timingSafeEqual`), `@hookform/resolvers` `5.2.1` (installed, unused in inspected views) | `package.json`, `lib/validations/schemas.ts`, `lib/auth/crypto.ts` |
| **Database Packages** | `pg` `8.23.1` (authoritative runtime client). `@prisma/client` `7.10.1` and `prisma` `8.0.0-rc.43` exist in `package.json`, but `@prisma/client` is **never imported or executed anywhere in runtime code**. | `package.json`, full workspace `grep` verification |
| **Routing Organization** | Route group `app/(admin)/*/page.tsx` (22 Server Component pages) wrapped by `app/(admin)/layout.tsx` → `AdminProviders` → `AdminShell`. Public login at `app/login/page.tsx`. No `middleware.ts`. | `app/(admin)/layout.tsx`, `app/login/page.tsx` |
| **Frontend Modules** | Feature-based client components in `features/<module>/<Module>View.tsx` (21 views). Shared UI in `components/ui/Primitives.tsx` and `ToastProvider.tsx`. Auth context in `components/providers/AuthProvider.tsx`. | `features/*`, `components/*` |
| **Backend Organization** | 40 Next.js Route Handler files under `app/api/v1/admin/*` (39 files) and `app/api/v1/public/storefront/route.ts` (1 file). Shared services in `lib/services/operations.ts` and `lib/services/audit.ts`. | `app/api/v1/**`, `lib/services/*` |
| **Database & Types** | `lib/db/postgres.ts` (1,831 lines), `lib/db/store.ts` (179 lines), `lib/db/seed-data.ts` (1,415 lines), `prisma/schema.prisma` (576 lines), `types/index.ts` (433 lines). | `lib/db/*`, `prisma/schema.prisma`, `types/index.ts` |
| **Testing Setup** | **None.** No Jest, Vitest, Playwright, or `*.test.*`/`*.spec.*` files exist. `package.json` scripts contain only `dev`, `build`, `start`, `lint`, `clean`. | `package.json`, workspace file scan |

### 4.2 Existing Admin Modules **[VERIFIED]**

| Module | Page Route | Client View | API Route(s) | Primary DB Tables Read/Written | Current Capabilities |
|---|---|---|---|---|---|
| **Dashboard** | `app/(admin)/page.tsx` | `features/dashboard/DashboardView.tsx` | `GET /api/v1/admin/dashboard` | Loaded state of bookings, purchases, custom requests, recurring orders, products, audit logs | 6 operational summary cards linking to filtered queues + latest 12 audit log entries. |
| **Stores** | `app/(admin)/stores/page.tsx` | `features/stores/StoresView.tsx` | `GET/POST /api/v1/admin/stores`, `PATCH /api/v1/admin/stores/[id]` | `public.admin_stores` | Search/status filter, create/edit store modal (name, unique code, phone, email, address, lat/lng, description, `isActive`), SlideOver checkbox assignment of `productIds`/`serviceIds`, active/inactive toggle. |
| **Products** | `app/(admin)/products/page.tsx` | `features/products/ProductsView.tsx` | `GET/POST /api/v1/admin/products`, `PATCH /api/v1/admin/products/[id]` | `public.products`, `public.product_images`, `public.admin_entity_meta` (`product`), `public.admin_stores` | CRUD for global products, category/status/low-stock filters, single image picker, global price (`₹`), `unitType`, `unitLabel`, perishable flag, optional stock tracking, store checkbox assignment, activate/deactivate. |
| **Services** | `app/(admin)/services/page.tsx` | `features/services/ServicesView.tsx` | `GET/POST /api/v1/admin/services`, `PATCH /api/v1/admin/services/[id]` | `public.services`, `public.service_images`, `public.admin_entity_meta` (`service`), `public.admin_stores` | CRUD for global services, category/status filters, single image picker, global `service_charge`, duration (minutes), `confirmationMode` (`INSTANT`/`MANUAL_REVIEW`), store checkbox assignment, activate/deactivate. |
| **Purchases** | `app/(admin)/purchases/page.tsx` | `features/purchases/PurchasesView.tsx` | `GET /api/v1/admin/purchases`, `GET/PATCH /api/v1/admin/purchases/[id]` | `public.purchases`, `public.purchase_cancellation_requests`, `public.admin_entity_meta` (`purchase`), `public.admin_stock_adjustments` | Independent offline payment recording & fulfilment status transitions, cancellation approval with single-use `stockRestored` guard, manual refund tracking, internal notes. **No store/sourcing info.** |
| **Bookings** | `app/(admin)/bookings/page.tsx` | `features/bookings/BookingsView.tsx` | `GET /api/v1/admin/bookings`, `GET/PATCH /api/v1/admin/bookings/[id]` | `public.bookings`, `public.booking_cancellation_requests`, `public.admin_entity_meta` (`booking`) | Filter by status/service/store/date/cancellation; SlideOver detail showing `storeName` (from `admin_entity_meta.storeId`), confirm/reject, rescheduling (`previousPreferredTime`), cancellation workflow, status history timeline. |
| **Customers** | `app/(admin)/customers/page.tsx` | `features/customers/CustomersView.tsx` | `GET /api/v1/admin/customers`, `GET/PATCH /api/v1/admin/customers/[id]` | `public.customers`, `public.customer_addresses` (read-only) | Search/status filter, booking/purchase/recurring counts, SlideOver profile with saved addresses and history, soft activate/deactivate via `customers.deleted_at`. **No store memberships section.** |
| **Admin Users** | `app/(admin)/admin-users/page.tsx` | `features/admin-users/AdminUsersView.tsx` | `GET /api/v1/admin/users`, `GET/PATCH /api/v1/admin/users/[id]` | `public.admin_users`, `public.admin_sessions` | **Super Admin only.** View/filter existing admin accounts; SlideOver Edit User (name, role, status, optional password update with immediate session revocation). Protects last active Super Admin. |
| **System Settings** | `app/(admin)/settings/page.tsx` | `features/settings/SettingsView.tsx` | `GET/PATCH /api/v1/admin/settings` | `public.admin_settings` (`singleton_key = 'default'`) | Operational delivery/low-stock settings (both roles); critical security/maintenance keys (`sessionExpiryHours`, `maxLoginAttempts`, `rateLimitWindowMinutes`, `maintenanceBannerEnabled`, `maintenanceBannerText`) restricted to `SUPER_ADMIN` in backend & UI. |
| **Other V1 Modules** | `product-categories`, `service-categories`, `inventory`, `recurring-orders`, `custom-requests`, `delivery`, `banners`, `offers`, `notifications`, `faqs`, `media`, `reports`, `audit-logs` | Corresponding `features/*/*View.tsx` | Corresponding `/api/v1/admin/*` + `GET /api/v1/public/storefront` | Corresponding `public.*` & `public.admin_*` tables | Full V1 operational suite (categories, stock adjustments, recurring schedules, custom requests, fulfilment queue, banners/offers/notifications/FAQs/media, CSV-sanitized reports, read-only audit logs, customer storefront compatibility API). |

### 4.3 Database and Persistence Architecture Verification **[VERIFIED]**

#### A. Verified Initialization, Caching, and Synchronization Behavior

Direct inspection of `lib/auth/session.ts`, `lib/db/store.ts`, and `lib/db/postgres.ts` verifies the exact runtime lifecycle:

1. **Connection Pool & DDL Initialization (`lib/db/postgres.ts:59-187`):**
   - `getPgPool()` lazily creates a single process-global `pg.Pool` (`globalThis.__zetaPgPool`, `max: 10`, `idleTimeoutMillis: 30000`, `connectionTimeoutMillis: 10000`, `ssl: isLocal ? undefined : { rejectUnauthorized: false }`).
   - `ensureAdminTables(pool)` executes idempotent `CREATE TABLE IF NOT EXISTS` DDL for 9 `public.admin_*` tables **once per Node.js process**, short-circuiting on subsequent calls via `if (globalThis.__zetaAdminTablesReady) return;` (`line 81`).
2. **Read Initialization & Caching Behavior (`lib/db/store.ts:84-123`):**
   - Every protected Route Handler calls `await requireAdmin(req)` (`lib/auth/session.ts:223`), which invokes `await ensureStoreLoaded()`. Unprotected live-read routes (`login`, `bootstrap`, `status`, `logout`, `public/storefront`) also call `await ensureStoreLoaded()`.
   - **When `DATABASE_URL` is configured (`isPostgresConfigured() === true`, lines 85–99):**
     - `ensureStoreLoaded()` first awaits any in-flight write in `globalThis.__zetaPgWriteQueue` (`lines 87–89`).
     - It then **unconditionally calls `await loadStateFromPostgres()`** (`line 90`) — it does **not** reuse a cached `globalThis.__zetaDbState` across requests in PostgreSQL mode. Each call runs 31 parallel `SELECT` queries (`lib/db/postgres.ts:435-499`), hydrates `ZetaDatabaseState`, creates a `structuredClone` baseline in `globalThis.__zetaDbSnapshot`, syncs the env Super Admin if configured, and assigns `globalThis.__zetaDbState = fresh`.
     - Because `ensureAdminTables()` is memoized via `globalThis.__zetaAdminTablesReady`, DDL does **not** re-run on each request, but the 31 `SELECT` queries and `structuredClone` **do** execute on every `ensureStoreLoaded()` call in PostgreSQL mode.
   - **When `DATABASE_URL` is unset (local fallback mode, lines 100–123):**
     - `ensureStoreLoaded()` delegates to `getStore()`, which **does** reuse `globalThis.__zetaDbState` in memory once loaded from `/tmp/zetaassist-admin-v1-store.json` (or `createInitialSeedState()`).
3. **Write Queue & Diff-Sync Behavior (`lib/db/store.ts:125-151`, `lib/db/postgres.ts:1049-1830`):**
   - Route handlers mutate arrays on `getStore()` (`globalThis.__zetaDbState`) and then call `await persistStore()` (and `await recordAuditLog(...)`, which appends to `store.auditLogs` and calls `await persistStore()` again).
   - In PostgreSQL mode, `persistStore()` clones `prev` from `globalThis.__zetaDbSnapshot` and `next` from `globalThis.__zetaDbState`, **immediately advances `globalThis.__zetaDbSnapshot = structuredClone(next)`** (`line 133`), and appends `syncStateToPostgres(prev, next)` onto the process-local promise chain `globalThis.__zetaPgWriteQueue`.
   - `syncStateToPostgres(prev, next)` acquires one `PoolClient`, executes `BEGIN`, diffs each collection via `stableJson(p) !== stableJson(item)`, runs parameterized `INSERT`/`UPDATE`/`DELETE` SQL for changed rows, and runs `COMMIT` (or `ROLLBACK` on error).

#### B. Verified Persistence Limitations & Known V1 Defects (Important for Phase 2 Planning)

Because this persistence architecture is **intentionally preserved**, Phase 2 engineering must account transparently for these verified behaviors:

1. **Intra-Process Snapshot Overlap:** `globalThis.__zetaDbState` and `globalThis.__zetaDbSnapshot` are module-global singletons. If Request A loads state, modifies an array in memory, and awaits an async step before `persistStore()` while Request B concurrently calls `ensureStoreLoaded()`, Request B overwrites `globalThis.__zetaDbState` and `globalThis.__zetaDbSnapshot`.
2. **Multi-Instance Lost Updates:** `globalThis.__zetaPgWriteQueue` only serializes writes inside a single Node.js worker. Across multiple horizontal replicas, two concurrent updates to the same entity can overwrite each other (`last-write-wins`) unless rejected by a PostgreSQL constraint.
3. **Snapshot Advance Before Commit Confirmation (`lib/db/store.ts:133`):** Because `globalThis.__zetaDbSnapshot` is overwritten with `next` *before* `syncStateToPostgres(prev, next)` completes, if a DB constraint error (e.g., unique code or duplicate offering) triggers `ROLLBACK`, `globalThis.__zetaDbState` and `globalThis.__zetaDbSnapshot` temporarily diverge from PostgreSQL until the next `ensureStoreLoaded()` call. A small, **non-breaking fix inside `persistStore()`** (restoring `globalThis.__zetaDbSnapshot = prev` and invalidating/reloading `globalThis.__zetaDbState` in the error path) safely eliminates stale failed-write state without changing the architecture.
4. **Full-Snapshot Read Growth:** Because PostgreSQL mode re-reads all loaded collections on `ensureStoreLoaded()` (including `admin_media_blobs` base64 payloads), adding large Phase 2 tables without bounding or carefully structuring loaded history/blobs will increase per-request latency and heap memory.
5. **Verified Existing V1 Sync Bugs & Gaps:**
   - `lib/db/postgres.ts:1524`: Purchases sync checks `if (p && stableJson(p) !== stableJson(o) && isUuid(o.id))` — it only `UPDATE`s existing purchases and never `INSERT`s newly created purchases (causing `applyRecurringAction` `GENERATE_DELIVERY` in `lib/services/operations.ts:608` not to persist new purchases in PostgreSQL mode).
   - `lib/db/postgres.ts:470-476`: `admin_audit_logs` is loaded with `LIMIT 1000`, `admin_stock_adjustments` with `LIMIT 500`, and `admin_notification_campaigns` with `LIMIT 300`; older rows are not present in the loaded snapshot.
   - `lib/db/postgres.ts:1358-1368` and `1469-1479`: Product and service image sync wipes `product_images`/`service_images` and inserts only `display_order = 0`, limiting V1 to one image per item.
   - `public.services` already includes `inclusions` (`String[]`) and `requirements` (`String?`) in the shared PostgreSQL schema, which `lib/db/postgres.ts:698-717, 1437-1485` currently ignores.

#### C. Informational Note on `prisma/schema.prisma` Discrepancies **[VERIFIED]**

Because `@prisma/client` is **not** used at runtime, `lib/db/postgres.ts` is the authoritative database layer for this application. For documentation awareness only (**not** a Phase 2 blocker or prerequisite), inspection noted discrepancies between `prisma/schema.prisma` and live SQL in `lib/db/postgres.ts`:
- `admin_stores`, `admin_stock_adjustments`, `admin_notification_campaigns`, and `admin_media_blobs` have mismatched column names between `prisma/schema.prisma` and `ensureAdminTables()`.
- Seven queried `public.*` tables (`product_images`, `service_images`, `*_cancellation_requests`, `offer_products`, `offer_services`) are not modeled in `prisma/schema.prisma`.
- `package.json` lists `@prisma/client@^7.10.1` alongside `prisma@^8.0.0-rc.43`.

**Guidance:** Do **not** adopt Prisma Client as the runtime ORM, do **not** introduce a Prisma migration workflow, do **not** upgrade Prisma packages for Phase 2, and do **not** block Phase 2 stages on full Prisma-to-SQL reconciliation. Update `prisma/schema.prisma` selectively only where a concrete, verified project need exists.

### 4.4 Authentication and Authorization Assessment **[VERIFIED]**

| Component | Verified Implementation | File Path |
|---|---|---|
| **Admin Identity** | Stored in `public.admin_users` (separate from `public.customers`). Fixed roles: `SUPER_ADMIN` and `OPERATIONS_MANAGER`. Status: `ACTIVE` / `INACTIVE`. | `types/index.ts:1-3`, `lib/db/postgres.ts:84-94` |
| **Password Hashing** | `hashPassword()` uses `crypto.scryptSync` (16-byte salt, 64-byte key). `verifyPassword()` supports `bcrypt`, `scrypt`, `sha256`, `sha512` via `crypto.timingSafeEqual`. | `lib/auth/crypto.ts:39-144` |
| **Session Tokens & Storage** | 32-byte random token (`crypto.randomBytes(32)`); HMAC-SHA256 digest stored in `public.admin_sessions.token_hash`. Client holds token in module memory (`lib/api-client.ts:3`, never `localStorage`/`sessionStorage`) plus `HttpOnly` cookie `zeta_admin_session` (`Secure; SameSite=None; Partitioned` on HTTPS, `SameSite=Lax` on HTTP). | `lib/auth/crypto.ts:146-155`, `lib/auth/session.ts:84-171`, `lib/api-client.ts:1-36` |
| **CSRF Protection** | Cookie-authenticated mutations (`POST`, `PUT`, `PATCH`, `DELETE`) require `X-Requested-With: ZetaAssist-Admin` OR matching `Origin` host. `apiFetch()` automatically sets `X-Requested-With: ZetaAssist-Admin` and `credentials: 'include'`. | `lib/auth/session.ts:189-206, 233-238`, `lib/api-client.ts:23-35` |
| **Rate Limiting** | In-memory sliding window (`globalThis.__zetaLoginRateLimits`) keyed by `<clientIp>:<email>`, reading `settings.maxLoginAttempts` (default 5) and `settings.rateLimitWindowMinutes` (default 15). | `lib/auth/session.ts:14-64`, `app/api/v1/admin/auth/login/route.ts:32-44` |
| **Backend Enforcement** | Every route under `app/api/v1/admin/*` (except `login` and `bootstrap`) enforces `await requireAdmin(req)`. `/api/v1/admin/users/**` passes `{ requireSuperAdmin: true }`. `/api/v1/admin/settings` `PATCH` rejects `OPERATIONS_MANAGER` on 5 critical keys with `403`. | `lib/auth/session.ts:219-274`, `app/api/v1/admin/users/route.ts:6`, `app/api/v1/admin/settings/route.ts:48-57` |
| **Frontend Guard** | `AdminShell.tsx` redirects unauthenticated users via `router.replace('/login')` and hides `superAdminOnly` navigation; `AdminUsersView.tsx` displays an "Access Restricted" card for `OPERATIONS_MANAGER`. | `components/layout/AdminShell.tsx:115-145`, `features/admin-users/AdminUsersView.tsx:83-102` |
| **Minor Code Cleanup** | Redundant `await await` statements exist in `auth/login/route.ts:70,84`, `auth/bootstrap/route.ts:68,82`, `auth/status/route.ts:10`, and `auth/logout/route.ts:12,29`. | Auth Route Handlers |

**Phase 2 Authorization Plan:**  
Reuse `await requireAdmin(req)` verbatim on every new and extended Phase 2 Route Handler. Both `SUPER_ADMIN` and `OPERATIONS_MANAGER` will have access to all Phase 2 Store Ecosystem operations. Existing `SUPER_ADMIN`-only boundaries (`/api/v1/admin/users/**` and critical keys of `/api/v1/admin/settings`) remain completely unchanged. No new authentication mechanism or replacement auth helper will be introduced.

### 4.5 Existing UI and Design System Assessment **[VERIFIED]**

- **Visual Language:** Neutral operational SaaS aesthetic — `#0F172A` dark slate sidebar, `#F8FAFC` light neutral canvas, white `bg-white border border-slate-200 rounded-lg` surfaces, `#1D4ED8` primary blue action controls, unboxed semantic `StatusText` indicators (**zero-pill discipline**), and `font-mono tabular-nums` for currency (`₹`), dates, IDs, and counts.
- **Typography:** `Plus Jakarta Sans` (`--font-display`), `DM Sans` (`--font-sans`), `JetBrains Mono` (`--font-mono`) in `app/layout.tsx` and `app/globals.css`.
- **Shared Primitives (`components/ui/Primitives.tsx` & `ToastProvider.tsx`):** `PageHeader`, `PrimaryButton`, `SecondaryButton`, `DangerButton`, `SearchInput`, `FilterSelect`, `ErrorBanner`, `EmptyState`, `TableSkeleton`, `Pagination`, `Modal`, `SlideOver`, `ConfirmDialog`, `FormField`, `INPUT_CLASS`, `MediaPickerField`, `StatusText` (`STATUS_STYLES`), `formatCurrency`, `formatDateTime`, `formatDateShort`, `useToast`.
- **Next.js 15 & React 19 Conventions:** All `app/**/page.tsx` and `app/**/layout.tsx` remain Server Components (wrapping `useSearchParams()` views in `<Suspense>`). Client `useEffect` initial fetches use `window.setTimeout(..., 0)` with `clearTimeout` cleanup to satisfy `react-hooks/set-state-in-effect`.

---

## 5. Phase 2 Data Model Assessment

### 5.1 Additive Schema Convention Within the Existing Persistence Architecture **[PROPOSED]**

All Phase 2 data structures will follow the exact existing conventions in `lib/db/postgres.ts`, `lib/db/store.ts`, `lib/db/seed-data.ts`, and `types/index.ts`:
- **Schema Initialization:** Extend `ensureAdminTables(pool)` in `lib/db/postgres.ts` using idempotent additive SQL (`CREATE TABLE IF NOT EXISTS`, `ALTER TABLE public.admin_stores ADD COLUMN IF NOT EXISTS ...`, `CREATE INDEX IF NOT EXISTS`).
- **Incremental Stage Rollout:** Add each table/column **only in the implementation stage where it is needed** (Stages B, C, D, and E) rather than creating every Phase 2 table prematurely in Stage A.
- **Persistence Flow:** Wire each new Phase 2 collection into `ZetaDatabaseState` (`lib/db/seed-data.ts`), `loadStateFromPostgres()` and `syncStateToPostgres()` (`lib/db/postgres.ts`), and `persistStore()` (`lib/db/store.ts`) — preserving one unified persistence path across the entire application.
- **Additive Guardrails:** Never alter, rename, or drop existing customer-owned `public.*` tables (`products`, `product_images`, `services`, `service_images`, `customers`, `purchases`, `bookings`). Use `public.admin_*` for all Admin-owned tables and columns.
- **Constraint & Error Compatibility:** Add `UNIQUE`, `CHECK`, `FOREIGN KEY`, and secondary `INDEX` definitions where compatible with existing tables and `syncStateToPostgres()`. Because `syncStateToPostgres()` runs inside a single PostgreSQL `BEGIN ... COMMIT` transaction, DB constraint violations (`23505`, `23514`, `23503`) trigger `ROLLBACK`; Route Handlers and `persistStore()` must catch those errors cleanly, restore snapshot state on rollback, and return `409 Conflict` or `422 Unprocessable Entity` (see Section 12 for realistic concurrency bounds).

### 5.2 Conceptual Entity Designs (Staged & Additive) **[PROPOSED]**

#### 1. Store — Extend Existing `public.admin_stores` *(Stage B)*
- **Reuse/Extend:** Extend Admin-owned `public.admin_stores` additively (`ALTER TABLE public.admin_stores ADD COLUMN IF NOT EXISTS ...`). Existing columns (`id`, `name`, `code`, `phone`, `email`, `address`, `latitude`, `longitude`, `description`, `is_active`, `product_ids`, `service_ids`, `created_at`, `updated_at`) remain intact.
- **Additive Columns & Default Status Lifecycle:**
  - `branch_identifier` (`TEXT NOT NULL DEFAULT ''`) — branch/area label (e.g., `"Gandhipuram"`).
  - `owner_contact_name` (`TEXT NOT NULL DEFAULT ''`) — store owner or authorized contact name.
  - `store_type` (`TEXT NOT NULL DEFAULT 'GENERAL'`) — e.g., `GROCERY`, `SUPERMARKET`, `MEAT_AND_SEAFOOD`, `PRODUCE`, `PHARMACY`, `HOME_SERVICES`, `MULTI_CATEGORY`, `OTHER`.
  - `registration_type` (`TEXT NULL`), `registration_number` (`TEXT NULL`) — optional business/license registration fields.
  - `status` (`TEXT NOT NULL DEFAULT 'DRAFT'`) — `CHECK (status IN ('DRAFT', 'ACTIVE', 'TEMPORARILY_DISABLED', 'INACTIVE'))`.
    - **New Stores:** All newly created onboarding Stores **must default to `'DRAFT'`** (`is_active = FALSE`) and must never be activated automatically on creation. Intended lifecycle: **`DRAFT → ACTIVE → TEMPORARILY_DISABLED / INACTIVE`** (supporting status toggles between `ACTIVE`, `TEMPORARILY_DISABLED`, and `INACTIVE` once onboarded).
    - **Existing V1 Store Migration (Safe Backfill):** Never backfill existing V1 Stores to `'DRAFT'`. Backfill existing rows idempotently from `is_active`: `is_active = TRUE` → `'ACTIVE'`, `is_active = FALSE` → `'INACTIVE'`. Keep `is_active` synchronized (`status === 'ACTIVE'`) for complete V1 compatibility.
    - **Activation Prerequisites (`DRAFT → ACTIVE`):** Requires (1) valid QR assignment, (2) complete required Store details, (3) product mapping & MRP pricing validation, (4) service mapping & configuration, (5) active Terms & Conditions manual acceptance, and (6) final activation validation pass.
  - `status_reason` (`TEXT NULL`), `status_updated_at` (`TIMESTAMPTZ NULL`), `status_updated_by` (`TEXT NULL`).
  - `activated_at` (`TIMESTAMPTZ NULL`), `activated_by` (`TEXT NULL`), `onboarded_by_admin_id` (`TEXT NULL`).
- **Indexes:** Existing `UNIQUE (code)` + `idx_admin_stores_status (status)`, `idx_admin_stores_type (store_type)`.
- **Transition Plan for `product_ids` & `service_ids` JSONB Arrays:** Do **not** remove `product_ids` or `service_ids` during Phase 2 rollout. See Section 5.3 for the controlled transition plan when normalized offerings launch in Stage C.

#### 2. QR Code Inventory — New `public.admin_qr_codes` *(Stage B)*
- **Purpose:** Pre-printed QR inventory supporting pre-print registration, validation, exclusive assignment to a single Store, activation, revocation, and replacement.
- **Security-First Storage (No Plaintext Token Persistence):**
  - `id` (`TEXT PRIMARY KEY` — UUID via `generateId()`)
  - `token_hash` (`TEXT NOT NULL UNIQUE`) — SHA-256 or HMAC-SHA256 hex digest of the cryptographically random token (`crypto.randomBytes(16)` base32/base64url encoded). **Raw plaintext QR tokens are NOT persisted in PostgreSQL.**
  - `label_code` (`TEXT NOT NULL UNIQUE`) — non-secret human-readable sticker serial printed alongside the QR (e.g., `"ZA-2026-000142"`) for physical ops identification in listings and audit logs.
  - `batch_label` (`TEXT NULL`) — print batch identifier (e.g., `"BATCH-2026-Q4-01"`).
  - `status` (`TEXT NOT NULL DEFAULT 'AVAILABLE'`) — `CHECK (status IN ('AVAILABLE', 'ASSIGNED', 'ACTIVE', 'REVOKED'))`.
  - `store_id` (`TEXT NULL REFERENCES public.admin_stores(id)`) — linked store (retained on `REVOKED` for historical audit).
  - `assigned_at` (`TIMESTAMPTZ NULL`), `assigned_by_admin_id` (`TEXT NULL`).
  - `activated_at` (`TIMESTAMPTZ NULL`), `activated_by_admin_id` (`TEXT NULL`).
  - `revoked_at` (`TIMESTAMPTZ NULL`), `revoked_by_admin_id` (`TEXT NULL`), `revocation_reason` (`TEXT NULL`).
  - `replaced_by_qr_id` (`TEXT NULL REFERENCES public.admin_qr_codes(id)`).
  - `replaces_qr_id` (`TEXT NULL REFERENCES public.admin_qr_codes(id)`).
  - `created_by_admin_id` (`TEXT NOT NULL`), `created_at` (`TIMESTAMPTZ NOT NULL DEFAULT NOW()`), `updated_at` (`TIMESTAMPTZ NOT NULL DEFAULT NOW()`).
- **Constraints, Concurrency Analysis & Safeguards:**
  - `UNIQUE (token_hash)`, `UNIQUE (label_code)`.
  - `CHECK ((status = 'AVAILABLE' AND store_id IS NULL) OR (status <> 'AVAILABLE' AND store_id IS NOT NULL))` — guarantees row-level consistency between `status` and `store_id`.
  - `INDEX idx_admin_qr_status (status)`, `INDEX idx_admin_qr_store_id (store_id)`, `INDEX idx_admin_qr_batch (batch_label)`.
  - **Open Business Rule (Confirm Before Stage B — Decision D1):** Whether a Store may hold **only one** active/assigned QR at a time or **multiple** active QRs. Only add a partial unique index `WHERE status IN ('ASSIGNED', 'ACTIVE')` on `(store_id)` if single-active-QR-per-store is confirmed.
  - **Realistic Concurrency Analysis Within Existing Persistence Architecture:**
    - Ordinary `UNIQUE (token_hash)` and `UNIQUE (label_code)` constraints prevent duplicate QR row inserts, **but they do NOT automatically prevent two concurrent `UPDATE` statements on the same QR row (e.g., from simultaneous admin requests or multiple server instances) from reassigning `store_id` to different Stores via `syncStateToPostgres()`**, because `syncStateToPostgres()` updates existing rows by primary key (`WHERE id = $n`) without conditional status guards across instances.
    - **Strongest Practical Safeguards Compatible With Existing Architecture:**
      1. Serialize QR assignment, activation, revocation, and replacement operations inside an in-process critical-section mutex/promise chain in Node.js that awaits `ensureStoreLoaded()` (fresh PostgreSQL read) → revalidates `status === 'AVAILABLE'` and `storeId === null` → mutates state → awaits `persistStore()` + `recordAuditLog()` atomically within that single process before releasing the lock.
      2. Enforce `CHECK` and `UNIQUE` constraints in PostgreSQL and catch rollback errors cleanly (`409 Conflict` + snapshot restoration).
      3. Enforce a **documented single-instance deployment restriction** for QR assignment/onboarding workloads so the process-local lock and `globalThis.__zetaPgWriteQueue` govern all concurrent requests. *(Honest limitation: cross-instance race protection cannot be guaranteed under the preserved snapshot-sync architecture without a future architectural change.)*
- **Token Handling Lifecycle:** Raw tokens are returned **once** in the `POST /api/v1/admin/qr-codes/register` response so operators can export/print them immediately. Subsequent `GET /api/v1/admin/qr-codes` listings display `id`, `label_code`, `batch_label`, `status`, and linked Store only. Raw tokens never appear in audit logs, error messages, or server logs.

#### 3. Master Product Metadata — Reuse `public.products` + `public.product_images` + New `public.admin_product_catalog_ext` *(Stage C)*
- **Reuse Verbatim (Zero Alteration to Customer Tables):**
  - `public.products` retains `id`, `category_id`, `name`, `description`, `price` (preserved as legacy V1 global reference price since `NOT NULL` in customer schema), `unit`, `quantity_model`, `quantity_increment`, `minimum_quantity`, `maximum_quantity`, `is_perishable`, `recurring_enabled`, `is_available`, `is_active`, `created_at`, `updated_at`.
  - `public.product_images` (`product_id`, `file_asset_id`, `display_order`) — update sync logic in `lib/db/postgres.ts` to preserve multiple ordered image rows (`0, 1, 2...`) instead of deleting all and writing only index `0`.
- **New Additive Sidecar (`public.admin_product_catalog_ext`):**
  - `product_id` (`TEXT PRIMARY KEY`) — matches `public.products.id::text`.
  - `brand` (`TEXT NULL`)
  - `variant` (`TEXT NULL`) — e.g., `"Full Cream"`, `"Boneless Curry Cut"`
  - `pack_size` (`TEXT NULL`) — e.g., `"500g"`, `"1L"`, `"12 pcs"`
  - `mrp_applicable` (`BOOLEAN NOT NULL DEFAULT FALSE`) — explicit boolean; never fabricates MRP for loose produce, meat, or unpacked goods.
  - `mrp_value` (`NUMERIC(12, 2) NULL`) — `CHECK ((mrp_applicable = FALSE AND mrp_value IS NULL) OR (mrp_applicable = TRUE AND mrp_value > 0))`.
  - `attributes` (`JSONB NOT NULL DEFAULT '{}'::jsonb`) — flexible domain attributes (no hardcoded food/meat exclusions).
  - `created_at`, `updated_at` (`TIMESTAMPTZ NOT NULL DEFAULT NOW()`).
- **Indexes:** `INDEX idx_admin_prod_ext_brand (LOWER(brand))`, `INDEX idx_admin_prod_ext_mrp (mrp_applicable)`.

#### 4. Store Product Offering — New `public.admin_store_product_offerings` *(Stage C)*
- **Simplified State Model (Zero Redundant Validation/Publication Flags):**
  - `id` (`TEXT PRIMARY KEY`)
  - `store_id` (`TEXT NOT NULL REFERENCES public.admin_stores(id)`)
  - `product_id` (`TEXT NOT NULL`) — references `public.products.id`
  - `store_selling_price` (`NUMERIC(12, 2) NOT NULL CHECK (store_selling_price > 0)`)
  - `availability_status` (`TEXT NOT NULL DEFAULT 'AVAILABLE'`) — `CHECK (availability_status IN ('AVAILABLE', 'UNAVAILABLE', 'TEMPORARILY_DISABLED'))`.
  - `store_attributes` (`JSONB NOT NULL DEFAULT '{}'::jsonb`) — optional store-specific handling notes/attributes.
  - `last_updated_by_admin_id` (`TEXT NULL`), `last_updated_by_name` (`TEXT NULL`).
  - `created_at` (`TIMESTAMPTZ NOT NULL DEFAULT NOW()`), `updated_at` (`TIMESTAMPTZ NOT NULL DEFAULT NOW()`).
- **Why `is_published` and `mrp_validation_status` Are Omitted:**
  - Persisting separate `is_published` and `mrp_validation_status` columns creates redundant state that can drift out of sync whenever a Master Product's `mrp_value` or `mrp_applicable` changes.
  - Instead, **MRP compliance and publication eligibility are derived deterministically on the server** (`lib/services/pricing.ts`) from `(store.status, masterProduct.isActive, category.isActive, masterProduct.mrpApplicable, masterProduct.mrpValue, offering.storeSellingPrice, offering.availabilityStatus)`:
    - On offering create/update, the backend strictly rejects `storeSellingPrice > mrpValue` (when `mrpApplicable === true`) with HTTP `422`.
    - If an admin later lowers `masterProduct.mrpValue` below an existing offering's `storeSellingPrice` (or switches `mrpApplicable` from `false` to `true`), the derived evaluation immediately classifies that offering as `mrpCompliant = false` / `isEligible = false` with an explicit `blockedReason`, preventing publication/eligibility until corrected — with zero stale status flags possible.
- **Constraints & Indexes:**
  - `UNIQUE (store_id, product_id)` — prevents duplicate offerings for the same Store + Master Product.
  - `INDEX idx_admin_spo_store_avail (store_id, availability_status)`, `INDEX idx_admin_spo_product_avail (product_id, availability_status, store_selling_price)`.

#### 5. Master Service Metadata — Reuse `public.services` + `public.service_images` + New `public.admin_service_catalog_ext` *(Stage C)*
- **Reuse Verbatim:**
  - `public.services` (`id`, `category_id`, `name`, `description`, `service_charge` [preserved as legacy V1 reference price], `estimated_duration`, existing `inclusions` [`TEXT[]`], existing `requirements` [`TEXT`], `is_featured`, `is_active`, `created_at`, `updated_at`) and `public.service_images`.
  - Update `lib/db/postgres.ts` to read and write the existing `inclusions` and `requirements` columns on `public.services`.
- **New Additive Sidecar (`public.admin_service_catalog_ext`):**
  - `service_id` (`TEXT PRIMARY KEY`) — matches `public.services.id::text`.
  - `scope` (`TEXT NOT NULL DEFAULT ''`) — explicit scope of work distinguishing same-named services.
  - `exclusions` (`JSONB NOT NULL DEFAULT '[]'::jsonb`) — structured list of exclusions.
  - `conditions` (`TEXT NULL`) — operational prerequisites/conditions.
  - `attributes` (`JSONB NOT NULL DEFAULT '{}'::jsonb`) — additional service attributes.
  - `created_at`, `updated_at` (`TIMESTAMPTZ NOT NULL DEFAULT NOW()`).

#### 6. Store Service Offering — New `public.admin_store_service_offerings` *(Stage C)*
- **Independent of Product MRP Rules:**
  - `id` (`TEXT PRIMARY KEY`)
  - `store_id` (`TEXT NOT NULL REFERENCES public.admin_stores(id)`)
  - `service_id` (`TEXT NOT NULL`) — references `public.services.id`
  - `store_price` (`NUMERIC(12, 2) NOT NULL CHECK (store_price > 0)`)
  - `availability_status` (`TEXT NOT NULL DEFAULT 'AVAILABLE'`) — `CHECK (availability_status IN ('AVAILABLE', 'UNAVAILABLE', 'TEMPORARILY_DISABLED'))`.
  - `offering_notes` (`TEXT NULL`)
  - `service_config` (`JSONB NOT NULL DEFAULT '{}'::jsonb`) — optional store-specific service configuration.
  - `last_updated_by_admin_id` (`TEXT NULL`), `last_updated_by_name` (`TEXT NULL`).
  - `created_at` (`TIMESTAMPTZ NOT NULL DEFAULT NOW()`), `updated_at` (`TIMESTAMPTZ NOT NULL DEFAULT NOW()`).
- **Constraints & Indexes:**
  - `UNIQUE (store_id, service_id)` — prevents duplicate offerings for the same Store + Master Service.
  - `INDEX idx_admin_sso_store_avail (store_id, availability_status)`, `INDEX idx_admin_sso_service_avail (service_id, availability_status, store_price)`.

#### 7. Offering Price and Availability History — New `public.admin_offering_audit_history` *(Stage C)*
- **Append-Only Audit Ledger:**
  - `id` (`TEXT PRIMARY KEY`)
  - `offering_type` (`TEXT NOT NULL CHECK (offering_type IN ('PRODUCT', 'SERVICE'))`)
  - `offering_id` (`TEXT NOT NULL`)
  - `store_id` (`TEXT NOT NULL REFERENCES public.admin_stores(id)`)
  - `master_item_id` (`TEXT NOT NULL`) — `product_id` or `service_id`
  - `change_type` (`TEXT NOT NULL CHECK (change_type IN ('CREATED', 'PRICE_UPDATED', 'AVAILABILITY_UPDATED', 'PRICE_AND_AVAILABILITY_UPDATED', 'DEACTIVATED'))`)
  - `previous_price` (`NUMERIC(12, 2) NULL`), `new_price` (`NUMERIC(12, 2) NULL`)
  - `previous_availability` (`TEXT NULL`), `new_availability` (`TEXT NULL`)
  - `reason` (`TEXT NULL`)
  - `actor_admin_id` (`TEXT NOT NULL`), `actor_admin_name` (`TEXT NOT NULL`), `actor_admin_role` (`TEXT NOT NULL`)
  - `created_at` (`TIMESTAMPTZ NOT NULL DEFAULT NOW()`).
- **Indexes:** `INDEX idx_admin_oah_offering (offering_type, offering_id, created_at DESC)`, `INDEX idx_admin_oah_store (store_id, created_at DESC)`.
- Strictly append-only (`GET`-only APIs; never updated or deleted).

#### 8. Store Terms and Conditions — New `public.admin_store_terms_versions` & `public.admin_store_terms_acceptances` *(Stage D)*
- **`public.admin_store_terms_versions`:**
  - `id` (`TEXT PRIMARY KEY`), `version_code` (`TEXT NOT NULL UNIQUE`), `title` (`TEXT NOT NULL`), `content_markdown` (`TEXT NOT NULL`), `content_checksum` (`TEXT NOT NULL` — SHA-256 of content), `is_active` (`BOOLEAN NOT NULL DEFAULT FALSE`), `effective_from` (`TIMESTAMPTZ NOT NULL DEFAULT NOW()`), `created_by_admin_id` (`TEXT NOT NULL`), `created_by_name` (`TEXT NOT NULL`), `created_at` (`TIMESTAMPTZ NOT NULL DEFAULT NOW()`).
  - Partial unique index: `CREATE UNIQUE INDEX IF NOT EXISTS uq_admin_one_active_store_terms ON public.admin_store_terms_versions ((is_active)) WHERE is_active = TRUE;`.
  - Published/referenced versions are immutable; updates always create a new version.
- **`public.admin_store_terms_acceptances`:**
  - `id` (`TEXT PRIMARY KEY`), `store_id` (`TEXT NOT NULL REFERENCES public.admin_stores(id)`), `terms_version_id` (`TEXT NOT NULL REFERENCES public.admin_store_terms_versions(id)`), `terms_version_code_snapshot` (`TEXT NOT NULL`), `terms_checksum_snapshot` (`TEXT NOT NULL`), `authorized_person_name` (`TEXT NOT NULL`), `authorized_person_role` (`TEXT NULL`), `acceptance_method` (`TEXT NOT NULL DEFAULT 'MANUAL_ADMIN_ASSISTED'`), `accepted_at` (`TIMESTAMPTZ NOT NULL DEFAULT NOW()`), `recorded_by_admin_id` (`TEXT NOT NULL`), `recorded_by_admin_name` (`TEXT NOT NULL`), `remarks` (`TEXT NULL`).
  - `INDEX idx_admin_terms_acc_store (store_id, accepted_at DESC)`.
  - Append-only; updating the active terms version never alters prior acceptance records.

#### 9. Internal Order Sourcing, History & Price Approvals *(Stage E)*

##### Codebase Verification: Purchase vs. Booking Sourcing Granularity **[VERIFIED]**
Direct inspection of `prisma/schema.prisma`, `types/index.ts`, `lib/db/postgres.ts`, `lib/db/seed-data.ts`, `lib/services/operations.ts`, and `features/purchases/PurchasesView.tsx` confirms an important difference between Purchases and Bookings:
1. **Purchases (`PurchaseRecord` supports multiple product line items):**
   - In PostgreSQL (`prisma/schema.prisma:298-322`), `public.purchases` currently stores one product per row (`product_id`, `product_name_snapshot`, `unit_snapshot`, `quantity`, `unit_price_snapshot`, `total_price_snapshot`), which `lib/db/postgres.ts:782-791` maps into a 1-element `items[]` array.
   - However, in the Admin Panel domain model (`types/index.ts:214-249` `PurchaseRecord.items: PurchaseItem[]`), `lib/db/seed-data.ts:771-899` (where `pur_01`, `pur_02`, and `pur_03` each contain **2 distinct `PurchaseItem` lines** with independent `productId`, `quantity`, `unitPrice`, `unitLabel`, and `subtotal`), `lib/services/operations.ts:381` (`for (const item of purchase.items)`), and `features/purchases/PurchasesView.tsx:375-389` (`detail.items.map(...)`), Purchases are explicitly modeled as **multi-item containers** where each line item carries its own `productId`, `quantity`, `unitPrice`, and `subtotal`.
   - **Recommended Granularity for Purchases:** **Item-level sourcing** (`public.admin_purchase_item_sources`) so multi-item Purchases can source different products from different Stores, switch a single affected item without disturbing unaffected items, and track customer price approval per affected item while preserving the parent `Purchase`. Single-product PostgreSQL rows map cleanly to `item_index = 0`.
2. **Bookings (`BookingRecord` is strictly single-service):**
   - Both PostgreSQL `public.bookings` (`prisma/schema.prisma:276-296`) and `BookingRecord` (`types/index.ts:193-212`) represent **exactly one service per Booking** (`serviceId`, `service_name_snapshot`, `service_charge_snapshot`, no `items[]` array, `quantity = 1`).
   - **Recommended Granularity for Bookings:** **Booking-level (order-level) sourcing** (`public.admin_booking_sources`) with `UNIQUE (booking_id)`.

##### Proposed Additive Tables *(Stage E — Do Not Modify Existing `public.purchases` or `public.bookings`)*
- **`public.admin_purchase_item_sources` (Item-Level Sourcing for Purchases):**
  - `id` (`TEXT PRIMARY KEY`)
  - `purchase_id` (`TEXT NOT NULL`) — references parent `public.purchases.id`
  - `purchase_reference` (`TEXT NOT NULL`) — snapshot of `PurchaseRecord.reference`
  - `purchase_item_ref` (`TEXT NOT NULL`) — deterministic line reference (e.g., `${itemIndex}:${productId}` since `PurchaseItem` currently has no `id` column; `0:${productId}` for 1-item PG rows)
  - `product_id` (`TEXT NOT NULL`) — Master Product reference
  - `original_store_id` (`TEXT NULL REFERENCES public.admin_stores(id)`), `current_store_id` (`TEXT NULL REFERENCES public.admin_stores(id)`)
  - `original_offering_id` (`TEXT NULL`), `current_offering_id` (`TEXT NULL`) — `admin_store_product_offerings.id`
  - `quantity` (`NUMERIC(12, 3) NOT NULL CHECK (quantity > 0)`) — item quantity
  - `store_base_unit_price` (`NUMERIC(12, 2) NULL`) — Store Offering base unit price snapshot
  - `customer_facing_unit_price` (`NUMERIC(12, 2) NULL`) — resolved customer-facing unit price snapshot
  - `accepted_customer_unit_price` (`NUMERIC(12, 2) NOT NULL`) — accepted unit price for this item (never silently increased)
  - `accepted_line_total` (`NUMERIC(12, 2) NOT NULL`) — accepted subtotal for this item (`accepted_customer_unit_price × quantity`)
  - `accepted_order_total_snapshot` (`NUMERIC(12, 2) NOT NULL`) — parent `PurchaseRecord.totalAmount` snapshot for reference
  - `was_connected_store_pricing` (`BOOLEAN NOT NULL DEFAULT FALSE`)
  - `sourcing_status` (`TEXT NOT NULL DEFAULT 'ASSIGNED'`) — `CHECK (sourcing_status IN ('UNASSIGNED', 'ASSIGNED', 'SOURCE_UNAVAILABLE', 'PENDING_CUSTOMER_PRICE_APPROVAL', 'SWITCHED', 'CANCELLED'))`
  - `pending_approval_id` (`TEXT NULL`)
  - `created_at`, `updated_at` (`TIMESTAMPTZ NOT NULL DEFAULT NOW()`).
  - Constraints/Indexes: **`UNIQUE (purchase_id, purchase_item_ref)`**, `INDEX idx_admin_pis_status (sourcing_status, updated_at DESC)`, `INDEX idx_admin_pis_store (current_store_id)`, `INDEX idx_admin_pis_purchase (purchase_id)`.
- **`public.admin_booking_sources` (Order-Level Sourcing for Bookings):**
  - `id` (`TEXT PRIMARY KEY`)
  - `booking_id` (`TEXT NOT NULL UNIQUE`) — **`UNIQUE (booking_id)`**, 1:1 with `public.bookings.id`
  - `booking_reference` (`TEXT NOT NULL`)
  - `service_id` (`TEXT NOT NULL`)
  - `original_store_id` (`TEXT NULL REFERENCES public.admin_stores(id)`), `current_store_id` (`TEXT NULL REFERENCES public.admin_stores(id)`)
  - `original_offering_id` (`TEXT NULL`), `current_offering_id` (`TEXT NULL`) — `admin_store_service_offerings.id`
  - `quantity` (`NUMERIC(12, 3) NOT NULL DEFAULT 1 CHECK (quantity = 1)`)
  - `store_base_unit_price` (`NUMERIC(12, 2) NULL`), `customer_facing_unit_price` (`NUMERIC(12, 2) NULL`)
  - `accepted_customer_unit_price` (`NUMERIC(12, 2) NOT NULL`), `accepted_line_total` (`NUMERIC(12, 2) NOT NULL`)
  - `was_connected_store_pricing` (`BOOLEAN NOT NULL DEFAULT FALSE`)
  - `sourcing_status` (`TEXT NOT NULL DEFAULT 'ASSIGNED'`) — `CHECK (sourcing_status IN ('UNASSIGNED', 'ASSIGNED', 'SOURCE_UNAVAILABLE', 'PENDING_CUSTOMER_PRICE_APPROVAL', 'SWITCHED', 'CANCELLED'))`
  - `pending_approval_id` (`TEXT NULL`)
  - `created_at`, `updated_at` (`TIMESTAMPTZ NOT NULL DEFAULT NOW()`).
  - Indexes: `INDEX idx_admin_bs_status (sourcing_status, updated_at DESC)`, `INDEX idx_admin_bs_store (current_store_id)`.
- **`public.admin_order_sourcing_history` (Append-Only):**
  - `id`, `order_type` (`CHECK (order_type IN ('PURCHASE_ITEM', 'BOOKING'))`), `order_id` (`purchases.id` or `bookings.id`), `purchase_item_ref` (`TEXT NULL` — required when `order_type = 'PURCHASE_ITEM'`, `NULL` when `'BOOKING'`), `source_record_id` (`admin_purchase_item_sources.id` or `admin_booking_sources.id`), `event_type` (`INITIAL_SOURCE_RECORDED`, `SOURCE_MARKED_UNAVAILABLE`, `SWITCH_REQUESTED_PENDING_APPROVAL`, `SWITCH_COMPLETED`, `SWITCH_REJECTED`, `SWITCH_CANCELLED`), `from_store_id`, `from_offering_id`, `from_store_base_unit_price`, `from_customer_unit_price`, `to_store_id`, `to_offering_id`, `to_store_base_unit_price`, `to_customer_unit_price`, `quantity`, `original_accepted_unit_price`, `original_accepted_line_total`, `proposed_line_total`, `line_price_delta`, `approval_id`, `reason`, `actor_admin_id`, `actor_admin_name`, `created_at`.
  - `INDEX idx_admin_osh_target (order_type, order_id, purchase_item_ref, created_at DESC)`.
- **`public.admin_order_price_approvals`:**
  - `id`, `order_type` (`CHECK (order_type IN ('PURCHASE_ITEM', 'BOOKING'))`), `order_id`, `purchase_item_ref` (`TEXT NULL`), `source_record_id`, `customer_id`, `current_store_id`, `current_offering_id`, `proposed_store_id` (`REFERENCES public.admin_stores(id)`), `proposed_offering_id`, `quantity`, `accepted_customer_unit_price`, `accepted_line_total`, `accepted_order_total`, `proposed_store_base_unit_price`, `proposed_alternative_unit_price`, `proposed_alternative_line_total`, `proposed_alternative_order_total`, `unit_price_difference`, `total_price_difference` (`CHECK (total_price_difference > 0)`), `status` (`PENDING_APPROVAL`, `APPROVED`, `REJECTED`, `EXPIRED`, `CANCELLED`), `requested_by_admin_id`, `requested_by_admin_name`, `requested_at`, `decision_method_or_reference` (`TEXT NULL`), `decided_at`, `decided_by_admin_id`, `decided_by_admin_name`, `decision_notes`.
  - Partial unique index: `CREATE UNIQUE INDEX IF NOT EXISTS uq_admin_one_pending_approval_per_target ON public.admin_order_price_approvals (order_type, order_id, COALESCE(purchase_item_ref, '')) WHERE status = 'PENDING_APPROVAL';` — allows distinct items within a multi-item Purchase to manage independent approvals without blocking each other while preventing simultaneous pending approvals on the same item or booking.

#### 10. Customer-Store Membership Visibility **[DEFERRED]**
- **Current Verified State:** No customer-store membership table exists in `prisma/schema.prisma`, `lib/db/postgres.ts`, or `types/index.ts`.
- **Assessment Decision:** Mark Customer-Store Membership visibility as **deferred** until membership data becomes available within the Admin Panel's existing PostgreSQL database scope. Do **not** invent an authoritative membership table, do **not** create a disconnected shadow table merely to populate UI screens, and do **not** assume or plan external integrations. Keep outside Stage A–D implementation requirements.

### 5.3 Controlled Transition Plan for Legacy V1 Data & Storefront Compatibility

| V1 Artifact **[VERIFIED]** | Compatibility Risk | Controlled Additive Transition Plan **[PROPOSED]** |
|---|---|---|
| `public.admin_stores.product_ids` & `service_ids` (JSONB arrays) | Existing V1 Stores already map product/service IDs via these arrays, and `/api/v1/public/storefront` reads them. Dropping them immediately would lose V1 store assignments. | 1) **Keep both JSONB columns intact** throughout initial Phase 2 rollout.<br>2) In **Stage C**, provide an idempotent, non-destructive backfill utility (if confirmed per Decision D2) creating initial `admin_store_product_offerings` / `admin_store_service_offerings` rows from existing `product_ids`/`service_ids` using current `products.price` / `services.service_charge`.<br>3) Mirror active offerings (`availability_status === 'AVAILABLE'`) back to `admin_stores.product_ids` / `service_ids` so `/api/v1/public/storefront` continues working unchanged. |
| `public.products.price` & `public.services.service_charge` | Customer schema marks these columns `NOT NULL`; V1 Products/Services/Storefront UI and APIs read them. | Retain both columns as **Legacy Global / Reference Price** (clearly labeled as such in Master Catalogue UI) while Store-specific selling prices live exclusively in `admin_store_product_offerings.store_selling_price` and `admin_store_service_offerings.store_price`. |
| `public.admin_entity_meta` (`booking` → `storeId`) | Existing V1 bookings store `storeId` in JSONB meta. | In Stage E, read `admin_booking_sources` first and gracefully fall back to `admin_entity_meta('booking', id).storeId` for historical V1 bookings that predate Phase 2. |

---

## 6. Backend API Gap Assessment

### 6.1 Existing Conventions to Preserve **[VERIFIED]**

All new and extended routes live under `app/api/v1/admin/*` and follow the established conventions:
- Authenticate via `const auth = await requireAdmin(req)` (`lib/auth/session.ts`) — preserving Bearer + cookie auth, CSRF check, and `SUPER_ADMIN`/`OPERATIONS_MANAGER` RBAC.
- Validate inputs via Zod `.safeParse()` (`lib/validations/schemas.ts`), returning `400` on schema errors, `409` on uniqueness/state conflicts, `422` on domain rule violations (e.g., MRP exceeded).
- Commit mutations via `await persistStore()` and log via `await recordAuditLog(...)` **before** returning `NextResponse.json(...)`.
- Return `PaginatedResponse<T>` (`{ items, total, page, pageSize, totalPages }`) on paginated list endpoints and `{ error: string }` on error responses.
- Keep existing V1 response properties intact when extending existing routes (`/stores`, `/products`, `/services`, `/purchases/[id]`, `/bookings/[id]`, `/customers/[id]`, `/dashboard`).

### 6.2 Proposed Phase 2 API Contracts **[PROPOSED]**

> **Authorization:** All routes below use existing `requireAdmin(req)` (`SUPER_ADMIN` or `OPERATIONS_MANAGER`). Existing `SUPER_ADMIN`-only gates on `/api/v1/admin/users/**` and critical `/api/v1/admin/settings` keys remain unchanged.

#### A. Stores & Guided Onboarding *(Stages B & D)*

| Method | Endpoint | Stage | Purpose | Key Request / Response Fields | Key Validations |
|---|---|---|---|---|---|
| `GET` | `/api/v1/admin/stores` *(extend)* | B | List stores with search, status, and storeType filters | Query: `search`, `status`, `storeType`, `page`, `pageSize` → existing fields + `branchIdentifier`, `ownerContactName`, `storeType`, `status`, `activeQrSummary`, `offeringCounts` | Valid enum filters & pagination bounds |
| `POST` | `/api/v1/admin/stores` *(extend)* | B | Create store (defaults to `DRAFT` for onboarding) | Existing fields + `branchIdentifier`, `ownerContactName`, `storeType`, `registrationType?`, `registrationNumber?` → `{ store }` (`201`, `status: 'DRAFT'`, `isActive: false`) | Unique `code` (`409`); valid lat/lng; new Stores always start as `DRAFT` (`isActive: false`) and never auto-activate on creation |
| `GET` | `/api/v1/admin/stores/[id]` *(new)* | B | Fetch comprehensive Store detail | `{ store, assignedQrs, qrHistory, latestTermsAcceptance, termsCompliance, offeringCounts }` | Store exists (`404`) |
| `PATCH` | `/api/v1/admin/stores/[id]` *(extend)* | B | Update Store profile details | Partial profile fields → `{ store }` | Unique `code` excluding self (`409`); status transitions routed exclusively through `/status` or `/onboarding/activate` |
| `PATCH` | `/api/v1/admin/stores/[id]/status` *(new)* | D | Transition store operational status (`ACTIVE`, `TEMPORARILY_DISABLED`, `INACTIVE`) | `{ status, reason }` → `{ store }` | Reason required for `TEMPORARILY_DISABLED`/`INACTIVE`; transitioning to `ACTIVE` validates all 6 onboarding/activation prerequisites |
| `POST` | `/api/v1/admin/stores/onboarding/activate` *(new)* | D | Step 5 completion: record Terms acceptance and activate `DRAFT` Store + `ASSIGNED` QR | `{ storeId, qrCodeId, termsVersionId, authorizedPersonName, authorizedPersonRole?, acceptedManually: true, remarks? }` → `{ store, qrCode, termsAcceptance }` | Verifies all 6 activation prerequisites: valid QR `ASSIGNED` to `storeId`, required store fields, mapped product offerings MRP-valid, service mapping checked, `acceptedManually === true` on active `termsVersionId` with `authorizedPersonName`, final validation pass |

#### B. QR Code Management *(Stages B & D)*

| Method | Endpoint | Stage | Purpose | Key Request / Response Fields | Key Validations & Security |
|---|---|---|---|---|---|
| `GET` | `/api/v1/admin/qr-codes` *(new)* | B | List QR inventory (never exposes raw tokens) | Query: `search`, `status`, `batchLabel`, `storeId`, `page`, `pageSize` → `PaginatedResponse<QrCodePublicRecord>` (`id`, `labelCode`, `batchLabel`, `status`, `storeId`, `storeName`, timestamps — **no raw token**) | Valid status filter |
| `POST` | `/api/v1/admin/qr-codes/register` *(new)* | B | Generate & register pre-printed QR batch | `{ count, batchLabel, labelPrefix? }` → `{ batchLabel, createdCount, qrCodes: [{ id, labelCode, rawToken, status }] }` (`201`) | `count` `1..500`; server generates `crypto.randomBytes(16)` tokens; stores **only `token_hash`** in DB; returns `rawToken` **once** for printing; audit log records batch/count/`labelCode` range only (never raw tokens) |
| `POST` | `/api/v1/admin/qr-codes/validate` *(new)* | B | Validate scanned or manually entered QR token | `{ token }` → `{ valid, status, qrCode?: QrCodePublicRecord, assignedStore?, reason? }` | Hashes input token server-side and matches `token_hash`; clearly distinguishes `AVAILABLE`, `ASSIGNED`, `ACTIVE`, `REVOKED`, or `NOT_FOUND`; never echoes raw token in error messages or logs |
| `POST` | `/api/v1/admin/qr-codes/[id]/assign` *(new)* | B | Assign an `AVAILABLE` QR to a Store | `{ storeId }` → `{ qrCode }` | Serialized via process-local QR assignment lock + live `ensureStoreLoaded()` revalidation; rejects non-`AVAILABLE` (`409`); rejects `INACTIVE` store; enforces D1 rule; requires single-instance deployment |
| `POST` | `/api/v1/admin/qr-codes/[id]/activate` *(new)* | D | Activate an `ASSIGNED` QR for an `ACTIVE` Store | `{ remarks? }` → `{ qrCode }` | QR `ASSIGNED`, linked Store `ACTIVE` |
| `POST` | `/api/v1/admin/qr-codes/[id]/revoke` *(new)* | D | Revoke an `ASSIGNED` or `ACTIVE` QR | `{ reason }` → `{ qrCode }` | `reason` min 5 chars; preserves historical `storeId` link; blocks future onboarding/associations |
| `POST` | `/api/v1/admin/qr-codes/[id]/replace` *(new)* | D | Revoke damaged/compromised QR and assign/activate replacement `AVAILABLE` QR for the same Store | `{ replacementToken, reason, activateImmediately? }` → `{ revokedQr, replacementQr }` | Serialized via QR lock + live revalidation; old QR belongs to Store and is `ASSIGNED`/`ACTIVE`; replacement token hashes to `AVAILABLE` QR; links `replaced_by_qr_id` & `replaces_qr_id` |

#### C. Master Catalogue & Duplicate Detection *(Stage C)*

| Method | Endpoint | Stage | Purpose | Key Request / Response Fields | Key Validations |
|---|---|---|---|---|---|
| `GET` | `/api/v1/admin/products` *(extend)* | C | List Master Products with extended metadata & offering counts | Query: existing + `brand`, `mrpApplicable` → existing fields + `brand`, `variant`, `packSize`, `mrpApplicable`, `mrpValue`, `attributes`, `imageUrls[]`, `offeringCount`, `mrpBlockedOfferingCount` | Backward-compatible with V1 response |
| `POST` | `/api/v1/admin/products/check-duplicates` *(new)* | C | Search Master Products for potential duplicates prior to creation | `{ name, categoryId?, brand?, variant?, unitLabel?, packSize?, mrpValue? }` → `{ matches: Array<{ product, matchScore, matchReasons[] }> }` | `name` min 2 chars; compares name, category, brand, variant, unit, pack size, MRP, attributes |
| `POST` | `/api/v1/admin/products` *(extend)* | C | Create Master Product | Existing fields + `brand?`, `variant?`, `packSize?`, `mrpApplicable`, `mrpValue?`, `attributes?`, `imageUrls?[]` → `{ product }` (`201`) | `mrpApplicable === true` requires `mrpValue > 0`; `mrpApplicable === false` requires `mrpValue === null`; no hardcoded food/meat restrictions |
| `PATCH` | `/api/v1/admin/products/[id]` *(extend)* | C | Update Master Product | Partial master product fields → `{ product, affectedInvalidOfferingCount }` | Same MRP rules; computes count of existing Store Offerings now exceeding updated MRP so UI alerts the admin immediately |
| `GET` | `/api/v1/admin/services` *(extend)* | C | List Master Services with scope, inclusions, exclusions, duration, conditions | Query: existing filters → existing fields + `scope`, `inclusions[]`, `exclusions[]`, `conditions`, `attributes`, `imageUrls[]`, `offeringCount` | Backward-compatible with V1 response |
| `POST` | `/api/v1/admin/services/check-duplicates` *(new)* | C | Search similar Master Services highlighting both matches and differences | `{ name, categoryId?, scope?, inclusions?, exclusions?, durationMinutes?, conditions? }` → `{ matches: Array<{ service, similarityLevel, matchingDimensions[], differingDimensions[] }> }` | Explicitly highlights differing scope/inclusions/exclusions so identical names with distinct scopes are not mistakenly merged |
| `POST` / `PATCH` | `/api/v1/admin/services`, `/services/[id]` *(extend)* | C | Create / update Master Service | Existing fields + `scope`, `inclusions[]`, `exclusions[]`, `conditions?`, `attributes?`, `imageUrls?[]` → `{ service }` | `durationMinutes >= 5`; valid Zod schema |

#### D. Store Product & Service Offerings + History *(Stage C)*

| Method | Endpoint | Stage | Purpose | Key Request / Response Fields | Key Validations |
|---|---|---|---|---|---|
| `GET` | `/api/v1/admin/stores/[id]/product-offerings` & `/api/v1/admin/offerings/products` *(new)* | C | List Store Product Offerings with derived MRP compliance | Query: `search`, `availability`, `mrpCompliance` (`ALL\|VALID\|EXCEEDS_MRP`), `categoryId`, `storeId?`, `page`, `pageSize` → `PaginatedResponse<StoreProductOfferingView>` (includes `storeSellingPrice`, `mrpApplicable`, `mrpValue`, derived `mrpCompliant`, derived `isEligibleForPublication`, derived `blockedReason`, `availabilityStatus`) | Valid enum filters |
| `POST` | `/api/v1/admin/stores/[id]/product-offerings` *(new)* | C | Map Master Product to Store | `{ productId, storeSellingPrice, availabilityStatus, storeAttributes?, reason? }` → `{ offering }` (`201`) | Master Product exists; `UNIQUE(store_id, product_id)` (`409`); `storeSellingPrice > 0`; **if `mrpApplicable && storeSellingPrice > mrpValue`, reject `422` with clear explanation**; appends `CREATED` history row |
| `PATCH` | `/api/v1/admin/stores/[id]/product-offerings/[offeringId]` *(new)* | C | Update Store Product Offering price/availability | `{ storeSellingPrice?, availabilityStatus?, storeAttributes?, reason? }` → `{ offering }` | Scope check `offering.storeId === id` (`404` otherwise); reject `storeSellingPrice > mrpValue` (`422`); block activating an offering that violates MRP; appends history row |
| `GET` / `POST` / `PATCH` | `/api/v1/admin/stores/[id]/service-offerings` (`/[offeringId]`), `/api/v1/admin/offerings/services` *(new)* | C | List, map, and update Store Service Offerings | `{ serviceId, storePrice, availabilityStatus, offeringNotes?, serviceConfig?, reason? }` → `{ offering }` | Master Service exists; `UNIQUE(store_id, service_id)` (`409`); `storePrice > 0`; independent of product MRP; appends history row |
| `GET` | `/api/v1/admin/offerings/[type]/[offeringId]/history` *(new)* | C | Read-only chronological price & availability history | Path: `type` (`products\|services`), `offeringId`; Query: `page`, `pageSize` → `PaginatedResponse<OfferingAuditHistoryRecord>` | Read-only (`GET` only) |

#### E. Store Terms and Conditions *(Stage D)*

| Method | Endpoint | Stage | Purpose | Key Request / Response Fields | Key Validations |
|---|---|---|---|---|---|
| `GET` / `POST` | `/api/v1/admin/store-terms` *(new)* | D | List Terms versions / create new immutable Terms version | `POST`: `{ versionCode, title, contentMarkdown, effectiveFrom?, setAsActive? }` → `{ version }` (`201`) | Unique `versionCode` (`409`); computes SHA-256 `contentChecksum` |
| `GET` | `/api/v1/admin/store-terms/active` *(new)* | D | Fetch active Store Terms document for onboarding | `{ version }` (`404` if none active) | — |
| `POST` | `/api/v1/admin/store-terms/[id]/activate` *(new)* | D | Set an existing Terms version as active without altering prior acceptances | `{ remarks? }` → `{ version }` | Version exists; deactivates previous active flag cleanly |
| `GET` / `POST` | `/api/v1/admin/stores/[id]/terms-acceptances` *(new)* | D | View Terms acceptance history / record manual Terms acceptance | `POST`: `{ termsVersionId, authorizedPersonName, authorizedPersonRole?, acceptedManually: true, remarks? }` → `{ acceptance }` (`201`) | `acceptedManually === true`, `authorizedPersonName` min 2 chars, version exists & active; append-only |

#### F. Internal Order Sourcing & History *(Stage E — Membership Visibility Deferred)*

| Method | Endpoint | Stage | Purpose | Key Request / Response Fields | Key Validations |
|---|---|---|---|---|---|
| `GET` | `/api/v1/admin/purchases/[id]` *(extend)* | E | Enrich purchase detail with **per-item** sourcing metadata, snapshots, pending approvals, and history | Existing `items[]` + `itemSourcing: Array<{ purchaseItemRef, productId, originalStore, currentStore, selectedOffering, storeBaseUnitPrice, customerFacingUnitPrice, acceptedCustomerUnitPrice, quantity, acceptedLineTotal, sourcingStatus, pendingApproval, history[] }>` + `acceptedOrderTotal` | Preserves all existing V1 `PurchaseRow` fields |
| `GET` | `/api/v1/admin/bookings/[id]` *(extend)* | E | Enrich booking detail with **booking-level** sourcing metadata, snapshots, pending approval, and history | Existing payload + `sourcing: { originalStore, currentStore, selectedOffering, storeBaseUnitPrice, customerFacingUnitPrice, acceptedCustomerUnitPrice, quantity: 1, acceptedLineTotal, sourcingStatus, pendingApproval, history[] }` | Falls back cleanly to V1 `admin_entity_meta.storeId` |
| `GET` | `/api/v1/admin/sourcing/queue` *(new)* | E | List affected Purchase items & Bookings needing sourcing attention | Query: `orderType` (`ALL\|PURCHASE_ITEM\|BOOKING`), `sourcingStatus`, `search`, `page`, `pageSize` → `PaginatedResponse<OrderSourcingQueueItem>` (includes `purchaseItemRef?`) | Valid filters |
| `GET` | `/api/v1/admin/sourcing/purchases/[purchaseId]/items/[itemRef]/alternatives` & `/sourcing/bookings/[bookingId]/alternatives` *(new)* | E | Server-side search for eligible alternative Store Offerings with equivalent unit & line/order total comparisons | `{ quantity, acceptedCustomerUnitPrice, acceptedLineTotal, acceptedOrderTotal, alternatives: Array<{ store, offering, isCustomerConnectedStore, storeBaseUnitPrice, proposedAlternativeUnitPrice, proposedAlternativeLineTotal, proposedAlternativeOrderTotal, unitPriceDelta, linePriceDelta, requiresCustomerApproval }> }` | Only `ACTIVE` stores + `AVAILABLE` offerings + MRP-compliant products; server integer-paise calculation |
| `POST` | `/api/v1/admin/sourcing/purchases/[purchaseId]/items/[itemRef]/switch` & `/sourcing/bookings/[bookingId]/switch` *(new)* | E | Switch target item/booking immediately (when proposed price <= accepted price) OR open `PENDING_APPROVAL` (when price increases) | `{ targetOfferingId, reason }` → `{ mode: 'SWITCHED_IMMEDIATELY' \| 'PENDING_CUSTOMER_PRICE_APPROVAL', sourceRecord, priceApproval?, historyEntry }` | Recomputes unit & line totals from DB; rejects if order completed/cancelled or target already has `PENDING_APPROVAL` (`409`); **operates on the affected item only while preserving overall Purchase**; never silently increases accepted price |
| `PATCH` | `/api/v1/admin/sourcing/price-approvals/[approvalId]` *(new)* | E | Record customer approval outcome (`APPROVED`, `REJECTED`, `CANCELLED`) | `{ decision, decisionMethodOrReference?, decisionNotes }` → `{ approval, sourceRecord }` | Approval must be `PENDING_APPROVAL`; on `APPROVED`, re-checks target offering before finalizing item/booking switch and updating accepted snapshots |
| `GET` | `/api/v1/admin/sourcing/purchases/[purchaseId]/items/[itemRef]/history` & `/sourcing/bookings/[bookingId]/history` *(new)* | E | Read-only sourcing & approval history (bounded by snapshot load window; see Section 10.2) | `{ history: OrderSourcingHistoryRecord[], approvals: OrderPriceApprovalRecord[], snapshotWindowBounded: boolean }` | Read-only (`GET` only) |
| **Customer-Store Memberships** *(Deferred)* | `/customers/[id]` & `/stores/[id]` | **Deferred** | Surface customer-store associations once membership records exist within the Admin Panel's existing DB scope | Deferred — no disconnected API endpoints or shadow tables added in Phases A–E until data is present in DB scope. | Out of Stage A–D scope |

---

## 7. Pricing and Business Logic Assessment

### 7.1 Centralized Server-Side Pricing Service (`lib/services/pricing.ts`) **[PROPOSED]**

All product pricing, MRP validation, and alternative-source delta calculations must reside exclusively in a single pure TypeScript backend module (`lib/services/pricing.ts`) invoked by Next.js Route Handlers. Frontend components display server-returned prices, applicable MRP, and server validation messages (with optional non-authoritative inline warning text when an admin types a value above MRP, never duplicating customer-facing markup calculations in the browser).

### 7.2 Confirmed Product Pricing, Integer Paise Arithmetic & MRP Validation Rules

All financial calculations **must avoid JavaScript floating-point multiplication/rounding** (such as `Math.round(amount * 100)` or `price * 1.05`) as the authoritative calculation method.

#### Deterministic Integer-Paise Calculation Pipeline
1. **Deterministic Decimal Parsing (`parseRupeesToPaise(input)`):**
   - Accept validated currency strings or numeric inputs up to 2 decimal places (`^\d+(\.\d{1,2})?$`), normalize via string representation, split on `.` into integer rupees and right-padded 2-digit fractional paise, and compute `rupees * 100 + paise` as an integer (`number` validated with `Number.isSafeInteger`, supporting monetary amounts safely up to at least `₹99,999,999.99` = `9,999,999,999` paise, well below `Number.MAX_SAFE_INTEGER`).
   - **Never** convert decimals repeatedly back and forth during multi-step calculations; stay in integer paise throughout validation, markup, MRP capping, and best-price selection.
2. **Fixed Non-Configurable Markup Constant & Explicit Integer Formula:**
   ```ts
   export const NON_CONNECTED_PRODUCT_MARKUP_BPS = 500; // 5.00% fixed in backend (not in SystemSettingsRecord)
   // Integer round-half-up: markedUpPaise = roundHalfUp(basePricePaise * 10500 / 10000)
   // Using BigInt avoids intermediate 64-bit float precision loss for any supported amount:
   const markedUpPaise = Number((BigInt(basePricePaise) * 10500n + 5000n) / 10000n);
   ```
3. **API / UI Boundary Formatting:** Convert integer paise back to a 2-decimal display value (`paiseToRupees(paise)` / formatted `₹` string) **only at the API/UI serialization boundary**.

#### Product Pricing & MRP Business Rules
1. **Derived MRP Compliance & Blocking Rules:**
   - If `masterProduct.mrpApplicable === false`: MRP check is `NOT_APPLICABLE` (`mrpCompliant = true`).
   - If `masterProduct.mrpApplicable === true`:
     - `masterProduct.mrpValue` must be `> 0` (`mrpPaise > 0`).
     - **On Offering Create/Update:** If `storeBaseUnitPaise > mrpPaise`, reject with HTTP `422` explaining the exact selling price vs. applicable MRP. Never silently clamp or auto-adjust the admin's input.
     - **When Master Product MRP Is Lowered Later:** Because compliance is derived (`evaluateProductOfferingCompliance(product, offering, store)`), any offering with `storeBaseUnitPaise > mrpPaise` automatically evaluates as `mrpCompliant = false` and `isEligibleForPublication = false` with an explicit `blockedReason` until corrected by an admin.
2. **Eligible Product Offering Filter:**
   - Store `status === 'ACTIVE'`
   - Offering `availabilityStatus === 'AVAILABLE'`
   - Master Product `isActive === true` and Product Category `isActive === true`
   - Derived MRP check passes (`!mrpApplicable || storeBaseUnitPaise <= mrpPaise`)
3. **Customer-Facing Product Unit Price Resolution (All in Integer Paise):**
   - **Connected Store** (customer has active association with the Store):
     - `customerFacingUnitPaise = storeBaseUnitPaise` (when `storeBaseUnitPaise === mrpPaise`, equals `mrpPaise`).
   - **Other Eligible Store (Non-Connected):**
     - `markedUpPaise = Number((BigInt(storeBaseUnitPaise) * 10500n + 5000n) / 10000n)`.
     - If `mrpApplicable === true`:
       - If `storeBaseUnitPaise === mrpPaise` → `customerFacingUnitPaise = mrpPaise`.
       - Else → `customerFacingUnitPaise = Math.min(markedUpPaise, mrpPaise)`.
     - If `mrpApplicable === false`:
       - `customerFacingUnitPaise = markedUpPaise`.
4. **Best-Price Selection:**
   - Compare `customerFacingUnitPaise` across all eligible Store Offerings and select the lowest integer value (deterministic tie-breaker to confirm per Decision D3).

### 7.3 Service Pricing — Explicitly Separated (Open Business Decision)

Services do not use product MRP rules. **Do not assume that the product 5% non-connected store markup automatically applies to Store Service Offerings.**
- Implement `resolveProductOfferingPrice()` in Stage A based on the confirmed product rules.
- Keep `resolveServiceOfferingPrice()` isolated and mark the service markup policy (whether non-connected Store Service Offerings carry a 5% markup or use direct `storePrice`) as an **open business decision** (D3) to confirm before Stage C/E. **This open decision does not block Stage A or Stage B.**

### 7.4 Explicit Order Price Snapshot Model & Alternative Sourcing Comparison

Order sourcing tracks **all eight monetary/quantity fields explicitly** at **line-item granularity for Purchases** (`PurchaseItem`) and **booking granularity for Bookings** (`quantity = 1`):

| # | Field / Concept | Definition | Usage |
|---|---|---|---|
| 1 | **`storeBaseUnitPrice`** | Store's actual selling price per unit (`store_selling_price` / `store_price`). | Internal store base price reference for current source. |
| 2 | **`customerFacingUnitPrice`** | Server-resolved customer unit price for the current source (after 0% vs 5% markup & MRP cap). | Current source customer-facing unit snapshot. |
| 3 | **`acceptedCustomerUnitPrice`** | Unit price agreed by the customer for that item/booking (updated only on explicit customer approval). | Baseline for unit-level comparison during re-sourcing. |
| 4 | **`quantity`** | Line-item quantity (`PurchaseItem.quantity` for Purchases; `1` for Bookings). | Ensures equivalent line-total arithmetic (`BigInt` integer scaling). |
| 5 | **`acceptedLineTotal`** | `acceptedCustomerUnitPrice × quantity` (rounded half-up to 2 decimals / integer paise). | Line-level accepted baseline for the affected item/booking. |
| 6 | **`acceptedOrderTotal`** | Parent order accepted total (`PurchaseRecord.totalAmount` / Booking `service_charge_snapshot`). | Preserves overall Purchase/Booking context during item-level switches. |
| 7 | **`proposedAlternativeUnitPrice`** | Server-resolved `customerFacingUnitPrice` for a candidate alternative Store Offering. | Compared directly against `acceptedCustomerUnitPrice`. |
| 8 | **`proposedAlternativeLineTotal` / `proposedAlternativeOrderTotal`** | `proposedAlternativeUnitPrice × quantity` (and resulting order total including unaffected items). | Compared directly against `acceptedLineTotal` / `acceptedOrderTotal` for equivalent quantity. |

#### Alternative Source Comparison Rules (Finalized Before Stage E)
- **Equivalent Comparison:** Always compute `unitPriceDeltaPaise = proposedAlternativeUnitPaise - acceptedCustomerUnitPaise` and `linePriceDeltaPaise = proposedAlternativeLinePaise - acceptedLinePaise` using the exact item/booking `quantity`.
- **More Expensive Alternative (`proposedAlternativeLinePaise > acceptedLinePaise`):**
  - The accepted price **must never be silently increased**.
  - Block immediate switch; create a `PENDING_APPROVAL` record in `admin_order_price_approvals` capturing proposed source, proposed unit/line/order totals, original accepted unit/line/order totals, price difference, decision status, decision timestamp, recording admin, approval method/reference (where available), and notes.
  - Do **not** assume any external customer approval channel or automated notification integration.
- **Cheaper Alternative (`proposedAlternativeLinePaise < acceptedLinePaise`):**
  - Immediate source switch is permitted without price-increase approval.
  - **Open Business Decision (Confirm Before Stage E — Decision D4):** Should the customer's accepted price decrease to the cheaper alternative price, or remain unchanged at the original accepted customer price?

---

## 8. Admin Panel UX and Navigation Assessment

### 8.1 Preserving the Existing Design System & Navigation Structure

All Phase 2 UI work must preserve the exact visual language verified in `AdminShell.tsx`, `app/globals.css`, and `components/ui/Primitives.tsx`:
- Dark slate sidebar (`#0F172A`), light neutral page canvas (`#F8FAFC`), crisp white bordered cards/tables (`bg-white border border-slate-200 rounded-lg`), primary blue actions (`#1D4ED8`), existing font stack (`Plus Jakarta Sans`, `DM Sans`, `JetBrains Mono` with `tabular-nums`), and unboxed semantic `StatusText` indicators (no pill clutter, no new component libraries).

#### Least-Disruptive Sidebar Integration (`components/layout/AdminShell.tsx`)

| Sidebar Group | Menu Items | Route | Change Type |
|---|---|---|---|
| **Overview** | Dashboard | `/` | Existing (add Phase 2 sourcing/approval alert counts in Stage E) |
| **Store Ecosystem** *(new group)* | Stores | `/stores` | Moved from `Catalogue` (same URL — zero broken bookmarks) |
| | Store Onboarding | `/stores/onboarding` | **New** (Stage B–D) |
| | QR Codes | `/qr-codes` | **New** (Stage B) |
| | Product Offerings | `/store-product-offerings` | **New** (Stage C) |
| | Service Offerings | `/store-service-offerings` | **New** (Stage C) |
| | Store Terms | `/store-terms` | **New** (Stage D) |
| **Master Catalogue** *(renamed from `Catalogue`)* | Product Categories | `/product-categories` | Existing |
| | Master Products | `/products` | Existing URL + extended fields & duplicate search (Stage C) |
| | Service Categories | `/service-categories` | Existing |
| | Master Services | `/services` | Existing URL + extended fields & duplicate search (Stage C) |
| | Inventory | `/inventory` | Existing (V1 preserved) |
| **Operations** | Customers | `/customers` | Existing *(Membership visibility deferred until data exists in DB scope)* |
| | Bookings | `/bookings` | Existing (+ Booking-level Sourcing panel in SlideOver in Stage E) |
| | Purchases | `/purchases` | Existing (+ Per-Item Sourcing & Price Approval panel in SlideOver in Stage E) |
| | Sourcing Operations | `/sourcing` | **New** (Stage E) |
| | Recurring Orders, Custom Requests, Delivery & Fulfilment | Existing routes | Unchanged |
| **Content** | Banners, Offers, Notifications, FAQs & Contact, Media | Existing routes | Unchanged |
| **Administration** | Admin Users *(Super Admin only)*, Reports, Audit Logs, Settings | Existing routes | Unchanged |

*Small compatibility update in `AdminShell.tsx:97-106`:* Update `getBreadcrumbTitle(pathname)` from exact equality to support nested routes (`/stores/[id]`, `/stores/onboarding`).

### 8.2 Guided 5-Step Store Onboarding Stepper (`/stores/onboarding`) **[PROPOSED]**

| Step | Stage Wired | Purpose & UX Flow |
|---|---|---|
| **Step 1 — QR Scan & Validation** | Stage B | Camera QR scanner (`MediaDevices.getUserMedia` + lightweight client decoder / `BarcodeDetector`) with first-class **Manual Token Input** fallback. Calls `POST /api/v1/admin/qr-codes/validate` and blocks advancing unless token resolves to `AVAILABLE` (or `ASSIGNED` to the current draft Store). |
| **Step 2 — Store Details (`DRAFT` Default)** | Stage B | Captures branch-distinguished Store Name, Branch/Area Identifier, Unique Store Code, Owner/Authorized Contact Name, Phone, Email, Full Address, Lat/Lng, Store Type/Category, optional Registration Type & Number, and Description. Saves new Store strictly in **`DRAFT`** status (`isActive: false`) and assigns the validated QR (`AVAILABLE → ASSIGNED`). |
| **Step 3 — Product Mapping & Pricing** | Stage C | Search Master Products (`CatalogueSearchPicker`), enter Store Selling Price and 3-state Availability (`AVAILABLE`/`UNAVAILABLE`/`TEMPORARILY_DISABLED`), inspect derived MRP validation (`MrpValidationIndicator`), and optionally create a new Master Product after running mandatory pre-create duplicate check (`DuplicateWarningPanel`). |
| **Step 4 — Service Mapping** | Stage C | Search Master Services (showing scope, inclusions, exclusions, duration, conditions), enter Store Price, 3-state Availability, and Offering Notes, with scope-aware pre-create duplicate check. |
| **Step 5 — Review, Terms Acceptance & Activation** | Stage D | Review QR, Store Profile, mapped offerings (verifying zero MRP-invalid offerings), display active Store Terms document & version (`TermsAcceptanceBlock`), capture Authorized Person Name + Manual Acceptance confirmation, and validate all 6 activation checks to transition **`DRAFT → ACTIVE`** (`QR: ASSIGNED → ACTIVE`) via `POST /api/v1/admin/stores/onboarding/activate`. |

### 8.3 Component Reuse vs. New Components

- **Reused Existing Primitives (`components/ui/Primitives.tsx`, `ToastProvider.tsx`):** `PageHeader`, `PrimaryButton`, `SecondaryButton`, `DangerButton`, `SearchInput`, `FilterSelect`, `ErrorBanner`, `EmptyState`, `TableSkeleton`, `Pagination`, `Modal`, `SlideOver`, `ConfirmDialog`, `FormField`, `INPUT_CLASS`, `MediaPickerField`, `StatusText` (extend `STATUS_STYLES` with `DRAFT`, `TEMPORARILY_DISABLED`, `AVAILABLE`, `UNAVAILABLE`, `ASSIGNED`, `REVOKED`, `EXCEEDS_MRP`, `PENDING_CUSTOMER_PRICE_APPROVAL`, `SWITCHED`), `formatCurrency`, `formatDateTime`, `formatDateShort`, `useToast`.
- **New Focused Components (`components/store-ecosystem/*`, styled with existing Tailwind tokens & `Primitives.tsx`):**
  1. `OnboardingStepper.tsx` — 5-step progress indicator & step navigation with state preservation.
  2. `QrScannerModal.tsx` & `QrTokenInput.tsx` — camera scanner with graceful permission/device fallback + manual token lookup.
  3. `CatalogueSearchPicker.tsx` — search-and-map selector for Master Products and Master Services with "Already Mapped" text indicators.
  4. `DuplicateWarningPanel.tsx` — pre-create match list showing matching & differing dimensions (critical for services).
  5. `StoreOfferingEditor.tsx` & `MrpValidationIndicator.tsx` — offering price/availability editor with clear applicable MRP & blocked-reason display.
  6. `TermsAcceptanceBlock.tsx` — safe scrollable terms renderer (no `dangerouslySetInnerHTML`), version label, authorized person input, manual acceptance checkbox.
  7. `OfferingHistoryTimeline.tsx` — chronological read-only price & availability change timeline inside `SlideOver` (includes notice when displaying bounded recent snapshot window).
  8. `OrderSourcePanel.tsx` & `OrderSourceComparisonModal.tsx` — supports **per-item sourcing rows inside `PurchasesView.tsx`** and **booking-level sourcing inside `BookingsView.tsx`**, showing unit price, quantity, line total, parent order total, delta, and customer approval recording.
  9. `MultiImagePickerField.tsx` — ordered multi-image extension of `MediaPickerField`.

---

## 9. Security and Data Integrity Assessment

### 9.1 Verified Existing Security Controls & Non-Breaking Hardening

| Control Area | Verified V1 State | Phase 2 Handling (Preserving Existing Architecture) |
|---|---|---|
| **Auth, Sessions & CSRF** | `requireAdmin(req)` enforces Bearer token or `HttpOnly` cookie, HMAC-SHA256 hashed tokens, CSRF header/origin check on cookie mutations, immediate session revocation on deactivation/password update, and 2-role RBAC (`lib/auth/session.ts`). | Reuse `requireAdmin(req)` across all Phase 2 endpoints unchanged. Keep `SUPER_ADMIN`-only gates on `/users/**` and critical `/settings`. Enforce setting `SESSION_SECRET` in production deployments (avoiding the volatile fallback in `lib/auth/crypto.ts:17`). |
| **SQL Safety** | All queries in `lib/db/postgres.ts` use `$1, $2` parameterized placeholders. | Maintain strict `$1..$n` parameterization on all new `loadStateFromPostgres()` / `syncStateToPostgres()` SQL statements; validate all route inputs with Zod. |
| **Audit Logging** | `recordAuditLog()` (`lib/services/audit.ts`) redacts sensitive keys (`password`, `passwordHash`, `token`, `secret`) and `/api/v1/admin/audit-logs` is `GET`-only. | Reuse `recordAuditLog()` for all Phase 2 mutations; add `rawToken` and `qrToken` to `SENSITIVE_KEYS` so raw QR tokens can never leak into audit logs. |
| **CSV Export** | `escapeCsvCell()` in `reports/route.ts` neutralizes formula injection (`=`, `+`, `-`, `@`, `\t`, `\r`). | Reuse `escapeCsvCell()` when exporting registered QR print batches or store/offering CSVs. |
| **Existing Infra Notes** | `lib/db/postgres.ts:74` sets `ssl: { rejectUnauthorized: false }` for remote DBs; `globalThis.__zetaLoginRateLimits` is process-local; `media/route.ts` validates MIME header without magic-byte inspection. | Documented as existing V1 infrastructure limitations; optional non-breaking hardening (e.g., configurable SSL CA env option, magic-byte check on media uploads) may be applied independently without changing architecture. |

### 9.2 Phase 2 Threat & Data-Integrity Safeguards

| Threat / Risk Area | Required Safeguard |
|---|---|
| **QR Token Exposure / Forgery** | Generate non-sequential 128-bit+ tokens via `crypto.randomBytes(16)` on the server; store **only `token_hash`** in `public.admin_qr_codes` (no plaintext column); return `rawToken` **once** at registration for printing; never return raw tokens in list APIs, logs, audit logs, or error messages. |
| **Duplicate QR Assignment** | Apply layered in-architecture safeguards (preserving `lib/db/store.ts` + `lib/db/postgres.ts`): (1) server-side validation confirming QR status is `AVAILABLE` before assignment; (2) in-process critical-section serialization for QR validation and assignment mutations; (3) live snapshot revalidation (`await ensureStoreLoaded()`) immediately before `await persistStore()`; (4) PostgreSQL `UNIQUE`/`CHECK` constraints (`UNIQUE (token_hash)`, `AVAILABLE` implies `store_id IS NULL` while `ASSIGNED`/`ACTIVE`/`REVOKED` implies `store_id IS NOT NULL`, plus optional partial unique index per D1) with clean `409 Conflict` handling and `globalThis.__zetaDbSnapshot` rollback recovery; and (5) an explicit documented **single-instance deployment restriction** for QR assignment operations. *(Note: ordinary PostgreSQL `UNIQUE` constraints prevent duplicate inserts, not two concurrent `UPDATE`s to the same QR row assigning different `store_id`s—see Section 12.2.)* |
| **Revoked QR Reuse** | Reject `REVOKED` QRs in `/api/v1/admin/qr-codes/validate`, `/assign`, `/activate`, and onboarding activation; prohibit any state transition from `REVOKED` back to `AVAILABLE` or `ASSIGNED`; record revocation reason, actor, and replacement link for Admin inspection. |
| **MRP Rule Bypass** | Enforce `storeSellingPricePaise <= mrpPaise` (when `mrpApplicable === true`) via deterministic integer-paise checks in backend `lib/services/pricing.ts` on every offering `POST`/`PATCH` (`422` rejection). Derive compliance dynamically so lowering Master Product MRP immediately renders overpriced offerings ineligible. |
| **Cross-Store Data Contamination** | Always verify `offering.storeId === params.id` before reading or mutating `/api/v1/admin/stores/[id]/*-offerings/[offeringId]`, returning `404` on mismatch. |
| **Terms Acceptance Tampering** | Store SHA-256 `content_checksum` on `admin_store_terms_versions`; disallow mutating existing versions; make `admin_store_terms_acceptances` append-only (`GET`/`POST` only); require verified active-terms acceptance inside onboarding activation. |
| **Silent Order Price Increase** | Recompute `proposedAlternativeUnitPaise` and `proposedAlternativeLinePaise` on the server in integer paise from live DB offerings (per `PurchaseItem` for Purchases, booking-level for Bookings, ignoring client-sent prices). Whenever proposed total exceeds `acceptedLinePaise`, halt switch and require explicit `PENDING_APPROVAL` → `APPROVED` decision transition. |
| **Audit & History Integrity** | Expose `GET`-only endpoints for `admin_offering_audit_history` and `admin_order_sourcing_history`; retain 100% of rows permanently in PostgreSQL, load a bounded recent window into snapshot memory (per Decision D5), and write new history rows inside the same `persistStore()` transaction as the triggering mutation. |
| **XSS via Terms / Notes / Attributes** | Render Terms Markdown and notes with safe React rendering (no `dangerouslySetInnerHTML`, no unvalidated URLs). |

---

## 10. Performance and Scalability Assessment

### 10.1 Verified Current Runtime Behavior **[VERIFIED]**

- **Per-Request Read Profile in PostgreSQL Mode:** `requireAdmin(req)` calls `ensureStoreLoaded()`. When `DATABASE_URL` is set, `ensureStoreLoaded()` awaits any queued write (`globalThis.__zetaPgWriteQueue`) and calls `loadStateFromPostgres()`, which runs **31 parallel `SELECT` queries** and `structuredClone`s the result into `globalThis.__zetaDbSnapshot`. (`ensureAdminTables()` runs only once per process via `globalThis.__zetaAdminTablesReady`.)
- **Per-Request Read Profile in Local Fallback Mode:** When `DATABASE_URL` is unset, `ensureStoreLoaded()` delegates to `getStore()`, returning the cached `globalThis.__zetaDbState` in memory without re-reading disk.
- **Write Profile:** `persistStore()` diffs `prev` vs `next` via `stableJson()` and executes parameterized SQL statements inside one `BEGIN ... COMMIT` transaction via `globalThis.__zetaPgWriteQueue`.

### 10.2 Phase 2 Growth Impact & Compatible Non-Breaking Mitigations

Because the existing `lib/db/store.ts` + `lib/db/postgres.ts` persistence architecture is intentionally preserved, Phase 2 must apply **compatible, non-breaking optimizations** inside that architecture while acknowledging its inherent scaling ceiling:

| Growth Dimension | Expected Impact Under Preserved Snapshot Architecture | Compatible Non-Breaking Mitigations (Within Existing Architecture) | Inherent Limitation (Documented Explicitly) |
|---|---|---|---|
| **New Phase 2 Tables Added to `loadStateFromPostgres()`** | Each added table increases total rows fetched, deserialized, and `structuredClone`d on `ensureStoreLoaded()`. | Add SQL indexes on all Phase 2 filter/join keys (`token_hash`, `store_id`, `product_id`, `service_id`, `status`, `created_at DESC`); keep `admin_qr_codes` lean (hash + metadata only, no raw tokens or image blobs); keep `admin_product_catalog_ext` / `admin_service_catalog_ext` compact. | Total read latency and Node.js heap usage still scale proportionally with total loaded snapshot size (`O(loaded rows)`). |
| **Historical Record Display and Retention** (`admin_offering_audit_history`, `admin_order_sourcing_history`, `admin_store_terms_acceptances`) | Unbounded snapshot loading of fast-growing history tables would degrade every `ensureStoreLoaded()` call (mirroring V1 `admin_audit_logs LIMIT 1000`). | Separate three explicit tiers:<br>1. **PostgreSQL DB Retention:** Retain **100% of historical rows permanently** in PostgreSQL (never purge or delete records outside snapshot bounds).<br>2. **Bounded Snapshot Load Window:** Load a bounded recent window into `ZetaDatabaseState` (`ORDER BY created_at DESC LIMIT $1`, e.g., recommended initial window of **1,000** rows for offering and order-sourcing histories — **requires confirmation under Decision D5**; full low-volume `admin_store_terms_acceptances`).<br>3. **Admin UI Display:** Paginate chronologically within the loaded snapshot window and show an explicit informational notice that older records remain preserved in PostgreSQL. | Complete/unbounded historical browsing across records older than the bounded snapshot window **cannot be supported** through snapshot-backed UI screens without separate future approval. |
| **Store Offerings (`Stores × Products/Services`)** | Moderate scale (e.g., dozens of stores × hundreds of SKUs = low tens of thousands of rows) remains workable in memory; very large scale (100k+ offerings) will increase `ensureStoreLoaded()` latency and `structuredClone` overhead. | Keep offering rows lightweight (omit duplicated master product text/images from offering rows; resolve master metadata via `Map<productId, Product>` in memory during list/pricing evaluation); use indexed lookups (`Map` by `storeId` and `productId`) instead of nested `.find()` / `.filter()` loops in Route Handlers. | High-volume multi-hundred-store catalogues will eventually hit memory/latency ceilings of full-snapshot loading. |
| **Existing `admin_media_blobs` Payload** | V1 currently loads base64 image data URLs on every `ensureStoreLoaded()`. Multi-image products increase total payload size if large images are uploaded. | Keep existing 3 MB upload limit (`media/route.ts`) and encourage compressed WebP/JPEG uploads; avoid duplicating image URLs/blobs inside offering or history records. | Large base64 blob counts continue to impact snapshot memory footprint under the preserved V1 media design. |
| **Write Serialization & Snapshot Diffing** | `stableJson()` comparison runs across arrays on every `persistStore()`. | Keep `recordAuditLog()` and entity mutations minimal (avoid unnecessary double-writes where safe, keep arrays clean, index primary keys for fast `UPDATE`/`INSERT` inside `syncStateToPostgres()`). | Writes remain serialized per Node.js process through `globalThis.__zetaPgWriteQueue` and are not cross-instance coordinated. |

---

## 11. Testing and Quality Assurance Plan

### 11.1 Current Testing Baseline **[VERIFIED]**
- **Automated Tests:** None exist (`package.json` has no test runner or test scripts).
- **Static Verification:** `npm run build` (`next build` + TypeScript check) and `npm run lint` (`eslint .`). Note `next.config.ts:5-7` sets `eslint.ignoreDuringBuilds: true`, so `npm run lint` must always be run explicitly at every stage gate.

### 11.2 Recommended Phase 2 QA & Test Strategy (Non-Breaking Additions)

Add **Vitest** as a dev dependency in **Stage A** (`npm run test`) to provide fast, isolated TypeScript unit and API/integration testing without changing the runtime architecture.

| Test Layer | Scope & Mandatory Cases | Stage Introduced |
|---|---|---|
| **Unit Tests** (`lib/services/__tests__/*`, `lib/validations/__tests__/*`) | 1. **Deterministic Integer-Paise Pricing Engine (`pricing.ts`):**<br>   - Decimal-string parsing (`parseRupeesToPaise`) rejecting invalid decimals/floating drift.<br>   - Connected store (`0%` markup): `₹100.00 → ₹100.00` (`10000` paise).<br>   - Non-connected store (`500` bps integer calculation `(basePaise * 10500n + 5000n) / 10000n`): `₹100.00 × 1.05 = ₹105.00` (`10500` paise).<br>   - Half-up paise rounding: `₹100.10 × 1.05 = ₹105.11` (`10010n * 10500n + 5000n` / `10000n` = `10511` paise).<br>   - Base price equal to MRP (`basePrice === mrp` → returns MRP without exceeding MRP).<br>   - 5% markup exceeding MRP (`basePrice < mrp` where computed markup `> mrp` → capped strictly at MRP).<br>   - Small fractional paise rounding (`₹0.01`, `₹0.10`, `₹0.30` half-up boundary cases) and large monetary values within supported range (`BigInt` overflow-free precision, e.g., `₹99,99,999.99`).<br>   - Uncapped markup when `mrpApplicable = false`; cheapest eligible store selection excluding `UNAVAILABLE`/`TEMPORARILY_DISABLED`/inactive-store/MRP-exceeding offerings.<br>2. **Derived MRP Compliance:** reject `storeSellingPricePaise > mrpPaise` (`422`), verify derived ineligibility when Master Product MRP is reduced below existing offering price.<br>3. **QR Token Security:** `crypto.randomBytes` entropy/format, hash determinism, never exposing raw token in public projection or redacted audit payload.<br>4. **Duplicate Detection:** product attribute scoring & service scope/inclusions/exclusions difference highlighting.<br>5. **Order Price Snapshot Math:** deterministic integer-paise unit vs. `quantity × unit` line-total comparisons for multi-item Purchases (`PurchaseItem`, `quantity >= 1`) and single-service Bookings (`quantity = 1`). | Stage A (expanded in B–E) |
| **API & Persistence Integration Tests** | 1. **Store Lifecycle & QR Assignment:** new onboarding Stores default to `DRAFT` (`isActive: false`); existing V1 Stores backfill to `ACTIVE`/`INACTIVE` (never `DRAFT`); batch QR registration returns raw tokens once; subsequent `GET /qr-codes` omits raw tokens; serialized in-process parallel QR assignment requests allow strictly one assignment while rejecting overlapping requests with `409 Conflict` and preserving snapshot integrity after rollback (verified within documented single-instance scope).<br>2. **Catalogue & Offerings:** duplicate `(storeId, productId)` / `(storeId, serviceId)` returns `409`; invalid MRP price returns `422`; every offering price/availability change writes `admin_offering_audit_history`; legacy `admin_stores.product_ids`/`service_ids` stay synchronized.<br>3. **Terms & Onboarding Activation:** activating v2 Terms leaves v1 acceptance rows intact; Step 5 activation fails if Terms unaccepted, QR not assigned, or any offering violates MRP, and atomically transitions Store `DRAFT → ACTIVE` (`isActive: true`) + QR `ASSIGNED → ACTIVE`.<br>4. **Order Sourcing & Approvals:** Purchase item-level switch updates only the targeted `PurchaseItem` (`purchaseItemRef`) while leaving unaffected items and parent Purchase intact; Booking sourcing switch updates the Booking's single service source; equal/lower price switches immediately; higher price creates `PENDING_APPROVAL` without modifying `current_store_id` or accepted snapshots; duplicate pending approval returns `409`; approving re-validates offering and commits switch + history.<br>5. **Bounded History Display vs. DB Retention:** inserting >1,000 history rows retains 100% in PostgreSQL while snapshot-backed APIs return the bounded recent window plus truncation notice metadata. | Stages B–F |
| **Authorization & Security Tests** | Matrix covering `SUPER_ADMIN`, `OPERATIONS_MANAGER`, unauthenticated (`401`), revoked session (`401`), inactive admin (`403`), missing CSRF header on cookie mutations (`403`), `OPERATIONS_MANAGER` blocked (`403`) on `/users/**` and critical `/settings`, `405` on mutating history/audit routes, and `404` on cross-store offering ID tampering. | Stage F (incremental in B–E) |
| **V1 Regression & UI Verification** | Verify all existing V1 screens and APIs remain unbroken: Auth/Bootstrap, Dashboard, Customers, Bookings, Purchases (offline payments, fulfilment, cancellation, stock restore), Recurring Orders, Custom Requests, Categories, Inventory, Banners, Offers, Notifications, FAQs, Media, CSV Reports, Audit Logs, `/api/v1/public/storefront`. Verify `npm run build` and `npm run lint` pass with 0 errors. | Every Stage Gate (A–F) |

---

## 12. Risks, Blockers, and Unverified Assumptions

To provide clear operational guidance, risks are separated into four explicit categories:

### 12.1 Risks Mitigable Through Additive, Non-Breaking Changes

| ID | Risk | Evidence | Non-Breaking Mitigation (Within Existing Architecture) |
|---|---|---|---|
| **M1** | **Snapshot State Divergence After Failed DB Commit** | `lib/db/store.ts:133` advances `globalThis.__zetaDbSnapshot = structuredClone(next)` *before* `syncStateToPostgres(prev, next)` resolves. If PostgreSQL rolls back (e.g., `23505` unique violation), in-memory snapshot state temporarily diverges until next reload. | In Stage A, wrap `persistStore()` write failure handling to restore `globalThis.__zetaDbSnapshot = prev` (and discard/reload failed in-memory mutations) and map PostgreSQL error codes (`23505` → `409`, `23514` → `422`) cleanly in Route Handlers. |
| **M2** | **QR Token Leakage in DB / Listings / Logs** | Printing pre-printed QR batches requires raw tokens at generation time, creating accidental leakage risk if stored in plaintext or logged. | Persist **only `token_hash`** in `public.admin_qr_codes`, return raw tokens exclusively once in `POST /qr-codes/register`, display `label_code` in listings, and add `rawToken`/`qrToken` to `lib/services/audit.ts` `SENSITIVE_KEYS`. |
| **M3** | **Derived MRP Drift When Master MRP Changes** | Storing redundant `mrp_validation_status` / `is_published` columns on offerings risks stale state when Master Product MRP is edited. | Omit redundant status columns; derive MRP compliance dynamically in `lib/services/pricing.ts` from Master Product + Store Offering values, and return `affectedInvalidOfferingCount` on Master Product `PATCH`. |
| **M4** | **Legacy Store/Storefront Breakage** | Existing V1 `admin_stores.product_ids`/`service_ids`, `products.price`, `services.service_charge`, and `/api/v1/public/storefront` depend on V1 fields. | Keep all V1 columns populated and backward-compatible; mirror active offerings back to `product_ids`/`service_ids` during rollout; backfill existing V1 Stores from `is_active` (`TRUE→ACTIVE`, `FALSE→INACTIVE`, never `DRAFT`) while defaulting new onboarding Stores to `DRAFT`. |
| **M5** | **Camera QR Scanning Unavailable on Desktop / Iframe** | `MediaDevices.getUserMedia` requires HTTPS, hardware camera, and browser permissions (often blocked in embedded iframes or office desktops). | Make **Manual Token Entry** an equal, first-class input alongside the camera scanner with clear fallback messaging. |
| **M6** | **Existing V1 Sync & Testing Gaps** | Zero automated tests (`package.json`); `next.config.ts` ignores ESLint during build; `lib/db/postgres.ts:1524` skips `INSERT` for recurring-generated purchases; `lib/db/postgres.ts:1358,1469` overwrites multi-image rows. | Add Vitest in Stage A; run `npm run lint` + `npm run build` + `npm run test` at every stage gate; update image sync for multi-image support in Stage C; fix recurring-purchase insert bug cleanly without altering unrelated V1 logic. |
| **M7** | **Existing V1 Infra & Currency Precision Hygiene** | `lib/auth/crypto.ts:17` uses a volatile fallback if `SESSION_SECRET` is unset; `lib/db/postgres.ts:74` uses `ssl: { rejectUnauthorized: false }`; JS float multiplication causes rounding drift. | Ensure `SESSION_SECRET` is set in production env config; enforce deterministic string-to-paise parsing + `BigInt` 500 bps integer math in `lib/services/pricing.ts`. |

### 12.2 Inherent Limitations Remaining Because the Existing Architecture Is Intentionally Preserved

Because the existing full-snapshot persistence architecture (`lib/db/store.ts` + `lib/db/postgres.ts`) and single-process write queue (`globalThis.__zetaPgWriteQueue`) are strictly preserved, the following limitations **cannot be completely eliminated** without an architectural change and must be accepted and operationally managed:

| ID | Inherent Limitation | Realistic Behavior & Practical Boundary |
|---|---|---|
| **L1** | **QR Assignment & Concurrent In-Process Update Races** | Because `globalThis.__zetaDbState` and `globalThis.__zetaDbSnapshot` are shared mutable singletons across requests in one Node.js process, overlapping requests can interleave reads/writes unless serialized. Furthermore, PostgreSQL `UNIQUE` constraints (`UNIQUE (token_hash)`, `UNIQUE (store_id, product_id)`, `UNIQUE (code)`) catch *duplicate-insert* collisions at `COMMIT` time, **but ordinary `UNIQUE` constraints on QR identity do NOT automatically prevent two concurrent `UPDATE`s to the same QR row from assigning `store_id` to different Stores**. Practical mitigation within the existing architecture: serialize critical QR operations in-process, revalidate `AVAILABLE` state immediately prior to commit, enforce `CHECK`/`UNIQUE` constraints + `409` rollback recovery, and restrict QR onboarding/assignment to single-instance deployment. |
| **L2** | **Multi-Instance / Horizontal Scaling Safety** | `globalThis.__zetaPgWriteQueue`, `globalThis.__zetaLoginRateLimits`, and any process-local QR assignment lock are per-process only. Running multiple concurrent Next.js instances against the same PostgreSQL database reintroduces cross-instance stale-snapshot and last-write-wins overwrite risks (including QR assignment races). **Single-instance deployment is explicitly recommended for QR assignment and concurrent admin writes** unless a future architectural change is separately approved. |
| **L3** | **Full-Snapshot Read Latency & Memory Scaling** | In PostgreSQL mode, `ensureStoreLoaded()` executes `loadStateFromPostgres()` on every authenticated request (`lib/db/store.ts:90`). As QR inventory, Store Offerings, and history tables grow into tens of thousands of rows (plus base64 `admin_media_blobs`), per-request response time and heap footprint will grow proportionally. |
| **L4** | **Bounded Snapshot History Display vs. Full DB Retention** | PostgreSQL retains **100% of historical rows permanently** (never deleted when outside snapshot bounds), **but** `loadStateFromPostgres()` can only load a bounded recent window into memory (e.g., matching V1 `admin_audit_logs LIMIT 1000`). Consequently, **complete/unbounded historical browsing in the Admin UI cannot be supported within the preserved bounded snapshot architecture** without separate future approval; older records remain preserved in DB but inaccessible via snapshot-backed screens. |
| **L5** | **Prisma Schema Drift (Non-Blocking)** | `prisma/schema.prisma` remains out of sync with runtime SQL in `lib/db/postgres.ts` unless selectively updated; because Prisma Client is unused at runtime, this causes zero runtime impact, provided Prisma CLI migrations are never run blindly against the shared DB. |
| **L6** | **Customer-Store Membership Data Availability `[DEFERRED]`** | No customer-store membership table exists in the inspected Admin Panel codebase. Visibility is **deferred** until the required membership data exists within the Admin Panel's existing database scope (no disconnected table or external API dependency introduced). |

### 12.3 Business Decisions Requiring Confirmation (Mapped to Target Stage — None Block Stage A)

| ID | Business Decision | Target Stage Gated | Why Confirmation Matters |
|---|---|---|---|
| **D1** | **Single vs. Multiple Active QRs per Store:** Can a Store hold only **one** `ASSIGNED`/`ACTIVE` QR code at a time (replaced via revoke+replace), or may a Store hold **multiple** active QRs simultaneously? | **Before Stage B** | Determines whether `public.admin_qr_codes` enforces a partial unique index on `(store_id) WHERE status IN ('ASSIGNED', 'ACTIVE')` and how Store Detail displays active QR(s). *(Confirmed rule: 1 QR can never belong to multiple Stores.)* |
| **D2** | **Legacy Store Assignment Backfill:** Should existing `admin_stores.product_ids` and `service_ids` arrays be automatically backfilled into `admin_store_product_offerings` / `admin_store_service_offerings` using current `products.price` / `services.service_charge`, or mapped fresh per store? | **Before Stage C** | Determines whether Stage C includes an idempotent backfill step on startup/first load. |
| **D3** | **Service Pricing Markup Rule & Product Price Tie-Breaker:** Does the 5% non-connected store markup apply **only to Store Product Offerings**, or also to **Store Service Offerings**? And when two eligible stores yield the exact same lowest customer-facing product price, confirm the tie-breaker (recommended: connected store first, then lowest store base price). | **Before Stage C / Stage E** | Isolates service pricing calculations cleanly in `lib/services/pricing.ts` without assuming product rules apply to services. |
| **D4** | **Cheaper Alternative Source Pricing Rule:** When internal re-sourcing finds an eligible alternative Store Offering that is **cheaper** than `acceptedCustomerUnitPrice` / `acceptedLineTotal`, should the customer's accepted price decrease to the cheaper price, or remain unchanged at the original accepted price? | **Before Stage E** | Determines how item-level Purchase and Booking source switches update `accepted_customer_unit_price` / `accepted_line_total` on immediate switches. |
| **D5** | **Historical Record Snapshot Display Window (Recommendation Requiring Approval):** Confirm the recommended initial snapshot display limits for Admin UI browsing (e.g., most recent **1,000** rows for `admin_offering_audit_history` and **1,000** rows for `admin_order_sourcing_history`, retaining 100% permanently in PostgreSQL), and note that if unlimited historical browsing across all older records is required later, that capability requires separate future approval. | **Before Stage C / Stage E** | Ensures bounded snapshot sizes are explicitly approved as a working display policy rather than assumed as an unlimited history guarantee. |

### 12.4 Inter-Stage Implementation Dependencies

- **Stage A → Stage B/C/D/E:** Shared types, Zod schemas, `persistStore()` rollback safety fix, deterministic integer-paise `lib/services/pricing.ts`, QR audit redaction, and Vitest harness.
- **Stage B → Stage C/D:** Extended `public.admin_stores` (`DRAFT` default + V1 `is_active` backfill) + `public.admin_qr_codes` (with serialized in-process assignment + single-instance operational scope) + Onboarding Steps 1–2.
- **Stage C → Stage D/E:** Master Product/Service extensions + Store Product & Service Offerings + derived MRP compliance + bounded-display Offering History + Onboarding Steps 3–4.
- **Stage D → Stage E:** Store Terms versions/acceptances + Onboarding Step 5 final 6-check activation (`DRAFT → ACTIVE`) + 3-state operational status controls (`ACTIVE`, `TEMPORARILY_DISABLED`, `INACTIVE`) + QR activation/revocation/replacement.
- **Stage A–D → Stage E:** Item-level Purchase sourcing + Booking-level sourcing require active Stores, Store Offerings, and centralized pricing comparison.
- **Stage A–E → Stage F:** Final E2E, RBAC, concurrency/rollback, performance, and V1 regression QA.

---

## 13. Dependency-Aware Implementation Roadmap

All six stages below operate **strictly within the existing Next.js 15 + `pg.Pool` + `lib/db/store.ts` + `lib/db/postgres.ts` + `requireAdmin(req)` + `Primitives.tsx` architecture**. Additive database structures are introduced **only in the stage where they are needed**.

---

### Stage A — Admin Backend Foundation

- **Objective:** Establish reusable, well-tested Phase 2 backend foundations inside the existing application architecture with zero disruption to V1 modules and no premature creation of Stage B–E tables.
- **Database & Persistence Work (Additive & Non-Breaking):**
  - Document and verify the additive `ensureAdminTables(pool)` extension pattern in `lib/db/postgres.ts` (`CREATE TABLE IF NOT EXISTS`, `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`).
  - Apply non-breaking rollback-recovery hardening in `persistStore()` (`lib/db/store.ts`) so a PostgreSQL transaction rollback restores `globalThis.__zetaDbSnapshot` cleanly and exposes structured conflict/validation error mapping (`23505` → `409`, `23514` → `422`) for Route Handlers.
  - No Stage B–E tables created prematurely.
- **Backend & Shared Logic Work:**
  - Implement centralized server-side **`lib/services/pricing.ts`** for confirmed product pricing rules: deterministic decimal-string-to-paise parser (`parseRupeesToPaise`), integer basis-point arithmetic (`BigInt` `500` bps round-half-up `(basePaise * 10500n + 5000n) / 10000n`), boundary-only rupee formatting, derived MRP compliance validation, MRP capping, and cheapest-eligible selection.
  - Add reusable Phase 2 domain types in `types/index.ts` and shared Zod validation primitives in `lib/validations/schemas.ts` (currency format validators, availability enum, store status enum, QR token input validator).
  - Add `rawToken` and `qrToken` to `SENSITIVE_KEYS` in `lib/services/audit.ts` so existing `recordAuditLog()` automatically redacts QR secrets.
  - Introduce **Vitest** (`npm run test`) with comprehensive unit tests covering deterministic integer-paise math, half-up rounding edge cases, large values, derived MRP blocking, audit redaction, and shared Zod validators.
- **Compatibility With Existing App:** Zero changes to V1 API contracts, auth flow (`requireAdmin`), UI views, or customer tables.
- **Completion Criteria:** `pricing.ts` passes 100% unit tests including all required rounding/MRP cases; `persistStore()` rollback recovery verified by unit tests; `npm run test`, `npm run lint`, and `npm run build` pass with 0 errors; all V1 flows remain 100% intact.

---

### Stage B — Store and QR Management

- **Prerequisites:** Stage A complete; **Decision D1** (single vs. multiple active QRs per Store) confirmed.
- **Database Work (Additive in `lib/db/postgres.ts` & `lib/db/store.ts`):**
  - Extend `public.admin_stores` additively (`branch_identifier`, `owner_contact_name`, `store_type`, `registration_type`, `registration_number`, `status DEFAULT 'DRAFT'`, `status_reason`, `status_updated_at`, `status_updated_by`, `activated_at`, `activated_by`, `onboarded_by_admin_id`), keeping `is_active` synchronized (`status === 'ACTIVE'`). Backfill existing V1 Stores from `is_active` (`TRUE → ACTIVE`, `FALSE → INACTIVE`, never `'DRAFT'`).
  - Add `public.admin_qr_codes` (storing `token_hash` only — no plaintext tokens — plus `label_code`, `batch_label`, `status`, `store_id`, lifecycle timestamps, replacement links) and wire into `ZetaDatabaseState`, `loadStateFromPostgres()`, and `syncStateToPostgres()`.
- **Backend Work (`requireAdmin(req)` + `persistStore()` + `recordAuditLog()`):**
  - Add CSPRNG QR token generation and hashing helper (`lib/services/qr.ts`) plus in-process critical-section serialization for QR assignment operations (coupled with live `ensureStoreLoaded()` revalidation and documented single-instance operational requirement).
  - Extend `GET/POST /api/v1/admin/stores` (new onboarding Stores created as `DRAFT` with `isActive: false`), `PATCH /api/v1/admin/stores/[id]`, and add `GET /api/v1/admin/stores/[id]`.
  - Add `GET /api/v1/admin/qr-codes` (omits raw tokens), `POST /api/v1/admin/qr-codes/register` (returns raw tokens once for printing), `POST /api/v1/admin/qr-codes/validate`, and `POST /api/v1/admin/qr-codes/[id]/assign`.
- **Frontend Work (Existing Design System):**
  - Update `AdminShell.tsx` (`Store Ecosystem` nav group + nested route breadcrumbs) and `Primitives.tsx` `STATUS_STYLES`.
  - Enhance `features/stores/StoresView.tsx` and add `features/stores/StoreDetailView.tsx` (`app/(admin)/stores/[id]/page.tsx`).
  - Add `features/qr-codes/QrCodesView.tsx` (`app/(admin)/qr-codes/page.tsx`) with batch registration and CSV-sanitized print export.
  - Add `OnboardingStepper.tsx`, `QrScannerModal.tsx` (camera + manual fallback), and `features/stores/StoreOnboardingView.tsx` (`app/(admin)/stores/onboarding/page.tsx`) wired through **Steps 1 & 2**.
- **Compatibility:** Existing `/stores` URL, V1 store fields, and `/api/v1/public/storefront` remain fully operational.

---

### Stage C — Master Catalogue and Store Mapping

- **Prerequisites:** Stage A and Stage B complete; **Decision D2** (backfill policy), **Decision D3** (service pricing/tie-breaker), and **Decision D5** (history display window) confirmed.
- **Database Work (Additive in `lib/db/postgres.ts` & `lib/db/store.ts`):**
  - Add `public.admin_product_catalog_ext`, `public.admin_service_catalog_ext`, `public.admin_store_product_offerings` (simplified `availability_status`, `UNIQUE (store_id, product_id)`), `public.admin_store_service_offerings` (`UNIQUE (store_id, service_id)`), and append-only `public.admin_offering_audit_history` (retaining 100% in DB with bounded snapshot load window per D5).
  - Wire existing `public.services.inclusions` and `public.services.requirements` columns into `lib/db/postgres.ts`, and update `product_images` / `service_images` sync to preserve multiple ordered images (`display_order = 0, 1, 2...`).
  - Keep `admin_stores.product_ids` / `service_ids` mirrored and `products.price` / `services.service_charge` preserved for V1 compatibility (with optional non-destructive backfill per D2).
- **Backend Work:**
  - Extend `GET/POST /api/v1/admin/products`, `PATCH /api/v1/admin/products/[id]` (returning `affectedInvalidOfferingCount`), and add `POST /api/v1/admin/products/check-duplicates`.
  - Extend `GET/POST /api/v1/admin/services`, `PATCH /api/v1/admin/services/[id]`, and add `POST /api/v1/admin/services/check-duplicates` (scope/inclusions/exclusions-aware).
  - Add Store Product Offering and Store Service Offering routes (`/stores/[id]/product-offerings`, `/stores/[id]/service-offerings`, `/offerings/products`, `/offerings/services`) enforcing server-side MRP blocking (`422`), duplicate prevention (`409`), and append-only history writes.
  - Add read-only `GET /api/v1/admin/offerings/[type]/[offeringId]/history`.
- **Frontend Work:**
  - Enhance `ProductsView.tsx` and `ServicesView.tsx` with extended Master attributes, `MultiImagePickerField`, and mandatory pre-create `DuplicateWarningPanel`.
  - Build `CatalogueSearchPicker.tsx`, `StoreOfferingEditor.tsx`, `MrpValidationIndicator.tsx`, and `OfferingHistoryTimeline.tsx` (with bounded snapshot window notice).
  - Build `StoreProductOfferingsView.tsx` (`/store-product-offerings`), `StoreServiceOfferingsView.tsx` (`/store-service-offerings`), embed Offerings tabs in `StoreDetailView.tsx`, and wire **Steps 3 & 4** into `StoreOnboardingView.tsx`.
- **Compatibility:** Existing V1 `/products`, `/services`, `/inventory`, and `/api/v1/public/storefront` continue working without breaking changes.

---

### Stage D — Terms and Operational Controls

- **Prerequisites:** Stage B and Stage C complete.
- **Database Work (Additive in `lib/db/postgres.ts` & `lib/db/store.ts`):**
  - Add `public.admin_store_terms_versions` (with partial unique index for at most one active version) and append-only `public.admin_store_terms_acceptances`.
- **Backend Work:**
  - Add `GET/POST /api/v1/admin/store-terms`, `GET /api/v1/admin/store-terms/active`, `POST /api/v1/admin/store-terms/[id]/activate`, and `GET/POST /api/v1/admin/stores/[id]/terms-acceptances`.
  - Add `PATCH /api/v1/admin/stores/[id]/status` (`ACTIVE`, `TEMPORARILY_DISABLED`, `INACTIVE` with prerequisite checks and `is_active` synchronization) and `POST /api/v1/admin/stores/onboarding/activate` (Step 5 completion: validates all 6 activation prerequisites, records immutable Terms acceptance, transitions Store `DRAFT → ACTIVE` and QR `ASSIGNED → ACTIVE` in one `persistStore()` commit).
  - Add `POST /api/v1/admin/qr-codes/[id]/activate`, `/revoke`, and `/replace` (using serialized QR lock + live revalidation).
- **Frontend Work:**
  - Build `features/store-terms/StoreTermsView.tsx` (`app/(admin)/store-terms/page.tsx`) for versioned Terms management.
  - Build `TermsAcceptanceBlock.tsx` and wire **Step 5** into `StoreOnboardingView.tsx`.
  - Add Store Status Controls (with reason dialog & 6-point activation checklist), Terms Acceptance History, and QR Revoke/Replace modals into `StoreDetailView.tsx` and `QrCodesView.tsx`.
- **Compatibility:** Soft deactivation only; historical Store, QR, Offering, and Terms Acceptance records are never deleted or overwritten.

---

### Stage E — Internal Order and Sourcing Operations

- **Prerequisites:** Stages A–D complete; **Decision D3** (service pricing if applicable), **Decision D4** (cheaper alternative price policy), and **Decision D5** (history display window) confirmed. *(Customer-Store Membership visibility remains **deferred** until required membership data exists within this Admin Panel's PostgreSQL database scope.)*
- **Database Work (Additive in `lib/db/postgres.ts` & `lib/db/store.ts`):**
  - Add **item-level** `public.admin_purchase_item_sources` (`UNIQUE (purchase_id, purchase_item_ref)`), **booking-level** `public.admin_booking_sources` (`UNIQUE (booking_id)`), append-only `public.admin_order_sourcing_history` (retaining 100% in DB with bounded snapshot load window per D5), and `public.admin_order_price_approvals` (`uq_admin_one_pending_approval_per_target`).
- **Backend Work:**
  - Enrich `GET /api/v1/admin/purchases/[id]` with per-item `itemSourcing[]` and `GET /api/v1/admin/bookings/[id]` with booking-level `sourcing` (falling back cleanly to V1 `admin_entity_meta` for legacy bookings).
  - Add `GET /api/v1/admin/sourcing/queue`, `GET/POST` item-level Purchase endpoints (`/sourcing/purchases/[purchaseId]/items/[itemRef]/alternatives`, `/switch`, `/history`), `GET/POST` Booking endpoints (`/sourcing/bookings/[bookingId]/alternatives`, `/switch`, `/history`), and `PATCH /api/v1/admin/sourcing/price-approvals/[approvalId]`.
  - Enrich `GET /api/v1/admin/dashboard` with sourcing exception & pending price-approval alert counts.
- **Frontend Work:**
  - Build `OrderSourcePanel.tsx` and `OrderSourceComparisonModal.tsx` supporting **per-item sourcing rows in `PurchasesView.tsx`** (preserving unaffected items & parent Purchase) and **booking-level sourcing in `BookingsView.tsx`**, displaying explicit unit price, quantity, line total, order total, delta, bounded-history notice, and approval recording.
  - Build `features/sourcing/SourcingOperationsView.tsx` (`app/(admin)/sourcing/page.tsx`).
- **Compatibility:** Preserves V1 `public.purchases`/`public.bookings`, offline payment tracking, independent fulfilment transitions, stock restoration guards, and booking reschedule history untouched.

---

### Stage F — Integration and Quality Assurance

- **Prerequisites:** Stages A–E complete.
- **Work Scope:**
  - Full automated Vitest unit + API integration suite covering integer-paise currency math, derived MRP compliance, QR security (no plaintext storage/exposure, serialized assignment conflict handling), `DRAFT → ACTIVE` activation gate, Terms immutability, offering history, Purchase item-level vs Booking order-level sourcing & approval workflows, and bounded history display verification.
  - Complete RBAC & CSRF authorization matrix verification across all V1 and Phase 2 routes.
  - Concurrency & constraint-rollback testing (verifying `409` conflict handling, clean snapshot recovery, and documenting single-instance deployment boundaries).
  - Performance profiling of `loadStateFromPostgres()` and `syncStateToPostgres()` under realistic Phase 2 row volumes, verifying index usage and documenting observed latency ceilings.
  - Full V1 regression verification across all 22 existing pages and `/api/v1/public/storefront`, plus `npm run build` and `npm run lint` with 0 errors and final security/documentation audit.

---

## 14. Final Assessment and Readiness Recommendation

### 1. Preserved Admin Panel Architecture Summary
The ZetaAssist Admin Panel is a clean, cohesive single-application **Next.js 15.4.9 (App Router) + React 19 + TypeScript + Tailwind CSS v4** system backed by PostgreSQL via `pg.Pool` (`lib/db/postgres.ts` + `lib/db/store.ts` + `lib/db/seed-data.ts`), custom HMAC-SHA256 session/cookie/Bearer/CSRF authentication (`requireAdmin(req)`), fixed two-role RBAC (`SUPER_ADMIN`, `OPERATIONS_MANAGER`), Zod validation, append-only audit logging (`recordAuditLog()`), and a disciplined operational UI (`Primitives.tsx`, `AdminShell.tsx`). **All of these architectural foundations will be strictly preserved throughout Phase 2.**

### 2. Existing Capabilities Reused Directly
- Next.js 15 App Router pages/layouts, Route Handler conventions, `AdminShell.tsx`, `AuthProvider.tsx`, `apiFetch()` (`lib/api-client.ts`).
- `requireAdmin(req)` authentication, session cookies/Bearer tokens, CSRF checks, and existing `SUPER_ADMIN` / `OPERATIONS_MANAGER` boundaries.
- Existing `pg.Pool`, `ensureAdminTables()`, `ensureStoreLoaded()`, `persistStore()`, `recordAuditLog()`, and `escapeCsvCell()`.
- Existing `public.products`, `public.product_images`, `public.services`, `public.service_images`, `public.customers`, `public.purchases`, `public.bookings`, `public.file_assets`, and `public.admin_stores` (extended additively).
- Existing UI primitives (`components/ui/Primitives.tsx`, `ToastProvider.tsx`) and visual design system.

### 3. Summary of Additive Phase 2 Changes
1. **Stage A:** Centralized server-side product pricing & derived MRP validation service (`lib/services/pricing.ts`) using deterministic decimal-string-to-paise parsing + `BigInt` 500 bps half-up integer math, shared Phase 2 types & Zod schemas, non-breaking `persistStore()` rollback-recovery hardening, QR secret redaction in `audit.ts`, and Vitest unit testing setup.
2. **Stage B–E:** Incremental additive `public.admin_*` tables/columns initialized via `ensureAdminTables()`, `DRAFT`-default Store onboarding lifecycle with V1 `is_active` backfill, hash-only QR inventory with practical single-instance serialization safeguards, Master Catalogue extensions with duplicate detection, simplified Store Offerings with derived MRP compliance and append-only history, versioned Terms & immutable acceptances, and **item-level** Purchase + **booking-level** Booking Internal Order Sourcing with explicit 8-field price/quantity snapshots and customer price-approval recording *(Customer-Store Membership visibility deferred until membership data exists in the existing DB scope)*.
3. **Stage F:** End-to-end QA, RBAC/CSRF verification, concurrency/rollback testing, performance profiling, and V1 regression sign-off.

### 4. Remaining Technical Limitations & Stage-Gated Decisions
- **Inherent Preserved-Architecture Limitations (Documented Transparently):**
  - QR assignment & concurrent `UPDATE` races (`L1`, `L2`) require process-local serialization + live revalidation + `UNIQUE`/`CHECK` rollback handling + **single-instance deployment for QR assignment**, as cross-instance atomicity cannot be guaranteed under the preserved snapshot architecture.
  - Full-snapshot read latency/memory scaling as tables grow (`L3`).
  - Bounded snapshot history UI display (`L4`): PostgreSQL retains 100% of records permanently, while snapshot-backed screens display a bounded recent window (unlimited historical browsing requires separate future approval).
- **Stage-Gated Business Decisions (None Block Stage A):**
  - **Before Stage B:** Single vs. multiple active QRs per Store (**D1**).
  - **Before Stage C:** Legacy `admin_stores.product_ids`/`service_ids` backfill policy (**D2**), service 5% markup + product price tie-breaker (**D3**), and recommended initial snapshot history display window (**D5**).
  - **Before Stage E:** Cheaper alternative source pricing rule (**D4**).

### 5. Estimated Complexity per Stage

| Stage | Scope | Estimated Complexity | Key Driver |
|---|---|---|---|
| **Stage A** | Admin Backend Foundation | **Low–Medium** | Deterministic integer-paise product pricing & derived MRP engine, Zod schemas, `persistStore()` rollback recovery, Vitest setup. |
| **Stage B** | Store and QR Management | **Medium** | `DRAFT` Store lifecycle + V1 backfill, hash-only QR registration/validation/serialized assignment, camera + manual QR scanner, Store Detail & Onboarding Steps 1–2. |
| **Stage C** | Master Catalogue and Store Mapping | **High** | Master Product/Service extensions, scope-aware duplicate detection, multi-image sync fix, Store Offerings + derived MRP compliance + bounded-display offering history + Onboarding Steps 3–4. |
| **Stage D** | Terms and Operational Controls | **Medium** | Immutable versioned Terms, manual acceptance audit trail, Step 5 6-point activation validation (`DRAFT → ACTIVE`), 3-state operational Store controls, QR revocation/replacement. |
| **Stage E** | Internal Order and Sourcing Operations | **High** | Item-level Purchase sourcing + booking-level Booking sourcing, explicit 8-field unit/line/order snapshots, alternative source comparison, customer price approval recording inside `PurchasesView` & `BookingsView`. |
| **Stage F** | Integration and Quality Assurance | **Medium** | Automated unit/integration/RBAC/CSRF tests, currency precision matrix, rollback/concurrency validation, snapshot performance profiling, full V1 regression pass. |

### 6. Updated Readiness Assessment for Stage A

**Classification: `READY`**

**Reasoning:**  
With the existing Next.js 15, `pg.Pool`, `lib/db/store.ts` / `lib/db/postgres.ts`, and `requireAdmin(req)` architecture preserved, external project dependencies eliminated, and Stage A scoped strictly to shared Admin backend foundations (without premature Stage B–E tables, architectural replacement, Prisma migrations, or unconfirmed Stage B/C/E business rules), there are **zero genuine blockers** to starting Stage A:
- All product pricing and MRP validation rules required for deterministic integer-paise implementation in `lib/services/pricing.ts` are confirmed.
- All persistence, authentication, audit, and validation conventions are verified in the codebase.
- All remaining open business decisions (**D1–D5**) cleanly gate Stages B, C, or E and do not block Stage A.

**Stage A can begin immediately upon your explicit approval.**
