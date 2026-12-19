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
import {
  OfferingDomainError,
  countMrpBlockedOfferingsForProduct,
  createStoreProductOffering,
  createStoreServiceOffering,
  ensureLocalStageCOfferingsBackfilled,
  syncV1StoreAssignmentsToOfferings,
  updateStoreProductOffering,
} from '@/lib/services/offerings';
import { POST as createProductOfferingRoute } from '@/app/api/v1/admin/stores/[id]/product-offerings/route';
import { PATCH as patchProductOfferingRoute } from '@/app/api/v1/admin/stores/[id]/product-offerings/[offeringId]/route';
import * as offeringHistoryRoute from '@/app/api/v1/admin/offering-history/route';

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

describe('Stage C normalized Store Offerings & API enforcement', () => {
  let persistedDb: ZetaDatabaseState;

  beforeEach(async () => {
    delete globalThis.__zetaDbState;
    delete globalThis.__zetaDbSnapshot;
    delete globalThis.__zetaPgWriteQueue;
    delete globalThis.__zetaPgWriteSeq;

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

  it('rejects store selling prices above Master MRP (422) and rejects duplicate mappings (409)', async () => {
    const db = getStore();
    const store = db.stores[0];
    const mrpProduct = db.products.find((p) => p.mrpApplicable && p.mrpValue !== null)!;
    const secondStore = persistedDb.stores[1];
    persistedDb.storeProductOfferings = persistedDb.storeProductOfferings.filter(
      (o) => !(o.storeId === secondStore.id && o.productId === mrpProduct.id)
    );
    secondStore.productIds = secondStore.productIds.filter((id) => id !== mrpProduct.id);

    const overMrpReq = new NextRequest(
      `http://localhost:3000/api/v1/admin/stores/${secondStore.id}/product-offerings`,
      {
        method: 'POST',
        body: JSON.stringify({
          productId: mrpProduct.id,
          storeSellingPrice: Number(mrpProduct.mrpValue) + 25,
          availabilityStatus: 'AVAILABLE',
        }),
      }
    );
    const overMrpRes = await createProductOfferingRoute(overMrpReq, {
      params: Promise.resolve({ id: secondStore.id }),
    });
    expect(overMrpRes.status).toBe(422);

    const validReq = new NextRequest(
      `http://localhost:3000/api/v1/admin/stores/${secondStore.id}/product-offerings`,
      {
        method: 'POST',
        body: JSON.stringify({
          productId: mrpProduct.id,
          storeSellingPrice: Number(mrpProduct.mrpValue) - 1,
          availabilityStatus: 'AVAILABLE',
          reason: 'Initial valid price',
        }),
      }
    );
    const validRes = await createProductOfferingRoute(validReq, {
      params: Promise.resolve({ id: secondStore.id }),
    });
    expect(validRes.status).toBe(201);

    // Duplicate mapping returns 409
    const dupRes = await createProductOfferingRoute(
      new NextRequest(
        `http://localhost:3000/api/v1/admin/stores/${secondStore.id}/product-offerings`,
        {
          method: 'POST',
          body: JSON.stringify({
            productId: mrpProduct.id,
            storeSellingPrice: Number(mrpProduct.mrpValue) - 2,
            availabilityStatus: 'AVAILABLE',
          }),
        }
      ),
      { params: Promise.resolve({ id: secondStore.id }) }
    );
    expect(dupRes.status).toBe(409);

    // Cross-store offeringId mismatch returns 404
    const firstStoreOffering = db.storeProductOfferings.find((o) => o.storeId === store.id)!;
    const crossStorePatch = await patchProductOfferingRoute(
      new NextRequest(
        `http://localhost:3000/api/v1/admin/stores/${secondStore.id}/product-offerings/${firstStoreOffering.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ availabilityStatus: 'UNAVAILABLE' }),
        }
      ),
      { params: Promise.resolve({ id: secondStore.id, offeringId: firstStoreOffering.id }) }
    );
    expect(crossStorePatch.status).toBe(404);
  });

  it('derives MRP drift block without altering stored store prices when Master MRP decreases', () => {
    const db = getStore();
    const store = db.stores[1];
    const prod = db.products.find((p) => p.mrpApplicable && p.mrpValue !== null)!;
    db.storeProductOfferings = db.storeProductOfferings.filter(
      (o) => !(o.storeId === store.id && o.productId === prod.id)
    );

    const originalSelling = Number(prod.mrpValue);
    const created = createStoreProductOffering(db, {
      store,
      productId: prod.id,
      storeSellingPrice: originalSelling,
      availabilityStatus: 'AVAILABLE',
      actorAdminId: 'adm_super',
      actorName: 'Arjun Menon',
    });

    // Lower master MRP — existing store offering price must remain unchanged!
    prod.mrpValue = originalSelling - 5;
    expect(created.offering.storeSellingPrice).toBe(originalSelling);
    expect(countMrpBlockedOfferingsForProduct(db, prod)).toBeGreaterThanOrEqual(1);

    // Re-activating or updating availability while price > lowered MRP is blocked until price is fixed
    expect(() =>
      updateStoreProductOffering(db, {
        store,
        offeringId: created.offering.id,
        availabilityStatus: 'AVAILABLE',
        actorAdminId: 'adm_super',
        actorName: 'Arjun Menon',
      })
    ).toThrow(OfferingDomainError);
  });

  it('preserves custom prices during V1 assignment mirror sync and drops removed offerings', () => {
    const db = getStore();
    const store = db.stores[0];
    const keptProductId = store.productIds[0];
    const keptOffering = db.storeProductOfferings.find(
      (o) => o.storeId === store.id && o.productId === keptProductId
    )!;

    // Set custom price on keptOffering
    keptOffering.storeSellingPrice = keptOffering.storeSellingPrice - 2;
    keptOffering.storeSellingPricePaise = keptOffering.storeSellingPrice * 100;

    // Sync keeping only keptProductId
    syncV1StoreAssignmentsToOfferings(db, store, {
      nextProductIds: [keptProductId],
      actorAdminId: 'adm_super',
      actorName: 'Arjun Menon',
    });

    const after = db.storeProductOfferings.filter((o) => o.storeId === store.id);
    expect(after).toHaveLength(1);
    expect(after[0].storeSellingPricePaise).toBe(keptOffering.storeSellingPricePaise);
    expect(store.productIds).toEqual([keptProductId]);
  });

  it('creates direct Store Service Offerings without markup or MRP restrictions', () => {
    const db = getStore();
    const store = db.stores[1];
    const service = db.services[0];
    db.storeServiceOfferings = db.storeServiceOfferings.filter(
      (o) => !(o.storeId === store.id && o.serviceId === service.id)
    );

    const created = createStoreServiceOffering(db, {
      store,
      serviceId: service.id,
      storePrice: service.price + 150,
      availabilityStatus: 'AVAILABLE',
      offeringNotes: 'Extended hours surcharge included',
      actorAdminId: 'adm_super',
      actorName: 'Arjun Menon',
    });

    expect(created.offering.storePrice).toBe(service.price + 150);
    expect(created.offering.storePricePaise).toBe((service.price + 150) * 100);
    expect(created.view.isEligibleForPublication).toBe(true);
  });

  it('keeps /api/v1/admin/offering-history read-only (GET only, no mutation handlers)', async () => {
    expect('POST' in offeringHistoryRoute).toBe(false);
    expect('PATCH' in offeringHistoryRoute).toBe(false);
    expect('PUT' in offeringHistoryRoute).toBe(false);
    expect('DELETE' in offeringHistoryRoute).toBe(false);

    const res = await offeringHistoryRoute.GET(
      new NextRequest('http://localhost:3000/api/v1/admin/offering-history')
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.snapshotWindowBounded).toBe(true);
    expect(json.snapshotLimit).toBe(1000);
    expect(Array.isArray(json.items)).toBe(true);
  });
});
