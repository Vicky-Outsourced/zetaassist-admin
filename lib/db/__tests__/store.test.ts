import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createInitialSeedState, type ZetaDatabaseState } from '@/lib/db/seed-data';

const pgMocks = vi.hoisted(() => ({
  isPostgresConfigured: vi.fn(() => true),
  loadStateFromPostgres: vi.fn<() => Promise<ZetaDatabaseState>>(),
  syncStateToPostgres: vi.fn<(prev: ZetaDatabaseState, next: ZetaDatabaseState) => Promise<void>>(),
}));

vi.mock('@/lib/db/postgres', () => ({
  isPostgresConfigured: pgMocks.isPostgresConfigured,
  loadStateFromPostgres: pgMocks.loadStateFromPostgres,
  syncStateToPostgres: pgMocks.syncStateToPostgres,
}));

import { ensureStoreLoaded, getStore, mapPostgresError, persistStore } from '@/lib/db/store';

function createDeferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makePgError(code: string, detail = 'internal table detail should stay private') {
  return Object.assign(new Error(`postgres error ${code}: ${detail}`), {
    code,
    detail,
  });
}

describe('store persistence rollback recovery & PostgreSQL error mapping', () => {
  beforeEach(() => {
    delete globalThis.__zetaDbState;
    delete globalThis.__zetaDbSnapshot;
    delete globalThis.__zetaLoadInFlight;
    delete globalThis.__zetaPgWriteQueue;
    delete globalThis.__zetaPgWriteSeq;

    pgMocks.isPostgresConfigured.mockReset();
    pgMocks.isPostgresConfigured.mockReturnValue(true);
    pgMocks.loadStateFromPostgres.mockReset();
    pgMocks.syncStateToPostgres.mockReset();
  });

  it('deduplicates simultaneous cold-start ensureStoreLoaded calls while loading fresh on sequential calls', async () => {
    const initial = createInitialSeedState();
    const loadDeferred = createDeferred<ZetaDatabaseState>();
    pgMocks.loadStateFromPostgres
      .mockImplementationOnce(() => loadDeferred.promise)
      .mockResolvedValueOnce(structuredClone(initial));

    const p1 = ensureStoreLoaded();
    const p2 = ensureStoreLoaded();

    loadDeferred.resolve(structuredClone(initial));
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toBe(r2);
    expect(pgMocks.loadStateFromPostgres).toHaveBeenCalledTimes(1);

    await ensureStoreLoaded();
    expect(pgMocks.loadStateFromPostgres).toHaveBeenCalledTimes(2);
  });

  it('keeps committed snapshot intact and rolls back in-memory state after a failed transaction', async () => {
    const initial = createInitialSeedState();
    const initialStoreCount = initial.stores.length;
    pgMocks.loadStateFromPostgres.mockResolvedValueOnce(structuredClone(initial));
    pgMocks.syncStateToPostgres.mockRejectedValueOnce(makePgError('23505'));

    await ensureStoreLoaded();
    const state = getStore();
    state.stores.unshift({
      ...state.stores[0],
      id: 'str_failed',
      code: state.stores[0].code,
    });

    await expect(persistStore()).rejects.toThrow('23505');

    expect(globalThis.__zetaDbSnapshot?.stores).toHaveLength(initialStoreCount);
    expect(globalThis.__zetaDbState?.stores).toHaveLength(initialStoreCount);
    expect(globalThis.__zetaDbState?.stores.some((s) => s.id === 'str_failed')).toBe(false);
  });

  it('continues processing subsequent writes cleanly after a rejected transaction', async () => {
    const initial = createInitialSeedState();
    const initialStoreCount = initial.stores.length;
    pgMocks.loadStateFromPostgres.mockResolvedValueOnce(structuredClone(initial));
    pgMocks.syncStateToPostgres
      .mockRejectedValueOnce(makePgError('23514'))
      .mockResolvedValueOnce(undefined);

    await ensureStoreLoaded();

    // Write 1 fails
    getStore().stores.unshift({
      ...getStore().stores[0],
      id: 'str_invalid_write',
      code: 'BAD_CHK',
    });
    await expect(persistStore()).rejects.toThrow('23514');

    // Write 2 succeeds from clean committed baseline
    getStore().stores.unshift({
      ...getStore().stores[0],
      id: 'str_valid_after_fail',
      code: 'VALID_NEXT',
    });
    await expect(persistStore()).resolves.toBeUndefined();

    expect(pgMocks.syncStateToPostgres).toHaveBeenCalledTimes(2);
    const [secondPrev, secondNext] = pgMocks.syncStateToPostgres.mock.calls[1];
    expect(secondPrev.stores).toHaveLength(initialStoreCount);
    expect(secondNext.stores).toHaveLength(initialStoreCount + 1);
    expect(secondNext.stores[0].id).toBe('str_valid_after_fail');
    expect(globalThis.__zetaDbSnapshot?.stores[0].id).toBe('str_valid_after_fail');
  });

  it('prevents an older failed write from overwriting a newer successful snapshot in overlapping writes', async () => {
    const initial = createInitialSeedState();
    pgMocks.loadStateFromPostgres.mockResolvedValueOnce(structuredClone(initial));

    const firstWriteDeferred = createDeferred<void>();
    const secondWriteDeferred = createDeferred<void>();

    pgMocks.syncStateToPostgres
      .mockImplementationOnce(() => firstWriteDeferred.promise)
      .mockImplementationOnce(() => secondWriteDeferred.promise);

    await ensureStoreLoaded();

    // Start Write 1 (will fail)
    getStore().settings.maintenanceBannerText = 'Failed Write 1';
    const write1Promise = persistStore();

    // Overlapping Write 2 starts before Write 1 settles (will succeed)
    getStore().settings.maintenanceBannerText = 'Succeeded Write 2';
    const write2Promise = persistStore();

    // Reject Write 1 first, then resolve Write 2
    firstWriteDeferred.reject(makePgError('23505'));
    await expect(write1Promise).rejects.toThrow('23505');

    secondWriteDeferred.resolve();
    await expect(write2Promise).resolves.toBeUndefined();

    // Write 2 saw committed baseline S0 (not failed S1), and Write 1 did NOT clobber S2
    const [write2Prev, write2Next] = pgMocks.syncStateToPostgres.mock.calls[1];
    expect(write2Prev.settings.maintenanceBannerText).toBe(initial.settings.maintenanceBannerText);
    expect(write2Next.settings.maintenanceBannerText).toBe('Succeeded Write 2');
    expect(globalThis.__zetaDbSnapshot?.settings.maintenanceBannerText).toBe('Succeeded Write 2');
    expect(globalThis.__zetaDbState?.settings.maintenanceBannerText).toBe('Succeeded Write 2');
  });

  it('keeps an earlier successful snapshot intact when an overlapping later write fails', async () => {
    const initial = createInitialSeedState();
    pgMocks.loadStateFromPostgres.mockResolvedValueOnce(structuredClone(initial));

    const firstWriteDeferred = createDeferred<void>();
    const secondWriteDeferred = createDeferred<void>();

    pgMocks.syncStateToPostgres
      .mockImplementationOnce(() => firstWriteDeferred.promise)
      .mockImplementationOnce(() => secondWriteDeferred.promise);

    await ensureStoreLoaded();

    getStore().settings.maintenanceBannerText = 'Committed Write 1';
    const write1Promise = persistStore();

    getStore().settings.maintenanceBannerText = 'Failed Write 2';
    const write2Promise = persistStore();

    firstWriteDeferred.resolve();
    await expect(write1Promise).resolves.toBeUndefined();

    secondWriteDeferred.reject(makePgError('23514'));
    await expect(write2Promise).rejects.toThrow('23514');

    expect(globalThis.__zetaDbSnapshot?.settings.maintenanceBannerText).toBe('Committed Write 1');
    expect(globalThis.__zetaDbState?.settings.maintenanceBannerText).toBe('Committed Write 1');
  });

  it('maps SQLSTATE 23505, 23514, wrapped cause codes, and unknown DB errors safely', () => {
    const conflict = mapPostgresError(makePgError('23505', 'Key (code)=(DUP) already exists.'));
    expect(conflict).toEqual({
      httpStatus: 409,
      code: '23505',
      error: 'A conflicting record already exists.',
    });
    expect(conflict.error).not.toContain('DUP');

    const checkViolation = mapPostgresError({
      cause: makePgError('23514', 'violates check constraint chk_positive_price'),
    });
    expect(checkViolation).toEqual({
      httpStatus: 422,
      code: '23514',
      error: 'The submitted values violate data validation constraints.',
    });
    expect(checkViolation.error).not.toContain('chk_positive_price');

    const unknown = mapPostgresError(new Error('SELECT * FROM secrets WHERE password = $1 failed'));
    expect(unknown).toEqual({
      httpStatus: 500,
      code: null,
      error: 'Unable to save changes. Please try again.',
    });
    expect(unknown.error).not.toContain('SELECT');
  });
});
