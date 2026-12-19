import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createInitialSeedState, type ZetaDatabaseState } from '@/lib/db/seed-data';
import { ensureLocalStageCOfferingsBackfilled } from '@/lib/services/offerings';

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
import { POST as createTerms } from '@/app/api/v1/admin/store-terms/route';
import { POST as activateTerms } from '@/app/api/v1/admin/store-terms/[id]/activate/route';
import { POST as createStore } from '@/app/api/v1/admin/stores/route';
import { GET as getStoreById, PATCH as patchStoreById } from '@/app/api/v1/admin/stores/[id]/route';
import { POST as activateOnboardedStore } from '@/app/api/v1/admin/stores/onboarding/activate/route';
import { PATCH as patchOperationalStatus } from '@/app/api/v1/admin/stores/[id]/status/route';
import { POST as recordStoreAcceptance } from '@/app/api/v1/admin/stores/[id]/terms-acceptances/route';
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

async function createDraftStoreWithProduct(qr = 'k3FmuC7bhKud7WZ', code = 'BLR-STGD-01') {
  const res = await createStore(
    new NextRequest('http://localhost:3000/api/v1/admin/stores', {
      method: 'POST',
      body: JSON.stringify({
        name: `Store ${code}`,
        code,
        branchIdentifier: 'HSR Sector 4',
        ownerContactName: 'Karthik Rao',
        phone: '+91 98450 22334',
        email: `${code.toLowerCase()}@zetaassist.in`,
        address: '27th Main, HSR Layout, Bengaluru 560102',
        latitude: 12.9116,
        longitude: 77.6474,
        storeType: 'Neighbourhood Hub',
        registrationType: 'GSTIN',
        registrationNumber: '29ABCDE1234F1Z5',
        description: 'Stage D onboarding draft store',
        qrIdentifier: qr,
        onboarding: true,
      }),
    })
  );
  const { store } = await res.json();

  const db = getStore();
  const product = db.products.find((p) => p.isActive)!;
  await patchStoreById(
    new NextRequest(`http://localhost:3000/api/v1/admin/stores/${store.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ productIds: [product.id] }),
    }),
    { params: Promise.resolve({ id: store.id }) }
  );
  return getStore().stores.find((s) => s.id === store.id)!;
}

describe('Stage D Onboarding Activation, Operational Controls, Concurrency & Transaction Atomicity', () => {
  let persistedDb: ZetaDatabaseState;

  beforeEach(async () => {
    delete globalThis.__zetaDbState;
    delete globalThis.__zetaDbSnapshot;
    delete globalThis.__zetaLoadInFlight;
    delete globalThis.__zetaPgWriteQueue;
    delete globalThis.__zetaPgWriteSeq;
    delete globalThis.__zetaStoreTermsLockQueue;

    persistedDb = createInitialSeedState();
    ensureLocalStageCOfferingsBackfilled(persistedDb);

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

  it('activates a retail-only DRAFT store in Step 5 cleanly, exposing it on storefront and committing store + acceptance + audit in ONE persistStore()', async () => {
    const tRes = await createTerms(
      new NextRequest('http://localhost:3000/api/v1/admin/store-terms', {
        method: 'POST',
        body: JSON.stringify({
          versionCode: 'v1.0',
          title: 'Partner Terms v1',
          contentMarkdown: '# ZetaAssist Partner Terms\n- Maintain Master MRP & QR rules.',
          effectiveDate: '2026-03-01',
          activateImmediately: true,
        }),
      })
    );
    const { version: termsV1 } = await tRes.json();

    const draft = await createDraftStoreWithProduct();
    expect(draft.status).toBe('DRAFT');

    mocks.syncStateToPostgres.mockClear();
    const actRes = await activateOnboardedStore(
      new NextRequest('http://localhost:3000/api/v1/admin/stores/onboarding/activate', {
        method: 'POST',
        body: JSON.stringify({
          storeId: draft.id,
          termsVersionId: termsV1.id,
          authorizedPersonName: 'Karthik Rao',
          authorizedPersonRole: 'Proprietor',
          acceptedManually: true,
          remarks: 'Signed offline copy verified.',
        }),
      })
    );
    expect(actRes.status).toBe(200);
    const actBody = await actRes.json();
    expect(actBody.store.status).toBe('ACTIVE');
    expect(actBody.store.isActive).toBe(true);
    expect(actBody.acceptance.termsVersionCodeSnapshot).toBe('v1.0');

    // Store + Acceptance + STORE_ONBOARDED_ACTIVATED audit entry committed together in ONE call
    expect(mocks.syncStateToPostgres).toHaveBeenCalledTimes(1);
    expect(getStore().auditLogs[0].action).toBe('STORE_ONBOARDED_ACTIVATED');

    // Store is now exposed cleanly on customer storefront
    const sfRes = await getPublicStorefront();
    const sfBody = await sfRes.json();
    expect(sfBody.stores.some((s: { id: string }) => s.id === draft.id)).toBe(true);
  });

  it('rolls back store status, acceptance record, and audit log together when persistStore() fails during activation', async () => {
    const tRes = await createTerms(
      new NextRequest('http://localhost:3000/api/v1/admin/store-terms', {
        method: 'POST',
        body: JSON.stringify({
          versionCode: 'v1.0',
          title: 'Partner Terms v1',
          contentMarkdown: '# ZetaAssist Partner Terms\n- Maintain Master MRP & QR rules.',
          effectiveDate: '2026-03-01',
          activateImmediately: true,
        }),
      })
    );
    const { version: termsV1 } = await tRes.json();
    const draft = await createDraftStoreWithProduct('rollbackQr00001', 'BLR-RBK-01');
    const auditCountBefore = getStore().auditLogs.length;

    mocks.syncStateToPostgres.mockRejectedValueOnce(new Error('Simulated DB write failure'));

    const failRes = await activateOnboardedStore(
      new NextRequest('http://localhost:3000/api/v1/admin/stores/onboarding/activate', {
        method: 'POST',
        body: JSON.stringify({
          storeId: draft.id,
          termsVersionId: termsV1.id,
          authorizedPersonName: 'Karthik Rao',
          acceptedManually: true,
        }),
      })
    );
    expect(failRes.status).toBe(500);

    // Everything rolled back atomically: store stays DRAFT, 0 acceptances, 0 orphan audit logs
    expect(getStore().stores.find((s) => s.id === draft.id)?.status).toBe('DRAFT');
    expect(getStore().stores.find((s) => s.id === draft.id)?.isActive).toBe(false);
    expect(getStore().storeTermsAcceptances).toHaveLength(0);
    expect(getStore().auditLogs).toHaveLength(auditCountBefore);
    expect(persistedDb.storeTermsAcceptances).toHaveLength(0);
  });

  it('prevents activating a Store against a Terms version that became inactive under a concurrent Terms activation race', async () => {
    const v1Res = await createTerms(
      new NextRequest('http://localhost:3000/api/v1/admin/store-terms', {
        method: 'POST',
        body: JSON.stringify({
          versionCode: 'v1.0',
          title: 'Terms v1',
          contentMarkdown: '# ZetaAssist Partner Terms\n- Maintain Master MRP & QR rules.',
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
          contentMarkdown: '# ZetaAssist Partner Terms v2\n- Updated SLAs and guidelines.',
          effectiveDate: '2026-04-01',
          activateImmediately: false,
        }),
      })
    );
    const { version: v2 } = await v2Res.json();

    const draft = await createDraftStoreWithProduct('concurrentRace01', 'BLR-RAC-01');

    // Simulate slow DB commit inside the critical section when v2 activates
    mocks.syncStateToPostgres.mockImplementation(async (_prev, next) => {
      await new Promise((resolve) => setTimeout(resolve, 25));
      persistedDb = structuredClone(next);
    });

    // Fire Terms activation to v2 AND Store activation referencing stale v1 concurrently
    const [termsSwitchRes, storeActivateRes] = await Promise.all([
      activateTerms(
        new NextRequest(`http://localhost:3000/api/v1/admin/store-terms/${v2.id}/activate`, {
          method: 'POST',
        }),
        { params: Promise.resolve({ id: v2.id }) }
      ),
      activateOnboardedStore(
        new NextRequest('http://localhost:3000/api/v1/admin/stores/onboarding/activate', {
          method: 'POST',
          body: JSON.stringify({
            storeId: draft.id,
            termsVersionId: v1.id,
            authorizedPersonName: 'Karthik Rao',
            acceptedManually: true,
          }),
        })
      ),
    ]);

    expect(termsSwitchRes.status).toBe(200);
    // Lock serialized storeActivateRes AFTER termsSwitchRes completed, so v1 was rejected!
    expect(storeActivateRes.status).toBe(422);
    expect(getStore().stores.find((s) => s.id === draft.id)?.status).toBe('DRAFT');
    expect(getStore().storeTermsAcceptances).toHaveLength(0);
  });

  it('enforces mandatory operational status reasons and blocks reactivating legacy deactivated stores until manual active Terms acceptance is recorded', async () => {
    const tRes = await createTerms(
      new NextRequest('http://localhost:3000/api/v1/admin/store-terms', {
        method: 'POST',
        body: JSON.stringify({
          versionCode: 'v1.0',
          title: 'Partner Terms v1',
          contentMarkdown: '# ZetaAssist Partner Terms\n- Maintain Master MRP & QR rules.',
          effectiveDate: '2026-03-01',
          activateImmediately: true,
        }),
      })
    );
    const { version: termsV1 } = await tRes.json();

    const legacyStore = getStore().stores.find((s) => s.status === 'ACTIVE')!;
    const detailBefore = await (
      await getStoreById(
        new NextRequest(`http://localhost:3000/api/v1/admin/stores/${legacyStore.id}`),
        { params: Promise.resolve({ id: legacyStore.id }) }
      )
    ).json();
    expect(detailBefore.termsComplianceState).toBe('LEGACY_NOT_RECORDED');
    expect(detailBefore.termsComplianceLabel).toBe('Legacy — Acceptance Not Recorded');

    // Missing reason -> 400
    const missingReasonRes = await patchOperationalStatus(
      new NextRequest(`http://localhost:3000/api/v1/admin/stores/${legacyStore.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'TEMPORARILY_DISABLED', reason: 'no' }),
      }),
      { params: Promise.resolve({ id: legacyStore.id }) }
    );
    expect(missingReasonRes.status).toBe(400);

    // Valid temporary disable hides store from storefront in 1 commit
    mocks.syncStateToPostgres.mockClear();
    const disableRes = await patchOperationalStatus(
      new NextRequest(`http://localhost:3000/api/v1/admin/stores/${legacyStore.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: 'TEMPORARILY_DISABLED',
          reason: 'Scheduled cold-chain maintenance window',
        }),
      }),
      { params: Promise.resolve({ id: legacyStore.id }) }
    );
    expect(disableRes.status).toBe(200);
    expect((await disableRes.json()).store.isActive).toBe(false);
    expect(mocks.syncStateToPostgres).toHaveBeenCalledTimes(1);

    // Reactivating without active Terms acceptance -> 422
    const blockedReactivate = await patchOperationalStatus(
      new NextRequest(`http://localhost:3000/api/v1/admin/stores/${legacyStore.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: 'ACTIVE',
          reason: 'Attempting reopen before Terms confirmation',
        }),
      }),
      { params: Promise.resolve({ id: legacyStore.id }) }
    );
    expect(blockedReactivate.status).toBe(422);

    // Also block bypassing via full-edit PATCH
    const bypassEditRes = await patchStoreById(
      new NextRequest(`http://localhost:3000/api/v1/admin/stores/${legacyStore.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: legacyStore.name,
          code: legacyStore.code,
          branchIdentifier: legacyStore.branchIdentifier,
          ownerContactName: legacyStore.ownerContactName,
          phone: legacyStore.phone,
          email: legacyStore.email,
          address: legacyStore.address,
          latitude: legacyStore.latitude,
          longitude: legacyStore.longitude,
          storeType: legacyStore.storeType,
          description: legacyStore.description,
          status: 'ACTIVE',
        }),
      }),
      { params: Promise.resolve({ id: legacyStore.id }) }
    );
    expect(bypassEditRes.status).toBe(422);

    // Record manual acceptance of active Terms -> reactivation now succeeds!
    const accRes = await recordStoreAcceptance(
      new NextRequest(
        `http://localhost:3000/api/v1/admin/stores/${legacyStore.id}/terms-acceptances`,
        {
          method: 'POST',
          body: JSON.stringify({
            termsVersionId: termsV1.id,
            authorizedPersonName: legacyStore.ownerContactName || 'Store Owner',
            acceptedManually: true,
          }),
        }
      ),
      { params: Promise.resolve({ id: legacyStore.id }) }
    );
    expect(accRes.status).toBe(201);

    const reactivateRes = await patchOperationalStatus(
      new NextRequest(`http://localhost:3000/api/v1/admin/stores/${legacyStore.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: 'ACTIVE',
          reason: 'Maintenance finished and Terms acceptance verified',
        }),
      }),
      { params: Promise.resolve({ id: legacyStore.id }) }
    );
    expect(reactivateRes.status).toBe(200);
    expect((await reactivateRes.json()).store.isActive).toBe(true);
  });
});
