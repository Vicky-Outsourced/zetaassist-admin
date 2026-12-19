import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createInitialSeedState, type ZetaDatabaseState } from '@/lib/db/seed-data';

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  findManyHistory: vi.fn(async () => []),
}));

vi.mock('@/lib/db/prisma', () => ({
  prisma: {
    adminOfferingAuditHistory: {
      findMany: mocks.findManyHistory,
    },
    store: {
      findMany: vi.fn(async () => []),
    },
  },
  isPrismaConfigured: vi.fn(() => true),
}));

vi.mock('@/lib/auth/session', () => ({
  requireAdmin: mocks.requireAdmin,
}));

import {
  OfferingDomainError,
  countMrpBlockedOfferingsForProduct,
  createStoreProductOffering,
  createStoreServiceOffering,
  ensureLocalStageCOfferingsBackfilled,
  syncV1StoreAssignmentsToOfferings,
  updateStoreProductOffering,
} from '@/lib/services/offerings';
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

  beforeEach(() => {
    persistedDb = createInitialSeedState();
    ensureLocalStageCOfferingsBackfilled(persistedDb);
    mocks.requireAdmin.mockReset();
    mocks.requireAdmin.mockResolvedValue(adminAuthSuccess());
    mocks.findManyHistory.mockClear();
  });

  it('rejects store selling prices above Master MRP (422), duplicate mappings (409), and cross-store mismatches (404)', () => {
    const db = persistedDb;
    const store = db.stores[0];
    const mrpProduct = db.products.find((p) => p.mrpApplicable && p.mrpValue !== null)!;
    const secondStore = db.stores[1];
    db.storeProductOfferings = db.storeProductOfferings.filter(
      (o) => !(o.storeId === secondStore.id && o.productId === mrpProduct.id)
    );
    secondStore.productIds = secondStore.productIds.filter((id) => id !== mrpProduct.id);

    expect(() =>
      createStoreProductOffering(db, {
        store: secondStore,
        productId: mrpProduct.id,
        storeSellingPrice: Number(mrpProduct.mrpValue) + 25,
        availabilityStatus: 'AVAILABLE',
        actorAdminId: 'adm_super',
        actorName: 'Arjun Menon',
      })
    ).toThrowError(expect.objectContaining({ httpStatus: 422 }));

    const valid = createStoreProductOffering(db, {
      store: secondStore,
      productId: mrpProduct.id,
      storeSellingPrice: Number(mrpProduct.mrpValue) - 1,
      availabilityStatus: 'AVAILABLE',
      reason: 'Initial valid price',
      actorAdminId: 'adm_super',
      actorName: 'Arjun Menon',
    });
    expect(valid.offering.storeSellingPrice).toBe(Number(mrpProduct.mrpValue) - 1);

    expect(() =>
      createStoreProductOffering(db, {
        store: secondStore,
        productId: mrpProduct.id,
        storeSellingPrice: Number(mrpProduct.mrpValue) - 2,
        availabilityStatus: 'AVAILABLE',
        actorAdminId: 'adm_super',
        actorName: 'Arjun Menon',
      })
    ).toThrowError(expect.objectContaining({ httpStatus: 409 }));

    const firstStoreOffering = db.storeProductOfferings.find((o) => o.storeId === store.id)!;
    expect(() =>
      updateStoreProductOffering(db, {
        store: secondStore,
        offeringId: firstStoreOffering.id,
        availabilityStatus: 'UNAVAILABLE',
        actorAdminId: 'adm_super',
        actorName: 'Arjun Menon',
      })
    ).toThrowError(expect.objectContaining({ httpStatus: 404 }));
  });

  it('derives MRP drift block without altering stored store prices when Master MRP decreases', () => {
    const db = persistedDb;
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

    prod.mrpValue = originalSelling - 5;
    expect(created.offering.storeSellingPrice).toBe(originalSelling);
    expect(countMrpBlockedOfferingsForProduct(db, prod)).toBeGreaterThanOrEqual(1);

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
    const db = persistedDb;
    const store = db.stores[0];
    const keptProductId = store.productIds[0];
    const keptOffering = db.storeProductOfferings.find(
      (o) => o.storeId === store.id && o.productId === keptProductId
    )!;

    keptOffering.storeSellingPrice = keptOffering.storeSellingPrice - 2;
    keptOffering.storeSellingPricePaise = keptOffering.storeSellingPrice * 100;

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
    const db = persistedDb;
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
