import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import { ensureAdminTables, runStageCLegacyBackfillIfNeeded } from '@/lib/db/postgres';
import { STAGE_C_BACKFILL_MARKER_KEY } from '@/lib/services/offerings';

describe('Stage C PostgreSQL DDL and one-time idempotent legacy backfill', () => {
  beforeEach(() => {
    delete globalThis.__zetaAdminTablesReady;
    delete globalThis.__zetaAdminTablesPromise;
    delete globalThis.__zetaStageCBackfillDone;
    delete globalThis.__zetaStageCBackfillPromise;
  });

  it('creates Stage C tables with BIGINT paise columns and positive price CHECK constraints', async () => {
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

    expect(queries.length).toBeGreaterThanOrEqual(5);
    const stageCDdl = queries[4];
    expect(stageCDdl).toContain('public.admin_product_catalog_ext');
    expect(stageCDdl).toContain('public.admin_service_catalog_ext');
    expect(stageCDdl).toContain('public.admin_store_product_offerings');
    expect(stageCDdl).toContain('public.admin_store_service_offerings');
    expect(stageCDdl).toContain('public.admin_offering_audit_history');
    expect(stageCDdl).toContain('mrp_paise BIGINT');
    expect(stageCDdl).toContain('store_selling_price_paise BIGINT NOT NULL CHECK (store_selling_price_paise > 0)');
    expect(stageCDdl).toContain('store_price_paise BIGINT NOT NULL CHECK (store_price_paise > 0)');
    expect(stageCDdl).toContain('previous_price_paise BIGINT');
    expect(stageCDdl).toContain('new_price_paise BIGINT');
  });

  it('runs one-time backfill in a single advisory-locked transaction with ON CONFLICT DO NOTHING and RETURNING-gated history', async () => {
    const clientQueries: Array<{ sql: string; params?: unknown[] }> = [];
    let markerWritten = false;

    const prodUuid = '11111111-1111-4111-8111-111111111111';
    const srvUuid = '22222222-2222-4222-8222-222222222222';

    const fakeClient = {
      query: vi.fn(async (sql: string, params?: unknown[]) => {
        clientQueries.push({ sql, params });
        if (sql.includes('FROM public.admin_settings WHERE singleton_key')) {
          return { rows: markerWritten ? [{ 1: 1 }] : [] };
        }
        if (sql.includes('FROM public.admin_stores')) {
          return {
            rows: [
              {
                id: 'str_1',
                code: 'BLR-01',
                product_ids: [prodUuid],
                service_ids: [srvUuid],
              },
            ],
          };
        }
        if (sql.includes('FROM public.products')) {
          return {
            rows: [{ id: prodUuid, name: 'Test Milk', price: '105.00' }],
          };
        }
        if (sql.includes('FROM public.services')) {
          return {
            rows: [{ id: srvUuid, name: 'AC Check', service_charge: '499.00' }],
          };
        }
        if (sql.includes('INSERT INTO public.admin_store_product_offerings')) {
          expect(sql).toContain('ON CONFLICT (store_id, product_id) DO NOTHING');
          expect(sql).toContain('RETURNING id');
          return { rows: [{ id: params?.[0] }] };
        }
        if (sql.includes('INSERT INTO public.admin_store_service_offerings')) {
          expect(sql).toContain('ON CONFLICT (store_id, service_id) DO NOTHING');
          expect(sql).toContain('RETURNING id');
          return { rows: [{ id: params?.[0] }] };
        }
        if (sql.includes('INSERT INTO public.admin_settings')) {
          expect(params?.[0]).toBe(STAGE_C_BACKFILL_MARKER_KEY);
          markerWritten = true;
          return { rows: [] };
        }
        return { rows: [] };
      }),
      release: vi.fn(),
    };

    const pool = {
      connect: vi.fn(async () => fakeClient),
    } as unknown as Pool;

    await runStageCLegacyBackfillIfNeeded(pool);

    expect(pool.connect).toHaveBeenCalledTimes(1);
    expect(clientQueries[0].sql).toBe('BEGIN');
    expect(clientQueries[1].sql).toContain('pg_advisory_xact_lock');
    expect(clientQueries.some((q) => q.sql === 'COMMIT')).toBe(true);
    expect(fakeClient.release).toHaveBeenCalledTimes(1);
    expect(markerWritten).toBe(true);

    const historyInserts = clientQueries.filter((q) =>
      q.sql.includes('INSERT INTO public.admin_offering_audit_history')
    );
    expect(historyInserts).toHaveLength(2);

    // Simulate process restart — marker exists so second invocation commits immediately without touching inserts
    delete globalThis.__zetaStageCBackfillDone;
    clientQueries.length = 0;
    await runStageCLegacyBackfillIfNeeded(pool);
    expect(
      clientQueries.some((q) => q.sql.includes('INSERT INTO public.admin_store_product_offerings'))
    ).toBe(false);
  });

  it('rolls back cleanly and leaves marker unset if an error occurs mid-backfill', async () => {
    const clientQueries: string[] = [];
    const fakeClient = {
      query: vi.fn(async (sql: string) => {
        clientQueries.push(sql);
        if (sql.includes('FROM public.admin_settings')) return { rows: [] };
        if (sql.includes('FROM public.admin_stores')) {
          throw new Error('simulated pg error');
        }
        return { rows: [] };
      }),
      release: vi.fn(),
    };

    const pool = {
      connect: vi.fn(async () => fakeClient),
    } as unknown as Pool;

    await expect(runStageCLegacyBackfillIfNeeded(pool)).rejects.toThrow('simulated pg error');
    expect(clientQueries).toContain('ROLLBACK');
    expect(clientQueries).not.toContain('COMMIT');
    expect(globalThis.__zetaStageCBackfillDone).toBeUndefined();
    expect(fakeClient.release).toHaveBeenCalledTimes(1);
  });
});
