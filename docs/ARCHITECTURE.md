# Architecture Guide — ZetaAssist Admin Panel

This document describes the internal architecture, request lifecycle, UI organization, and planned scaling evolution for the ZetaAssist Admin Panel.

---

## 1. High-Level System Architecture

The Admin Panel is a single full-stack **Next.js 15 App Router** application serving both the administrative web UI and all `/api/v1/admin/*` REST endpoints from one deployment unit:

```text
Browser (React 19 Client Views)
  │  fetch() via lib/api-client.ts
  │  (In-memory Bearer token + HttpOnly cookie + X-Requested-With header)
  ▼
Next.js Route Handlers (app/api/v1/admin/*)
  ├─ 1. Authentication & RBAC: await requireAdmin(req, { requireSuperAdmin })
  │     └─ Calls await ensureStoreLoaded() -> fresh load from PostgreSQL
  ├─ 2. Input Validation: Zod schemas (lib/validations/schemas.ts)
  ├─ 3. Domain Business Logic: lib/services/operations.ts & route handlers
  ├─ 4. Persistence: await persistStore()
  │     └─ Serialized transactional diff-sync -> PostgreSQL (lib/db/postgres.ts)
  └─ 5. Audit Trail: await recordAuditLog(...)
        └─ Redacts sensitive keys -> inserts into public.admin_audit_logs
  ▼
Shared PostgreSQL Database
  ├─ Existing Customer Backend Tables (public.*, read/write without schema alteration)
  └─ Additive Admin Tables (public.admin_*, idempotently created)
```

---

## 2. Server vs. Client Component Boundaries

To comply with Next.js 15 async dynamic APIs (`params`, `searchParams`) and minimize client bundle overhead:

- **All `app/**/page.tsx` and `app/**/layout.tsx` files are Server Components.**
- `app/(admin)/layout.tsx` delegates to `components/layout/AdminProviders.tsx` (`'use client'`), which mounts `ToastProvider`, `AuthProvider`, and `AdminShell`.
- `app/login/page.tsx` delegates to `features/auth/LoginView.tsx` (`'use client'`).
- Feature views using `useSearchParams()` (`BookingsView`, `PurchasesView`, `RecurringOrdersView`, `CustomRequestsView`, `InventoryView`) are wrapped in `<Suspense>` inside their respective Server Component `page.tsx` files.

---

## 3. UI Module & Component Layout

### Core Shell & Providers
- `components/layout/AdminShell.tsx` — Fixed dark-slate sidebar (`#0F172A`), mobile drawer, breadcrumb top bar, active user role display, and Sign Out button. Hides Super Admin-only navigation (`Admin Users`) from Operations Managers.
- `components/providers/AuthProvider.tsx` — Hydrates session state via `GET /api/v1/admin/auth/status`, holds authentication callbacks (`login`, `bootstrapSuperAdmin`, `logout`), and redirects unauthenticated traffic to `/login`.
- `components/ui/ToastProvider.tsx` — Animated notification toasts (`motion/react`).
- `components/ui/Primitives.tsx` — Reusable operational UI building blocks: `PageHeader`, `StatusText`, `PrimaryButton`, `SecondaryButton`, `DangerButton`, `SearchInput`, `FilterSelect`, `ErrorBanner`, `EmptyState`, `TableSkeleton`, `Pagination`, `Modal`, `SlideOver`, `ConfirmDialog`, `FormField`, and `MediaPickerField`.

### Feature Views (`features/*`)

| Route | Server Page | Client View |
| --- | --- | --- |
| `/login` | `app/login/page.tsx` | `features/auth/LoginView.tsx` |
| `/` | `app/(admin)/page.tsx` | `features/dashboard/DashboardView.tsx` |
| `/customers` | `app/(admin)/customers/page.tsx` | `features/customers/CustomersView.tsx` |
| `/admin-users` | `app/(admin)/admin-users/page.tsx` | `features/admin-users/AdminUsersView.tsx` |
| `/bookings` | `app/(admin)/bookings/page.tsx` | `features/bookings/BookingsView.tsx` |
| `/purchases` | `app/(admin)/purchases/page.tsx` | `features/purchases/PurchasesView.tsx` |
| `/recurring-orders` | `app/(admin)/recurring-orders/page.tsx` | `features/recurring/RecurringOrdersView.tsx` |
| `/custom-requests` | `app/(admin)/custom-requests/page.tsx` | `features/custom-requests/CustomRequestsView.tsx` |
| `/delivery` | `app/(admin)/delivery/page.tsx` | `features/delivery/DeliveryView.tsx` |
| `/stores` | `app/(admin)/stores/page.tsx` | `features/stores/StoresView.tsx` |
| `/product-categories` | `app/(admin)/product-categories/page.tsx` | `features/categories/CategoriesView.tsx` (`kind="product"`) |
| `/products` | `app/(admin)/products/page.tsx` | `features/products/ProductsView.tsx` |
| `/service-categories` | `app/(admin)/service-categories/page.tsx` | `features/categories/CategoriesView.tsx` (`kind="service"`) |
| `/services` | `app/(admin)/services/page.tsx` | `features/services/ServicesView.tsx` |
| `/inventory` | `app/(admin)/inventory/page.tsx` | `features/inventory/InventoryView.tsx` |
| `/banners` | `app/(admin)/banners/page.tsx` | `features/banners/BannersView.tsx` |
| `/offers` | `app/(admin)/offers/page.tsx` | `features/offers/OffersView.tsx` |
| `/notifications` | `app/(admin)/notifications/page.tsx` | `features/notifications/NotificationsView.tsx` |
| `/faqs` | `app/(admin)/faqs/page.tsx` | `features/faqs/FaqsView.tsx` |
| `/media` | `app/(admin)/media/page.tsx` | `features/media/MediaView.tsx` |
| `/reports` | `app/(admin)/reports/page.tsx` | `features/reports/ReportsView.tsx` |
| `/audit-logs` | `app/(admin)/audit-logs/page.tsx` | `features/audit-logs/AuditLogsView.tsx` |
| `/settings` | `app/(admin)/settings/page.tsx` | `features/settings/SettingsView.tsx` |

---

## 4. Data Layer Architecture (`lib/db/*`)

- `lib/db/postgres.ts` — Manages a singleton `pg.Pool`, creates additive `admin_*` tables once on boot, loads live rows across all customer and admin tables (`loadStateFromPostgres`), and writes changed/inserted/deleted rows inside a single SQL transaction (`syncStateToPostgres`).
- `lib/db/store.ts` — Coordinates live PostgreSQL mode (`DATABASE_URL` present) vs. isolated local development mode (`/tmp/zetaassist-admin-v1-store.json` when `DATABASE_URL` is absent), serializes writes via an in-process queue (`__zetaPgWriteQueue`), and synchronizes the environment-configured Super Admin (`syncEnvSuperAdmin`).
- `lib/db/seed-data.ts` — Isolated seed dataset used **only** when `DATABASE_URL` is unset. Never mixed with live PostgreSQL data.

---

## 5. V2 Scaling & Refactoring Roadmap

V1 intentionally optimizes for fast delivery, full schema compatibility, and zero destructive changes to the existing customer database. As transaction volume grows, prioritize these incremental V2 upgrades without changing API contracts:

1. **Direct Per-Module SQL/Prisma Repositories:** Replace full-snapshot loading in `ensureStoreLoaded()` with module-scoped SQL/Prisma queries (`WHERE`, `LIMIT`, `OFFSET`, `COUNT(*)`) pushed directly to PostgreSQL for `bookings`, `purchases`, `customers`, `audit_logs`, and `reports`.
2. **Object Storage for Media Uploads:** Move newly uploaded image bytes from `public.admin_media_blobs` to Supabase Storage / S3 / GCS while storing the canonical public path in `public.file_assets.storage_key`.
3. **Distributed Rate Limiting:** Replace the in-memory `globalThis.__zetaLoginRateLimits` map with PostgreSQL or Redis counters when scaling to multiple concurrent server instances.
4. **Coordinated Native Schema Promotion:** When `../backend/` schedules its next coordinated Prisma migration, promote high-frequency `admin_entity_meta` fields (such as product stock quantity, offline payment status, and service confirmation mode) into first-class columns if shared with customer APIs.
5. **Automated Test Suite:** Add Playwright E2E workflows and Vitest integration tests against a staging PostgreSQL database covering RBAC enforcement, stock restoration idempotency, and recurring order deduplication.
