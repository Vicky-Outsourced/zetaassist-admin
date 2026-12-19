import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = {
  stores: [] as Array<Record<string, unknown>>,
  productOfferings: [] as Array<Record<string, unknown>>,
  serviceOfferings: [] as Array<Record<string, unknown>>,
  products: [
    {
      id: 'prd-1',
      categoryId: 'cat-1',
      name: 'A2 Cow Milk',
      description: 'Fresh milk',
      price: '80.00',
      mrp: '85.00',
      unit: '1 L',
      quantityModel: 'FIXED',
      quantityIncrement: '1',
      minimumQuantity: '1',
      maximumQuantity: null,
      isPerishable: true,
      recurringEnabled: false,
      recurrenceOptions: [],
      isAvailable: true,
      isActive: true,
      createdAt: new Date('2026-12-01T00:00:00.000Z'),
      updatedAt: new Date('2026-12-01T00:00:00.000Z'),
    },
  ],
  services: [] as Array<Record<string, unknown>>,
  termsVersions: [] as Array<Record<string, unknown>>,
  termsAcceptances: [] as Array<Record<string, unknown>>,
  entityMetas: new Map<string, Record<string, unknown>>(),
};

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
}));

function buildClient() {
  return {
    store: {
      findMany: vi.fn(async ({ where }: { where?: { status?: string; isActive?: boolean } } = {}) =>
        state.stores.filter((s) => {
          if (where?.status !== undefined && s.status !== where.status) return false;
          if (where?.isActive !== undefined && s.isActive !== where.isActive) return false;
          return true;
        })
      ),
      findUnique: vi.fn(async ({ where }: { where: { id?: string; code?: string } }) =>
        state.stores.find((s) => (where.id ? s.id === where.id : s.code === where.code)) ?? null
      ),
      findFirst: vi.fn(async ({ where }: { where?: { qrIdentifier?: string; id?: { not: string } } } = {}) =>
        state.stores.find((s) => {
          if (where?.id?.not && s.id === where.id.not) return false;
          if (where?.qrIdentifier !== undefined && s.qrIdentifier !== where.qrIdentifier) return false;
          return true;
        }) ?? null
      ),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const now = new Date();
        const created = {
          ...data,
          id: data.id ?? `str-${state.stores.length + 1}`,
          status: data.status ?? 'DRAFT',
          isActive: data.isActive ?? false,
          qrIdentifier: data.qrIdentifier ?? null,
          activatedAt: null,
          activatedBy: null,
          createdAt: now,
          updatedAt: now,
        };
        state.stores.unshift(created);
        return created;
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const s = state.stores.find((item) => item.id === where.id);
        if (!s) throw new Error('Not found');
        Object.assign(s, data, { updatedAt: new Date() });
        return s;
      }),
    },
    storeProductOffering: {
      findMany: vi.fn(async ({ where }: { where?: { storeId?: string } } = {}) =>
        where?.storeId
          ? state.productOfferings.filter((o) => o.storeId === where.storeId)
          : [...state.productOfferings]
      ),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const now = new Date();
        const created = { ...data, id: `spo-${state.productOfferings.length + 1}`, createdAt: now, updatedAt: now };
        state.productOfferings.push(created);
        return created;
      }),
      upsert: vi.fn(async ({ where, create, update }: { where: { storeId_productId: { storeId: string; productId: string } }; create: Record<string, unknown>; update: Record<string, unknown> }) => {
        const existing = state.productOfferings.find(
          (o) =>
            o.storeId === where.storeId_productId.storeId &&
            o.productId === where.storeId_productId.productId
        );
        if (existing) {
          Object.assign(existing, update, { updatedAt: new Date() });
          return existing;
        }
        const now = new Date();
        const created = { ...create, id: `spo-${state.productOfferings.length + 1}`, createdAt: now, updatedAt: now };
        state.productOfferings.push(created);
        return created;
      }),
      deleteMany: vi.fn(async () => ({ count: 0 })),
    },
    storeServiceOffering: {
      findMany: vi.fn(async () => [...state.serviceOfferings]),
      deleteMany: vi.fn(async () => ({ count: 0 })),
    },
    product: { findMany: vi.fn(async () => [...state.products]) },
    productCategory: {
      findMany: vi.fn(async () => [
        {
          id: 'cat-1',
          name: 'Dairy',
          description: '',
          imageAssetId: null,
          displayOrder: 0,
          isActive: true,
          createdAt: new Date('2026-12-01T00:00:00.000Z'),
          updatedAt: new Date('2026-12-01T00:00:00.000Z'),
        },
      ]),
    },
    service: { findMany: vi.fn(async () => [...state.services]) },
    serviceCategory: { findMany: vi.fn(async () => []) },
    promotionalBanner: { findMany: vi.fn(async () => []) },
    offer: { findMany: vi.fn(async () => []) },
    fAQ: { findMany: vi.fn(async () => []) },
    supportConfiguration: { findUnique: vi.fn(async () => null) },
    adminSettings: { findUnique: vi.fn(async () => null) },
    adminEntityMeta: {
      findMany: vi.fn(async ({ where }: { where?: { entityType?: string } } = {}) =>
        Array.from(state.entityMetas.entries())
          .filter(([k]) => !where?.entityType || k.startsWith(`${where.entityType}:`))
          .map(([k, payload]) => {
            const [entityType, entityId] = k.split(':');
            return { entityType, entityId, payload, updatedAt: new Date() };
          })
      ),
      findUnique: vi.fn(async ({ where }: { where: { entityType_entityId: { entityType: string; entityId: string } } }) => {
        const key = `${where.entityType_entityId.entityType}:${where.entityType_entityId.entityId}`;
        const payload = state.entityMetas.get(key);
        return payload
          ? {
              entityType: where.entityType_entityId.entityType,
              entityId: where.entityType_entityId.entityId,
              payload,
              updatedAt: new Date(),
            }
          : null;
      }),
      upsert: vi.fn(async ({ where, create, update }: { where: { entityType_entityId: { entityType: string; entityId: string } }; create: { payload: Record<string, unknown> }; update: { payload: Record<string, unknown> } }) => {
        const key = `${where.entityType_entityId.entityType}:${where.entityType_entityId.entityId}`;
        const payload = state.entityMetas.has(key) ? update.payload : create.payload;
        state.entityMetas.set(key, payload);
        return {
          entityType: where.entityType_entityId.entityType,
          entityId: where.entityType_entityId.entityId,
          payload,
          updatedAt: new Date(),
        };
      }),
    },
    adminProductCatalogExt: { findMany: vi.fn(async () => []) },
    adminServiceCatalogExt: { findMany: vi.fn(async () => []) },
    adminStoreTermsVersion: {
      findMany: vi.fn(async () => [...state.termsVersions]),
      findFirst: vi.fn(async ({ where }: { where?: { isActive?: boolean } } = {}) =>
        state.termsVersions.find((v) =>
          where?.isActive !== undefined ? v.isActive === where.isActive : true
        ) ?? null
      ),
      findUnique: vi.fn(async ({ where }: { where: { id?: string } }) =>
        state.termsVersions.find((v) => v.id === where.id) ?? null
      ),
      updateMany: vi.fn(async ({ data }: { data: { isActive: boolean } }) => {
        for (const v of state.termsVersions) v.isActive = data.isActive;
        return { count: state.termsVersions.length };
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const v = state.termsVersions.find((item) => item.id === where.id);
        if (!v) throw new Error('Not found');
        Object.assign(v, data, { updatedAt: new Date() });
        return v;
      }),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const now = new Date();
        const created = { ...data, id: data.id ?? `tv-${state.termsVersions.length + 1}`, createdAt: now, updatedAt: now };
        state.termsVersions.unshift(created);
        return created;
      }),
    },
    adminStoreTermsAcceptance: {
      findMany: vi.fn(async ({ where }: { where?: { storeId?: string } } = {}) =>
        where?.storeId
          ? state.termsAcceptances.filter((a) => a.storeId === where.storeId)
          : [...state.termsAcceptances]
      ),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const created = { ...data, id: data.id ?? `ta-${state.termsAcceptances.length + 1}`, createdAt: new Date() };
        state.termsAcceptances.unshift(created);
        return created;
      }),
    },
    adminAuditLog: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
        ...data,
        createdAt: new Date(),
      })),
    },
  };
}

vi.mock('@/lib/db/prisma', () => {
  const client = buildClient();
  return {
    prisma: {
      ...client,
      $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(buildClient())),
    },
    isPrismaConfigured: vi.fn(() => true),
  };
});

vi.mock('@/lib/auth/session', () => ({
  requireAdmin: mocks.requireAdmin,
}));

import { POST as createTerms } from '@/app/api/v1/admin/store-terms/route';
import { POST as activateTerms } from '@/app/api/v1/admin/store-terms/[id]/activate/route';
import { POST as createStore } from '@/app/api/v1/admin/stores/route';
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

describe('Stage D Store Onboarding Activation, QR Gate, and TEMPORARILY_CLOSED Transitions', () => {
  beforeEach(() => {
    state.stores = [];
    state.productOfferings = [];
    state.serviceOfferings = [];
    state.termsVersions = [];
    state.termsAcceptances = [];
    state.entityMetas.clear();
    mocks.requireAdmin.mockReset();
    mocks.requireAdmin.mockResolvedValue(adminAuthSuccess());
  });

  it('requires QR + active terms acceptance before activation, and preserves QR across TEMPORARILY_CLOSED', async () => {
    // 1. Create & activate terms
    const tRes = await createTerms(
      new NextRequest('http://localhost:3000/api/v1/admin/store-terms', {
        method: 'POST',
        body: JSON.stringify({
          versionCode: 'v1.0',
          title: 'Partner Terms',
          contentMarkdown: '# ZetaAssist Partner Terms\n\nPartner agrees to standard store SLA and pricing.',
          effectiveDate: '2026-12-01',
          activateImmediately: false,
        }),
      })
    );
    const { version } = await tRes.json();
    await activateTerms(
      new NextRequest(`http://localhost:3000/api/v1/admin/store-terms/${version.id}/activate`, {
        method: 'POST',
      }),
      { params: Promise.resolve({ id: version.id }) }
    );

    // 2. Create DRAFT store with product offering & QR
    const sRes = await createStore(
      new NextRequest('http://localhost:3000/api/v1/admin/stores', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Stage D Hub',
          code: 'BLR-STGD-01',
          branchIdentifier: 'Indiranagar',
          ownerContactName: 'Karthik Rao',
          phone: '+91 98450 11223',
          email: 'stgd@zetaassist.in',
          address: '100 Feet Road, Indiranagar, Bengaluru 560038',
          latitude: 12.9784,
          longitude: 77.6408,
          storeType: 'Retail',
          description: 'Test store',
          qrIdentifier: 'k3FmuC7bhKud7WZ',
          productIds: ['prd-1'],
          serviceIds: [],
        }),
      })
    );
    expect(sRes.status).toBe(201);
    const { store } = await sRes.json();

    // 3. Activation without active terms acceptance (e.g. non-existent termsVersionId) fails with 422
    const blockedRes = await activateOnboardedStore(
      new NextRequest('http://localhost:3000/api/v1/admin/stores/onboarding/activate', {
        method: 'POST',
        body: JSON.stringify({
          storeId: store.id,
          termsVersionId: 'non-active-version',
          authorizedPersonName: 'Karthik Rao',
          acceptedManually: true,
        }),
      })
    );
    expect(blockedRes.status).toBe(422);

    // Map an AVAILABLE StoreProductOffering for the store
    state.productOfferings.push({
      id: 'spo-1',
      storeId: store.id,
      productId: 'prd-1',
      basePrice: '80.00',
      isAvailable: true,
      isActive: true,
      availabilityStatus: 'AVAILABLE',
      storeAttributes: {},
      createdAt: new Date('2026-12-01T00:00:00.000Z'),
      updatedAt: new Date('2026-12-01T00:00:00.000Z'),
    });

    // 4. Record terms acceptance & activate with active termsVersionId -> succeeds
    const okRes = await activateOnboardedStore(
      new NextRequest('http://localhost:3000/api/v1/admin/stores/onboarding/activate', {
        method: 'POST',
        body: JSON.stringify({
          storeId: store.id,
          termsVersionId: version.id,
          authorizedPersonName: 'Karthik Rao',
          acceptedManually: true,
        }),
      })
    );
    if (okRes.status !== 200) {
      throw new Error(`Unexpected activate status ${okRes.status}: ${await okRes.text()}`);
    }
    expect(okRes.status).toBe(200);
    const okJson = await okRes.json();
    expect(okJson.store.status).toBe('ACTIVE');

    // 5. Transition to TEMPORARILY_CLOSED preserves qrIdentifier
    const closeRes = await patchOperationalStatus(
      new NextRequest(`http://localhost:3000/api/v1/admin/stores/${store.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'TEMPORARILY_CLOSED', reason: 'Inventory audit' }),
      }),
      { params: Promise.resolve({ id: store.id }) }
    );
    expect(closeRes.status).toBe(200);
    const closeJson = await closeRes.json();
    expect(closeJson.store.status).toBe('TEMPORARILY_CLOSED');
    expect(closeJson.store.qrIdentifier).toBe('k3FmuC7bhKud7WZ');

    const pubRes = await getPublicStorefront();
    expect(pubRes.status).toBe(200);
    const pubJson = await pubRes.json();
    expect(pubJson.stores).toHaveLength(0);
  });
});
