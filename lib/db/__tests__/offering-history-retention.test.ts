import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createInitialSeedState, type ZetaDatabaseState } from '@/lib/db/seed-data';
import { OFFERING_HISTORY_SNAPSHOT_LIMIT } from '@/lib/services/offerings';
import type { OfferingAuditHistoryRecord } from '@/types';

const mocks = vi.hoisted(() => ({
  isPostgresConfigured: vi.fn(() => true),
  loadStateFromPostgres: vi.fn<() => Promise<ZetaDatabaseState>>(),
  syncStateToPostgres: vi.fn<(prev: ZetaDatabaseState, next: ZetaDatabaseState) => Promise<void>>(),
}));

vi.mock('@/lib/db/postgres', () => ({
  isPostgresConfigured: mocks.isPostgresConfigured,
  loadStateFromPostgres: mocks.loadStateFromPostgres,
  syncStateToPostgres: mocks.syncStateToPostgres,
}));

import { ensureStoreLoaded, getStore, persistStore } from '@/lib/db/store';

function makeHistoryRow(index: number): OfferingAuditHistoryRecord {
  return {
    id: `oah_burst_${String(index).padStart(4, '0')}`,
    offeringType: 'PRODUCT',
    offeringId: 'spo_1',
    storeId: 'str_1',
    storeCode: 'BLR-KOR-01',
    itemId: 'prod_1',
    itemName: 'Test Item',
    eventType: 'PRICE_UPDATED',
    previousPricePaise: 5000,
    newPricePaise: 5100 + index,
    previousAvailability: null,
    newAvailability: null,
    reason: `Burst event #${index}`,
    actorAdminId: 'adm_super',
    actorName: 'Arjun Menon',
    createdAt: new Date(Date.UTC(2026, 5, 1, 0, 0, index)).toISOString(),
  };
}

describe('Stage C Offering History bounded snapshot retention & PostgreSQL sync safety', () => {
  let persistedDb: ZetaDatabaseState;

  beforeEach(async () => {
    delete globalThis.__zetaDbState;
    delete globalThis.__zetaDbSnapshot;
    delete globalThis.__zetaPgWriteQueue;
    delete globalThis.__zetaPgWriteSeq;

    persistedDb = createInitialSeedState();

    mocks.isPostgresConfigured.mockReturnValue(true);
    mocks.loadStateFromPostgres.mockReset();
    mocks.syncStateToPostgres.mockReset();

    mocks.loadStateFromPostgres.mockImplementation(async () => structuredClone(persistedDb));
    mocks.syncStateToPostgres.mockImplementation(async (_prev, next) => {
      persistedDb = structuredClone(next);
    });

    await ensureStoreLoaded();
  });

  it('commits 100% of burst (>1000) new offeringAuditHistory rows to Postgres before trimming both snapshot and live state to 1000', async () => {
    const state = getStore();
    const initialLen = state.offeringAuditHistory.length;
    const burstCount = OFFERING_HISTORY_SNAPSHOT_LIMIT + 50; // 1050 events in one turn

    for (let i = 0; i < burstCount; i++) {
      state.offeringAuditHistory.unshift(makeHistoryRow(i));
    }
    expect(state.offeringAuditHistory.length).toBe(initialLen + burstCount);

    let committedHistoryCountDuringSync = 0;
    mocks.syncStateToPostgres.mockImplementationOnce(async (_prev, next) => {
      committedHistoryCountDuringSync = next.offeringAuditHistory.length;
      persistedDb = structuredClone(next);
    });

    await persistStore();

    // syncStateToPostgres received ALL 1050+ un-trimmed rows!
    expect(committedHistoryCountDuringSync).toBe(initialLen + burstCount);

    // Post-commit, BOTH __zetaDbSnapshot and __zetaDbState are bounded cleanly to 1000 rows
    expect(globalThis.__zetaDbSnapshot?.offeringAuditHistory.length).toBe(
      OFFERING_HISTORY_SNAPSHOT_LIMIT
    );
    expect(getStore().offeringAuditHistory.length).toBe(OFFERING_HISTORY_SNAPSHOT_LIMIT);

    // Snapshot and state share identical latest IDs, preventing re-sync or false diffs on subsequent mutations
    expect(globalThis.__zetaDbSnapshot?.offeringAuditHistory.map((h) => h.id)).toEqual(
      getStore().offeringAuditHistory.map((h) => h.id)
    );
  });

  it('preserves full history and rolls back un-trimmed mutation cleanly if Postgres commit fails', async () => {
    const state = getStore();
    const baselineIds = state.offeringAuditHistory.map((h) => h.id);
    const baselineSnapLen = globalThis.__zetaDbSnapshot?.offeringAuditHistory.length ?? 0;

    state.offeringAuditHistory.unshift(makeHistoryRow(1));
    mocks.syncStateToPostgres.mockRejectedValueOnce(new Error('transient pg failure'));

    await expect(persistStore()).rejects.toThrow('transient pg failure');

    expect(globalThis.__zetaDbSnapshot?.offeringAuditHistory.length).toBe(baselineSnapLen);
    expect(getStore().offeringAuditHistory.map((h) => h.id)).toEqual(baselineIds);
  });
});
