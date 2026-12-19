import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '@/lib/generated/prisma';

type MockVersion = {
  id: string;
  versionCode: string;
  title: string;
  contentMarkdown: string;
  contentChecksum: string;
  effectiveDate: Date;
  isActive: boolean;
  createdByAdminId: string;
  createdByAdminName: string;
  createdAt: Date;
  updatedAt: Date;
};

type MockAcceptance = {
  id: string;
  storeId: string;
  termsVersionId: string;
  termsVersionCodeSnapshot: string;
  termsChecksumSnapshot: string;
  authorizedPersonName: string;
  authorizedPersonRole: string | null;
  acceptedManually: boolean;
  acceptanceMethod: string;
  acceptedAt: Date;
  recordedByAdminId: string;
  recordedByAdminName: string;
  remarks: string | null;
  createdAt: Date;
};

const state = {
  versions: [] as MockVersion[],
  acceptances: [] as MockAcceptance[],
  stores: [
    {
      id: 'str-1',
      code: 'BLR-KRM-01',
      name: 'Koramangala Hub',
      branchArea: 'Koramangala',
      ownerName: 'Karthik',
      phone: '+91 98450 11223',
      email: 'krm@zetaassist.in',
      address: '1st Main, Koramangala',
      latitude: '12.9352',
      longitude: '77.6245',
      storeType: 'Retail',
      registrationType: null,
      registrationNumber: null,
      description: '',
      status: 'DRAFT',
      isActive: false,
      qrIdentifier: 'k3FmuC7bhKud7WZ',
      activatedAt: null,
      activatedBy: null,
      onboardedByAdminId: null,
      createdAt: new Date('2026-12-01T00:00:00.000Z'),
      updatedAt: new Date('2026-12-01T00:00:00.000Z'),
    },
  ],
  entityMetas: new Map<string, Record<string, unknown>>(),
};

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
}));

function buildTx() {
  return {
    adminStoreTermsVersion: {
      findMany: vi.fn(async () => [...state.versions]),
      findFirst: vi.fn(async ({ where }: { where: { isActive?: boolean; versionCode?: string } }) => {
        if (where.isActive !== undefined) {
          return state.versions.find((v) => v.isActive === where.isActive) ?? null;
        }
        if (where.versionCode !== undefined) {
          return state.versions.find((v) => v.versionCode === where.versionCode) ?? null;
        }
        return null;
      }),
      findUnique: vi.fn(async ({ where }: { where: { id?: string; versionCode?: string } }) => {
        if (where.id) return state.versions.find((v) => v.id === where.id) ?? null;
        if (where.versionCode) return state.versions.find((v) => v.versionCode === where.versionCode) ?? null;
        return null;
      }),
      updateMany: vi.fn(async ({ data }: { data: { isActive: boolean } }) => {
        for (const v of state.versions) v.isActive = data.isActive;
        return { count: state.versions.length };
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Partial<MockVersion> }) => {
        const v = state.versions.find((item) => item.id === where.id);
        if (!v) throw new Error('Not found');
        Object.assign(v, data, { updatedAt: new Date() });
        return v;
      }),
      create: vi.fn(async ({ data }: { data: Omit<MockVersion, 'id' | 'createdAt' | 'updatedAt'> & { id?: string } }) => {
        if (state.versions.some((v) => v.versionCode === data.versionCode)) {
          throw new Prisma.PrismaClientKnownRequestError('Unique constraint', {
            code: 'P2002',
            clientVersion: '7.10.1',
            meta: { target: ['version_code'] },
          });
        }
        const now = new Date();
        const created: MockVersion = {
          ...data,
          id: data.id ?? `tv-${state.versions.length + 1}`,
          createdAt: now,
          updatedAt: now,
        };
        state.versions.unshift(created);
        return created;
      }),
    },
    adminStoreTermsAcceptance: {
      findMany: vi.fn(async ({ where }: { where?: { storeId?: string } } = {}) => {
        return where?.storeId
          ? state.acceptances.filter((a) => a.storeId === where.storeId)
          : [...state.acceptances];
      }),
      create: vi.fn(async ({ data }: { data: Omit<MockAcceptance, 'id' | 'createdAt'> & { id?: string } }) => {
        const created: MockAcceptance = {
          ...data,
          id: data.id ?? `ta-${state.acceptances.length + 1}`,
          createdAt: new Date(),
        };
        state.acceptances.unshift(created);
        return created;
      }),
    },
    store: {
      findMany: vi.fn(async () => [...state.stores]),
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) =>
        state.stores.find((s) => s.id === where.id) ?? null
      ),
    },
    storeProductOffering: { findMany: vi.fn(async () => []) },
    storeServiceOffering: { findMany: vi.fn(async () => []) },
    product: { findMany: vi.fn(async () => []) },
    productCategory: { findMany: vi.fn(async () => []) },
    service: { findMany: vi.fn(async () => []) },
    serviceCategory: { findMany: vi.fn(async () => []) },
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
    adminAuditLog: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
        ...data,
        createdAt: new Date(),
      })),
    },
  };
}

vi.mock('@/lib/db/prisma', () => {
  const tx = buildTx();
  return {
    prisma: {
      ...tx,
      $transaction: vi.fn(async (fn: (t: unknown) => Promise<unknown>) => fn(buildTx())),
    },
    isPrismaConfigured: vi.fn(() => true),
  };
});

vi.mock('@/lib/auth/session', () => ({
  requireAdmin: mocks.requireAdmin,
}));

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
  beforeEach(() => {
    state.versions = [];
    state.acceptances = [];
    state.entityMetas.clear();
    mocks.requireAdmin.mockReset();
    mocks.requireAdmin.mockResolvedValue(adminAuthSuccess());
  });

  it('creates, activates, and records manual store terms acceptance via Prisma', async () => {
    const createRes = await createTerms(
      new NextRequest('http://localhost:3000/api/v1/admin/store-terms', {
        method: 'POST',
        body: JSON.stringify({
          versionCode: 'v2026.1',
          title: 'ZetaAssist Partner Agreement 2026',
          contentMarkdown: '# Terms\n\nPartner agrees to SLA.',
          effectiveDate: '2026-12-15',
          activateImmediately: false,
        }),
      })
    );
    expect(createRes.status).toBe(201);
    const createdJson = await createRes.json();
    const versionId = createdJson.version.id;
    expect(createdJson.version.isActive).toBe(false);

    const listRes = await listTerms(
      new NextRequest('http://localhost:3000/api/v1/admin/store-terms')
    );
    expect(listRes.status).toBe(200);
    const listJson = await listRes.json();
    expect(listJson.versions).toHaveLength(1);

    const actRes = await activateTerms(
      new NextRequest(`http://localhost:3000/api/v1/admin/store-terms/${versionId}/activate`, {
        method: 'POST',
      }),
      { params: Promise.resolve({ id: versionId }) }
    );
    expect(actRes.status).toBe(200);

    const activeRes = await getActiveTerms(
      new NextRequest('http://localhost:3000/api/v1/admin/store-terms/active')
    );
    expect(activeRes.status).toBe(200);
    const activeJson = await activeRes.json();
    expect(activeJson.activeVersion.id).toBe(versionId);

    const accRes = await recordStoreAcceptance(
      new NextRequest('http://localhost:3000/api/v1/admin/stores/str-1/terms-acceptances', {
        method: 'POST',
        body: JSON.stringify({
          termsVersionId: versionId,
          authorizedPersonName: 'Karthik Rao',
          authorizedPersonRole: 'Branch Owner',
          acceptedManually: true,
          remarks: 'Signed during onboarding',
        }),
      }),
      { params: Promise.resolve({ id: 'str-1' }) }
    );
    expect(accRes.status).toBe(201);

    const getAccRes = await listStoreAcceptances(
      new NextRequest('http://localhost:3000/api/v1/admin/stores/str-1/terms-acceptances'),
      { params: Promise.resolve({ id: 'str-1' }) }
    );
    expect(getAccRes.status).toBe(200);
    const getAccJson = await getAccRes.json();
    expect(getAccJson.acceptances).toHaveLength(1);
    expect(getAccJson.acceptances[0].authorizedPersonName).toBe('Karthik Rao');
  });
});
