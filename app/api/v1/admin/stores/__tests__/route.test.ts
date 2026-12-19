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
import { GET as listOrValidateStores, POST as createStore } from '@/app/api/v1/admin/stores/route';
import { GET as getStoreById, PATCH as patchStoreById } from '@/app/api/v1/admin/stores/[id]/route';
import { GET as getPublicStorefront } from '@/app/api/v1/public/storefront/route';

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

function makeStorePayload(overrides: Record<string, unknown> = {}) {
  return {
    name: 'ZetaAssist HSR Express',
    code: 'BLR-HSR-99',
    branchIdentifier: 'HSR Sector 2',
    ownerContactName: 'Karthik Rao',
    phone: '+91 98450 11223',
    email: 'hsr@zetaassist.in',
    address: '27th Main Road, HSR Layout, Bengaluru 560102',
    latitude: 12.9116,
    longitude: 77.6474,
    storeType: 'Neighbourhood Hub',
    registrationType: 'GSTIN',
    registrationNumber: '29ABCDE1234F1Z5',
    description: 'Onboarding Stage B store',
    qrIdentifier: 'k3FmuC7bhKud7WZ',
    onboarding: true,
    ...overrides,
  };
}

describe('Stage B Stores API routes and Storefront safety', () => {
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

  it('validates Store QR URLs cleanly and rejects already-assigned identifiers', async () => {
    const validReq = new NextRequest(
      'http://localhost:3000/api/v1/admin/stores?qrUrl=' +
        encodeURIComponent('https://zetaassist.in/store/k3FmuC7bhKud7WZ')
    );
    const validRes = await listOrValidateStores(validReq);
    expect(validRes.status).toBe(200);
    expect(await validRes.json()).toEqual({
      valid: true,
      identifier: 'k3FmuC7bhKud7WZ',
      canonicalUrl: 'https://zetaassist.in/store/k3FmuC7bhKud7WZ',
      available: true,
      assignedStore: null,
      error: null,
    });

    const dupReq = new NextRequest(
      'http://localhost:3000/api/v1/admin/stores?qrUrl=' +
        encodeURIComponent('https://zetaassist.in/store/seedKoramangala01')
    );
    const dupRes = await listOrValidateStores(dupReq);
    const dupBody = await dupRes.json();
    expect(dupBody.valid).toBe(true);
    expect(dupBody.available).toBe(false);
    expect(dupBody.assignedStore.code).toBe('BLR-KOR-01');

    const badReq = new NextRequest(
      'http://localhost:3000/api/v1/admin/stores?qrUrl=' +
        encodeURIComponent('https://evil.example/store/k3FmuC7bhKud7WZ')
    );
    const badRes = await listOrValidateStores(badReq);
    const badBody = await badRes.json();
    expect(badBody.valid).toBe(false);
    expect(badBody.available).toBe(false);
  });

  it('creates an onboarded Store atomically in DRAFT status with qrIdentifier and hides it from storefront', async () => {
    const beforeCount = getStore().stores.length;

    const req = new NextRequest('http://localhost:3000/api/v1/admin/stores', {
      method: 'POST',
      body: JSON.stringify(makeStorePayload()),
    });
    const res = await createStore(req);
    expect(res.status).toBe(201);
    const body = await res.json();

    expect(body.store.status).toBe('DRAFT');
    expect(body.store.isActive).toBe(false);
    expect(body.store.qrIdentifier).toBe('k3FmuC7bhKud7WZ');
    expect(getStore().stores).toHaveLength(beforeCount + 1);
    // 1 commit for store creation + 1 commit for STORE_CREATED audit log
    expect(mocks.syncStateToPostgres).toHaveBeenCalledTimes(2);

    // Confirm public storefront excludes DRAFT store and never exposes qrIdentifier
    const storefrontRes = await getPublicStorefront();
    const storefrontBody = await storefrontRes.json();
    expect(
      storefrontBody.stores.some((s: { code: string }) => s.code === 'BLR-HSR-99')
    ).toBe(false);
    for (const s of storefrontBody.stores) {
      expect('qrIdentifier' in s).toBe(false);
    }
  });

  it('rejects duplicate QR assignment on Store creation with 409 and rejects activating during creation with 422', async () => {
    const dupReq = new NextRequest('http://localhost:3000/api/v1/admin/stores', {
      method: 'POST',
      body: JSON.stringify(
        makeStorePayload({ code: 'BLR-DUP-01', qrIdentifier: 'seedKoramangala01' })
      ),
    });
    const dupRes = await createStore(dupReq);
    expect(dupRes.status).toBe(409);

    const activeReq = new NextRequest('http://localhost:3000/api/v1/admin/stores', {
      method: 'POST',
      body: JSON.stringify(
        makeStorePayload({ code: 'BLR-ACT-01', status: 'ACTIVE', onboarding: false })
      ),
    });
    const activeRes = await createStore(activeReq);
    expect(activeRes.status).toBe(422);
  });

  it('rolls back failed database persistence and surfaces SQLSTATE 23505 as 409 without partial store creation', async () => {
    const beforeCount = getStore().stores.length;
    mocks.syncStateToPostgres.mockRejectedValueOnce(
      Object.assign(new Error('duplicate key value violates unique constraint'), { code: '23505' })
    );

    const req = new NextRequest('http://localhost:3000/api/v1/admin/stores', {
      method: 'POST',
      body: JSON.stringify(makeStorePayload({ qrIdentifier: 'v0p0aT4MvsoCCCr' })),
    });
    const res = await createStore(req);
    expect(res.status).toBe(409);
    expect(getStore().stores).toHaveLength(beforeCount);
    expect(persistedDb.stores).toHaveLength(beforeCount);
    expect(
      getStore().stores.some((s) => s.qrIdentifier === 'v0p0aT4MvsoCCCr')
    ).toBe(false);
  });

  it('replaces a Store QR identifier cleanly, writes audit log with previous & new IDs, and blocks activating DRAFT stores in Stage B', async () => {
    const createRes = await createStore(
      new NextRequest('http://localhost:3000/api/v1/admin/stores', {
        method: 'POST',
        body: JSON.stringify(makeStorePayload({ qrIdentifier: 'k3FmuC7bhKud7WZ' })),
      })
    );
    const { store: created } = await createRes.json();

    const detailRes = await getStoreById(
      new NextRequest(`http://localhost:3000/api/v1/admin/stores/${created.id}`),
      { params: Promise.resolve({ id: created.id }) }
    );
    expect(detailRes.status).toBe(200);
    const detailBody = await detailRes.json();
    expect(detailBody.canonicalQrUrl).toBe('https://zetaassist.in/store/k3FmuC7bhKud7WZ');

    const conflictPatch = await patchStoreById(
      new NextRequest(`http://localhost:3000/api/v1/admin/stores/${created.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ qrIdentifier: 'seedIndiranagar02' }),
      }),
      { params: Promise.resolve({ id: created.id }) }
    );
    expect(conflictPatch.status).toBe(409);

    const replacePatch = await patchStoreById(
      new NextRequest(`http://localhost:3000/api/v1/admin/stores/${created.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ qrIdentifier: 'FoRMTDo853NE888' }),
      }),
      { params: Promise.resolve({ id: created.id }) }
    );
    expect(replacePatch.status).toBe(200);
    const replaceBody = await replacePatch.json();
    expect(replaceBody.store.qrIdentifier).toBe('FoRMTDo853NE888');
    expect(replaceBody.canonicalQrUrl).toBe('https://zetaassist.in/store/FoRMTDo853NE888');

    const latestAudit = getStore().auditLogs[0];
    expect(latestAudit.action).toBe('STORE_QR_UPDATED');
    expect(latestAudit.previousValue).toEqual({ qrIdentifier: 'k3FmuC7bhKud7WZ' });
    expect(latestAudit.updatedValue).toEqual({ qrIdentifier: 'FoRMTDo853NE888' });

    const oldQrCheck = await listOrValidateStores(
      new NextRequest(
        'http://localhost:3000/api/v1/admin/stores?qrUrl=' +
          encodeURIComponent('https://zetaassist.in/store/k3FmuC7bhKud7WZ')
      )
    );
    expect((await oldQrCheck.json()).available).toBe(true);

    const activateDraftRes = await patchStoreById(
      new NextRequest(`http://localhost:3000/api/v1/admin/stores/${created.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'ACTIVE' }),
      }),
      { params: Promise.resolve({ id: created.id }) }
    );
    expect(activateDraftRes.status).toBe(422);
  });
});
