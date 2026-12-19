import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import { ensureAdminTables } from '@/lib/db/postgres';

describe('postgres admin_stores Stage B schema migration', () => {
  beforeEach(() => {
    delete globalThis.__zetaAdminTablesReady;
    delete globalThis.__zetaAdminTablesPromise;
  });

  it('executes the 4-step status backfill, NOT NULL/DEFAULT DRAFT enforcement, and partial unique QR index', async () => {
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

    expect(queries.length).toBeGreaterThanOrEqual(4);
    expect(queries[1]).toContain('ADD COLUMN IF NOT EXISTS status TEXT');
    expect(queries[1]).toContain('ADD COLUMN IF NOT EXISTS qr_identifier TEXT');
    expect(queries[1]).toContain(
      "SET status = CASE WHEN is_active THEN 'ACTIVE' ELSE 'INACTIVE' END"
    );
    expect(queries[2]).toContain('WHERE status IS NULL');
    expect(queries[3]).toContain("ALTER COLUMN status SET DEFAULT 'DRAFT'");
    expect(queries[3]).toContain('ALTER COLUMN status SET NOT NULL');
    expect(queries[3]).toContain('chk_admin_stores_status');
    expect(queries[3]).toContain('uq_admin_stores_qr_identifier');
    expect(queries[3]).toContain('WHERE qr_identifier IS NOT NULL');
    expect(globalThis.__zetaAdminTablesReady).toBe(true);
  });

  it('aborts migration before enforcing NOT NULL if any NULL status rows remain', async () => {
    const pool = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('AS remaining')) {
          return { rows: [{ remaining: 2 }] };
        }
        return { rows: [] };
      }),
    } as unknown as Pool;

    await expect(ensureAdminTables(pool)).rejects.toThrow(
      'Failed to backfill admin_stores.status'
    );
    expect(globalThis.__zetaAdminTablesReady).toBeUndefined();
    expect(globalThis.__zetaAdminTablesPromise).toBeUndefined();
  });

  it('deduplicates concurrent in-process ensureAdminTables calls and serializes DDL with pg_advisory_lock', async () => {
    const clientQueries: Array<{ sql: string; params?: unknown[] }> = [];
    const release = vi.fn();
    const fakeClient = {
      query: vi.fn(async (sql: string, params?: unknown[]) => {
        clientQueries.push({ sql, params });
        if (sql.includes('CREATE TABLE IF NOT EXISTS public.admin_users')) {
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        if (sql.includes('AS remaining')) {
          return { rows: [{ remaining: 0 }] };
        }
        return { rows: [] };
      }),
      release,
    };

    const pool = {
      connect: vi.fn(async () => fakeClient),
      query: vi.fn(),
    } as unknown as Pool;

    await Promise.all([
      ensureAdminTables(pool),
      ensureAdminTables(pool),
      ensureAdminTables(pool),
    ]);

    expect(pool.connect).toHaveBeenCalledTimes(1);
    expect(pool.query).not.toHaveBeenCalled();
    expect(clientQueries[0].sql).toContain('pg_advisory_lock');
    expect(clientQueries[clientQueries.length - 1].sql).toContain('pg_advisory_unlock');
    expect(
      clientQueries.filter((q) => q.sql.includes('CREATE TABLE IF NOT EXISTS public.admin_users'))
    ).toHaveLength(1);
    expect(release).toHaveBeenCalledTimes(1);
    expect(globalThis.__zetaAdminTablesReady).toBe(true);
    expect(globalThis.__zetaAdminTablesPromise).toBeUndefined();
  });

  it('always unlocks pg_advisory_lock and releases client if DDL fails, allowing clean retry', async () => {
    let shouldFail = true;
    const clientQueries: string[] = [];
    const release = vi.fn();
    const fakeClient = {
      query: vi.fn(async (sql: string) => {
        clientQueries.push(sql);
        if (shouldFail && sql.includes('CREATE TABLE IF NOT EXISTS public.admin_users')) {
          throw new Error('transient DDL error');
        }
        if (sql.includes('AS remaining')) {
          return { rows: [{ remaining: 0 }] };
        }
        return { rows: [] };
      }),
      release,
    };

    const pool = {
      connect: vi.fn(async () => fakeClient),
    } as unknown as Pool;

    await expect(ensureAdminTables(pool)).rejects.toThrow('transient DDL error');
    expect(clientQueries.some((q) => q.includes('pg_advisory_lock'))).toBe(true);
    expect(clientQueries.some((q) => q.includes('pg_advisory_unlock'))).toBe(true);
    expect(release).toHaveBeenCalledTimes(1);
    expect(globalThis.__zetaAdminTablesReady).toBeUndefined();
    expect(globalThis.__zetaAdminTablesPromise).toBeUndefined();

    shouldFail = false;
    await expect(ensureAdminTables(pool)).resolves.toBeUndefined();
    expect(globalThis.__zetaAdminTablesReady).toBe(true);
    expect(release).toHaveBeenCalledTimes(2);
  });
});
