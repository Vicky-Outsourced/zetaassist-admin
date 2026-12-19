import crypto from 'crypto';
import { Pool, type PoolClient } from 'pg';
import { stripWrappingQuotes } from '@/lib/auth/crypto';
import type { ZetaDatabaseState } from './seed-data';
import {
  backfillLegacyStoreStatus,
  syncStoreIsActive,
} from '@/lib/services/store-lifecycle';
import {
  paiseToRupeesNumber,
  parsePgBigIntToSafePaise,
  parseRupeesToPaise,
} from '@/lib/services/pricing';
import {
  OFFERING_HISTORY_SNAPSHOT_LIMIT,
  STAGE_C_BACKFILL_MARKER_KEY,
  SYSTEM_MIGRATION_ACTOR_ID,
  SYSTEM_MIGRATION_ACTOR_NAME,
} from '@/lib/services/offerings';
import type {
  AccountStatus,
  AdminRole,
  AdminSessionRecord,
  AdminUserRecord,
  AuditLogRecord,
  BannerRecord,
  BookingRecord,
  BookingStatus,
  CancellationRequestStatus,
  ContactInfoRecord,
  CustomerAddress,
  CustomerApprovalMethod,
  CustomerRecord,
  CustomRequestRecord,
  CustomRequestStatus,
  FaqEntryRecord,
  FulfilmentStatus,
  MediaAssetRecord,
  NotificationRecord,
  OfferRecord,
  OfferingAuditEventType,
  OfferingAuditHistoryRecord,
  OfferingAvailabilityStatus,
  OfferingType,
  OfflinePaymentMethod,
  OrderPriceApprovalRecord,
  OrderPriceApprovalStatus,
  OrderSourcingHistoryEventType,
  OrderSourcingHistoryRecord,
  OrderSourcingStatus,
  PaymentStatus,
  ProductCategoryRecord,
  ProductRecord,
  PublicationStatus,
  PurchaseItemSourceRecord,
  PurchasePaymentReconciliation,
  PurchaseReconciliationHistoryEntry,
  PurchaseReconciliationStatus,
  PurchaseRecord,
  RecurringOrderRecord,
  RecurringRequestType,
  RecurringSchedule,
  RecurringStatus,
  ServiceCategoryRecord,
  ServiceRecord,
  SourcingEntityType,
  SourcingPricingContextStatus,
  StockAdjustmentRecord,
  StockAdjustmentType,
  StoreAcceptanceMethod,
  StoreLifecycleStatus,
  StoreProductOfferingRecord,
  StoreRecord,
  StoreServiceOfferingRecord,
  StoreTermsAcceptanceRecord,
  StoreTermsVersionRecord,
  SystemSettingsRecord,
} from '@/types';

const STAGE_E_HISTORY_SNAPSHOT_LIMIT = 1000;

declare global {
  var __zetaPgPool: Pool | undefined;
  var __zetaAdminTablesReady: boolean | undefined;
  var __zetaAdminTablesPromise: Promise<void> | undefined;
  var __zetaStageCBackfillDone: boolean | undefined;
  var __zetaStageCBackfillPromise: Promise<void> | undefined;
}

const ADMIN_TABLES_LOCK_KEY = 948271601;

type SqlQueryRunner = <R extends Record<string, unknown> = Record<string, unknown>>(
  sql: string,
  params?: unknown[]
) => Promise<{ rows: R[] }>;

export function getDatabaseUrl(): string {
  const raw = process.env.DATABASE_URL;
  if (!raw) return '';
  return stripWrappingQuotes(raw);
}

export function isPostgresConfigured(): boolean {
  const url = getDatabaseUrl();
  return Boolean(url && (url.startsWith('postgres://') || url.startsWith('postgresql://')));
}

export function getPgPool(): Pool {
  if (!globalThis.__zetaPgPool) {
    const connectionString = getDatabaseUrl();
    let isLocal = false;
    try {
      const parsed = new URL(connectionString);
      isLocal = ['localhost', '127.0.0.1', '::1'].includes(parsed.hostname);
    } catch {
      isLocal = false;
    }
    globalThis.__zetaPgPool = new Pool({
      connectionString,
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000,
      ssl: isLocal ? undefined : { rejectUnauthorized: false },
    });
  }
  return globalThis.__zetaPgPool;
}

async function applyAdminTablesDdl(runQuery: SqlQueryRunner): Promise<void> {
  // Strictly additive admin-only tables. Existing customer tables in public.* are never altered.
  await runQuery(`
    CREATE TABLE IF NOT EXISTS public.admin_users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      last_login_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public.admin_sessions (
      id TEXT PRIMARY KEY,
      admin_user_id TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TIMESTAMPTZ NOT NULL,
      revoked_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public.admin_audit_logs (
      id TEXT PRIMARY KEY,
      actor_admin_id TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      action TEXT NOT NULL,
      module TEXT NOT NULL,
      record_id TEXT NOT NULL,
      previous_value JSONB,
      updated_value JSONB,
      remarks TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public.admin_stores (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      code TEXT NOT NULL UNIQUE,
      phone TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      latitude DOUBLE PRECISION NOT NULL DEFAULT 0,
      longitude DOUBLE PRECISION NOT NULL DEFAULT 0,
      description TEXT NOT NULL DEFAULT '',
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      product_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
      service_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public.admin_entity_meta (
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      payload JSONB NOT NULL DEFAULT '{}'::jsonb,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (entity_type, entity_id)
    );

    CREATE TABLE IF NOT EXISTS public.admin_stock_adjustments (
      id TEXT PRIMARY KEY,
      product_id TEXT NOT NULL,
      product_name TEXT NOT NULL,
      adjustment_type TEXT NOT NULL,
      quantity_delta INTEGER NOT NULL,
      previous_stock INTEGER NOT NULL,
      new_stock INTEGER NOT NULL,
      reason TEXT NOT NULL,
      actor_admin_id TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public.admin_notification_campaigns (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      target_audience TEXT NOT NULL,
      target_customer_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
      recipient_count INTEGER NOT NULL DEFAULT 0,
      sent_by_admin_id TEXT NOT NULL,
      sent_by_name TEXT NOT NULL,
      delivery_status TEXT NOT NULL DEFAULT 'SENT',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public.admin_media_blobs (
      file_asset_id TEXT PRIMARY KEY,
      checksum TEXT NOT NULL UNIQUE,
      data_url TEXT NOT NULL,
      uploaded_by_id TEXT NOT NULL,
      uploaded_by_name TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public.admin_settings (
      singleton_key TEXT PRIMARY KEY,
      payload JSONB NOT NULL DEFAULT '{}'::jsonb,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  // Stage B: Additive Store metadata, qr_identifier, and safe 4-step status backfill migration.
  // Step 1: Add status as NULLABLE without default, alongside metadata and qr_identifier columns.
  await runQuery(`
    ALTER TABLE public.admin_stores
      ADD COLUMN IF NOT EXISTS branch_identifier TEXT NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS owner_contact_name TEXT NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS store_type TEXT NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS registration_type TEXT,
      ADD COLUMN IF NOT EXISTS registration_number TEXT,
      ADD COLUMN IF NOT EXISTS status TEXT,
      ADD COLUMN IF NOT EXISTS status_reason TEXT,
      ADD COLUMN IF NOT EXISTS status_updated_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS status_updated_by TEXT,
      ADD COLUMN IF NOT EXISTS activated_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS activated_by TEXT,
      ADD COLUMN IF NOT EXISTS onboarded_by_admin_id TEXT,
      ADD COLUMN IF NOT EXISTS qr_identifier TEXT;

    -- Step 2: Backfill existing rows from is_active (TRUE -> ACTIVE, FALSE -> INACTIVE; never DRAFT).
    UPDATE public.admin_stores
    SET status = CASE WHEN is_active THEN 'ACTIVE' ELSE 'INACTIVE' END
    WHERE status IS NULL
       OR status NOT IN ('DRAFT', 'ACTIVE', 'TEMPORARILY_DISABLED', 'INACTIVE');

    UPDATE public.admin_stores
    SET is_active = (status = 'ACTIVE')
    WHERE is_active IS DISTINCT FROM (status = 'ACTIVE');
  `);

  // Step 3: Verify all existing rows have a valid non-null status before enforcing NOT NULL + DEFAULT 'DRAFT'.
  const verifyRes = await runQuery<{ remaining: number }>(
    `SELECT COUNT(*)::int AS remaining FROM public.admin_stores WHERE status IS NULL`
  );
  if ((verifyRes.rows[0]?.remaining ?? 0) > 0) {
    throw new Error('Failed to backfill admin_stores.status for existing records.');
  }

  // Step 4: Enforce DEFAULT 'DRAFT', NOT NULL, valid status CHECK, and partial unique QR index.
  await runQuery(`
    ALTER TABLE public.admin_stores
      ALTER COLUMN status SET DEFAULT 'DRAFT',
      ALTER COLUMN status SET NOT NULL;

    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'chk_admin_stores_status'
          AND conrelid = 'public.admin_stores'::regclass
      ) THEN
        ALTER TABLE public.admin_stores
          ADD CONSTRAINT chk_admin_stores_status
          CHECK (status IN ('DRAFT', 'ACTIVE', 'TEMPORARILY_DISABLED', 'INACTIVE'));
      END IF;
    END $$;

    CREATE UNIQUE INDEX IF NOT EXISTS uq_admin_stores_qr_identifier
      ON public.admin_stores (qr_identifier)
      WHERE qr_identifier IS NOT NULL;
  `);

  // Stage C: Additive Master Catalogue extensions, normalized Store Offerings, and Offering Audit History.
  // All monetary paise columns use BIGINT; store_selling_price_paise and store_price_paise require > 0.
  await runQuery(`
    CREATE TABLE IF NOT EXISTS public.admin_product_catalog_ext (
      product_id UUID PRIMARY KEY REFERENCES public.products(id) ON DELETE CASCADE,
      brand TEXT NOT NULL DEFAULT '',
      variant TEXT NOT NULL DEFAULT '',
      pack_size TEXT NOT NULL DEFAULT '',
      mrp_applicable BOOLEAN NOT NULL DEFAULT FALSE,
      mrp_paise BIGINT CHECK (mrp_paise IS NULL OR mrp_paise > 0),
      attributes JSONB NOT NULL DEFAULT '{}'::jsonb,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public.admin_service_catalog_ext (
      service_id UUID PRIMARY KEY REFERENCES public.services(id) ON DELETE CASCADE,
      scope TEXT NOT NULL DEFAULT '',
      inclusions JSONB NOT NULL DEFAULT '[]'::jsonb,
      exclusions JSONB NOT NULL DEFAULT '[]'::jsonb,
      conditions TEXT,
      attributes JSONB NOT NULL DEFAULT '{}'::jsonb,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS public.admin_store_product_offerings (
      id TEXT PRIMARY KEY,
      store_id TEXT NOT NULL REFERENCES public.admin_stores(id) ON DELETE CASCADE,
      product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
      store_selling_price_paise BIGINT NOT NULL CHECK (store_selling_price_paise > 0),
      availability_status TEXT NOT NULL DEFAULT 'AVAILABLE'
        CHECK (availability_status IN ('AVAILABLE', 'UNAVAILABLE', 'TEMPORARILY_DISABLED')),
      store_attributes JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (store_id, product_id)
    );

    CREATE INDEX IF NOT EXISTS idx_admin_store_prod_offerings_store
      ON public.admin_store_product_offerings (store_id);
    CREATE INDEX IF NOT EXISTS idx_admin_store_prod_offerings_product
      ON public.admin_store_product_offerings (product_id);
    CREATE INDEX IF NOT EXISTS idx_admin_store_prod_offerings_avail
      ON public.admin_store_product_offerings (availability_status);

    CREATE TABLE IF NOT EXISTS public.admin_store_service_offerings (
      id TEXT PRIMARY KEY,
      store_id TEXT NOT NULL REFERENCES public.admin_stores(id) ON DELETE CASCADE,
      service_id UUID NOT NULL REFERENCES public.services(id) ON DELETE CASCADE,
      store_price_paise BIGINT NOT NULL CHECK (store_price_paise > 0),
      availability_status TEXT NOT NULL DEFAULT 'AVAILABLE'
        CHECK (availability_status IN ('AVAILABLE', 'UNAVAILABLE', 'TEMPORARILY_DISABLED')),
      offering_notes TEXT NOT NULL DEFAULT '',
      service_config JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (store_id, service_id)
    );

    CREATE INDEX IF NOT EXISTS idx_admin_store_svc_offerings_store
      ON public.admin_store_service_offerings (store_id);
    CREATE INDEX IF NOT EXISTS idx_admin_store_svc_offerings_service
      ON public.admin_store_service_offerings (service_id);
    CREATE INDEX IF NOT EXISTS idx_admin_store_svc_offerings_avail
      ON public.admin_store_service_offerings (availability_status);

    CREATE TABLE IF NOT EXISTS public.admin_offering_audit_history (
      id TEXT PRIMARY KEY,
      offering_type TEXT NOT NULL CHECK (offering_type IN ('PRODUCT', 'SERVICE')),
      offering_id TEXT NOT NULL,
      store_id TEXT NOT NULL,
      store_code TEXT NOT NULL DEFAULT '',
      item_id TEXT NOT NULL,
      item_name TEXT NOT NULL DEFAULT '',
      event_type TEXT NOT NULL,
      previous_price_paise BIGINT CHECK (previous_price_paise IS NULL OR previous_price_paise > 0),
      new_price_paise BIGINT CHECK (new_price_paise IS NULL OR new_price_paise > 0),
      previous_availability TEXT,
      new_availability TEXT,
      reason TEXT,
      actor_admin_id TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS idx_admin_offering_audit_offering
      ON public.admin_offering_audit_history (offering_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_admin_offering_audit_store
      ON public.admin_offering_audit_history (store_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_admin_offering_audit_created
      ON public.admin_offering_audit_history (created_at DESC);
  `);

  // Stage D: Additive Immutable Store Terms Versions and Append-Only Store Terms Acceptances.
  // Enforces at most one active Terms version via partial unique index. No synthetic rows seeded.
  await runQuery(`
    CREATE TABLE IF NOT EXISTS public.admin_store_terms_versions (
      id TEXT PRIMARY KEY,
      version_code TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      content_markdown TEXT NOT NULL,
      content_checksum TEXT NOT NULL,
      effective_date DATE NOT NULL,
      is_active BOOLEAN NOT NULL DEFAULT FALSE,
      created_by_admin_id TEXT NOT NULL,
      created_by_admin_name TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE UNIQUE INDEX IF NOT EXISTS uq_admin_store_terms_single_active
      ON public.admin_store_terms_versions ((1))
      WHERE is_active = TRUE;

    CREATE INDEX IF NOT EXISTS idx_admin_store_terms_created
      ON public.admin_store_terms_versions (created_at DESC);

    CREATE TABLE IF NOT EXISTS public.admin_store_terms_acceptances (
      id TEXT PRIMARY KEY,
      store_id TEXT NOT NULL REFERENCES public.admin_stores(id) ON DELETE RESTRICT,
      terms_version_id TEXT NOT NULL REFERENCES public.admin_store_terms_versions(id) ON DELETE RESTRICT,
      terms_version_code_snapshot TEXT NOT NULL,
      terms_checksum_snapshot TEXT NOT NULL,
      authorized_person_name TEXT NOT NULL,
      authorized_person_role TEXT,
      accepted_manually BOOLEAN NOT NULL DEFAULT TRUE CHECK (accepted_manually = TRUE),
      acceptance_method TEXT NOT NULL DEFAULT 'MANUAL_ADMIN_ASSISTED',
      accepted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      recorded_by_admin_id TEXT NOT NULL,
      recorded_by_admin_name TEXT NOT NULL,
      remarks TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_admin_store_terms_acc_store
      ON public.admin_store_terms_acceptances (store_id, accepted_at DESC);
    CREATE INDEX IF NOT EXISTS idx_admin_store_terms_acc_version
      ON public.admin_store_terms_acceptances (terms_version_id, accepted_at DESC);
  `);

  // Stage E: Additive Internal Order & Sourcing Operations tables, partial unique indexes, and BIGINT paise columns.
  await runQuery(`
    CREATE TABLE IF NOT EXISTS public.admin_purchase_item_sources (
      id TEXT PRIMARY KEY,
      purchase_id TEXT NOT NULL,
      purchase_reference TEXT NOT NULL,
      purchase_item_ref TEXT NOT NULL,
      product_id TEXT NOT NULL,
      product_name TEXT NOT NULL,
      quantity INTEGER NOT NULL CHECK (quantity > 0),
      unit_label TEXT NOT NULL DEFAULT 'unit',
      sourcing_status TEXT NOT NULL DEFAULT 'UNASSIGNED'
        CHECK (sourcing_status IN ('UNASSIGNED', 'ASSIGNED', 'SOURCE_UNAVAILABLE', 'REASSIGNED', 'PENDING_PRICE_APPROVAL')),
      original_store_id TEXT,
      original_store_code TEXT,
      original_store_name TEXT,
      original_offering_id TEXT,
      current_store_id TEXT,
      current_store_code TEXT,
      current_store_name TEXT,
      current_offering_id TEXT,
      accepted_unit_price_paise BIGINT NOT NULL CHECK (accepted_unit_price_paise >= 0),
      accepted_line_total_paise BIGINT NOT NULL CHECK (accepted_line_total_paise >= 0),
      current_unit_price_paise BIGINT NOT NULL CHECK (current_unit_price_paise >= 0),
      current_line_total_paise BIGINT NOT NULL CHECK (current_line_total_paise >= 0),
      pending_approval_id TEXT,
      last_pricing_context_status TEXT NOT NULL DEFAULT 'UNKNOWN_DEFERRED'
        CHECK (last_pricing_context_status IN ('EXPLICIT_INPUT', 'UNKNOWN_DEFERRED', 'NOT_APPLICABLE_SERVICE')),
      is_connected_store_context BOOLEAN NOT NULL DEFAULT FALSE,
      unavailability_reason TEXT,
      last_switched_at TIMESTAMPTZ,
      last_switched_by_admin_id TEXT,
      last_switched_by_admin_name TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (purchase_id, purchase_item_ref)
    );

    CREATE INDEX IF NOT EXISTS idx_admin_pis_purchase
      ON public.admin_purchase_item_sources (purchase_id);
    CREATE INDEX IF NOT EXISTS idx_admin_pis_status
      ON public.admin_purchase_item_sources (sourcing_status);
    CREATE INDEX IF NOT EXISTS idx_admin_pis_current_store
      ON public.admin_purchase_item_sources (current_store_id);

    CREATE TABLE IF NOT EXISTS public.admin_order_price_approvals (
      id TEXT PRIMARY KEY,
      entity_type TEXT NOT NULL CHECK (entity_type IN ('PURCHASE_ITEM', 'BOOKING')),
      purchase_id TEXT,
      purchase_item_ref TEXT,
      booking_id TEXT,
      order_reference TEXT NOT NULL,
      product_id TEXT,
      service_id TEXT,
      item_name TEXT NOT NULL,
      quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
      status TEXT NOT NULL DEFAULT 'PENDING_APPROVAL'
        CHECK (status IN ('PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'CANCELLED')),
      previous_store_id TEXT,
      previous_store_code TEXT,
      previous_store_name TEXT,
      previous_offering_id TEXT,
      target_store_id TEXT NOT NULL,
      target_store_code TEXT NOT NULL,
      target_store_name TEXT NOT NULL,
      target_offering_id TEXT NOT NULL,
      accepted_unit_price_paise BIGINT NOT NULL CHECK (accepted_unit_price_paise >= 0),
      proposed_unit_price_paise BIGINT NOT NULL CHECK (proposed_unit_price_paise >= 0),
      accepted_total_paise BIGINT NOT NULL CHECK (accepted_total_paise >= 0),
      proposed_total_paise BIGINT NOT NULL CHECK (proposed_total_paise >= 0),
      delta_paise BIGINT NOT NULL,
      order_total_before_paise BIGINT NOT NULL CHECK (order_total_before_paise >= 0),
      order_total_after_paise BIGINT NOT NULL CHECK (order_total_after_paise >= 0),
      is_connected_store BOOLEAN NOT NULL DEFAULT FALSE,
      pricing_context_status TEXT NOT NULL DEFAULT 'EXPLICIT_INPUT'
        CHECK (pricing_context_status IN ('EXPLICIT_INPUT', 'UNKNOWN_DEFERRED', 'NOT_APPLICABLE_SERVICE')),
      reason TEXT NOT NULL,
      customer_approval_method TEXT,
      customer_approval_reference TEXT,
      decision_notes TEXT,
      requested_by_admin_id TEXT NOT NULL,
      requested_by_admin_name TEXT NOT NULL,
      requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      decided_by_admin_id TEXT,
      decided_by_admin_name TEXT,
      decided_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE UNIQUE INDEX IF NOT EXISTS uq_admin_order_price_approval_pending_purchase_item
      ON public.admin_order_price_approvals (purchase_id, purchase_item_ref)
      WHERE status = 'PENDING_APPROVAL' AND entity_type = 'PURCHASE_ITEM';

    CREATE UNIQUE INDEX IF NOT EXISTS uq_admin_order_price_approval_pending_booking
      ON public.admin_order_price_approvals (booking_id)
      WHERE status = 'PENDING_APPROVAL' AND entity_type = 'BOOKING';

    CREATE INDEX IF NOT EXISTS idx_admin_order_price_approvals_status
      ON public.admin_order_price_approvals (status, created_at DESC);

    CREATE TABLE IF NOT EXISTS public.admin_order_sourcing_history (
      id TEXT PRIMARY KEY,
      entity_type TEXT NOT NULL CHECK (entity_type IN ('PURCHASE_ITEM', 'BOOKING')),
      purchase_id TEXT,
      purchase_item_ref TEXT,
      booking_id TEXT,
      order_reference TEXT NOT NULL,
      event_type TEXT NOT NULL,
      previous_store_id TEXT,
      previous_store_code TEXT,
      new_store_id TEXT,
      new_store_code TEXT,
      previous_offering_id TEXT,
      new_offering_id TEXT,
      accepted_unit_price_paise BIGINT NOT NULL CHECK (accepted_unit_price_paise >= 0),
      accepted_line_total_paise BIGINT NOT NULL CHECK (accepted_line_total_paise >= 0),
      current_unit_price_paise BIGINT NOT NULL CHECK (current_unit_price_paise >= 0),
      current_line_total_paise BIGINT NOT NULL CHECK (current_line_total_paise >= 0),
      quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
      order_total_before_paise BIGINT NOT NULL CHECK (order_total_before_paise >= 0),
      order_total_after_paise BIGINT NOT NULL CHECK (order_total_after_paise >= 0),
      is_connected_store BOOLEAN NOT NULL DEFAULT FALSE,
      pricing_context_status TEXT NOT NULL DEFAULT 'UNKNOWN_DEFERRED'
        CHECK (pricing_context_status IN ('EXPLICIT_INPUT', 'UNKNOWN_DEFERRED', 'NOT_APPLICABLE_SERVICE')),
      approval_id TEXT,
      reason TEXT,
      actor_admin_id TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS idx_admin_sourcing_history_purchase
      ON public.admin_order_sourcing_history (purchase_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_admin_sourcing_history_booking
      ON public.admin_order_sourcing_history (booking_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_admin_sourcing_history_created
      ON public.admin_order_sourcing_history (created_at DESC);

    CREATE TABLE IF NOT EXISTS public.admin_purchase_payment_reconciliation (
      purchase_id TEXT PRIMARY KEY,
      status TEXT NOT NULL DEFAULT 'NOT_REQUIRED'
        CHECK (status IN ('NOT_REQUIRED', 'PENDING_RECONCILIATION', 'RECONCILED')),
      original_total_paise BIGINT NOT NULL CHECK (original_total_paise >= 0),
      revised_accepted_total_paise BIGINT NOT NULL CHECK (revised_accepted_total_paise >= 0),
      collected_amount_paise BIGINT NOT NULL CHECK (collected_amount_paise >= 0),
      overpayment_delta_paise BIGINT NOT NULL DEFAULT 0 CHECK (overpayment_delta_paise >= 0),
      settled_overpayment_paise BIGINT NOT NULL DEFAULT 0 CHECK (settled_overpayment_paise >= 0),
      reconciled_overpayment_paise BIGINT NOT NULL DEFAULT 0 CHECK (reconciled_overpayment_paise >= 0),
      remaining_unreconciled_paise BIGINT NOT NULL DEFAULT 0 CHECK (remaining_unreconciled_paise >= 0),
      effective_net_collected_paise BIGINT NOT NULL DEFAULT 0 CHECK (effective_net_collected_paise >= 0),
      additional_amount_due_paise BIGINT NOT NULL DEFAULT 0 CHECK (additional_amount_due_paise >= 0),
      reconciled_via TEXT,
      reconciliation_reference TEXT,
      reconciliation_notes TEXT,
      flagged_at TIMESTAMPTZ,
      flagged_by_admin_id TEXT,
      flagged_by_admin_name TEXT,
      reconciled_at TIMESTAMPTZ,
      reconciled_by_admin_id TEXT,
      reconciled_by_admin_name TEXT,
      history JSONB NOT NULL DEFAULT '[]'::jsonb,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE INDEX IF NOT EXISTS idx_admin_purchase_recon_status
      ON public.admin_purchase_payment_reconciliation (status);
  `);
}

export async function ensureAdminTables(pool: Pool): Promise<void> {
  if (globalThis.__zetaAdminTablesReady) return;
  if (globalThis.__zetaAdminTablesPromise) {
    return globalThis.__zetaAdminTablesPromise;
  }

  const run = async (): Promise<void> => {
    if (globalThis.__zetaAdminTablesReady) return;

    if (typeof (pool as { connect?: unknown }).connect === 'function') {
      const client = await pool.connect();
      try {
        await client.query('SELECT pg_advisory_lock($1)', [ADMIN_TABLES_LOCK_KEY]);
        try {
          if (!globalThis.__zetaAdminTablesReady) {
            await applyAdminTablesDdl(client.query.bind(client) as unknown as SqlQueryRunner);
            globalThis.__zetaAdminTablesReady = true;
          }
        } finally {
          await client
            .query('SELECT pg_advisory_unlock($1)', [ADMIN_TABLES_LOCK_KEY])
            .catch(() => {});
        }
      } finally {
        client.release();
      }
      return;
    }

    await applyAdminTablesDdl(pool.query.bind(pool) as unknown as SqlQueryRunner);
    globalThis.__zetaAdminTablesReady = true;
  };

  const promise = run().finally(() => {
    globalThis.__zetaAdminTablesPromise = undefined;
  });
  globalThis.__zetaAdminTablesPromise = promise;
  return promise;
}

const STAGE_C_BACKFILL_LOCK_KEY = 948271603;

/**
 * Performs the one-time idempotent Stage C legacy store assignment backfill inside
 * a single PostgreSQL advisory-locked transaction before initial read hydration.
 */
export async function runStageCLegacyBackfillIfNeeded(pool: Pool): Promise<void> {
  if (globalThis.__zetaStageCBackfillDone) return;
  if (globalThis.__zetaStageCBackfillPromise) {
    return globalThis.__zetaStageCBackfillPromise;
  }

  const run = async (): Promise<void> => {
    if (globalThis.__zetaStageCBackfillDone) return;

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock($1)', [STAGE_C_BACKFILL_LOCK_KEY]);

    const markerRes = await client.query(
      'SELECT 1 FROM public.admin_settings WHERE singleton_key = $1',
      [STAGE_C_BACKFILL_MARKER_KEY]
    );
    if (markerRes.rows.length > 0) {
      await client.query('COMMIT');
      globalThis.__zetaStageCBackfillDone = true;
      return;
    }

    const [storesRes, productsRes, servicesRes] = await Promise.all([
      client.query<{
        id: string;
        code: string;
        product_ids: unknown;
        service_ids: unknown;
      }>('SELECT id, code, product_ids, service_ids FROM public.admin_stores'),
      client.query<{ id: string; name: string; price: string | number }>(
        'SELECT id, name, price FROM public.products'
      ),
      client.query<{ id: string; name: string; service_charge: string | number }>(
        'SELECT id, name, service_charge FROM public.services'
      ),
    ]);

    const productMap = new Map(
      productsRes.rows.map((row) => [row.id, { name: row.name, price: row.price }])
    );
    const serviceMap = new Map(
      servicesRes.rows.map((row) => [row.id, { name: row.name, price: row.service_charge }])
    );

    for (const store of storesRes.rows) {
      const legacyProductIds = Array.isArray(store.product_ids)
        ? (store.product_ids as string[])
        : [];
      for (const productId of legacyProductIds) {
        if (!isUuid(productId)) continue;
        const prod = productMap.get(productId);
        if (!prod) continue;

        let pricePaise = 100;
        try {
          pricePaise = parseRupeesToPaise(prod.price, { allowZero: false });
        } catch {
          pricePaise = 100;
        }

        const offeringId = crypto.randomUUID();
        const insertRes = await client.query<{ id: string }>(
          `INSERT INTO public.admin_store_product_offerings
             (id, store_id, product_id, store_selling_price_paise, availability_status, store_attributes)
           VALUES ($1, $2, $3, $4, 'AVAILABLE', '{}'::jsonb)
           ON CONFLICT (store_id, product_id) DO NOTHING
           RETURNING id`,
          [offeringId, store.id, productId, pricePaise]
        );

        const insertedId = insertRes.rows[0]?.id;
        if (insertedId) {
          await client.query(
            `INSERT INTO public.admin_offering_audit_history
               (id, offering_type, offering_id, store_id, store_code, item_id, item_name, event_type,
                previous_price_paise, new_price_paise, previous_availability, new_availability,
                reason, actor_admin_id, actor_name)
             VALUES ($1, 'PRODUCT', $2, $3, $4, $5, $6, 'LEGACY_BACKFILLED',
                     NULL, $7, NULL, 'AVAILABLE', $8, $9, $10)
             ON CONFLICT (id) DO NOTHING`,
            [
              crypto.randomUUID(),
              insertedId,
              store.id,
              store.code || '',
              productId,
              prod.name,
              pricePaise,
              'One-time legacy store product assignment backfill',
              SYSTEM_MIGRATION_ACTOR_ID,
              SYSTEM_MIGRATION_ACTOR_NAME,
            ]
          );
        }
      }

      const legacyServiceIds = Array.isArray(store.service_ids)
        ? (store.service_ids as string[])
        : [];
      for (const serviceId of legacyServiceIds) {
        if (!isUuid(serviceId)) continue;
        const svc = serviceMap.get(serviceId);
        if (!svc) continue;

        let pricePaise = 100;
        try {
          pricePaise = parseRupeesToPaise(svc.price, { allowZero: false });
        } catch {
          pricePaise = 100;
        }

        const offeringId = crypto.randomUUID();
        const insertRes = await client.query<{ id: string }>(
          `INSERT INTO public.admin_store_service_offerings
             (id, store_id, service_id, store_price_paise, availability_status, offering_notes, service_config)
           VALUES ($1, $2, $3, $4, 'AVAILABLE', '', '{}'::jsonb)
           ON CONFLICT (store_id, service_id) DO NOTHING
           RETURNING id`,
          [offeringId, store.id, serviceId, pricePaise]
        );

        const insertedId = insertRes.rows[0]?.id;
        if (insertedId) {
          await client.query(
            `INSERT INTO public.admin_offering_audit_history
               (id, offering_type, offering_id, store_id, store_code, item_id, item_name, event_type,
                previous_price_paise, new_price_paise, previous_availability, new_availability,
                reason, actor_admin_id, actor_name)
             VALUES ($1, 'SERVICE', $2, $3, $4, $5, $6, 'LEGACY_BACKFILLED',
                     NULL, $7, NULL, 'AVAILABLE', $8, $9, $10)
             ON CONFLICT (id) DO NOTHING`,
            [
              crypto.randomUUID(),
              insertedId,
              store.id,
              store.code || '',
              serviceId,
              svc.name,
              pricePaise,
              'One-time legacy store service assignment backfill',
              SYSTEM_MIGRATION_ACTOR_ID,
              SYSTEM_MIGRATION_ACTOR_NAME,
            ]
          );
        }
      }
    }

    await client.query(
      `INSERT INTO public.admin_settings (singleton_key, payload, updated_at)
       VALUES ($1, $2::jsonb, NOW())
       ON CONFLICT (singleton_key) DO NOTHING`,
      [
        STAGE_C_BACKFILL_MARKER_KEY,
        JSON.stringify({ version: 1, completedAt: new Date().toISOString() }),
      ]
    );

      await client.query('COMMIT');
      globalThis.__zetaStageCBackfillDone = true;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  };

  const promise = run().finally(() => {
    globalThis.__zetaStageCBackfillPromise = undefined;
  });
  globalThis.__zetaStageCBackfillPromise = promise;
  return promise;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(v: string | null | undefined): v is string {
  return Boolean(v && UUID_REGEX.test(v));
}

function toIso(val: unknown): string {
  if (!val) return new Date().toISOString();
  if (val instanceof Date) return val.toISOString();
  return new Date(String(val)).toISOString();
}

function toDateYmd(val: unknown): string {
  if (!val) return new Date().toISOString().slice(0, 10);
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  const str = String(val);
  return str.length >= 10 ? str.slice(0, 10) : str;
}

function formatAddressSnapshot(snapshot: unknown): string {
  if (!snapshot) return '';
  if (typeof snapshot === 'string') return snapshot;
  if (typeof snapshot === 'object') {
    const obj = snapshot as Record<string, unknown>;
    const full =
      obj.full_address || obj.fullAddress || obj.address || obj.line1 || obj.street;
    if (typeof full === 'string' && full.trim()) return full.trim();
    const parts = [obj.label, obj.recipient_name, obj.mobile].filter(
      (x) => typeof x === 'string' && x.trim()
    );
    return parts.join(' - ');
  }
  return '';
}

function makeAssetPlaceholderSvg(filename: string): string {
  const safeName = filename.replace(/[<>&"']/g, '').slice(0, 40) || 'Media Asset';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="450" viewBox="0 0 800 450"><rect width="800" height="450" fill="#F1F5F9"/><rect x="28" y="28" width="744" height="394" rx="8" fill="none" stroke="#CBD5E1" stroke-width="2"/><text x="52" y="216" font-family="system-ui, sans-serif" font-size="28" font-weight="600" fill="#0F172A">${safeName}</text><text x="52" y="254" font-family="system-ui, sans-serif" font-size="15" fill="#64748B">Stored in ZetaAssist File Assets</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

function resolveAssetUrl(
  storageKey: string,
  originalFilename: string,
  blobDataUrl?: string
): string {
  if (blobDataUrl) return blobDataUrl;
  if (
    storageKey.startsWith('http://') ||
    storageKey.startsWith('https://') ||
    storageKey.startsWith('data:') ||
    storageKey.startsWith('/')
  ) {
    return storageKey;
  }
  return makeAssetPlaceholderSvg(originalFilename);
}

// Enum mappers between existing PostgreSQL enums and Admin V1 domain types
function pgBookingStatusToAdmin(status: string): BookingStatus {
  switch (status) {
    case 'PENDING_CONFIRMATION':
      return 'PENDING';
    case 'CONFIRMED':
      return 'CONFIRMED';
    case 'IN_PROGRESS':
      return 'IN_PROGRESS';
    case 'COMPLETED':
      return 'COMPLETED';
    case 'DECLINED':
      return 'REJECTED';
    case 'CANCELLED':
      return 'CANCELLED';
    default:
      return 'PENDING';
  }
}

function adminBookingStatusToPg(status: BookingStatus): string {
  switch (status) {
    case 'PENDING':
      return 'PENDING_CONFIRMATION';
    case 'CONFIRMED':
      return 'CONFIRMED';
    case 'IN_PROGRESS':
      return 'IN_PROGRESS';
    case 'COMPLETED':
      return 'COMPLETED';
    case 'REJECTED':
      return 'DECLINED';
    case 'CANCELLED':
      return 'CANCELLED';
  }
}

function pgPurchaseStatusToAdmin(status: string, metaStage?: string): FulfilmentStatus {
  if (metaStage === 'FAILED') return 'FAILED';
  if (status === 'CONFIRMED' && metaStage === 'PACKED') return 'PACKED';
  switch (status) {
    case 'SUBMITTED':
    case 'PENDING_CONFIRMATION':
      return 'PENDING';
    case 'CONFIRMED':
      return 'PACKED';
    case 'OUT_FOR_DELIVERY':
      return 'OUT_FOR_DELIVERY';
    case 'DELIVERED':
      return 'DELIVERED';
    case 'DECLINED':
    case 'CANCELLED':
      return 'CANCELLED';
    default:
      return 'PENDING';
  }
}

function adminFulfilmentToPgPurchase(status: FulfilmentStatus): string {
  switch (status) {
    case 'PENDING':
      return 'PENDING_CONFIRMATION';
    case 'PACKED':
      return 'CONFIRMED';
    case 'OUT_FOR_DELIVERY':
      return 'OUT_FOR_DELIVERY';
    case 'DELIVERED':
      return 'DELIVERED';
    case 'FAILED':
      return 'OUT_FOR_DELIVERY';
    case 'CANCELLED':
      return 'CANCELLED';
  }
}

function pgCustomRequestStatusToAdmin(status: string, metaStatus?: string): CustomRequestStatus {
  if (
    metaStatus &&
    ['SUBMITTED', 'UNDER_REVIEW', 'QUOTED', 'APPROVED', 'COMPLETED', 'REJECTED'].includes(
      metaStatus
    )
  ) {
    return metaStatus as CustomRequestStatus;
  }
  switch (status) {
    case 'PENDING_CONFIRMATION':
      return 'SUBMITTED';
    case 'CONFIRMED':
      return 'APPROVED';
    case 'IN_PROGRESS':
      return 'UNDER_REVIEW';
    case 'COMPLETED':
      return 'COMPLETED';
    case 'DECLINED':
    case 'CANCELLED':
      return 'REJECTED';
    default:
      return 'SUBMITTED';
  }
}

function adminCustomRequestStatusToPg(status: CustomRequestStatus): string {
  switch (status) {
    case 'SUBMITTED':
      return 'PENDING_CONFIRMATION';
    case 'UNDER_REVIEW':
    case 'QUOTED':
      return 'IN_PROGRESS';
    case 'APPROVED':
      return 'CONFIRMED';
    case 'COMPLETED':
      return 'COMPLETED';
    case 'REJECTED':
      return 'DECLINED';
  }
}

function pgCancelStatusToAdmin(status?: string | null): CancellationRequestStatus {
  switch (status) {
    case 'PENDING':
      return 'REQUESTED';
    case 'APPROVED':
      return 'APPROVED';
    case 'DECLINED':
      return 'REJECTED';
    default:
      return 'NONE';
  }
}

function adminCancelStatusToPg(status: CancellationRequestStatus): string | null {
  switch (status) {
    case 'REQUESTED':
      return 'PENDING';
    case 'APPROVED':
      return 'APPROVED';
    case 'REJECTED':
      return 'DECLINED';
    default:
      return null;
  }
}

const VALID_DELIVERY_SLOTS = new Set([
  '06:00',
  '07:00',
  '08:00',
  '09:00',
  '10:00',
  '11:00',
  '12:00',
  '13:00',
  '14:00',
  '15:00',
  '16:00',
  '17:00',
  '18:00',
  '19:00',
  '20:00',
]);

function normalizeDeliverySlotForPg(slot?: string | null): string | null {
  if (!slot) return null;
  const match = slot.match(/(\d{2}):\d{2}/);
  if (!match) return null;
  const candidate = `${match[1]}:00`;
  return VALID_DELIVERY_SLOTS.has(candidate) ? candidate : null;
}

const DEFAULT_SETTINGS: SystemSettingsRecord = {
  deliveryWindowStart: '06:00',
  deliveryWindowEnd: '20:00',
  perishableCutoffTime: '20:30',
  defaultLowStockThreshold: 10,
  sessionExpiryHours: 12,
  maxLoginAttempts: 5,
  rateLimitWindowMinutes: 15,
  maintenanceBannerEnabled: false,
  maintenanceBannerText: '',
  updatedAt: new Date().toISOString(),
  updatedBy: 'System',
};

export async function loadStateFromPostgres(): Promise<ZetaDatabaseState> {
  const pool = getPgPool();
  await ensureAdminTables(pool);
  await runStageCLegacyBackfillIfNeeded(pool);

  const [
    adminUsersRes,
    adminSessionsRes,
    adminAuditLogsRes,
    adminStoresRes,
    adminMetaRes,
    adminStockAdjRes,
    adminCampaignsRes,
    adminMediaBlobsRes,
    adminSettingsRes,
    customersRes,
    addressesRes,
    productCatsRes,
    productsRes,
    productImagesRes,
    serviceCatsRes,
    servicesRes,
    serviceImagesRes,
    bookingsRes,
    bookingCancelRes,
    purchasesRes,
    purchaseCancelRes,
    recurringRes,
    recurringCancelRes,
    customReqRes,
    bannersRes,
    offersRes,
    offerProductsRes,
    offerServicesRes,
    faqsRes,
    supportConfigRes,
    fileAssetsRes,
    productExtRes,
    serviceExtRes,
    storeProductOfferingsRes,
    storeServiceOfferingsRes,
    offeringAuditHistoryRes,
    storeTermsVersionsRes,
    storeTermsAcceptancesRes,
    purchaseItemSourcesRes,
    orderPriceApprovalsRes,
    orderSourcingHistoryRes,
    purchasePaymentReconRes,
  ] = await Promise.all([
    pool.query('SELECT * FROM public.admin_users ORDER BY created_at ASC'),
    pool.query('SELECT * FROM public.admin_sessions ORDER BY created_at DESC'),
    pool.query('SELECT * FROM public.admin_audit_logs ORDER BY created_at DESC LIMIT 1000'),
    pool.query('SELECT * FROM public.admin_stores ORDER BY name ASC'),
    pool.query('SELECT * FROM public.admin_entity_meta'),
    pool.query('SELECT * FROM public.admin_stock_adjustments ORDER BY created_at DESC LIMIT 500'),
    pool.query('SELECT * FROM public.admin_notification_campaigns ORDER BY created_at DESC LIMIT 300'),
    pool.query('SELECT * FROM public.admin_media_blobs'),
    pool.query('SELECT * FROM public.admin_settings WHERE singleton_key = $1', ['default']),
    pool.query('SELECT * FROM public.customers ORDER BY created_at DESC'),
    pool.query('SELECT * FROM public.customer_addresses ORDER BY is_default DESC, created_at ASC'),
    pool.query('SELECT * FROM public.product_categories ORDER BY display_order ASC, name ASC'),
    pool.query('SELECT * FROM public.products ORDER BY created_at DESC'),
    pool.query('SELECT * FROM public.product_images ORDER BY display_order ASC'),
    pool.query('SELECT * FROM public.service_categories ORDER BY display_order ASC, name ASC'),
    pool.query('SELECT * FROM public.services ORDER BY created_at DESC'),
    pool.query('SELECT * FROM public.service_images ORDER BY display_order ASC'),
    pool.query('SELECT * FROM public.bookings ORDER BY created_at DESC'),
    pool.query('SELECT * FROM public.booking_cancellation_requests ORDER BY created_at DESC'),
    pool.query('SELECT * FROM public.purchases ORDER BY created_at DESC'),
    pool.query('SELECT * FROM public.purchase_cancellation_requests ORDER BY created_at DESC'),
    pool.query('SELECT * FROM public.recurring_orders ORDER BY created_at DESC'),
    pool.query('SELECT * FROM public.recurring_order_cancellation_requests ORDER BY created_at DESC'),
    pool.query('SELECT * FROM public.custom_requests ORDER BY created_at DESC'),
    pool.query('SELECT * FROM public.promotional_banners ORDER BY display_order ASC, created_at DESC'),
    pool.query('SELECT * FROM public.offers ORDER BY created_at DESC'),
    pool.query('SELECT * FROM public.offer_products'),
    pool.query('SELECT * FROM public.offer_services'),
    pool.query('SELECT * FROM public.faqs ORDER BY display_order ASC, created_at DESC'),
    pool.query('SELECT * FROM public.support_configurations LIMIT 1'),
    pool.query('SELECT * FROM public.file_assets ORDER BY created_at DESC'),
    pool.query('SELECT * FROM public.admin_product_catalog_ext'),
    pool.query('SELECT * FROM public.admin_service_catalog_ext'),
    pool.query('SELECT * FROM public.admin_store_product_offerings ORDER BY updated_at DESC'),
    pool.query('SELECT * FROM public.admin_store_service_offerings ORDER BY updated_at DESC'),
    pool.query(
      'SELECT * FROM public.admin_offering_audit_history ORDER BY created_at DESC LIMIT $1',
      [OFFERING_HISTORY_SNAPSHOT_LIMIT]
    ),
    pool.query(
      'SELECT * FROM public.admin_store_terms_versions ORDER BY is_active DESC, created_at DESC'
    ),
    pool.query('SELECT * FROM public.admin_store_terms_acceptances ORDER BY accepted_at DESC'),
    pool.query('SELECT * FROM public.admin_purchase_item_sources ORDER BY created_at ASC'),
    pool.query('SELECT * FROM public.admin_order_price_approvals ORDER BY created_at DESC'),
    pool.query(
      'SELECT * FROM public.admin_order_sourcing_history ORDER BY created_at DESC LIMIT $1',
      [STAGE_E_HISTORY_SNAPSHOT_LIMIT]
    ),
    pool.query('SELECT * FROM public.admin_purchase_payment_reconciliation'),
  ]);

  const metaMap = new Map<string, Record<string, unknown>>();
  for (const row of adminMetaRes.rows) {
    metaMap.set(`${row.entity_type}:${row.entity_id}`, (row.payload || {}) as Record<string, unknown>);
  }
  const getMeta = (type: string, id: string): Record<string, unknown> =>
    metaMap.get(`${type}:${id}`) ?? {};

  const blobMap = new Map<
    string,
    { checksum: string; dataUrl: string; uploadedById: string; uploadedByName: string }
  >();
  for (const row of adminMediaBlobsRes.rows) {
    blobMap.set(row.file_asset_id, {
      checksum: row.checksum,
      dataUrl: row.data_url,
      uploadedById: row.uploaded_by_id,
      uploadedByName: row.uploaded_by_name,
    });
  }

  const assetUrlById = new Map<string, string>();
  const mediaAssets: MediaAssetRecord[] = fileAssetsRes.rows.map((row) => {
    const blob = blobMap.get(row.id);
    const url = resolveAssetUrl(row.storage_key, row.original_filename, blob?.dataUrl);
    assetUrlById.set(row.id, url);
    return {
      id: row.id,
      fileName: row.original_filename,
      mimeType: row.mime_type,
      sizeBytes: Number(row.size_bytes) || 0,
      url,
      checksum: blob?.checksum || row.storage_key,
      uploadedById: blob?.uploadedById || 'system',
      uploadedByName: blob?.uploadedByName || 'Customer Platform',
      createdAt: toIso(row.created_at),
    };
  });

  const productImagesById = new Map<string, string[]>();
  for (const row of productImagesRes.rows) {
    const url = assetUrlById.get(row.file_asset_id);
    if (!url) continue;
    const list = productImagesById.get(row.product_id) ?? [];
    if (!list.includes(url)) list.push(url);
    productImagesById.set(row.product_id, list);
  }
  const serviceImagesById = new Map<string, string[]>();
  for (const row of serviceImagesRes.rows) {
    const url = assetUrlById.get(row.file_asset_id);
    if (!url) continue;
    const list = serviceImagesById.get(row.service_id) ?? [];
    if (!list.includes(url)) list.push(url);
    serviceImagesById.set(row.service_id, list);
  }

  const addressesByCustomer = new Map<string, CustomerAddress[]>();
  for (const row of addressesRes.rows) {
    const list = addressesByCustomer.get(row.customer_id) || [];
    list.push({
      id: row.id,
      label: String(row.label || 'HOME'),
      line1: row.full_address || '',
      city: '',
      state: '',
      postalCode: '',
      isDefault: Boolean(row.is_default),
    });
    addressesByCustomer.set(row.customer_id, list);
  }

  const settingsPayload = adminSettingsRes.rows[0]?.payload as Record<string, unknown> | undefined;
  const settings: SystemSettingsRecord = {
    ...DEFAULT_SETTINGS,
    ...(settingsPayload?.settings as Partial<SystemSettingsRecord> | undefined),
    updatedAt: adminSettingsRes.rows[0]?.updated_at
      ? toIso(adminSettingsRes.rows[0].updated_at)
      : DEFAULT_SETTINGS.updatedAt,
  };
  const superAdminClaimed = Boolean(settingsPayload?.superAdminClaimed);

  const adminUsers: AdminUserRecord[] = adminUsersRes.rows.map((row) => ({
    id: row.id,
    name: row.name,
    email: row.email,
    passwordHash: row.password_hash,
    role: (row.role as AdminRole) || 'OPERATIONS_MANAGER',
    status: (row.status as AccountStatus) || 'ACTIVE',
    lastLoginAt: row.last_login_at ? toIso(row.last_login_at) : null,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  }));

  const adminSessions: AdminSessionRecord[] = adminSessionsRes.rows.map((row) => ({
    id: row.id,
    adminUserId: row.admin_user_id,
    tokenHash: row.token_hash,
    expiresAt: toIso(row.expires_at),
    revokedAt: row.revoked_at ? toIso(row.revoked_at) : null,
    createdAt: toIso(row.created_at),
  }));

  const auditLogs: AuditLogRecord[] = adminAuditLogsRes.rows.map((row) => ({
    id: row.id,
    actorAdminId: row.actor_admin_id,
    actorName: row.actor_name,
    actorRole: (row.actor_role as AdminRole) || 'SUPER_ADMIN',
    action: String(row.action),
    module: String(row.module),
    recordId: String(row.record_id),
    previousValue: (row.previous_value as Record<string, unknown> | null) ?? null,
    updatedValue: (row.updated_value as Record<string, unknown> | null) ?? null,
    remarks: row.remarks ?? null,
    createdAt: toIso(row.created_at),
  }));

  const storeProductOfferings: StoreProductOfferingRecord[] =
    storeProductOfferingsRes.rows.map((row) => {
      const pricePaise = parsePgBigIntToSafePaise(
        row.store_selling_price_paise,
        'store_selling_price_paise',
        { allowZero: false }
      );
      return {
        id: row.id,
        storeId: row.store_id,
        productId: row.product_id,
        storeSellingPricePaise: pricePaise,
        storeSellingPrice: paiseToRupeesNumber(pricePaise),
        availabilityStatus:
          (row.availability_status as OfferingAvailabilityStatus) || 'AVAILABLE',
        storeAttributes:
          row.store_attributes && typeof row.store_attributes === 'object'
            ? (row.store_attributes as Record<string, string>)
            : {},
        createdAt: toIso(row.created_at),
        updatedAt: toIso(row.updated_at),
      };
    });

  const storeServiceOfferings: StoreServiceOfferingRecord[] =
    storeServiceOfferingsRes.rows.map((row) => {
      const pricePaise = parsePgBigIntToSafePaise(
        row.store_price_paise,
        'store_price_paise',
        { allowZero: false }
      );
      return {
        id: row.id,
        storeId: row.store_id,
        serviceId: row.service_id,
        storePricePaise: pricePaise,
        storePrice: paiseToRupeesNumber(pricePaise),
        availabilityStatus:
          (row.availability_status as OfferingAvailabilityStatus) || 'AVAILABLE',
        offeringNotes: row.offering_notes || '',
        serviceConfig:
          row.service_config && typeof row.service_config === 'object'
            ? (row.service_config as Record<string, unknown>)
            : {},
        createdAt: toIso(row.created_at),
        updatedAt: toIso(row.updated_at),
      };
    });

  const offeringAuditHistory: OfferingAuditHistoryRecord[] =
    offeringAuditHistoryRes.rows.map((row) => {
      const prevPaise =
        row.previous_price_paise !== null && row.previous_price_paise !== undefined
          ? parsePgBigIntToSafePaise(row.previous_price_paise)
          : null;
      const newPaise =
        row.new_price_paise !== null && row.new_price_paise !== undefined
          ? parsePgBigIntToSafePaise(row.new_price_paise)
          : null;
      return {
        id: row.id,
        offeringType: (row.offering_type as OfferingType) || 'PRODUCT',
        offeringId: row.offering_id,
        storeId: row.store_id,
        storeCode: row.store_code || '',
        itemId: row.item_id,
        itemName: row.item_name || '',
        eventType: (row.event_type as OfferingAuditEventType) || 'UPDATED',
        previousPricePaise: prevPaise,
        newPricePaise: newPaise,
        previousAvailability:
          (row.previous_availability as OfferingAvailabilityStatus | null) ?? null,
        newAvailability:
          (row.new_availability as OfferingAvailabilityStatus | null) ?? null,
        reason: row.reason ?? null,
        actorAdminId: row.actor_admin_id,
        actorName: row.actor_name,
        createdAt: toIso(row.created_at),
      };
    });

  const storeTermsVersions: StoreTermsVersionRecord[] = storeTermsVersionsRes.rows.map((row) => ({
    id: row.id,
    versionCode: row.version_code,
    title: row.title,
    contentMarkdown: row.content_markdown,
    contentChecksum: row.content_checksum,
    effectiveDate: toDateYmd(row.effective_date),
    isActive: Boolean(row.is_active),
    createdByAdminId: row.created_by_admin_id,
    createdByAdminName: row.created_by_admin_name,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  }));

  const storeTermsAcceptances: StoreTermsAcceptanceRecord[] = storeTermsAcceptancesRes.rows.map(
    (row) => ({
      id: row.id,
      storeId: row.store_id,
      termsVersionId: row.terms_version_id,
      termsVersionCodeSnapshot: row.terms_version_code_snapshot,
      termsChecksumSnapshot: row.terms_checksum_snapshot,
      authorizedPersonName: row.authorized_person_name,
      authorizedPersonRole: row.authorized_person_role ?? null,
      acceptedManually: Boolean(row.accepted_manually),
      acceptanceMethod:
        (row.acceptance_method as StoreAcceptanceMethod) || 'MANUAL_ADMIN_ASSISTED',
      acceptedAt: toIso(row.accepted_at),
      recordedByAdminId: row.recorded_by_admin_id,
      recordedByAdminName: row.recorded_by_admin_name,
      remarks: row.remarks ?? null,
    })
  );

  const purchaseItemSources: PurchaseItemSourceRecord[] = purchaseItemSourcesRes.rows.map(
    (row) => ({
      id: row.id,
      purchaseId: row.purchase_id,
      purchaseReference: row.purchase_reference,
      purchaseItemRef: row.purchase_item_ref,
      productId: row.product_id,
      productName: row.product_name,
      quantity: Number(row.quantity) || 1,
      unitLabel: row.unit_label || 'unit',
      sourcingStatus: (row.sourcing_status as OrderSourcingStatus) || 'UNASSIGNED',
      originalStoreId: row.original_store_id ?? null,
      originalStoreCode: row.original_store_code ?? null,
      originalStoreName: row.original_store_name ?? null,
      originalOfferingId: row.original_offering_id ?? null,
      currentStoreId: row.current_store_id ?? null,
      currentStoreCode: row.current_store_code ?? null,
      currentStoreName: row.current_store_name ?? null,
      currentOfferingId: row.current_offering_id ?? null,
      acceptedUnitPricePaise: parsePgBigIntToSafePaise(row.accepted_unit_price_paise),
      acceptedLineTotalPaise: parsePgBigIntToSafePaise(row.accepted_line_total_paise),
      currentUnitPricePaise: parsePgBigIntToSafePaise(row.current_unit_price_paise),
      currentLineTotalPaise: parsePgBigIntToSafePaise(row.current_line_total_paise),
      pendingApprovalId: row.pending_approval_id ?? null,
      lastPricingContextStatus:
        (row.last_pricing_context_status as SourcingPricingContextStatus) || 'UNKNOWN_DEFERRED',
      isConnectedStoreContext: Boolean(row.is_connected_store_context),
      unavailabilityReason: row.unavailability_reason ?? null,
      lastSwitchedAt: row.last_switched_at ? toIso(row.last_switched_at) : null,
      lastSwitchedByAdminId: row.last_switched_by_admin_id ?? null,
      lastSwitchedByAdminName: row.last_switched_by_admin_name ?? null,
      createdAt: toIso(row.created_at),
      updatedAt: toIso(row.updated_at),
    })
  );

  const orderPriceApprovals: OrderPriceApprovalRecord[] = orderPriceApprovalsRes.rows.map(
    (row) => ({
      id: row.id,
      entityType: (row.entity_type as SourcingEntityType) || 'PURCHASE_ITEM',
      purchaseId: row.purchase_id ?? null,
      purchaseItemRef: row.purchase_item_ref ?? null,
      bookingId: row.booking_id ?? null,
      orderReference: row.order_reference,
      productId: row.product_id ?? null,
      serviceId: row.service_id ?? null,
      itemName: row.item_name,
      quantity: Number(row.quantity) || 1,
      status: (row.status as OrderPriceApprovalStatus) || 'PENDING_APPROVAL',
      previousStoreId: row.previous_store_id ?? null,
      previousStoreCode: row.previous_store_code ?? null,
      previousStoreName: row.previous_store_name ?? null,
      previousOfferingId: row.previous_offering_id ?? null,
      targetStoreId: row.target_store_id,
      targetStoreCode: row.target_store_code,
      targetStoreName: row.target_store_name,
      targetOfferingId: row.target_offering_id,
      acceptedUnitPricePaise: parsePgBigIntToSafePaise(row.accepted_unit_price_paise),
      proposedUnitPricePaise: parsePgBigIntToSafePaise(row.proposed_unit_price_paise),
      acceptedTotalPaise: parsePgBigIntToSafePaise(row.accepted_total_paise),
      proposedTotalPaise: parsePgBigIntToSafePaise(row.proposed_total_paise),
      deltaPaise: Number(row.delta_paise) || 0,
      orderTotalBeforePaise: parsePgBigIntToSafePaise(row.order_total_before_paise),
      orderTotalAfterPaise: parsePgBigIntToSafePaise(row.order_total_after_paise),
      isConnectedStore: Boolean(row.is_connected_store),
      pricingContextStatus:
        (row.pricing_context_status as SourcingPricingContextStatus) || 'EXPLICIT_INPUT',
      reason: row.reason,
      customerApprovalMethod:
        (row.customer_approval_method as CustomerApprovalMethod | null) ?? null,
      customerApprovalReference: row.customer_approval_reference ?? null,
      decisionNotes: row.decision_notes ?? null,
      requestedByAdminId: row.requested_by_admin_id,
      requestedByAdminName: row.requested_by_admin_name,
      requestedAt: toIso(row.requested_at),
      decidedByAdminId: row.decided_by_admin_id ?? null,
      decidedByAdminName: row.decided_by_admin_name ?? null,
      decidedAt: row.decided_at ? toIso(row.decided_at) : null,
      createdAt: toIso(row.created_at),
      updatedAt: toIso(row.updated_at),
    })
  );

  const orderSourcingHistory: OrderSourcingHistoryRecord[] = orderSourcingHistoryRes.rows.map(
    (row) => ({
      id: row.id,
      entityType: (row.entity_type as SourcingEntityType) || 'PURCHASE_ITEM',
      purchaseId: row.purchase_id ?? null,
      purchaseItemRef: row.purchase_item_ref ?? null,
      bookingId: row.booking_id ?? null,
      orderReference: row.order_reference,
      eventType: (row.event_type as OrderSourcingHistoryEventType) || 'INITIAL_SNAPSHOT',
      previousStoreId: row.previous_store_id ?? null,
      previousStoreCode: row.previous_store_code ?? null,
      newStoreId: row.new_store_id ?? null,
      newStoreCode: row.new_store_code ?? null,
      previousOfferingId: row.previous_offering_id ?? null,
      newOfferingId: row.new_offering_id ?? null,
      acceptedUnitPricePaise: parsePgBigIntToSafePaise(row.accepted_unit_price_paise),
      acceptedLineTotalPaise: parsePgBigIntToSafePaise(row.accepted_line_total_paise),
      currentUnitPricePaise: parsePgBigIntToSafePaise(row.current_unit_price_paise),
      currentLineTotalPaise: parsePgBigIntToSafePaise(row.current_line_total_paise),
      quantity: Number(row.quantity) || 1,
      orderTotalBeforePaise: parsePgBigIntToSafePaise(row.order_total_before_paise),
      orderTotalAfterPaise: parsePgBigIntToSafePaise(row.order_total_after_paise),
      isConnectedStore: Boolean(row.is_connected_store),
      pricingContextStatus:
        (row.pricing_context_status as SourcingPricingContextStatus) || 'UNKNOWN_DEFERRED',
      approvalId: row.approval_id ?? null,
      reason: row.reason ?? null,
      actorAdminId: row.actor_admin_id,
      actorName: row.actor_name,
      createdAt: toIso(row.created_at),
    })
  );

  const reconByPurchaseId = new Map<string, PurchasePaymentReconciliation>();
  for (const row of purchasePaymentReconRes.rows) {
    reconByPurchaseId.set(row.purchase_id, {
      status: (row.status as PurchaseReconciliationStatus) || 'NOT_REQUIRED',
      originalTotalPaise: parsePgBigIntToSafePaise(row.original_total_paise),
      revisedAcceptedTotalPaise: parsePgBigIntToSafePaise(row.revised_accepted_total_paise),
      collectedAmountPaise: parsePgBigIntToSafePaise(row.collected_amount_paise),
      overpaymentDeltaPaise: parsePgBigIntToSafePaise(row.overpayment_delta_paise),
      settledOverpaymentPaise: parsePgBigIntToSafePaise(row.settled_overpayment_paise),
      reconciledOverpaymentPaise: parsePgBigIntToSafePaise(row.reconciled_overpayment_paise),
      remainingUnreconciledPaise: parsePgBigIntToSafePaise(row.remaining_unreconciled_paise),
      effectiveNetCollectedPaise: parsePgBigIntToSafePaise(row.effective_net_collected_paise),
      additionalAmountDuePaise: parsePgBigIntToSafePaise(row.additional_amount_due_paise),
      reconciledVia:
        row.reconciled_via === 'MANUAL_SETTLEMENT' || row.reconciled_via === 'RECORD_REFUND'
          ? row.reconciled_via
          : null,
      reconciliationReference: row.reconciliation_reference ?? null,
      reconciliationNotes: row.reconciliation_notes ?? null,
      flaggedAt: row.flagged_at ? toIso(row.flagged_at) : null,
      flaggedByAdminId: row.flagged_by_admin_id ?? null,
      flaggedByAdminName: row.flagged_by_admin_name ?? null,
      reconciledAt: row.reconciled_at ? toIso(row.reconciled_at) : null,
      reconciledByAdminId: row.reconciled_by_admin_id ?? null,
      reconciledByAdminName: row.reconciled_by_admin_name ?? null,
      history: Array.isArray(row.history)
        ? (row.history as PurchaseReconciliationHistoryEntry[])
        : [],
    });
  }

  const sourcesByPurchaseId = new Map<string, PurchaseItemSourceRecord[]>();
  for (const src of purchaseItemSources) {
    const list = sourcesByPurchaseId.get(src.purchaseId) ?? [];
    list.push(src);
    sourcesByPurchaseId.set(src.purchaseId, list);
  }

  const productExtById = new Map(productExtRes.rows.map((r) => [r.product_id, r]));
  const serviceExtById = new Map(serviceExtRes.rows.map((r) => [r.service_id, r]));

  const offeredProductIdsByStore = new Map<string, string[]>();
  for (const off of storeProductOfferings) {
    const arr = offeredProductIdsByStore.get(off.storeId) ?? [];
    if (!arr.includes(off.productId)) arr.push(off.productId);
    offeredProductIdsByStore.set(off.storeId, arr);
  }
  const offeredServiceIdsByStore = new Map<string, string[]>();
  for (const off of storeServiceOfferings) {
    const arr = offeredServiceIdsByStore.get(off.storeId) ?? [];
    if (!arr.includes(off.serviceId)) arr.push(off.serviceId);
    offeredServiceIdsByStore.set(off.storeId, arr);
  }

  const stores: StoreRecord[] = adminStoresRes.rows.map((row) => {
    const rawStatus = typeof row.status === 'string' ? row.status : null;
    const status: StoreLifecycleStatus =
      rawStatus === 'DRAFT' ||
      rawStatus === 'ACTIVE' ||
      rawStatus === 'TEMPORARILY_DISABLED' ||
      rawStatus === 'INACTIVE'
        ? rawStatus
        : backfillLegacyStoreStatus(Boolean(row.is_active));

    return {
      id: row.id,
      name: row.name,
      code: row.code,
      branchIdentifier: row.branch_identifier || '',
      ownerContactName: row.owner_contact_name || '',
      phone: row.phone || '',
      email: row.email || '',
      address: row.address || '',
      latitude: Number(row.latitude) || 0,
      longitude: Number(row.longitude) || 0,
      storeType: row.store_type || '',
      registrationType: row.registration_type || null,
      registrationNumber: row.registration_number || null,
      description: row.description || '',
      status,
      statusReason: row.status_reason || null,
      statusUpdatedAt: row.status_updated_at ? toIso(row.status_updated_at) : null,
      statusUpdatedBy: row.status_updated_by || null,
      activatedAt: row.activated_at ? toIso(row.activated_at) : null,
      activatedBy: row.activated_by || null,
      onboardedByAdminId: row.onboarded_by_admin_id || null,
      qrIdentifier: row.qr_identifier || null,
      isActive: syncStoreIsActive(status),
      productIds: offeredProductIdsByStore.get(row.id) ?? [],
      serviceIds: offeredServiceIdsByStore.get(row.id) ?? [],
      createdAt: toIso(row.created_at),
      updatedAt: toIso(row.updated_at),
    };
  });

  const customers: CustomerRecord[] = customersRes.rows.map((row) => ({
    id: row.id,
    name: row.name,
    mobile: row.mobile || '',
    email: row.email || null,
    status: row.deleted_at ? 'INACTIVE' : 'ACTIVE',
    registeredAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
    addresses: addressesByCustomer.get(row.id) || [],
  }));

  const productCategories: ProductCategoryRecord[] = productCatsRes.rows.map((row) => ({
    id: row.id,
    name: row.name,
    description: row.description || '',
    imageUrl: row.image_asset_id ? assetUrlById.get(row.image_asset_id) || null : null,
    displayOrder: Number(row.display_order) || 0,
    isActive: Boolean(row.is_active),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  }));

  const products: ProductRecord[] = productsRes.rows.map((row) => {
    const meta = getMeta('product', row.id);
    const ext = productExtById.get(row.id);
    const trackInventory = Boolean(meta.trackInventory);
    const stockQuantity = typeof meta.stockQuantity === 'number' ? meta.stockQuantity : 0;
    const lowStockThreshold =
      typeof meta.lowStockThreshold === 'number'
        ? meta.lowStockThreshold
        : settings.defaultLowStockThreshold;
    const isActive = Boolean(row.is_active);
    const isAvailable =
      Boolean(row.is_available) && isActive && (!trackInventory || stockQuantity > 0);
    const imageUrls = productImagesById.get(row.id) ?? [];
    const mrpApplicable = Boolean(ext?.mrp_applicable);
    const mrpPaise =
      mrpApplicable && ext?.mrp_paise !== null && ext?.mrp_paise !== undefined
        ? parsePgBigIntToSafePaise(ext.mrp_paise, 'mrp_paise', { allowZero: false })
        : null;

    return {
      id: row.id,
      name: row.name,
      description: row.description || '',
      imageUrl: imageUrls[0] ?? null,
      imageUrls,
      categoryId: row.category_id,
      price: Number(row.price) || 0,
      brand: typeof ext?.brand === 'string' ? ext.brand : '',
      variant: typeof ext?.variant === 'string' ? ext.variant : '',
      packSize: typeof ext?.pack_size === 'string' && ext.pack_size ? ext.pack_size : row.unit || 'unit',
      mrpApplicable,
      mrpValue: mrpPaise !== null ? paiseToRupeesNumber(mrpPaise) : null,
      attributes:
        ext?.attributes && typeof ext.attributes === 'object'
          ? (ext.attributes as Record<string, string>)
          : {},
      unitType: row.quantity_model === 'FIXED' ? 'FIXED_UNIT' : 'QUANTITY_BASED',
      unitLabel: row.unit || 'unit',
      quantityStep: Number(row.quantity_increment) || 1,
      isAvailable,
      isActive,
      isPerishable: Boolean(row.is_perishable),
      trackInventory,
      stockQuantity,
      lowStockThreshold,
      createdAt: toIso(row.created_at),
      updatedAt: toIso(row.updated_at),
    };
  });
  const productById = new Map(products.map((p) => [p.id, p]));

  const serviceCategories: ServiceCategoryRecord[] = serviceCatsRes.rows.map((row) => ({
    id: row.id,
    name: row.name,
    description: row.description || '',
    imageUrl: row.image_asset_id ? assetUrlById.get(row.image_asset_id) || null : null,
    displayOrder: Number(row.display_order) || 0,
    isActive: Boolean(row.is_active),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  }));

  const services: ServiceRecord[] = servicesRes.rows.map((row) => {
    const meta = getMeta('service', row.id);
    const ext = serviceExtById.get(row.id);
    const durationNum = row.estimated_duration
      ? Number.parseInt(String(row.estimated_duration), 10) || 60
      : 60;
    const imageUrls = serviceImagesById.get(row.id) ?? [];
    const extInclusions = Array.isArray(ext?.inclusions)
      ? (ext.inclusions as string[])
      : [];
    const pgInclusions = Array.isArray(row.inclusions)
      ? (row.inclusions as string[])
      : [];
    const inclusions = extInclusions.length > 0 ? extInclusions : pgInclusions;
    const exclusions = Array.isArray(ext?.exclusions)
      ? (ext.exclusions as string[])
      : [];

    return {
      id: row.id,
      name: row.name,
      description: row.description || '',
      imageUrl: imageUrls[0] ?? null,
      imageUrls,
      categoryId: row.category_id,
      price: Number(row.service_charge) || 0,
      durationMinutes: durationNum,
      scope: typeof ext?.scope === 'string' ? ext.scope : '',
      inclusions,
      exclusions,
      conditions:
        typeof ext?.conditions === 'string'
          ? ext.conditions
          : typeof row.requirements === 'string'
            ? row.requirements
            : null,
      attributes:
        ext?.attributes && typeof ext.attributes === 'object'
          ? (ext.attributes as Record<string, string>)
          : {},
      isAvailable: typeof meta.isAvailable === 'boolean' ? meta.isAvailable : Boolean(row.is_active),
      isActive: Boolean(row.is_active),
      confirmationMode: meta.confirmationMode === 'INSTANT' ? 'INSTANT' : 'MANUAL_REVIEW',
      createdAt: toIso(row.created_at),
      updatedAt: toIso(row.updated_at),
    };
  });

  const latestBookingCancel = new Map<string, { status: string; reason: string | null }>();
  for (const row of bookingCancelRes.rows) {
    if (!latestBookingCancel.has(row.booking_id)) {
      latestBookingCancel.set(row.booking_id, { status: row.status, reason: row.reason });
    }
  }
  const latestPurchaseCancel = new Map<string, { status: string; reason: string | null }>();
  for (const row of purchaseCancelRes.rows) {
    if (!latestPurchaseCancel.has(row.purchase_id)) {
      latestPurchaseCancel.set(row.purchase_id, { status: row.status, reason: row.reason });
    }
  }
  const latestRecurringCancel = new Map<string, { status: string; reason: string | null }>();
  for (const row of recurringCancelRes.rows) {
    if (!latestRecurringCancel.has(row.recurring_order_id)) {
      latestRecurringCancel.set(row.recurring_order_id, {
        status: row.status,
        reason: row.reason,
      });
    }
  }

  const bookings: BookingRecord[] = bookingsRes.rows.map((row) => {
    const meta = getMeta('booking', row.id);
    const cancelReq = latestBookingCancel.get(row.id);
    return {
      id: row.id,
      reference: row.reference || `BK-${row.id.slice(0, 8).toUpperCase()}`,
      customerId: row.customer_id,
      serviceId: row.service_id,
      storeId: typeof meta.storeId === 'string' ? meta.storeId : null,
      bookingDate: toDateYmd(row.preferred_date),
      preferredTime: row.preferred_time || '10:00 - 12:00',
      previousPreferredTime:
        typeof meta.previousPreferredTime === 'string' ? meta.previousPreferredTime : null,
      addressSnapshot: formatAddressSnapshot(row.address_snapshot),
      status: pgBookingStatusToAdmin(row.status),
      cancellationRequest: pgCancelStatusToAdmin(cancelReq?.status),
      cancellationReason: cancelReq?.reason || null,
      rejectionReason: typeof meta.rejectionReason === 'string' ? meta.rejectionReason : null,
      customerNotes: typeof meta.customerNotes === 'string' ? meta.customerNotes : '',
      internalNotes: typeof meta.internalNotes === 'string' ? meta.internalNotes : '',
      statusHistory: Array.isArray(meta.statusHistory)
        ? (meta.statusHistory as BookingRecord['statusHistory'])
        : [],
      sourcingStatus:
        typeof meta.sourcingStatus === 'string'
          ? (meta.sourcingStatus as OrderSourcingStatus)
          : undefined,
      originalStoreId:
        typeof meta.originalStoreId === 'string' || meta.originalStoreId === null
          ? meta.originalStoreId
          : undefined,
      currentOfferingId:
        typeof meta.currentOfferingId === 'string' || meta.currentOfferingId === null
          ? meta.currentOfferingId
          : undefined,
      originalAcceptedPricePaise:
        typeof meta.originalAcceptedPricePaise === 'number'
          ? meta.originalAcceptedPricePaise
          : undefined,
      acceptedPricePaise:
        typeof meta.acceptedPricePaise === 'number' ? meta.acceptedPricePaise : undefined,
      currentPricePaise:
        typeof meta.currentPricePaise === 'number' ? meta.currentPricePaise : undefined,
      pendingApprovalId:
        typeof meta.pendingApprovalId === 'string' || meta.pendingApprovalId === null
          ? meta.pendingApprovalId
          : undefined,
      createdAt: toIso(row.created_at),
      updatedAt: toIso(row.updated_at),
    };
  });

  const purchases: PurchaseRecord[] = purchasesRes.rows.map((row) => {
    const meta = getMeta('purchase', row.id);
    const prod = productById.get(row.product_id);
    const cancelReq = latestPurchaseCancel.get(row.id);
    const qty = Number(row.quantity) || 1;
    const unitPrice = Number(row.unit_price_snapshot) || 0;
    const totalAmount = Number(row.total_price_snapshot) || qty * unitPrice;
    const savedItemRefs = Array.isArray(meta.itemRefs)
      ? (meta.itemRefs as Array<{ productId?: string; itemRef?: string | null }>)
      : [];
    const persistedSources = sourcesByPurchaseId.get(row.id) ?? [];
    const firstItemRef =
      savedItemRefs[0]?.itemRef ||
      persistedSources.find((s) => s.productId === row.product_id)?.purchaseItemRef ||
      undefined;
    const recon = reconByPurchaseId.get(row.id);

    return {
      id: row.id,
      reference: row.reference || `PO-${row.id.slice(0, 8).toUpperCase()}`,
      customerId: row.customer_id,
      recurringOrderId: row.recurring_order_id || null,
      items: [
        {
          itemRef: firstItemRef,
          productId: row.product_id,
          productName: row.product_name_snapshot || prod?.name || 'Product',
          quantity: qty,
          unitPrice,
          unitLabel: row.unit_snapshot || prod?.unitLabel || 'unit',
          subtotal: totalAmount,
        },
      ],
      totalAmount,
      originalTotalAmount: totalAmount,
      revisedAcceptedTotalAmount: recon
        ? paiseToRupeesNumber(recon.revisedAcceptedTotalPaise)
        : undefined,
      paymentReconciliation: recon,
      deliveryAddress: formatAddressSnapshot(row.address_snapshot),
      preferredSlot: row.delivery_slot ? String(row.delivery_slot) : '08:00',
      paymentStatus: (meta.paymentStatus as PaymentStatus) || 'PENDING',
      paymentMethod: (meta.paymentMethod as OfflinePaymentMethod | null) ?? null,
      paymentAmount: typeof meta.paymentAmount === 'number' ? meta.paymentAmount : null,
      paymentReference: typeof meta.paymentReference === 'string' ? meta.paymentReference : null,
      paymentDate: typeof meta.paymentDate === 'string' ? meta.paymentDate : null,
      paymentUpdatedBy: typeof meta.paymentUpdatedBy === 'string' ? meta.paymentUpdatedBy : null,
      refundStatus: typeof meta.refundStatus === 'string' ? meta.refundStatus : null,
      refundNotes: typeof meta.refundNotes === 'string' ? meta.refundNotes : null,
      fulfilmentStatus: pgPurchaseStatusToAdmin(
        row.status,
        typeof meta.fulfilmentStatus === 'string' ? meta.fulfilmentStatus : undefined
      ),
      deliveryNotes: typeof meta.deliveryNotes === 'string' ? meta.deliveryNotes : '',
      failedReason: typeof meta.failedReason === 'string' ? meta.failedReason : null,
      cancellationRequest: pgCancelStatusToAdmin(cancelReq?.status),
      cancellationReason: cancelReq?.reason || null,
      stockRestored: Boolean(meta.stockRestored),
      internalNotes: typeof meta.internalNotes === 'string' ? meta.internalNotes : '',
      createdAt: toIso(row.created_at),
      updatedAt: toIso(row.updated_at),
    };
  });

  const recurringOrders: RecurringOrderRecord[] = recurringRes.rows.map((row) => {
    const meta = getMeta('recurring', row.id);
    const prod = productById.get(row.product_id);
    const cancelReq = latestRecurringCancel.get(row.id);
    const qty = Number(row.quantity) || 1;
    const unitPrice = prod?.price ?? 0;
    const pendingReq: RecurringRequestType =
      cancelReq?.status === 'PENDING'
        ? 'CANCEL_REQUESTED'
        : ((meta.pendingRequest as RecurringRequestType) || 'NONE');

    return {
      id: row.id,
      reference: row.reference || `RO-${row.id.slice(0, 8).toUpperCase()}`,
      customerId: row.customer_id,
      items: [
        {
          productId: row.product_id,
          productName: prod?.name || 'Product',
          quantity: qty,
          unitPrice,
          unitLabel: row.unit_snapshot || prod?.unitLabel || 'unit',
          subtotal: qty * unitPrice,
        },
      ],
      schedule: (row.frequency as RecurringSchedule) || 'DAILY',
      startDate: toDateYmd(row.start_date),
      endDate: row.end_date ? toDateYmd(row.end_date) : null,
      nextDeliveryDate:
        typeof meta.nextDeliveryDate === 'string'
          ? meta.nextDeliveryDate
          : toDateYmd(row.start_date),
      status: (row.status as RecurringStatus) || 'ACTIVE',
      pendingRequest: pendingReq,
      requestReason:
        cancelReq?.reason ||
        (typeof meta.requestReason === 'string' ? meta.requestReason : null),
      deliveryHistory: Array.isArray(meta.deliveryHistory)
        ? (meta.deliveryHistory as RecurringOrderRecord['deliveryHistory'])
        : [],
      internalNotes: typeof meta.internalNotes === 'string' ? meta.internalNotes : '',
      createdAt: toIso(row.created_at),
      updatedAt: toIso(row.updated_at),
    };
  });

  const customRequests: CustomRequestRecord[] = customReqRes.rows.map((row) => {
    const meta = getMeta('custom_request', row.id);
    return {
      id: row.id,
      reference: row.reference || `CR-${row.id.slice(0, 8).toUpperCase()}`,
      customerId: row.customer_id,
      description: row.description || '',
      status: pgCustomRequestStatusToAdmin(
        row.status,
        typeof meta.status === 'string' ? meta.status : undefined
      ),
      proposedPrice: typeof meta.proposedPrice === 'number' ? meta.proposedPrice : null,
      rejectionReason: typeof meta.rejectionReason === 'string' ? meta.rejectionReason : null,
      internalNotes: typeof meta.internalNotes === 'string' ? meta.internalNotes : '',
      communications: Array.isArray(meta.communications)
        ? (meta.communications as CustomRequestRecord['communications'])
        : [],
      createdAt: toIso(row.created_at),
      updatedAt: toIso(row.updated_at),
    };
  });

  const banners: BannerRecord[] = bannersRes.rows.map((row) => {
    const meta = getMeta('banner', row.id);
    return {
      id: row.id,
      title: row.title,
      description: row.description || '',
      imageUrl: row.image_asset_id ? assetUrlById.get(row.image_asset_id) || '' : '',
      destination:
        typeof meta.destination === 'string' ? meta.destination : row.cta_label || '/',
      displayOrder: Number(row.display_order) || 0,
      startDate: typeof meta.startDate === 'string' ? meta.startDate : toDateYmd(row.created_at),
      endDate: typeof meta.endDate === 'string' ? meta.endDate : '2027-12-31',
      status: row.is_active ? 'PUBLISHED' : 'DRAFT',
      createdAt: toIso(row.created_at),
      updatedAt: toIso(row.updated_at),
    };
  });

  const offerProductsMap = new Map<string, string[]>();
  for (const row of offerProductsRes.rows) {
    const arr = offerProductsMap.get(row.offer_id) || [];
    arr.push(row.product_id);
    offerProductsMap.set(row.offer_id, arr);
  }
  const offerServicesMap = new Map<string, string[]>();
  for (const row of offerServicesRes.rows) {
    const arr = offerServicesMap.get(row.offer_id) || [];
    arr.push(row.service_id);
    offerServicesMap.set(row.offer_id, arr);
  }

  const offers: OfferRecord[] = offersRes.rows.map((row) => ({
    id: row.id,
    name: row.title,
    description: row.description || '',
    imageUrl: row.image_asset_id ? assetUrlById.get(row.image_asset_id) || null : null,
    startDate: toDateYmd(row.start_date),
    endDate: toDateYmd(row.end_date),
    eligibility: row.eligibility || '',
    applicableProductIds: offerProductsMap.get(row.id) || [],
    applicableServiceIds: offerServicesMap.get(row.id) || [],
    isActive: Boolean(row.is_active && row.is_published),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  }));

  const notifications: NotificationRecord[] = adminCampaignsRes.rows.map((row) => ({
    id: row.id,
    title: row.title,
    message: row.message,
    targetAudience:
      row.target_audience === 'SELECTED_CUSTOMERS' ? 'SELECTED_CUSTOMERS' : 'ALL_CUSTOMERS',
    targetCustomerIds: Array.isArray(row.target_customer_ids)
      ? (row.target_customer_ids as string[])
      : [],
    recipientCount: Number(row.recipient_count) || 0,
    sentByAdminId: row.sent_by_admin_id,
    sentByName: row.sent_by_name,
    deliveryStatus: row.delivery_status || 'SENT',
    createdAt: toIso(row.created_at),
  }));

  const faqs: FaqEntryRecord[] = faqsRes.rows.map((row) => ({
    id: row.id,
    question: row.question,
    answer: row.answer,
    displayOrder: Number(row.display_order) || 0,
    status: row.is_active ? 'PUBLISHED' : 'DRAFT',
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  }));

  const scRow = supportConfigRes.rows[0];
  const contactExtra = (settingsPayload?.contactExtra || {}) as Record<string, unknown>;
  const contactInfo: ContactInfoRecord = {
    phone: scRow?.phone_number || '',
    email: typeof contactExtra.email === 'string' ? contactExtra.email : 'support@zetaassist.com',
    supportHours: scRow?.support_hours || '6:00 AM - 8:00 PM',
    supportNote: typeof contactExtra.supportNote === 'string' ? contactExtra.supportNote : '',
    status: (contactExtra.status as PublicationStatus) || 'PUBLISHED',
    updatedAt: scRow?.updated_at ? toIso(scRow.updated_at) : new Date().toISOString(),
  };

  const stockAdjustments: StockAdjustmentRecord[] = adminStockAdjRes.rows.map((row) => ({
    id: row.id,
    productId: row.product_id,
    productName: row.product_name,
    type: (row.adjustment_type as StockAdjustmentType) || 'ADDITION',
    quantityDelta: Number(row.quantity_delta) || 0,
    previousStock: Number(row.previous_stock) || 0,
    newStock: Number(row.new_stock) || 0,
    reason: row.reason,
    actorAdminId: row.actor_admin_id,
    actorName: row.actor_name,
    createdAt: toIso(row.created_at),
  }));

  return {
    meta: {
      version: 1,
      superAdminClaimed,
      dataSourceMode: 'POSTGRESQL_LIVE',
      stageCOfferingsBackfilled: true,
    },
    adminUsers,
    adminSessions,
    customers,
    stores,
    productCategories,
    products,
    serviceCategories,
    services,
    storeProductOfferings,
    storeServiceOfferings,
    offeringAuditHistory,
    storeTermsVersions,
    storeTermsAcceptances,
    bookings,
    purchases,
    purchaseItemSources,
    orderPriceApprovals,
    orderSourcingHistory,
    recurringOrders,
    customRequests,
    stockAdjustments,
    banners,
    offers,
    notifications,
    faqs,
    contactInfo,
    mediaAssets,
    auditLogs,
    settings,
  };
}

function stableJson(value: unknown): string {
  return JSON.stringify(value);
}

async function upsertMeta(
  client: PoolClient,
  entityType: string,
  entityId: string,
  payload: Record<string, unknown>
): Promise<void> {
  await client.query(
    `INSERT INTO public.admin_entity_meta (entity_type, entity_id, payload, updated_at)
     VALUES ($1, $2, $3::jsonb, NOW())
     ON CONFLICT (entity_type, entity_id)
     DO UPDATE SET payload = $3::jsonb, updated_at = NOW()`,
    [entityType, entityId, JSON.stringify(payload)]
  );
}

async function resolveFileAssetIdForUrl(
  client: PoolClient,
  imageUrl: string | null,
  mediaAssets: MediaAssetRecord[]
): Promise<string | null> {
  if (!imageUrl) return null;
  const matched = mediaAssets.find((m) => m.url === imageUrl);
  if (matched && isUuid(matched.id)) {
    return matched.id;
  }
  const existing = await client.query(
    `SELECT id FROM public.file_assets WHERE storage_key = $1 LIMIT 1`,
    [imageUrl]
  );
  if (existing.rows[0]?.id) return existing.rows[0].id;
  if (imageUrl.startsWith('http://') || imageUrl.startsWith('https://')) {
    const newId = crypto.randomUUID();
    await client.query(
      `INSERT INTO public.file_assets (id, storage_key, original_filename, mime_type, size_bytes, visibility, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, 'PUBLIC', NOW(), NOW())`,
      [newId, imageUrl, 'external-image', 'image/png', 0]
    );
    return newId;
  }
  return null;
}

/**
 * Transactionally writes only changed/inserted/deleted records back to live PostgreSQL.
 * Strictly parameterized SQL; never alters existing customer tables.
 */
export async function syncStateToPostgres(
  prev: ZetaDatabaseState,
  next: ZetaDatabaseState
): Promise<void> {
  const pool = getPgPool();
  await ensureAdminTables(pool);
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // 1. Admin Users
    const prevAdminMap = new Map(prev.adminUsers.map((u) => [u.id, u]));
    for (const u of next.adminUsers) {
      const p = prevAdminMap.get(u.id);
      if (!p || stableJson(p) !== stableJson(u)) {
        await client.query(
          `INSERT INTO public.admin_users (id, name, email, password_hash, role, status, last_login_at, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           ON CONFLICT (id) DO UPDATE SET
             name = EXCLUDED.name,
             email = EXCLUDED.email,
             password_hash = EXCLUDED.password_hash,
             role = EXCLUDED.role,
             status = EXCLUDED.status,
             last_login_at = EXCLUDED.last_login_at,
             updated_at = EXCLUDED.updated_at`,
          [
            u.id,
            u.name,
            u.email,
            u.passwordHash,
            u.role,
            u.status,
            u.lastLoginAt,
            u.createdAt,
            u.updatedAt,
          ]
        );
      }
    }

    // 2. Admin Sessions
    const prevSesMap = new Map(prev.adminSessions.map((s) => [s.id, s]));
    for (const s of next.adminSessions) {
      const p = prevSesMap.get(s.id);
      if (!p || stableJson(p) !== stableJson(s)) {
        await client.query(
          `INSERT INTO public.admin_sessions (id, admin_user_id, token_hash, expires_at, revoked_at, created_at)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (id) DO UPDATE SET
             revoked_at = EXCLUDED.revoked_at,
             expires_at = EXCLUDED.expires_at`,
          [s.id, s.adminUserId, s.tokenHash, s.expiresAt, s.revokedAt, s.createdAt]
        );
      }
    }

    // 3. Audit Logs (append-only)
    const prevAuditIds = new Set(prev.auditLogs.map((a) => a.id));
    for (const a of next.auditLogs) {
      if (!prevAuditIds.has(a.id)) {
        await client.query(
          `INSERT INTO public.admin_audit_logs
             (id, actor_admin_id, actor_name, actor_role, action, module, record_id, previous_value, updated_value, remarks, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10, $11)
           ON CONFLICT (id) DO NOTHING`,
          [
            a.id,
            a.actorAdminId,
            a.actorName,
            a.actorRole,
            a.action,
            a.module,
            a.recordId,
            a.previousValue !== null ? JSON.stringify(a.previousValue) : null,
            a.updatedValue !== null ? JSON.stringify(a.updatedValue) : null,
            a.remarks,
            a.createdAt,
          ]
        );
      }
    }

    // 4. Settings + Contact Info
    if (
      stableJson(prev.settings) !== stableJson(next.settings) ||
      prev.meta.superAdminClaimed !== next.meta.superAdminClaimed ||
      stableJson(prev.contactInfo) !== stableJson(next.contactInfo)
    ) {
      const payload = {
        superAdminClaimed: next.meta.superAdminClaimed,
        settings: next.settings,
        contactExtra: {
          email: next.contactInfo.email,
          supportNote: next.contactInfo.supportNote,
          status: next.contactInfo.status,
        },
      };
      await client.query(
        `INSERT INTO public.admin_settings (singleton_key, payload, updated_at)
         VALUES ('default', $1::jsonb, NOW())
         ON CONFLICT (singleton_key) DO UPDATE SET payload = $1::jsonb, updated_at = NOW()`,
        [JSON.stringify(payload)]
      );
    }

    if (stableJson(prev.contactInfo) !== stableJson(next.contactInfo)) {
      const scExist = await client.query('SELECT id FROM public.support_configurations LIMIT 1');
      if (scExist.rows[0]?.id) {
        await client.query(
          `UPDATE public.support_configurations
           SET phone_number = $1, support_hours = $2, updated_at = NOW()
           WHERE id = $3`,
          [next.contactInfo.phone, next.contactInfo.supportHours, scExist.rows[0].id]
        );
      } else {
        await client.query(
          `INSERT INTO public.support_configurations (id, singleton_key, phone_number, whatsapp_number, support_hours, updated_at)
           VALUES ($1, 'default', $2, $2, $3, NOW())`,
          [crypto.randomUUID(), next.contactInfo.phone, next.contactInfo.supportHours]
        );
      }
    }

    // 5. Media Assets
    const prevMediaIds = new Set(prev.mediaAssets.map((m) => m.id));
    for (const m of next.mediaAssets) {
      if (!prevMediaIds.has(m.id)) {
        const assetId = isUuid(m.id) ? m.id : crypto.randomUUID();
        m.id = assetId;
        await client.query(
          `INSERT INTO public.file_assets
             (id, storage_key, original_filename, mime_type, size_bytes, visibility, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, 'PUBLIC', $6, $6)
           ON CONFLICT (id) DO NOTHING`,
          [
            assetId,
            `admin-media/${assetId}-${m.fileName}`,
            m.fileName,
            m.mimeType,
            m.sizeBytes,
            m.createdAt,
          ]
        );
        await client.query(
          `INSERT INTO public.admin_media_blobs (file_asset_id, checksum, data_url, uploaded_by_id, uploaded_by_name, created_at)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (file_asset_id) DO NOTHING`,
          [assetId, m.checksum, m.url, m.uploadedById, m.uploadedByName, m.createdAt]
        );
      }
    }

    // 6. Customers (soft activate/deactivate via deleted_at)
    const prevCustMap = new Map(prev.customers.map((c) => [c.id, c]));
    for (const c of next.customers) {
      const p = prevCustMap.get(c.id);
      if (p && p.status !== c.status && isUuid(c.id)) {
        await client.query(
          `UPDATE public.customers SET deleted_at = $1, updated_at = NOW() WHERE id = $2`,
          [c.status === 'INACTIVE' ? new Date().toISOString() : null, c.id]
        );
      }
    }

    // 7. Stores
    const prevStoreMap = new Map(prev.stores.map((s) => [s.id, s]));
    for (const s of next.stores) {
      const p = prevStoreMap.get(s.id);
      if (!p || stableJson(p) !== stableJson(s)) {
        const effectiveIsActive = syncStoreIsActive(s.status);
        await client.query(
          `INSERT INTO public.admin_stores
             (id, name, code, branch_identifier, owner_contact_name, phone, email, address, latitude, longitude,
              store_type, registration_type, registration_number, description, status, status_reason,
              status_updated_at, status_updated_by, activated_at, activated_by, onboarded_by_admin_id,
              qr_identifier, is_active, product_ids, service_ids, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
                   $11, $12, $13, $14, $15, $16,
                   $17, $18, $19, $20, $21,
                   $22, $23, $24::jsonb, $25::jsonb, $26, $27)
           ON CONFLICT (id) DO UPDATE SET
             name = EXCLUDED.name,
             code = EXCLUDED.code,
             branch_identifier = EXCLUDED.branch_identifier,
             owner_contact_name = EXCLUDED.owner_contact_name,
             phone = EXCLUDED.phone,
             email = EXCLUDED.email,
             address = EXCLUDED.address,
             latitude = EXCLUDED.latitude,
             longitude = EXCLUDED.longitude,
             store_type = EXCLUDED.store_type,
             registration_type = EXCLUDED.registration_type,
             registration_number = EXCLUDED.registration_number,
             description = EXCLUDED.description,
             status = EXCLUDED.status,
             status_reason = EXCLUDED.status_reason,
             status_updated_at = EXCLUDED.status_updated_at,
             status_updated_by = EXCLUDED.status_updated_by,
             activated_at = EXCLUDED.activated_at,
             activated_by = EXCLUDED.activated_by,
             onboarded_by_admin_id = EXCLUDED.onboarded_by_admin_id,
             qr_identifier = EXCLUDED.qr_identifier,
             is_active = EXCLUDED.is_active,
             product_ids = EXCLUDED.product_ids,
             service_ids = EXCLUDED.service_ids,
             updated_at = EXCLUDED.updated_at`,
          [
            s.id,
            s.name,
            s.code,
            s.branchIdentifier || '',
            s.ownerContactName || '',
            s.phone,
            s.email,
            s.address,
            s.latitude,
            s.longitude,
            s.storeType || '',
            s.registrationType || null,
            s.registrationNumber || null,
            s.description,
            s.status,
            s.statusReason || null,
            s.statusUpdatedAt || null,
            s.statusUpdatedBy || null,
            s.activatedAt || null,
            s.activatedBy || null,
            s.onboardedByAdminId || null,
            s.qrIdentifier || null,
            effectiveIsActive,
            JSON.stringify(s.productIds),
            JSON.stringify(s.serviceIds),
            s.createdAt,
            s.updatedAt,
          ]
        );
      }
    }

    // 8. Product Categories
    const prevPCatMap = new Map(prev.productCategories.map((c) => [c.id, c]));
    for (const c of next.productCategories) {
      const p = prevPCatMap.get(c.id);
      if (!p || stableJson(p) !== stableJson(c)) {
        const assetId = await resolveFileAssetIdForUrl(client, c.imageUrl, next.mediaAssets);
        if (!p) {
          await client.query(
            `INSERT INTO public.product_categories
               (id, name, description, image_asset_id, display_order, is_active, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [
              c.id,
              c.name,
              c.description || null,
              assetId,
              c.displayOrder,
              c.isActive,
              c.createdAt,
              c.updatedAt,
            ]
          );
        } else {
          await client.query(
            `UPDATE public.product_categories
             SET name = $1, description = $2, image_asset_id = COALESCE($3, image_asset_id),
                 display_order = $4, is_active = $5, updated_at = NOW()
             WHERE id = $6`,
            [c.name, c.description || null, assetId, c.displayOrder, c.isActive, c.id]
          );
        }
      }
    }

    // 9. Products
    const prevProdMap = new Map(prev.products.map((pr) => [pr.id, pr]));
    for (const pr of next.products) {
      const p = prevProdMap.get(pr.id);
      if (!p || stableJson(p) !== stableJson(pr)) {
        const quantityModel = pr.unitType === 'FIXED_UNIT' ? 'FIXED' : 'UNIT';
        const step = pr.quantityStep > 0 ? pr.quantityStep : 1;
        if (!p) {
          await client.query(
            `INSERT INTO public.products
               (id, category_id, name, description, price, unit, quantity_model, quantity_increment, minimum_quantity, is_perishable, recurring_enabled, is_available, is_active, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7::"QuantityModel", $8, $8, $9, true, $10, $11, $12, $13)`,
            [
              pr.id,
              pr.categoryId,
              pr.name,
              pr.description || '',
              pr.price,
              pr.unitLabel || 'unit',
              quantityModel,
              step,
              pr.isPerishable,
              pr.isAvailable,
              pr.isActive,
              pr.createdAt,
              pr.updatedAt,
            ]
          );
        } else {
          await client.query(
            `UPDATE public.products
             SET category_id = $1, name = $2, description = $3, price = $4, unit = $5,
                 quantity_model = CASE WHEN $6 = 'FIXED' THEN 'FIXED'::"QuantityModel"
                                       WHEN quantity_model = 'WEIGHT_VOLUME' THEN 'WEIGHT_VOLUME'::"QuantityModel"
                                       ELSE 'UNIT'::"QuantityModel" END,
                 quantity_increment = $7,
                 is_perishable = $8, is_available = $9, is_active = $10, updated_at = NOW()
             WHERE id = $11`,
            [
              pr.categoryId,
              pr.name,
              pr.description || '',
              pr.price,
              pr.unitLabel || 'unit',
              quantityModel,
              step,
              pr.isPerishable,
              pr.isAvailable,
              pr.isActive,
              pr.id,
            ]
          );
        }
        const nextUrls =
          Array.isArray(pr.imageUrls) && pr.imageUrls.length > 0
            ? pr.imageUrls
            : pr.imageUrl
              ? [pr.imageUrl]
              : [];
        const prevUrls = p
          ? Array.isArray(p.imageUrls) && p.imageUrls.length > 0
            ? p.imageUrls
            : p.imageUrl
              ? [p.imageUrl]
              : []
          : [];
        if (!p || stableJson(prevUrls) !== stableJson(nextUrls)) {
          await client.query('DELETE FROM public.product_images WHERE product_id = $1', [pr.id]);
          for (let idx = 0; idx < nextUrls.length; idx += 1) {
            const assetId = await resolveFileAssetIdForUrl(
              client,
              nextUrls[idx],
              next.mediaAssets
            );
            if (assetId) {
              await client.query(
                `INSERT INTO public.product_images (product_id, file_asset_id, display_order)
                 VALUES ($1, $2, $3)`,
                [pr.id, assetId, idx]
              );
            }
          }
        }
        if (isUuid(pr.id)) {
          let mrpPaise: number | null = null;
          if (pr.mrpApplicable && pr.mrpValue !== null && pr.mrpValue !== undefined) {
            mrpPaise = parseRupeesToPaise(pr.mrpValue, { allowZero: false });
          }
          await client.query(
            `INSERT INTO public.admin_product_catalog_ext
               (product_id, brand, variant, pack_size, mrp_applicable, mrp_paise, attributes, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, NOW())
             ON CONFLICT (product_id) DO UPDATE SET
               brand = EXCLUDED.brand,
               variant = EXCLUDED.variant,
               pack_size = EXCLUDED.pack_size,
               mrp_applicable = EXCLUDED.mrp_applicable,
               mrp_paise = EXCLUDED.mrp_paise,
               attributes = EXCLUDED.attributes,
               updated_at = NOW()`,
            [
              pr.id,
              pr.brand || '',
              pr.variant || '',
              pr.packSize || pr.unitLabel || '',
              Boolean(pr.mrpApplicable),
              mrpPaise,
              JSON.stringify(pr.attributes || {}),
            ]
          );
        }
        await upsertMeta(client, 'product', pr.id, {
          trackInventory: pr.trackInventory,
          stockQuantity: pr.stockQuantity,
          lowStockThreshold: pr.lowStockThreshold,
        });
      }
    }

    // 10. Stock Adjustments
    const prevAdjIds = new Set(prev.stockAdjustments.map((a) => a.id));
    for (const a of next.stockAdjustments) {
      if (!prevAdjIds.has(a.id)) {
        await client.query(
          `INSERT INTO public.admin_stock_adjustments
             (id, product_id, product_name, adjustment_type, quantity_delta, previous_stock, new_stock, reason, actor_admin_id, actor_name, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
           ON CONFLICT (id) DO NOTHING`,
          [
            a.id,
            a.productId,
            a.productName,
            a.type,
            a.quantityDelta,
            a.previousStock,
            a.newStock,
            a.reason,
            a.actorAdminId,
            a.actorName,
            a.createdAt,
          ]
        );
      }
    }

    // 11. Service Categories
    const prevSCatMap = new Map(prev.serviceCategories.map((c) => [c.id, c]));
    for (const c of next.serviceCategories) {
      const p = prevSCatMap.get(c.id);
      if (!p || stableJson(p) !== stableJson(c)) {
        const assetId = await resolveFileAssetIdForUrl(client, c.imageUrl, next.mediaAssets);
        if (!p) {
          await client.query(
            `INSERT INTO public.service_categories
               (id, name, description, image_asset_id, display_order, is_active, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [
              c.id,
              c.name,
              c.description || null,
              assetId,
              c.displayOrder,
              c.isActive,
              c.createdAt,
              c.updatedAt,
            ]
          );
        } else {
          await client.query(
            `UPDATE public.service_categories
             SET name = $1, description = $2, image_asset_id = COALESCE($3, image_asset_id),
                 display_order = $4, is_active = $5, updated_at = NOW()
             WHERE id = $6`,
            [c.name, c.description || null, assetId, c.displayOrder, c.isActive, c.id]
          );
        }
      }
    }

    // 12. Services
    const prevSvcMap = new Map(prev.services.map((s) => [s.id, s]));
    for (const s of next.services) {
      const p = prevSvcMap.get(s.id);
      if (!p || stableJson(p) !== stableJson(s)) {
        const durLabel = `${s.durationMinutes} mins`;
        if (!p) {
          await client.query(
            `INSERT INTO public.services
               (id, category_id, name, description, service_charge, estimated_duration, inclusions, requirements, is_featured, is_active, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, false, $9, $10, $11)`,
            [
              s.id,
              s.categoryId,
              s.name,
              s.description || '',
              s.price,
              durLabel,
              s.inclusions ?? [],
              s.conditions ?? null,
              s.isActive,
              s.createdAt,
              s.updatedAt,
            ]
          );
        } else {
          await client.query(
            `UPDATE public.services
             SET category_id = $1, name = $2, description = $3, service_charge = $4,
                 estimated_duration = $5, inclusions = $6, requirements = $7, is_active = $8, updated_at = NOW()
             WHERE id = $9`,
            [
              s.categoryId,
              s.name,
              s.description || '',
              s.price,
              durLabel,
              s.inclusions ?? [],
              s.conditions ?? null,
              s.isActive,
              s.id,
            ]
          );
        }
        const nextUrls =
          Array.isArray(s.imageUrls) && s.imageUrls.length > 0
            ? s.imageUrls
            : s.imageUrl
              ? [s.imageUrl]
              : [];
        const prevUrls = p
          ? Array.isArray(p.imageUrls) && p.imageUrls.length > 0
            ? p.imageUrls
            : p.imageUrl
              ? [p.imageUrl]
              : []
          : [];
        if (!p || stableJson(prevUrls) !== stableJson(nextUrls)) {
          await client.query('DELETE FROM public.service_images WHERE service_id = $1', [s.id]);
          for (let idx = 0; idx < nextUrls.length; idx += 1) {
            const assetId = await resolveFileAssetIdForUrl(
              client,
              nextUrls[idx],
              next.mediaAssets
            );
            if (assetId) {
              await client.query(
                `INSERT INTO public.service_images (service_id, file_asset_id, display_order)
                 VALUES ($1, $2, $3)`,
                [s.id, assetId, idx]
              );
            }
          }
        }
        if (isUuid(s.id)) {
          await client.query(
            `INSERT INTO public.admin_service_catalog_ext
               (service_id, scope, inclusions, exclusions, conditions, attributes, updated_at)
             VALUES ($1, $2, $3::jsonb, $4::jsonb, $5, $6::jsonb, NOW())
             ON CONFLICT (service_id) DO UPDATE SET
               scope = EXCLUDED.scope,
               inclusions = EXCLUDED.inclusions,
               exclusions = EXCLUDED.exclusions,
               conditions = EXCLUDED.conditions,
               attributes = EXCLUDED.attributes,
               updated_at = NOW()`,
            [
              s.id,
              s.scope || '',
              JSON.stringify(s.inclusions ?? []),
              JSON.stringify(s.exclusions ?? []),
              s.conditions ?? null,
              JSON.stringify(s.attributes || {}),
            ]
          );
        }
        await upsertMeta(client, 'service', s.id, {
          confirmationMode: s.confirmationMode,
          isAvailable: s.isAvailable,
        });
      }
    }

    // 13. Bookings
    const prevBookMap = new Map(prev.bookings.map((b) => [b.id, b]));
    for (const b of next.bookings) {
      const p = prevBookMap.get(b.id);
      if (p && stableJson(p) !== stableJson(b) && isUuid(b.id)) {
        await client.query(
          `UPDATE public.bookings
           SET status = $1::"BookingStatus", preferred_date = $2::date, preferred_time = $3, updated_at = NOW()
           WHERE id = $4`,
          [adminBookingStatusToPg(b.status), b.bookingDate, b.preferredTime, b.id]
        );
        if (p.cancellationRequest !== b.cancellationRequest) {
          const pgCancel = adminCancelStatusToPg(b.cancellationRequest);
          if (pgCancel) {
            await client.query(
              `UPDATE public.booking_cancellation_requests
               SET status = $1::"CancellationRequestStatus", reviewed_at = NOW()
               WHERE booking_id = $2 AND status = 'PENDING'`,
              [pgCancel, b.id]
            );
          }
        }
        await upsertMeta(client, 'booking', b.id, {
          storeId: b.storeId,
          previousPreferredTime: b.previousPreferredTime,
          rejectionReason: b.rejectionReason,
          customerNotes: b.customerNotes,
          internalNotes: b.internalNotes,
          statusHistory: b.statusHistory,
          sourcingStatus: b.sourcingStatus,
          originalStoreId: b.originalStoreId,
          currentOfferingId: b.currentOfferingId,
          originalAcceptedPricePaise: b.originalAcceptedPricePaise,
          acceptedPricePaise: b.acceptedPricePaise,
          currentPricePaise: b.currentPricePaise,
          pendingApprovalId: b.pendingApprovalId,
        });
      }
    }

    // 14. Purchases
    const prevPurchMap = new Map(prev.purchases.map((o) => [o.id, o]));
    for (const o of next.purchases) {
      const p = prevPurchMap.get(o.id);
      if (p && stableJson(p) !== stableJson(o) && isUuid(o.id)) {
        const pgSlot = normalizeDeliverySlotForPg(o.preferredSlot);
        await client.query(
          `UPDATE public.purchases
           SET status = $1::"PurchaseStatus",
               delivery_slot = COALESCE($2::"DeliverySlot", delivery_slot), updated_at = NOW()
           WHERE id = $3`,
          [adminFulfilmentToPgPurchase(o.fulfilmentStatus), pgSlot, o.id]
        );
        if (p.cancellationRequest !== o.cancellationRequest) {
          const pgCancel = adminCancelStatusToPg(o.cancellationRequest);
          if (pgCancel) {
            await client.query(
              `UPDATE public.purchase_cancellation_requests
               SET status = $1::"CancellationRequestStatus", reviewed_at = NOW()
               WHERE purchase_id = $2 AND status = 'PENDING'`,
              [pgCancel, o.id]
            );
          }
        }
        await upsertMeta(client, 'purchase', o.id, {
          fulfilmentStatus: o.fulfilmentStatus,
          paymentStatus: o.paymentStatus,
          paymentMethod: o.paymentMethod,
          paymentAmount: o.paymentAmount,
          paymentReference: o.paymentReference,
          paymentDate: o.paymentDate,
          paymentUpdatedBy: o.paymentUpdatedBy,
          refundStatus: o.refundStatus,
          refundNotes: o.refundNotes,
          deliveryNotes: o.deliveryNotes,
          failedReason: o.failedReason,
          stockRestored: o.stockRestored,
          internalNotes: o.internalNotes,
          itemRefs: o.items.map((it) => ({
            productId: it.productId,
            itemRef: it.itemRef ?? null,
          })),
        });
      }
    }

    // 15. Recurring Orders
    const prevRecMap = new Map(prev.recurringOrders.map((r) => [r.id, r]));
    for (const r of next.recurringOrders) {
      const p = prevRecMap.get(r.id);
      if (p && stableJson(p) !== stableJson(r) && isUuid(r.id)) {
        await client.query(
          `UPDATE public.recurring_orders
           SET status = $1::"RecurringOrderStatus", updated_at = NOW()
           WHERE id = $2`,
          [r.status, r.id]
        );
        if (p.pendingRequest === 'CANCEL_REQUESTED' && r.pendingRequest === 'NONE') {
          const pgStatus = r.status === 'CANCELLED' ? 'APPROVED' : 'DECLINED';
          await client.query(
            `UPDATE public.recurring_order_cancellation_requests
             SET status = $1::"CancellationRequestStatus", reviewed_at = NOW()
             WHERE recurring_order_id = $2 AND status = 'PENDING'`,
            [pgStatus, r.id]
          );
        }
        await upsertMeta(client, 'recurring', r.id, {
          nextDeliveryDate: r.nextDeliveryDate,
          pendingRequest: r.pendingRequest,
          requestReason: r.requestReason,
          deliveryHistory: r.deliveryHistory,
          internalNotes: r.internalNotes,
        });
      }
    }

    // 16. Custom Requests
    const prevCrMap = new Map(prev.customRequests.map((c) => [c.id, c]));
    for (const c of next.customRequests) {
      const p = prevCrMap.get(c.id);
      if (p && stableJson(p) !== stableJson(c) && isUuid(c.id)) {
        await client.query(
          `UPDATE public.custom_requests
           SET status = $1::"CustomRequestStatus", updated_at = NOW()
           WHERE id = $2`,
          [adminCustomRequestStatusToPg(c.status), c.id]
        );
        await upsertMeta(client, 'custom_request', c.id, {
          status: c.status,
          proposedPrice: c.proposedPrice,
          rejectionReason: c.rejectionReason,
          internalNotes: c.internalNotes,
          communications: c.communications,
        });
      }
    }

    // 17. Promotional Banners
    const prevBannerMap = new Map(prev.banners.map((b) => [b.id, b]));
    const nextBannerIds = new Set(next.banners.map((b) => b.id));
    for (const oldB of prev.banners) {
      if (!nextBannerIds.has(oldB.id) && isUuid(oldB.id)) {
        await client.query('DELETE FROM public.promotional_banners WHERE id = $1', [oldB.id]);
      }
    }
    for (const b of next.banners) {
      const p = prevBannerMap.get(b.id);
      if (!p || stableJson(p) !== stableJson(b)) {
        let assetId = await resolveFileAssetIdForUrl(client, b.imageUrl, next.mediaAssets);
        if (!assetId) {
          const fallbackAsset = await client.query(
            'SELECT id FROM public.file_assets ORDER BY created_at DESC LIMIT 1'
          );
          if (fallbackAsset.rows[0]?.id) {
            assetId = fallbackAsset.rows[0].id;
          } else {
            assetId = crypto.randomUUID();
            await client.query(
              `INSERT INTO public.file_assets
                 (id, storage_key, original_filename, mime_type, size_bytes, visibility, created_at, updated_at)
               VALUES ($1, $2, 'banner-placeholder.svg', 'image/svg+xml', 0, 'PUBLIC', NOW(), NOW())`,
              [assetId, `admin-media/${assetId}-banner.svg`]
            );
          }
        }
        if (!p) {
          await client.query(
            `INSERT INTO public.promotional_banners
               (id, title, description, image_asset_id, cta_label, display_order, is_active, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
            [
              b.id,
              b.title,
              b.description || null,
              assetId,
              b.destination || null,
              b.displayOrder,
              b.status === 'PUBLISHED',
              b.createdAt,
              b.updatedAt,
            ]
          );
        } else {
          await client.query(
            `UPDATE public.promotional_banners
             SET title = $1, description = $2, image_asset_id = $3, cta_label = $4,
                 display_order = $5, is_active = $6, updated_at = NOW()
             WHERE id = $7`,
            [
              b.title,
              b.description || null,
              assetId,
              b.destination || null,
              b.displayOrder,
              b.status === 'PUBLISHED',
              b.id,
            ]
          );
        }
        await upsertMeta(client, 'banner', b.id, {
          destination: b.destination,
          startDate: b.startDate,
          endDate: b.endDate,
        });
      }
    }

    // 18. Offers
    const prevOfferMap = new Map(prev.offers.map((o) => [o.id, o]));
    const nextOfferIds = new Set(next.offers.map((o) => o.id));
    for (const oldO of prev.offers) {
      if (!nextOfferIds.has(oldO.id) && isUuid(oldO.id)) {
        await client.query('DELETE FROM public.offer_products WHERE offer_id = $1', [oldO.id]);
        await client.query('DELETE FROM public.offer_services WHERE offer_id = $1', [oldO.id]);
        await client.query('DELETE FROM public.offers WHERE id = $1', [oldO.id]);
      }
    }
    for (const o of next.offers) {
      const p = prevOfferMap.get(o.id);
      if (!p || stableJson(p) !== stableJson(o)) {
        const assetId = await resolveFileAssetIdForUrl(client, o.imageUrl, next.mediaAssets);
        if (!p) {
          await client.query(
            `INSERT INTO public.offers
               (id, title, description, image_asset_id, start_date, end_date, eligibility, is_active, is_published, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5::timestamptz, $6::timestamptz, $7, $8, $8, $9, $10)`,
            [
              o.id,
              o.name,
              o.description || '',
              assetId,
              `${o.startDate}T00:00:00.000Z`,
              `${o.endDate}T23:59:59.000Z`,
              o.eligibility || null,
              o.isActive,
              o.createdAt,
              o.updatedAt,
            ]
          );
        } else {
          await client.query(
            `UPDATE public.offers
             SET title = $1, description = $2, image_asset_id = COALESCE($3, image_asset_id),
                 start_date = $4::timestamptz, end_date = $5::timestamptz,
                 eligibility = $6, is_active = $7, is_published = $7, updated_at = NOW()
             WHERE id = $8`,
            [
              o.name,
              o.description || '',
              assetId,
              `${o.startDate}T00:00:00.000Z`,
              `${o.endDate}T23:59:59.000Z`,
              o.eligibility || null,
              o.isActive,
              o.id,
            ]
          );
        }
        await client.query('DELETE FROM public.offer_products WHERE offer_id = $1', [o.id]);
        for (const pid of o.applicableProductIds) {
          if (isUuid(pid)) {
            await client.query(
              `INSERT INTO public.offer_products (offer_id, product_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
              [o.id, pid]
            );
          }
        }
        await client.query('DELETE FROM public.offer_services WHERE offer_id = $1', [o.id]);
        for (const sid of o.applicableServiceIds) {
          if (isUuid(sid)) {
            await client.query(
              `INSERT INTO public.offer_services (offer_id, service_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
              [o.id, sid]
            );
          }
        }
      }
    }

    // 19. Notifications (campaigns + customer public.notifications)
    const prevNotifIds = new Set(prev.notifications.map((n) => n.id));
    for (const n of next.notifications) {
      if (!prevNotifIds.has(n.id)) {
        await client.query(
          `INSERT INTO public.admin_notification_campaigns
             (id, title, message, target_audience, target_customer_ids, recipient_count, sent_by_admin_id, sent_by_name, delivery_status, created_at)
           VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9, $10)
           ON CONFLICT (id) DO NOTHING`,
          [
            n.id,
            n.title,
            n.message,
            n.targetAudience,
            JSON.stringify(n.targetCustomerIds),
            n.recipientCount,
            n.sentByAdminId,
            n.sentByName,
            n.deliveryStatus,
            n.createdAt,
          ]
        );
        const recipients =
          n.targetAudience === 'ALL_CUSTOMERS'
            ? next.customers.filter((c) => c.status === 'ACTIVE').map((c) => c.id)
            : n.targetCustomerIds;
        for (const custId of recipients) {
          if (isUuid(custId)) {
            await client.query(
              `INSERT INTO public.notifications
                 (id, customer_id, title, message, type, related_record_type, is_read, created_at)
               VALUES ($1, $2, $3, $4, 'GENERAL_ANNOUNCEMENT'::"NotificationType", 'GENERAL'::"NotificationRelatedType", false, $5)`,
              [crypto.randomUUID(), custId, n.title, n.message, n.createdAt]
            );
          }
        }
      }
    }

    // 20. FAQs
    const prevFaqMap = new Map(prev.faqs.map((f) => [f.id, f]));
    const nextFaqIds = new Set(next.faqs.map((f) => f.id));
    for (const oldF of prev.faqs) {
      if (!nextFaqIds.has(oldF.id) && isUuid(oldF.id)) {
        await client.query('DELETE FROM public.faqs WHERE id = $1', [oldF.id]);
      }
    }
    for (const f of next.faqs) {
      const p = prevFaqMap.get(f.id);
      if (!p || stableJson(p) !== stableJson(f)) {
        if (!p) {
          await client.query(
            `INSERT INTO public.faqs
               (id, category, question, answer, display_order, is_active, created_at, updated_at)
             VALUES ($1, 'GENERAL_QUESTIONS'::"FaqCategory", $2, $3, $4, $5, $6, $7)`,
            [f.id, f.question, f.answer, f.displayOrder, f.status === 'PUBLISHED', f.createdAt, f.updatedAt]
          );
        } else {
          await client.query(
            `UPDATE public.faqs
             SET question = $1, answer = $2, display_order = $3, is_active = $4, updated_at = NOW()
             WHERE id = $5`,
            [f.question, f.answer, f.displayOrder, f.status === 'PUBLISHED', f.id]
          );
        }
      }
    }

    // 21. Store Product Offerings
    const prevProdOffMap = new Map(prev.storeProductOfferings.map((o) => [o.id, o]));
    const nextProdOffIds = new Set(next.storeProductOfferings.map((o) => o.id));
    for (const oldOff of prev.storeProductOfferings) {
      if (!nextProdOffIds.has(oldOff.id)) {
        await client.query(
          'DELETE FROM public.admin_store_product_offerings WHERE id = $1',
          [oldOff.id]
        );
      }
    }
    for (const off of next.storeProductOfferings) {
      const p = prevProdOffMap.get(off.id);
      if ((!p || stableJson(p) !== stableJson(off)) && isUuid(off.productId)) {
        await client.query(
          `INSERT INTO public.admin_store_product_offerings
             (id, store_id, product_id, store_selling_price_paise, availability_status, store_attributes, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)
           ON CONFLICT (id) DO UPDATE SET
             store_selling_price_paise = EXCLUDED.store_selling_price_paise,
             availability_status = EXCLUDED.availability_status,
             store_attributes = EXCLUDED.store_attributes,
             updated_at = EXCLUDED.updated_at`,
          [
            off.id,
            off.storeId,
            off.productId,
            off.storeSellingPricePaise,
            off.availabilityStatus,
            JSON.stringify(off.storeAttributes || {}),
            off.createdAt,
            off.updatedAt,
          ]
        );
      }
    }

    // 22. Store Service Offerings
    const prevSvcOffMap = new Map(prev.storeServiceOfferings.map((o) => [o.id, o]));
    const nextSvcOffIds = new Set(next.storeServiceOfferings.map((o) => o.id));
    for (const oldOff of prev.storeServiceOfferings) {
      if (!nextSvcOffIds.has(oldOff.id)) {
        await client.query(
          'DELETE FROM public.admin_store_service_offerings WHERE id = $1',
          [oldOff.id]
        );
      }
    }
    for (const off of next.storeServiceOfferings) {
      const p = prevSvcOffMap.get(off.id);
      if ((!p || stableJson(p) !== stableJson(off)) && isUuid(off.serviceId)) {
        await client.query(
          `INSERT INTO public.admin_store_service_offerings
             (id, store_id, service_id, store_price_paise, availability_status, offering_notes, service_config, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9)
           ON CONFLICT (id) DO UPDATE SET
             store_price_paise = EXCLUDED.store_price_paise,
             availability_status = EXCLUDED.availability_status,
             offering_notes = EXCLUDED.offering_notes,
             service_config = EXCLUDED.service_config,
             updated_at = EXCLUDED.updated_at`,
          [
            off.id,
            off.storeId,
            off.serviceId,
            off.storePricePaise,
            off.availabilityStatus,
            off.offeringNotes || '',
            JSON.stringify(off.serviceConfig || {}),
            off.createdAt,
            off.updatedAt,
          ]
        );
      }
    }

    // 23. Offering Audit History (strictly append-only; never deleted or truncated in PostgreSQL)
    const prevHistoryIds = new Set(prev.offeringAuditHistory.map((h) => h.id));
    for (const h of next.offeringAuditHistory) {
      if (!prevHistoryIds.has(h.id)) {
        await client.query(
          `INSERT INTO public.admin_offering_audit_history
             (id, offering_type, offering_id, store_id, store_code, item_id, item_name, event_type,
              previous_price_paise, new_price_paise, previous_availability, new_availability,
              reason, actor_admin_id, actor_name, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
           ON CONFLICT (id) DO NOTHING`,
          [
            h.id,
            h.offeringType,
            h.offeringId,
            h.storeId,
            h.storeCode,
            h.itemId,
            h.itemName,
            h.eventType,
            h.previousPricePaise,
            h.newPricePaise,
            h.previousAvailability,
            h.newAvailability,
            h.reason,
            h.actorAdminId,
            h.actorName,
            h.createdAt,
          ]
        );
      }
    }

    // 24. Store Terms Versions (immutable content after creation; two-phase is_active transition)
    const prevTermsMap = new Map(prev.storeTermsVersions.map((v) => [v.id, v]));
    // Phase 24a: Deactivate previously active versions first so uq_admin_store_terms_single_active never conflicts.
    for (const v of next.storeTermsVersions) {
      const p = prevTermsMap.get(v.id);
      if (p && p.isActive && !v.isActive) {
        await client.query(
          `UPDATE public.admin_store_terms_versions
           SET is_active = FALSE, updated_at = $1
           WHERE id = $2`,
          [v.updatedAt, v.id]
        );
      }
    }
    // Phase 24b: Insert newly created immutable Terms versions.
    for (const v of next.storeTermsVersions) {
      if (!prevTermsMap.has(v.id)) {
        await client.query(
          `INSERT INTO public.admin_store_terms_versions
             (id, version_code, title, content_markdown, content_checksum, effective_date, is_active,
              created_by_admin_id, created_by_admin_name, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6::date, $7, $8, $9, $10, $11)
           ON CONFLICT (id) DO NOTHING`,
          [
            v.id,
            v.versionCode,
            v.title,
            v.contentMarkdown,
            v.contentChecksum,
            v.effectiveDate,
            v.isActive,
            v.createdByAdminId,
            v.createdByAdminName,
            v.createdAt,
            v.updatedAt,
          ]
        );
      }
    }
    // Phase 24c: Activate target existing version after prior active version has been deactivated.
    for (const v of next.storeTermsVersions) {
      const p = prevTermsMap.get(v.id);
      if (p && !p.isActive && v.isActive) {
        await client.query(
          `UPDATE public.admin_store_terms_versions
           SET is_active = TRUE, updated_at = $1
           WHERE id = $2`,
          [v.updatedAt, v.id]
        );
      }
    }

    // 25. Store Terms Acceptances (strictly append-only; never updated or deleted)
    const prevAcceptanceIds = new Set(prev.storeTermsAcceptances.map((a) => a.id));
    for (const a of next.storeTermsAcceptances) {
      if (!prevAcceptanceIds.has(a.id)) {
        await client.query(
          `INSERT INTO public.admin_store_terms_acceptances
             (id, store_id, terms_version_id, terms_version_code_snapshot, terms_checksum_snapshot,
              authorized_person_name, authorized_person_role, accepted_manually, acceptance_method,
              accepted_at, recorded_by_admin_id, recorded_by_admin_name, remarks)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
           ON CONFLICT (id) DO NOTHING`,
          [
            a.id,
            a.storeId,
            a.termsVersionId,
            a.termsVersionCodeSnapshot,
            a.termsChecksumSnapshot,
            a.authorizedPersonName,
            a.authorizedPersonRole,
            a.acceptedManually,
            a.acceptanceMethod,
            a.acceptedAt,
            a.recordedByAdminId,
            a.recordedByAdminName,
            a.remarks,
          ]
        );
      }
    }

    // 26. Stage E Purchase Item Sources
    const prevPisMap = new Map(prev.purchaseItemSources.map((s) => [s.id, s]));
    for (const s of next.purchaseItemSources) {
      const p = prevPisMap.get(s.id);
      if (!p || stableJson(p) !== stableJson(s)) {
        await client.query(
          `INSERT INTO public.admin_purchase_item_sources
             (id, purchase_id, purchase_reference, purchase_item_ref, product_id, product_name,
              quantity, unit_label, sourcing_status, original_store_id, original_store_code,
              original_store_name, original_offering_id, current_store_id, current_store_code,
              current_store_name, current_offering_id, accepted_unit_price_paise,
              accepted_line_total_paise, current_unit_price_paise, current_line_total_paise,
              pending_approval_id, last_pricing_context_status, is_connected_store_context,
              unavailability_reason, last_switched_at, last_switched_by_admin_id,
              last_switched_by_admin_name, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16,
                   $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29, $30)
           ON CONFLICT (purchase_id, purchase_item_ref) DO UPDATE SET
             sourcing_status = EXCLUDED.sourcing_status,
             current_store_id = EXCLUDED.current_store_id,
             current_store_code = EXCLUDED.current_store_code,
             current_store_name = EXCLUDED.current_store_name,
             current_offering_id = EXCLUDED.current_offering_id,
             accepted_unit_price_paise = EXCLUDED.accepted_unit_price_paise,
             accepted_line_total_paise = EXCLUDED.accepted_line_total_paise,
             current_unit_price_paise = EXCLUDED.current_unit_price_paise,
             current_line_total_paise = EXCLUDED.current_line_total_paise,
             pending_approval_id = EXCLUDED.pending_approval_id,
             last_pricing_context_status = EXCLUDED.last_pricing_context_status,
             is_connected_store_context = EXCLUDED.is_connected_store_context,
             unavailability_reason = EXCLUDED.unavailability_reason,
             last_switched_at = EXCLUDED.last_switched_at,
             last_switched_by_admin_id = EXCLUDED.last_switched_by_admin_id,
             last_switched_by_admin_name = EXCLUDED.last_switched_by_admin_name,
             updated_at = EXCLUDED.updated_at`,
          [
            s.id,
            s.purchaseId,
            s.purchaseReference,
            s.purchaseItemRef,
            s.productId,
            s.productName,
            s.quantity,
            s.unitLabel,
            s.sourcingStatus,
            s.originalStoreId,
            s.originalStoreCode,
            s.originalStoreName,
            s.originalOfferingId,
            s.currentStoreId,
            s.currentStoreCode,
            s.currentStoreName,
            s.currentOfferingId,
            s.acceptedUnitPricePaise,
            s.acceptedLineTotalPaise,
            s.currentUnitPricePaise,
            s.currentLineTotalPaise,
            s.pendingApprovalId,
            s.lastPricingContextStatus,
            s.isConnectedStoreContext,
            s.unavailabilityReason,
            s.lastSwitchedAt,
            s.lastSwitchedByAdminId,
            s.lastSwitchedByAdminName,
            s.createdAt,
            s.updatedAt,
          ]
        );
      }
    }

    // 27. Stage E Order Price Approvals (resolve non-pending transitions before inserts)
    const prevAppMap = new Map(prev.orderPriceApprovals.map((a) => [a.id, a]));
    const orderedApprovals = [
      ...next.orderPriceApprovals.filter((a) => a.status !== 'PENDING_APPROVAL'),
      ...next.orderPriceApprovals.filter((a) => a.status === 'PENDING_APPROVAL'),
    ];
    for (const a of orderedApprovals) {
      const p = prevAppMap.get(a.id);
      if (!p || stableJson(p) !== stableJson(a)) {
        await client.query(
          `INSERT INTO public.admin_order_price_approvals
             (id, entity_type, purchase_id, purchase_item_ref, booking_id, order_reference,
              product_id, service_id, item_name, quantity, status, previous_store_id,
              previous_store_code, previous_store_name, previous_offering_id, target_store_id,
              target_store_code, target_store_name, target_offering_id,
              accepted_unit_price_paise, proposed_unit_price_paise, accepted_total_paise,
              proposed_total_paise, delta_paise, order_total_before_paise, order_total_after_paise,
              is_connected_store, pricing_context_status, reason, customer_approval_method,
              customer_approval_reference, decision_notes, requested_by_admin_id,
              requested_by_admin_name, requested_at, decided_by_admin_id, decided_by_admin_name,
              decided_at, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16,
                   $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29, $30,
                   $31, $32, $33, $34, $35, $36, $37, $38, $39, $40)
           ON CONFLICT (id) DO UPDATE SET
             status = EXCLUDED.status,
             customer_approval_method = EXCLUDED.customer_approval_method,
             customer_approval_reference = EXCLUDED.customer_approval_reference,
             decision_notes = EXCLUDED.decision_notes,
             decided_by_admin_id = EXCLUDED.decided_by_admin_id,
             decided_by_admin_name = EXCLUDED.decided_by_admin_name,
             decided_at = EXCLUDED.decided_at,
             updated_at = EXCLUDED.updated_at`,
          [
            a.id,
            a.entityType,
            a.purchaseId,
            a.purchaseItemRef,
            a.bookingId,
            a.orderReference,
            a.productId,
            a.serviceId,
            a.itemName,
            a.quantity,
            a.status,
            a.previousStoreId,
            a.previousStoreCode,
            a.previousStoreName,
            a.previousOfferingId,
            a.targetStoreId,
            a.targetStoreCode,
            a.targetStoreName,
            a.targetOfferingId,
            a.acceptedUnitPricePaise,
            a.proposedUnitPricePaise,
            a.acceptedTotalPaise,
            a.proposedTotalPaise,
            a.deltaPaise,
            a.orderTotalBeforePaise,
            a.orderTotalAfterPaise,
            a.isConnectedStore,
            a.pricingContextStatus,
            a.reason,
            a.customerApprovalMethod,
            a.customerApprovalReference,
            a.decisionNotes,
            a.requestedByAdminId,
            a.requestedByAdminName,
            a.requestedAt,
            a.decidedByAdminId,
            a.decidedByAdminName,
            a.decidedAt,
            a.createdAt,
            a.updatedAt,
          ]
        );
      }
    }

    // 28. Stage E Order Sourcing History (strictly append-only; includes is_connected_store)
    const prevSourcingHistIds = new Set(prev.orderSourcingHistory.map((h) => h.id));
    for (const h of next.orderSourcingHistory) {
      if (!prevSourcingHistIds.has(h.id)) {
        await client.query(
          `INSERT INTO public.admin_order_sourcing_history
             (id, entity_type, purchase_id, purchase_item_ref, booking_id, order_reference,
              event_type, previous_store_id, previous_store_code, new_store_id, new_store_code,
              previous_offering_id, new_offering_id, accepted_unit_price_paise,
              accepted_line_total_paise, current_unit_price_paise, current_line_total_paise,
              quantity, order_total_before_paise, order_total_after_paise, is_connected_store,
              pricing_context_status, approval_id, reason, actor_admin_id, actor_name, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16,
                   $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27)
           ON CONFLICT (id) DO NOTHING`,
          [
            h.id,
            h.entityType,
            h.purchaseId,
            h.purchaseItemRef,
            h.bookingId,
            h.orderReference,
            h.eventType,
            h.previousStoreId,
            h.previousStoreCode,
            h.newStoreId,
            h.newStoreCode,
            h.previousOfferingId,
            h.newOfferingId,
            h.acceptedUnitPricePaise,
            h.acceptedLineTotalPaise,
            h.currentUnitPricePaise,
            h.currentLineTotalPaise,
            h.quantity,
            h.orderTotalBeforePaise,
            h.orderTotalAfterPaise,
            h.isConnectedStore,
            h.pricingContextStatus,
            h.approvalId,
            h.reason,
            h.actorAdminId,
            h.actorName,
            h.createdAt,
          ]
        );
      }
    }

    // 29. Stage E Purchase Payment Reconciliation
    for (const o of next.purchases) {
      if (!o.paymentReconciliation) continue;
      const p = prevPurchMap.get(o.id);
      if (!p || stableJson(p.paymentReconciliation) !== stableJson(o.paymentReconciliation)) {
        const r = o.paymentReconciliation;
        await client.query(
          `INSERT INTO public.admin_purchase_payment_reconciliation
             (purchase_id, status, original_total_paise, revised_accepted_total_paise,
              collected_amount_paise, overpayment_delta_paise, settled_overpayment_paise,
              reconciled_overpayment_paise, remaining_unreconciled_paise,
              effective_net_collected_paise, additional_amount_due_paise, reconciled_via,
              reconciliation_reference, reconciliation_notes, flagged_at, flagged_by_admin_id,
              flagged_by_admin_name, reconciled_at, reconciled_by_admin_id,
              reconciled_by_admin_name, history, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16,
                   $17, $18, $19, $20, $21::jsonb, NOW())
           ON CONFLICT (purchase_id) DO UPDATE SET
             status = EXCLUDED.status,
             original_total_paise = EXCLUDED.original_total_paise,
             revised_accepted_total_paise = EXCLUDED.revised_accepted_total_paise,
             collected_amount_paise = EXCLUDED.collected_amount_paise,
             overpayment_delta_paise = EXCLUDED.overpayment_delta_paise,
             settled_overpayment_paise = EXCLUDED.settled_overpayment_paise,
             reconciled_overpayment_paise = EXCLUDED.reconciled_overpayment_paise,
             remaining_unreconciled_paise = EXCLUDED.remaining_unreconciled_paise,
             effective_net_collected_paise = EXCLUDED.effective_net_collected_paise,
             additional_amount_due_paise = EXCLUDED.additional_amount_due_paise,
             reconciled_via = EXCLUDED.reconciled_via,
             reconciliation_reference = EXCLUDED.reconciliation_reference,
             reconciliation_notes = EXCLUDED.reconciliation_notes,
             flagged_at = EXCLUDED.flagged_at,
             flagged_by_admin_id = EXCLUDED.flagged_by_admin_id,
             flagged_by_admin_name = EXCLUDED.flagged_by_admin_name,
             reconciled_at = EXCLUDED.reconciled_at,
             reconciled_by_admin_id = EXCLUDED.reconciled_by_admin_id,
             reconciled_by_admin_name = EXCLUDED.reconciled_by_admin_name,
             history = EXCLUDED.history,
             updated_at = NOW()`,
          [
            o.id,
            r.status,
            r.originalTotalPaise,
            r.revisedAcceptedTotalPaise,
            r.collectedAmountPaise,
            r.overpaymentDeltaPaise,
            r.settledOverpaymentPaise,
            r.reconciledOverpaymentPaise,
            r.remainingUnreconciledPaise,
            r.effectiveNetCollectedPaise,
            r.additionalAmountDuePaise,
            r.reconciledVia,
            r.reconciliationReference,
            r.reconciliationNotes,
            r.flaggedAt,
            r.flaggedByAdminId,
            r.flaggedByAdminName,
            r.reconciledAt,
            r.reconciledByAdminId,
            r.reconciledByAdminName,
            JSON.stringify(r.history || []),
          ]
        );
      }
    }

    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
