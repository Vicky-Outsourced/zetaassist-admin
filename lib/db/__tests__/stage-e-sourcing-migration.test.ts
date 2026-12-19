import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import { ensureAdminTables } from '@/lib/db/postgres';

describe('postgres Stage E internal order sourcing schema migration', () => {
  beforeEach(() => {
    delete globalThis.__zetaAdminTablesReady;
    delete globalThis.__zetaAdminTablesPromise;
  });

  it('creates all 4 Stage E admin sourcing tables with BIGINT paise columns, partial unique pending indexes, and is_connected_store context', async () => {
    const queries: string[] = [];
    const pool = {
      query: vi.fn(async (sql: string) => {
        queries.push(sql);
        if (sql.includes('AS remaining')) {
          return { rows: [{ remaining: 0 }] };
        }
        return { rows: [] };
      }),
    } as unknown as Pool;

    await ensureAdminTables(pool);

    const stageESql = queries[6] ?? '';
    expect(stageESql).toContain('CREATE TABLE IF NOT EXISTS public.admin_purchase_item_sources');
    expect(stageESql).toContain('purchase_item_ref TEXT NOT NULL');
    expect(stageESql).toContain('accepted_unit_price_paise BIGINT NOT NULL');
    expect(stageESql).toContain('accepted_line_total_paise BIGINT NOT NULL');
    expect(stageESql).toContain('UNIQUE (purchase_id, purchase_item_ref)');

    expect(stageESql).toContain('CREATE TABLE IF NOT EXISTS public.admin_order_price_approvals');
    expect(stageESql).toContain('uq_admin_order_price_approval_pending_purchase_item');
    expect(stageESql).toContain('uq_admin_order_price_approval_pending_booking');
    expect(stageESql).toContain('order_total_before_paise BIGINT NOT NULL');
    expect(stageESql).toContain('order_total_after_paise BIGINT NOT NULL');

    expect(stageESql).toContain('CREATE TABLE IF NOT EXISTS public.admin_order_sourcing_history');
    expect(stageESql).toContain('is_connected_store BOOLEAN NOT NULL DEFAULT FALSE');
    expect(stageESql).toContain('pricing_context_status TEXT NOT NULL DEFAULT \'UNKNOWN_DEFERRED\'');

    expect(stageESql).toContain('CREATE TABLE IF NOT EXISTS public.admin_purchase_payment_reconciliation');
    expect(stageESql).toContain('effective_net_collected_paise BIGINT NOT NULL DEFAULT 0');
    expect(stageESql).toContain('additional_amount_due_paise BIGINT NOT NULL DEFAULT 0');
  });
});
