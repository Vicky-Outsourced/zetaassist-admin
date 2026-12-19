import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import { ensureAdminTables } from '@/lib/db/postgres';
import { createInitialSeedState } from '@/lib/db/seed-data';

describe('postgres Stage D store terms & acceptances schema migration', () => {
  beforeEach(() => {
    delete globalThis.__zetaAdminTablesReady;
    delete globalThis.__zetaAdminTablesPromise;
  });

  it('creates admin_store_terms_versions with single-active partial unique index and immutable admin_store_terms_acceptances', async () => {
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

    const stageDSql = queries[5] ?? '';
    expect(stageDSql).toContain('CREATE TABLE IF NOT EXISTS public.admin_store_terms_versions');
    expect(stageDSql).toContain('uq_admin_store_terms_single_active');
    expect(stageDSql).toContain('WHERE is_active = TRUE');
    expect(stageDSql).toContain('CREATE TABLE IF NOT EXISTS public.admin_store_terms_acceptances');
    expect(stageDSql).toContain('CHECK (accepted_manually = TRUE)');
    expect(stageDSql).toContain('idx_admin_store_terms_acc_store');
  });

  it('starts seed state with zero synthetic Terms versions and zero synthetic Store acceptance rows', () => {
    const seed = createInitialSeedState();
    expect(seed.storeTermsVersions).toEqual([]);
    expect(seed.storeTermsAcceptances).toEqual([]);
    expect(seed.stores.every((s) => s.status !== 'DRAFT')).toBe(true);
    expect(seed.stores.some((s) => s.status === 'ACTIVE')).toBe(true);
  });
});
