import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '@/lib/generated/prisma';

type MockStore = {
  id: string;
  code: string;
  name: string;
  branchArea: string;
  ownerName: string;
  phone: string;
  email: string;
  address: string;
  city: string;
  postalCode: string;
  latitude: string | null;
  longitude: string | null;
  operationalHours: string;
  notes: string;
  status: 'DRAFT' | 'ACTIVE' | 'TEMPORARILY_CLOSED' | 'INACTIVE';
  isActive: boolean;
  qrIdentifier: string | null;
  activatedAt: Date | null;
  activatedBy: string | null;
  onboardedByAdminId: string | null;
  createdAt: Date;
  updatedAt: Date;
};

const state = {
  stores: [] as MockStore[],
  entityMetas: new Map<string, Record<string, unknown>>(),
};

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
}));

function buildStoreModel() {
  return {
    findMany: vi.fn(async ({ where }: { where?: { status?: string; isActive?: boolean } } = {}) =>
      state.stores.filter((s) => {
        if (where?.status !== undefined && s.status !== where.status) return false;
        if (where?.isActive !== undefined && s.isActive !== where.isActive) return false;
        return true;
      })
    ),
    findUnique: vi.fn(async ({ where }: { where: { id?: string; code?: string; qrIdentifier?: string } }) => {
      if (where.id) return state.stores.find((s) => s.id === where.id) ?? null;
      if (where.code) return state.stores.find((s) => s.code === where.code) ?? null;
      if (where.qrIdentifier) return state.stores.find((s) => s.qrIdentifier === where.qrIdentifier) ?? null;
      return null;
    }),
    findFirst: vi.fn(async ({ where }: { where?: { qrIdentifier?: string; code?: string; id?: { not: string } } } = {}) => {
      return (
        state.stores.find((s) => {
          if (where?.id?.not && s.id === where.id.not) return false;
          if (where?.qrIdentifier !== undefined && s.qrIdentifier !== where.qrIdentifier) return false;
          if (where?.code !== undefined && s.code !== where.code) return false;
          return true;
        }) ?? null
      );
    }),
    create: vi.fn(async ({ data }: { data: Partial<MockStore> }) => {
      if (data.qrIdentifier && state.stores.some((s) => s.qrIdentifier === data.qrIdentifier)) {
        throw new Prisma.PrismaClientKnownRequestError('Unique constraint', {
          code: 'P2002',
          clientVersion: '7.10.1',
          meta: { target: ['qr_identifier'] },
        });
      }
      const now = new Date();
      const created: MockStore = {
        id: data.id ?? `str-${state.stores.length + 1}`,
        code: data.code ?? '',
        name: data.name ?? '',
        branchArea: data.branchArea ?? '',
        ownerName: data.ownerName ?? '',
        phone: data.phone ?? '',
        email: data.email ?? '',
        address: data.address ?? '',
        city: data.city ?? '',
        postalCode: data.postalCode ?? '',
        latitude: data.latitude ?? null,
        longitude: data.longitude ?? null,
        operationalHours: data.operationalHours ?? '',
        notes: data.notes ?? '',
        status: data.status ?? 'DRAFT',
        isActive: data.isActive ?? false,
        qrIdentifier: data.qrIdentifier ?? null,
        activatedAt: null,
        activatedBy: null,
        onboardedByAdminId: data.onboardedByAdminId ?? null,
        createdAt: now,
        updatedAt: now,
      };
      state.stores.unshift(created);
      return created;
    }),
    update: vi.fn(async ({ where, data }: { where: { id: string }; data: Partial<MockStore> }) => {
      const target = state.stores.find((s) => s.id === where.id);
      if (!target) throw new Error('Not found');
      Object.assign(target, data, { updatedAt: new Date() });
      return target;
    }),
  };
}

vi.mock('@/lib/db/prisma', () => ({
  prisma: {
    store: buildStoreModel(),
    storeProductOffering: {
      findMany: vi.fn(async () => []),
      deleteMany: vi.fn(async () => ({ count: 0 })),
      upsert: vi.fn(async () => ({})),
    },
    storeServiceOffering: {
      findMany: vi.fn(async () => []),
      deleteMany: vi.fn(async () => ({ count: 0 })),
      upsert: vi.fn(async () => ({})),
    },
    product: { findMany: vi.fn(async () => []) },
    productCategory: { findMany: vi.fn(async () => []) },
    service: { findMany: vi.fn(async () => []) },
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
    adminStoreTermsVersion: { findMany: vi.fn(async () => []) },
    adminStoreTermsAcceptance: { findMany: vi.fn(async () => []) },
    adminAuditLog: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
        ...data,
        createdAt: new Date(),
      })),
    },
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        store: buildStoreModel(),
        storeProductOffering: {
          findMany: vi.fn(async () => []),
          deleteMany: vi.fn(async () => ({ count: 0 })),
          upsert: vi.fn(async () => ({})),
        },
        storeServiceOffering: {
          findMany: vi.fn(async () => []),
          deleteMany: vi.fn(async () => ({ count: 0 })),
          upsert: vi.fn(async () => ({})),
        },
        product: { findMany: vi.fn(async () => []) },
        service: { findMany: vi.fn(async () => []) },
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
        adminStoreTermsVersion: { findMany: vi.fn(async () => []) },
        adminStoreTermsAcceptance: { findMany: vi.fn(async () => []) },
        adminAuditLog: {
          create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
            ...data,
            createdAt: new Date(),
          })),
        },
      })
    ),
  },
  isPrismaConfigured: vi.fn(() => true),
}));

vi.mock('@/lib/auth/session', () => ({
  requireAdmin: mocks.requireAdmin,
}));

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
    latitude: 12.9121,
    longitude: 77.6446,
    storeType: 'Retail',
    description: 'Stage B verification store',
    qrIdentifier: 'k3FmuC7bhKud7WZ',
    productIds: [],
    serviceIds: [],
    ...overrides,
  };
}

describe('Admin Stores Stage B CRUD, QR uniqueness, and public storefront filtering', () => {
  beforeEach(() => {
    state.stores = [];
    state.entityMetas.clear();
    mocks.requireAdmin.mockReset();
    mocks.requireAdmin.mockResolvedValue(adminAuthSuccess());
  });

  it('creates DRAFT store with QR identifier, rejects duplicate QR with 409, and keeps DRAFT hidden from public storefront', async () => {
    const createRes = await createStore(
      new NextRequest('http://localhost:3000/api/v1/admin/stores', {
        method: 'POST',
        body: JSON.stringify(makeStorePayload()),
      })
    );
    expect(createRes.status).toBe(201);
    const createdJson = await createRes.json();
    expect(createdJson.store.status).toBe('DRAFT');
    expect(createdJson.store.qrIdentifier).toBe('k3FmuC7bhKud7WZ');

    const dupRes = await createStore(
      new NextRequest('http://localhost:3000/api/v1/admin/stores', {
        method: 'POST',
        body: JSON.stringify(makeStorePayload({ code: 'BLR-HSR-100', name: 'Duplicate QR Store' })),
      })
    );
    expect(dupRes.status).toBe(409);

    const listRes = await listOrValidateStores(
      new NextRequest('http://localhost:3000/api/v1/admin/stores')
    );
    expect(listRes.status).toBe(200);
    const listJson = await listRes.json();
    expect(listJson.items).toHaveLength(1);

    const detailRes = await getStoreById(
      new NextRequest(`http://localhost:3000/api/v1/admin/stores/${createdJson.store.id}`),
      { params: Promise.resolve({ id: createdJson.store.id }) }
    );
    expect(detailRes.status).toBe(200);

    const patchRes = await patchStoreById(
      new NextRequest(`http://localhost:3000/api/v1/admin/stores/${createdJson.store.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ qrIdentifier: 'm8XnpQ2rsTuv9AB' }),
      }),
      { params: Promise.resolve({ id: createdJson.store.id }) }
    );
    expect(patchRes.status).toBe(200);

    const pubRes = await getPublicStorefront();
    expect(pubRes.status).toBe(200);
    const pubJson = await pubRes.json();
    expect(pubJson.stores).toHaveLength(0);
  });

  it('rejects missing or empty QR identifier without creating synthetic draft-* QR identifiers', async () => {
    const missingPayload = makeStorePayload({ code: 'BLR-NOQR-1' });
    delete (missingPayload as Record<string, unknown>).qrIdentifier;
    const missingRes = await createStore(
      new NextRequest('http://localhost:3000/api/v1/admin/stores', {
        method: 'POST',
        body: JSON.stringify(missingPayload),
      })
    );
    expect(missingRes.status).toBe(400);

    const emptyRes = await createStore(
      new NextRequest('http://localhost:3000/api/v1/admin/stores', {
        method: 'POST',
        body: JSON.stringify(makeStorePayload({ code: 'BLR-NOQR-2', qrIdentifier: '   ' })),
      })
    );
    expect(emptyRes.status).toBe(400);
    expect(state.stores).toHaveLength(0);
  });
});
