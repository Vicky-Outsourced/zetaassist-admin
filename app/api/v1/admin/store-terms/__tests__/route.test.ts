import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createInitialSeedState, type ZetaDatabaseState } from '@/lib/db/seed-data';

const mocks = vi.hoisted(() => ({
  isPostgresConfigured: vi.fn(() => true),
  loadStateFromPostgres: vi.fn<() => Promise<ZetaDatabaseState>>(),
  syncStateToPostgres: vi.fn<(prev: ZetaDatabaseState, next: ZetaDatabaseState) => Promise<void>>(),
  requireAdmin: vi.fn(),
}));

vi.mock('@/lib/db/postgres', () => ({
  isPostgresConfigured: mocks.isPostgresConfigured,
  loadStateFromPostgres: mocks.loadStateFromPostgres,
  syncStateToPostgres: mocks.syncStateToPostgres,
}));

vi.mock('@/lib/auth/session', () => ({
  requireAdmin: mocks.requireAdmin,
}));

import { ensureStoreLoaded, getStore } from '@/lib/db/store';
import { GET as listTerms, POST as createTerms } from '@/app/api/v1/admin/store-terms/route';
import { GET as getActiveTerms } from '@/app/api/v1/admin/store-terms/active/route';
import { POST as activateTerms } from '@/app/api/v1/admin/store-terms/[id]/activate/route';
import {
  GET as listStoreAcceptances,
  POST as recordStoreAcceptance,
} from '@/app/api/v1/admin/stores/[id]/terms-acceptances/route';

function adminAuthSuccess() {
  return {
    ok: true as const,
    admin: {
      id: 'adm_super',
      name: 'Arjun Menon',
      email: 'admin@zetaassist.in',
      role: 'SUPER_ADMIN' as const,
      status: 'ACTIVE' as const,
      lastLoginAt: null,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    },
  };
}

describe('Stage D Store Terms & Acceptances API routes', () => {
  let persistedDb: ZetaDatabaseState;

  beforeEach(async () => {
    delete globalThis.__zetaDbState;
    delete globalThis.__zetaDbSnapshot;
    delete globalThis.__zetaLoadInFlight;
    delete globalThis.__zetaPgWriteQueue;
    delete globalThis.__zetaPgWriteSeq;
    delete globalThis.__zetaStoreTermsLockQueue;

    persistedDb = createInitialSeedState();

    mocks.isPostgresConfigured.mockReturnValue(true);
    mocks.loadStateFromPostgres.mockReset();
    mocks.syncStateToPostgres.mockReset();
    mocks.requireAdmin.mockReset();

    mocks.loadStateFromPostgres.mockImplementation(async () => structuredClone(persistedDb));
    mocks.syncStateToPostgres.mockImplementation(async (_prev, next) => {
      persistedDb = structuredClone(next);
    });
    mocks.requireAdmin.mockImplementation(async () => {
      await ensureStoreLoaded();
      return adminAuthSuccess();
    });

    await ensureStoreLoaded();
  });

  it('creates immutable Store Terms versions, enforces single active version, and commits audit log in a single persistStore call', async () => {
    const initialActive = await getActiveTerms(
      new NextRequest('http://localhost:3000/api/v1/admin/store-terms/active')
    );
    expect(initialActive.status).toBe(200);
    expect((await initialActive.json()).activeVersion).toBeNull();

    const createV1Res = await createTerms(
      new NextRequest('http://localhost:3000/api/v1/admin/store-terms', {
        method: 'POST',
        body: JSON.stringify({
          versionCode: 'v1.0',
          title: 'ZetaAssist Store Partner Terms',
          contentMarkdown: '# Terms v1\n- Follow MRP limits strictly.',
          effectiveDate: '2026-03-01',
          activateImmediately: true,
        }),
      })
    );
    expect(createV1Res.status).toBe(201);
    const v1Body = await createV1Res.json();
    expect(v1Body.version.isActive).toBe(true);
    expect(mocks.syncStateToPostgres).toHaveBeenCalledTimes(1);
    expect(getStore().auditLogs[0].action).toBe('STORE_TERMS_VERSION_CREATED');

    // Duplicate versionCode rejected
    const dupRes = await createTerms(
      new NextRequest('http://localhost:3000/api/v1/admin/store-terms', {
        method: 'POST',
        body: JSON.stringify({
          versionCode: 'V1.0',
          title: 'Duplicate',
          contentMarkdown: '# Duplicate Terms Content Line',
          effectiveDate: '2026-03-02',
          activateImmediately: false,
        }),
      })
    );
    expect(dupRes.status).toBe(409);

    // Create inactive v2.0 and then activate it
    const createV2Res = await createTerms(
      new NextRequest('http://localhost:3000/api/v1/admin/store-terms', {
        method: 'POST',
        body: JSON.stringify({
          versionCode: 'v2.0',
          title: 'ZetaAssist Store Partner Terms v2',
          contentMarkdown: '# Terms v2\n- Updated delivery SLAs.',
          effectiveDate: '2026-04-01',
          activateImmediately: false,
        }),
      })
    );
    expect(createV2Res.status).toBe(201);
    const v2Body = await createV2Res.json();
    expect(v2Body.version.isActive).toBe(false);

    mocks.syncStateToPostgres.mockClear();
    const activateRes = await activateTerms(
      new NextRequest(`http://localhost:3000/api/v1/admin/store-terms/${v2Body.version.id}/activate`, {
        method: 'POST',
      }),
      { params: Promise.resolve({ id: v2Body.version.id }) }
    );
    expect(activateRes.status).toBe(200);
    expect(mocks.syncStateToPostgres).toHaveBeenCalledTimes(1);
    expect(getStore().auditLogs[0].action).toBe('STORE_TERMS_VERSION_ACTIVATED');

    const listRes = await listTerms(
      new NextRequest('http://localhost:3000/api/v1/admin/store-terms')
    );
    const listBody = await listRes.json();
    expect(listBody.activeVersion.id).toBe(v2Body.version.id);
    expect(listBody.versions.filter((v: { isActive: boolean }) => v.isActive)).toHaveLength(1);
  });

  it('records manual store Terms acceptance only against the currently active version and commits atomically with audit log', async () => {
    const v1Res = await createTerms(
      new NextRequest('http://localhost:3000/api/v1/admin/store-terms', {
        method: 'POST',
        body: JSON.stringify({
          versionCode: 'v1.0',
          title: 'Terms v1',
          contentMarkdown: '# Partner Terms v1\n- Follow store MRP rules.',
          effectiveDate: '2026-03-01',
          activateImmediately: true,
        }),
      })
    );
    const { version: v1 } = await v1Res.json();

    const v2Res = await createTerms(
      new NextRequest('http://localhost:3000/api/v1/admin/store-terms', {
        method: 'POST',
        body: JSON.stringify({
          versionCode: 'v2.0',
          title: 'Terms v2',
          contentMarkdown: '# Partner Terms v2\n- Updated store fulfilment SLAs.',
          effectiveDate: '2026-04-01',
          activateImmediately: true,
        }),
      })
    );
    const { version: v2 } = await v2Res.json();

    const legacyStore = getStore().stores[0];

    // Stale inactive version v1 rejected
    const staleRes = await recordStoreAcceptance(
      new NextRequest(
        `http://localhost:3000/api/v1/admin/stores/${legacyStore.id}/terms-acceptances`,
        {
          method: 'POST',
          body: JSON.stringify({
            termsVersionId: v1.id,
            authorizedPersonName: 'Ramesh Nair',
            acceptedManually: true,
          }),
        }
      ),
      { params: Promise.resolve({ id: legacyStore.id }) }
    );
    expect(staleRes.status).toBe(422);

    // Active version v2 succeeds with single commit
    mocks.syncStateToPostgres.mockClear();
    const okRes = await recordStoreAcceptance(
      new NextRequest(
        `http://localhost:3000/api/v1/admin/stores/${legacyStore.id}/terms-acceptances`,
        {
          method: 'POST',
          body: JSON.stringify({
            termsVersionId: v2.id,
            authorizedPersonName: 'Ramesh Nair',
            authorizedPersonRole: 'Store Owner',
            acceptedManually: true,
            remarks: 'Confirmed during quarterly review.',
          }),
        }
      ),
      { params: Promise.resolve({ id: legacyStore.id }) }
    );
    expect(okRes.status).toBe(201);
    const okBody = await okRes.json();
    expect(okBody.complianceState).toBe('ACCEPTED_ACTIVE');
    expect(mocks.syncStateToPostgres).toHaveBeenCalledTimes(1);
    expect(getStore().auditLogs[0].action).toBe('STORE_TERMS_ACCEPTED');

    const getAccRes = await listStoreAcceptances(
      new NextRequest(
        `http://localhost:3000/api/v1/admin/stores/${legacyStore.id}/terms-acceptances`
      ),
      { params: Promise.resolve({ id: legacyStore.id }) }
    );
    const getAccBody = await getAccRes.json();
    expect(getAccBody.acceptances).toHaveLength(1);
    expect(getAccBody.acceptances[0].termsChecksumSnapshot).toBe(v2.contentChecksum);
  });
});
