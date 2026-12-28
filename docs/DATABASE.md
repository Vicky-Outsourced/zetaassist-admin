# Database Integration Guide — Shared PostgreSQL Schema

The ZetaAssist Admin Panel shares the **PostgreSQL** database with the Customer API (`../backend/`).

---

## 1. Ownership & Golden Rules

1. **The Customer API (`../backend/`) is the sole owner of the database migration history** (`backend/prisma/migrations/`).
2. **Never run Prisma migrations or `db push` from the Admin Panel repository** (`prisma migrate dev`, `prisma migrate deploy`, `prisma migrate reset`, `prisma db push`).
3. **Canonical schema synchronization:** `admin/prisma/schema.prisma` must mirror `backend/prisma/schema.prisma`, differing only in the `generator client` block:
   - Customer API: `provider = "prisma-client"`, `output = "../src/generated/prisma"`
   - Admin Panel: `provider = "prisma-client-js"`, `output = "../lib/generated/prisma"`
4. **Aligned Prisma versions:** Both applications pin Prisma CLI, `@prisma/client`, and `@prisma/adapter-pg` to **`7.10.1`**. Do not upgrade to Prisma 8 RC.
5. **All queries must be parameterized** via Prisma Client or `pg.Pool`.
6. **ID conventions:**
   - Customer-owned tables (`public.customers`, `stores`, `products`, `services`, `bookings`, `purchases`, etc.) use UUID primary keys.
   - Admin-owned actor/identity columns (`admin_users.id`, `actor_admin_id`, `recorded_by_admin_id`, etc.) use `TEXT` to support legacy IDs (e.g., `adm_super`) and system actors (e.g., `SYSTEM_MIGRATION`).
   - `admin_store_terms_acceptances.store_id` uses `UUID` with a `RESTRICT` foreign key referencing `stores(id)`.
   - Monetary paise columns in Admin-owned tables use `BIGINT`.

---

## 2. Database Initialization Sequence (Fresh Database)

All initialization runs from **`../backend/`**:

```bash
cd ../backend
pnpm prisma validate
pnpm prisma migrate deploy
pnpm prisma db seed
```

Then regenerate clients whenever the canonical schema changes:

```bash
# In ../backend
pnpm prisma generate

# In ../admin
npx prisma validate
npx prisma generate
```

---

## 3. Canonical Migration History (`backend/prisma/migrations/`)

| Migration | Purpose |
| --- | --- |
| `20261209000000_init` | Core customer tables, enums, indexes, and foreign keys. |
| `20261218000000_store_ecosystem` | Store Ecosystem enums, tables, indexes, partial unique indexes, and CHECK constraints. (Repaired to remove unintended `DROP TABLE` / `DROP CONSTRAINT` statements targeting `admin_*` tables.) |
| `20261226000000_file_assets_bytea` | Adds BYTEA binary storage, SHA-256 checksum, and migration metadata to `file_assets`. |
| `20261228000000_canonical_admin_tables` | Idempotently creates the 14 active Admin-owned tables (`admin_users`, `admin_sessions`, `admin_audit_logs`, `admin_entity_meta`, `admin_stock_adjustments`, `admin_notification_campaigns`, `admin_settings`, `admin_product_catalog_ext`, `admin_service_catalog_ext`, `admin_offering_audit_history`, `admin_store_terms_versions`, `admin_store_terms_acceptances`, `admin_purchase_item_sources`, `admin_purchase_payment_reconciliation`). |

### Notes on Existing Databases & Checksums

- `prisma migrate deploy` tracks applied migrations by `migration_name` and skips already-applied entries.
- Because `20261218000000_store_ecosystem` was repaired on disk after being applied in existing environments (recorded checksum `af4f00f3cd3b10ae4ac42639001b907def1951da1d13a1de5645bf120915b66d`), **do not** manually alter `_prisma_migrations` or reset existing databases.
- `20261228000000_canonical_admin_tables` is written with `CREATE TABLE IF NOT EXISTS` and guarded `DO $$ ... $$` blocks so it is safe to run on both fresh databases and existing databases that already have `admin_*` tables.

---

## 4. Deprecated & Sidecar Design Decisions

- **`admin_entity_meta`:** Retained as the Admin operational sidecar for extended store/offering/order metadata so customer-owned tables remain uncluttered.
- **`stores.qr_identifier`:** Remains `NOT NULL UNIQUE`. Each store has a single immutable current QR identifier.
- **`admin_media_blobs`:** Deprecated and omitted from fresh canonical initialization (replaced by `file_assets.data BYTEA`). Never dropped from existing databases by this repair.
- **`admin_product_catalog_ext.mrp_paise`:** Deprecated and omitted from fresh canonical initialization (`products.mrp` is the canonical MRP field). Never dropped from existing databases by this repair.
