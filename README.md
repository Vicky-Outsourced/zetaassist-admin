# ZetaAssist Admin Panel

Proprietary internal administrative web application for **ZetaAssist**, owned by **Zetapod Labs**.

This repository contains **ZetaAssist Admin Panel V1** — a full-stack Next.js App Router application enabling ZetaAssist staff to manage day-to-day platform operations against the shared ZetaAssist PostgreSQL database.

---

## Documentation Index

- **[AGENTS.md](./AGENTS.md)** — Engineering rules, database guardrails, business invariants, and verification workflow for AI coding agents and contributors.
- **[docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)** — System architecture, request lifecycle, UI structure, and V2 scaling roadmap.
- **[docs/DATABASE.md](./docs/DATABASE.md)** — Shared PostgreSQL integration contract, existing `public.*` customer table mappings, enum translations, and additive `admin_*` tables.
- **[docs/API.md](./docs/API.md)** — Complete REST API reference for `/api/v1/admin/*` and `/api/v1/public/storefront`.
- **[docs/SECURITY_AND_OPERATIONS.md](./docs/SECURITY_AND_OPERATIONS.md)** — Authentication, RBAC, audit logging, credential management, and deployment runbook.
- **[requirements.md](./requirements.md)** — Approved Product Requirements Document (PRD) for V1.

---

## 1. Application Overview

The ZetaAssist Admin Panel is a standalone Next.js full-stack application (frontend pages + backend Route Handlers) covering all **22 V1 operational modules**:

| Group | Modules | Routes |
| --- | --- | --- |
| **Overview** | Dashboard | `/` |
| **Users** | Customer Management, Admin User Management *(Super Admin only)* | `/customers`, `/admin-users` |
| **Operations** | Bookings, Purchases, Recurring Orders, Custom Requests, Delivery & Fulfilment | `/bookings`, `/purchases`, `/recurring-orders`, `/custom-requests`, `/delivery` |
| **Catalogue & Inventory** | Stores, Product Categories, Products, Service Categories, Services, Inventory | `/stores`, `/product-categories`, `/products`, `/service-categories`, `/services`, `/inventory` |
| **Content & Engagement** | Homepage & Banners, Offers & Promotions, Notifications, FAQs & Contact Info, Media | `/banners`, `/offers`, `/notifications`, `/faqs`, `/media` |
| **Administration** | Operational Reports (7 reports + CSV export), Audit Logs, Basic System Settings | `/reports`, `/audit-logs`, `/settings` |

---

## 2. Technology Stack

- **Framework:** Next.js 15 (App Router, `output: 'standalone'`)
- **Language:** TypeScript (strict mode)
- **Styling:** Tailwind CSS v4 (`@tailwindcss/postcss`)
- **UI & Motion:** `lucide-react` icons, `motion` (`motion/react`)
- **Validation:** `zod`
- **Database:** Shared PostgreSQL database via `pg` connection pool + aligned `prisma/schema.prisma`
- **Authentication:** Dedicated server-side admin email/password auth (`scrypt` / `bcryptjs`), rate limiting, HMAC-SHA256 hashed sessions, and 2-role RBAC (`SUPER_ADMIN`, `OPERATIONS_MANAGER`)

---

## 3. Project Structure

```text
.
├── app/
│   ├── (admin)/              # Server Component pages for all 22 modules + AdminGroupLayout
│   ├── login/                # Server Component login route
│   ├── api/v1/admin/         # Authenticated Admin REST API Route Handlers
│   ├── api/v1/public/        # Customer storefront compatibility endpoint
│   ├── layout.tsx            # Root layout + Google fonts (Plus Jakarta Sans, DM Sans, JetBrains Mono)
│   └── globals.css           # Tailwind CSS v4 entry
├── components/
│   ├── layout/               # AdminShell sidebar/header + AdminProviders client boundary
│   ├── providers/            # AuthProvider
│   └── ui/                   # Reusable tables, modals, slide-overs, forms, media picker, toasts
├── features/                 # Feature-scoped client views for all 22 modules + auth
├── lib/
│   ├── auth/                 # Password hashing/verification (crypto.ts) & session/RBAC (session.ts)
│   ├── db/                   # PostgreSQL adapter (postgres.ts), store coordinator (store.ts), local fallback seed
│   ├── services/             # Core business rules (operations.ts) & immutable audit logger (audit.ts)
│   ├── validations/          # Shared Zod request schemas (schemas.ts)
│   └── api-client.ts         # Browser fetch wrapper with in-memory Bearer token & CSRF header
├── prisma/
│   └── schema.prisma         # Coordinated Prisma schema aligned with live public.* + admin_* tables
├── types/
│   └── index.ts              # Shared TypeScript domain interfaces and enums
├── docs/                     # Deep technical documentation for ongoing development
├── AGENTS.md                 # AI coding agent & contributor rules
├── requirements.md           # Approved V1 PRD
└── .env.example              # Server-side environment variable template
```

---

## 4. Prerequisites

- **Node.js:** v20 or later
- **Package Manager:** `npm` or `bun`
- **Database:** Access to the shared ZetaAssist PostgreSQL instance (`DATABASE_URL`)

---

## 5. Local Development Setup

1. **Install dependencies:**
   ```bash
   npm install
   ```
2. **Configure environment variables:**
   Copy `.env.example` to `.env.local` (never commit `.env*` files):
   ```bash
   cp .env.example .env.local
   ```
   Populate `DATABASE_URL`, `ADMIN_SUPER_EMAIL`, `ADMIN_SUPER_PASSWORD_HASH`, and `SESSION_SECRET`.
3. **Start the development server (port 3001):**
   ```bash
   npm run dev
   ```
4. **Sign in:**
   Navigate to `http://localhost:3001/login` and sign in with your configured `ADMIN_SUPER_EMAIL` and password.

---

## 6. Environment Configuration

All secrets are **server-side only** (never prefixed with `NEXT_PUBLIC_`). See [`.env.example`](./.env.example):

| Variable | Required | Description |
| --- | --- | --- |
| `DATABASE_URL` | Yes (Production) | PostgreSQL connection string for the shared ZetaAssist database. When unset locally, falls back to an isolated `/tmp` development store. |
| `ADMIN_SUPER_EMAIL` | Yes (Production) | Email address of the initial Super Admin account. |
| `ADMIN_SUPER_PASSWORD_HASH` | Yes (Production) | Password hash for the initial Super Admin. Supports `bcrypt` (`$2a$`/`$2b$`/`$2y$`), native `scrypt` (`salt:derivedKeyHex`), or `SHA-256`/`SHA-512` hex digests. |
| `SESSION_SECRET` | Recommended | High-entropy secret (16+ chars) used to HMAC-SHA256 hash administrative session tokens. Falls back to an ephemeral in-memory key if unset. |
| `APP_URL` | Optional | Public URL of the deployed Admin Panel instance. |

> **Generating a native `scrypt` hash locally:**
> ```bash
> node -e 'const c=require("crypto"),s=c.randomBytes(16).toString("hex");console.log(`${s}:${c.scryptSync(process.argv[1],s,64).toString("hex")}`)' 'YourStrongPassword'
> ```

---

## 7. Shared Database & Schema Policy

This application shares PostgreSQL directly with the existing ZetaAssist customer backend:

- **Existing customer tables (`public.*`) are never altered, renamed, dropped, or reset.** All reads and writes map directly to the live customer schema (`customers`, `products`, `services`, `bookings`, `purchases`, `recurring_orders`, `custom_requests`, `promotional_banners`, `offers`, `notifications`, `faqs`, `support_configurations`, `file_assets`, etc.).
- **Admin-only operational data** (admin accounts, sessions, immutable audit logs, stores, inventory adjustments, notification campaigns, entity metadata, and system settings) is persisted in additive `public.admin_*` tables created safely via `CREATE TABLE IF NOT EXISTS`.
- **Migration ownership** remains coordinated with `../backend/`. Do **not** run destructive Prisma migrations (`prisma migrate reset`, `prisma db push --force-reset`) from this repository.

See [docs/DATABASE.md](./docs/DATABASE.md) for the complete table and enum mapping.

---

## 8. Roles & Access Control

Two fixed administrative roles are enforced on the server for every API route:

- **Super Admin (`SUPER_ADMIN`):** Full access to all 22 modules, including Admin User Management (`/admin-users`) and critical security/system settings (`/settings`).
- **Operations Manager (`OPERATIONS_MANAGER`):** Full access to routine operations (Dashboard, Customers, Bookings, Purchases, Recurring Orders, Custom Requests, Delivery, Stores, Categories, Products, Services, Inventory, Banners, Offers, Notifications, FAQs, Media, Reports, Audit Logs, and operational settings). Cannot manage admin users, roles, or critical security settings.

Public admin registration, self-service password-change pages, and self-profile update modules are intentionally omitted per PRD Section 4.

---

## 9. Quality Checks & Build

Run before every commit or deployment:

```bash
# TypeScript + Next.js production build check
npm run build

# ESLint check (includes React 19 + Next.js rules)
npm run lint
```

---

## 10. Staging & Production Deployment

The application builds as a self-contained Next.js standalone server (`next.config.ts` sets `output: 'standalone'`):

1. Set server-only environment secrets (`DATABASE_URL`, `ADMIN_SUPER_EMAIL`, `ADMIN_SUPER_PASSWORD_HASH`, `SESSION_SECRET`, `APP_URL`) in your hosting secret manager.
2. Build the production bundle:
   ```bash
   npm run build
   ```
3. Start the production server on port 3001:
   ```bash
   npm run start
   ```
4. Verify `GET /api/v1/admin/auth/status` returns `{"authenticated":false,"user":null,"bootstrapRequired":false,"envConfigured":true}`.

---

## 11. Troubleshooting

- **"Invalid email address or password." on login:** Confirm `ADMIN_SUPER_EMAIL` matches the exact email entered (case-insensitive) and `ADMIN_SUPER_PASSWORD_HASH` is configured in server environment secrets. Remember login is rate-limited (default: 5 failed attempts per 15 minutes).
- **Seeing sample data instead of live PostgreSQL data:** Ensure `DATABASE_URL` starts with `postgres://` or `postgresql://` in server environment variables and restart the server.
- **Database SSL errors with managed PostgreSQL (Supabase / Cloud SQL / Neon):** Non-localhost connections automatically enable TLS (`ssl: { rejectUnauthorized: false }`). Verify network/firewall allowlists allow the host to reach PostgreSQL port `5432`/`6543`.

---

## 12. Related Repositories

- **Customer Backend API:** `../backend/` — Owns primary Prisma migrations for `public.*` customer tables.
- **Customer Application:** `../customer/` — Customer-facing mobile/web application consuming the shared backend and database.

---

## Licensing

This repository is proprietary software owned by **Zetapod Labs**. See [LICENSE](./LICENSE) for full terms.
