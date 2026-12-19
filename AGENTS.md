# AGENTS.md — ZetaAssist Admin Panel Engineering Guide

This file provides authoritative instructions for AI coding agents and engineers working on the **ZetaAssist Admin Panel**. Read this file completely before modifying code, schemas, API routes, or UI modules.

---

## 1. Repository Scope & Product Truth

- **Source of Truth:** [`requirements.md`](./requirements.md) is the approved V1 PRD. Do not invent features outside the PRD or break established business rules.
- **Single Integrated Next.js App:** Both frontend pages (`app/(admin)/*`, `app/login/*`) and backend Route Handlers (`app/api/v1/*`) live in this single Next.js 15 App Router project. Do not introduce a separate frontend or standalone backend service.
- **No AI/Chatbot Features:** Do not add chatbots, LLM integrations, or "Ask AI" widgets unless explicitly requested by the user.

---

## 2. Hard Database & Schema Guardrails

This application connects directly to the **shared ZetaAssist PostgreSQL database** owned by the customer backend (`../backend/`).

1. **NEVER alter, rename, drop, or reset existing `public.*` customer tables or enums.**
   - Forbidden commands: `prisma migrate reset`, `prisma db push --force-reset`, `DROP TABLE`, `ALTER TABLE` on any existing customer table (`customers`, `products`, `services`, `bookings`, `purchases`, `recurring_orders`, `custom_requests`, `promotional_banners`, `offers`, `notifications`, `faqs`, `support_configurations`, `file_assets`, etc.).
2. **Admin-only persistence must use additive `public.admin_*` tables** initialized idempotently via `CREATE TABLE IF NOT EXISTS` in `lib/db/postgres.ts` and mirrored in `prisma/schema.prisma`.
3. **Parameterized SQL only:** Every query in `lib/db/postgres.ts` (or any future repository) MUST use `$1, $2, ...` parameter placeholders. Never interpolate untrusted input into SQL strings.
4. **Valid UUIDs for `public.*` entities:** All existing customer tables use `uuid` primary keys. Keep `generateId()` returning `crypto.randomUUID()` whenever `isPostgresConfigured()` is true.
5. **Load before reading; await before returning:**
   - Every protected API route MUST call `const auth = await requireAdmin(req)` (which runs `await ensureStoreLoaded()`).
   - Every unprotected API route reading live data (`login`, `bootstrap`, `public/storefront`) MUST call `await ensureStoreLoaded()`.
   - Every mutating route MUST `await persistStore()` and `await recordAuditLog(...)` BEFORE returning `NextResponse.json(...)`. Never fire-and-forget database commits.
6. **Keep `prisma/schema.prisma` synchronized** whenever any `admin_*` table or customer table mapping changes.

---

## 3. Authentication, Sessions & Security Rules

1. **Fixed Two-Role RBAC:** Exactly two roles exist: `SUPER_ADMIN` and `OPERATIONS_MANAGER`. Do not build a dynamic permission builder.
2. **Backend Enforcement Is Mandatory:** Every route under `app/api/v1/admin/*` (except `login` and `bootstrap`) MUST enforce `await requireAdmin(req)`.
   - Admin User Management (`/api/v1/admin/users/**`) MUST pass `{ requireSuperAdmin: true }`.
   - Critical settings in `/api/v1/admin/settings` (`sessionExpiryHours`, `maxLoginAttempts`, `rateLimitWindowMinutes`, `maintenanceBannerEnabled`, `maintenanceBannerText`) MUST reject `OPERATIONS_MANAGER` with `403`.
3. **Forbidden Screens (PRD Section 4):** Do **not** create:
   - Public admin registration page
   - Separate "Change Password" page for self-service
   - Separate "My Profile" edit module
   - Password updates for existing admin accounts happen exclusively inside the Super Admin's **Edit User** workflow (`/admin-users`).
4. **Immediate Session Revocation:** Deactivating an admin account or updating an admin's password MUST call `await revokeAllSessionsForAdmin(target.id)`.
5. **Credential Safety:**
   - Never expose `DATABASE_URL`, `ADMIN_SUPER_PASSWORD_HASH`, `SESSION_SECRET`, or any secret via `NEXT_PUBLIC_*`, API responses, or logs.
   - Never store plaintext passwords in memory snapshots, `admin_users`, or disk files.
   - Never store session tokens in `localStorage` or `sessionStorage`. Client requests use the in-memory token in `lib/api-client.ts` plus `HttpOnly` session cookie + `X-Requested-With: ZetaAssist-Admin` CSRF check.
   - Never log sensitive keys (`password`, `newPassword`, `passwordHash`, `token`, `secret`) in `admin_audit_logs` (`lib/services/audit.ts` automatically redacts them).
6. **Audit Logs Are Immutable & Read-Only:** Never add `PUT`, `PATCH`, or `DELETE` endpoints for `/api/v1/admin/audit-logs`.
7. **CSV Export Hygiene:** Always sanitize cells starting with `=`, `+`, `-`, `@`, `\t`, or `\r` before exporting CSV files (`/api/v1/admin/reports`).

---

## 4. Critical Domain Business Rules (Do Not Break)

- **Customer vs Admin Separation:** Customers live in `public.customers`; Admin users live in `public.admin_users`. Never merge them.
- **Bookings:** Preserve `INSTANT` vs `MANUAL_REVIEW` service confirmation modes. Rescheduling MUST record `previousPreferredTime` and append to `statusHistory`.
- **Purchases (Offline Payments Only):**
  - Keep **Payment Status** (`PENDING`, `PARTIALLY_PAID`, `PAID`, `REFUND_PENDING`, `REFUNDED`) strictly independent from **Fulfilment Status** (`PENDING`, `PACKED`, `OUT_FOR_DELIVERY`, `DELIVERED`, `FAILED`, `CANCELLED`).
  - No online payment gateway integration in V1.
  - Cancelling a purchase may optionally restore tracked stock **at most once** (`stockRestored` guard prevents duplicate restoration).
- **Inventory:**
  - Stock quantity can **never** go negative.
  - When a tracked product reaches `0` stock, `isAvailable` becomes `false` automatically.
  - Restocking a manually deactivated product (`isActive === false`) MUST **not** auto-reactivate `isActive`.
- **Recurring Orders:** Prevent duplicate delivery generation for the same `scheduledDate`. Support pause, resume, and cancel approval/rejection workflows.
- **Delivery Rules:** Standard delivery window `06:00`–`20:00`; perishable cutoff `20:30` (configurable in operational settings).
- **Stores:** Stores map **product and service availability only** (`productIds`, `serviceIds`). Pricing and inventory are global; do **not** introduce customer-to-store mapping or per-store pricing in V1.
- **Customer Storefront Visibility (`/api/v1/public/storefront`):** Expose ONLY active categories/products/services, available products, published & date-valid banners, active & date-valid offers, published FAQs, and active stores.

---

## 5. Next.js 15 & Frontend Conventions

1. **Server Component Pages & Layouts (CRITICAL for Next.js 15):**
   - Keep **every** `app/**/page.tsx` and `app/**/layout.tsx` a **Server Component** (no `'use client'` directive).
   - Never pass `params` or `searchParams` props from a page/layout into a Client Component; otherwise Next.js 15 throws `sync-dynamic-apis` enumeration errors.
   - Put interactive code in `features/*` or `components/*` (`'use client'`), and wrap any view using `useSearchParams()` inside `<Suspense>` in its `page.tsx`.
2. **React 19 ESLint (`react-hooks/set-state-in-effect`):**
   - Never invoke a function that synchronously calls `setState` directly inside a `useEffect` body. Schedule initial async fetches via `window.setTimeout(..., 0)` with `clearTimeout` cleanup, or derive state from events/props.
3. **UI & Design System:**
   - Use Tailwind CSS v4 utility classes directly (no separate CSS files, no inline style objects).
   - Use `lucide-react` exclusively for icons (no hand-authored SVG icon components).
   - Use `motion/react` for transitions (`<= 200ms`, transform/opacity only).
   - Keep the neutral SaaS operations visual language: dark slate sidebar (`#0F172A`), crisp `#F8FAFC` canvas, white bordered cards, tabular numerals (`tabular-nums`) on numbers/dates, and unboxed `StatusText` indicators (no pill clutter or decorative pulsing dots).
   - Validate all API payloads with Zod schemas in `lib/validations/schemas.ts`.

---

## 6. How to Add or Modify a Module

1. Update shared TypeScript types in `types/index.ts`.
2. Add or update Zod request schemas in `lib/validations/schemas.ts`.
3. Update PostgreSQL read/write mappings in `lib/db/postgres.ts` (and `prisma/schema.prisma` if an `admin_*` table changes).
4. Add or update Route Handlers in `app/api/v1/admin/<module>/route.ts` with `await requireAdmin(req)`, Zod validation, `await persistStore()`, and `await recordAuditLog(...)`.
5. Implement the client UI in `features/<module>/<Module>View.tsx` using primitives from `components/ui/Primitives.tsx`.
6. Wire the Server Component route in `app/(admin)/<module>/page.tsx` and add navigation/breadcrumb metadata in `components/layout/AdminShell.tsx`.

---

## 7. Mandatory Verification Before Completing Work

Always run and verify before finishing any code change:

```bash
npm run build   # TypeScript + Next.js App Router production build
npm run lint    # ESLint (0 errors required)
```

Additionally verify:
- Every new/edited route under `app/api/v1/admin/*` calls `await requireAdmin(req)` (with `{ requireSuperAdmin: true }` where required).
- Every mutating route commits via `await persistStore()` and logs via `await recordAuditLog(...)`.
- No secrets, credentials, or temporary debug/inspection endpoints remain in the repository.
