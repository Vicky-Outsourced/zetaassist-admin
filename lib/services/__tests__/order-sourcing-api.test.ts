import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createInitialSeedState, type ZetaDatabaseState } from '@/lib/db/seed-data';
import type { AdminUserRecord } from '@/types';

let persistedDbRef: { current: ZetaDatabaseState } = { current: createInitialSeedState() };

const mocks = vi.hoisted(() => ({
  loadSourcingContext: vi.fn<() => Promise<ZetaDatabaseState>>(),
  syncSourcingStateToPrisma: vi.fn(),
  syncPurchasePaymentReconciliationSnapshotInTx: vi.fn(),
  requireAdmin: vi.fn(),
}));

vi.mock('@/lib/db/prisma', () => ({
  prisma: {
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        adminAuditLog: {
          create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
            ...data,
            createdAt: new Date(),
          })),
        },
      })
    ),
    adminAuditLog: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
        ...data,
        createdAt: new Date(),
      })),
    },
  },
  isPrismaConfigured: vi.fn(() => true),
}));

vi.mock('@/lib/db/sourcing-prisma', () => ({
  loadSourcingContext: mocks.loadSourcingContext,
  syncSourcingStateToPrisma: mocks.syncSourcingStateToPrisma,
  syncPurchasePaymentReconciliationSnapshotInTx: mocks.syncPurchasePaymentReconciliationSnapshotInTx,
}));

vi.mock('@/lib/auth/session', () => ({
  requireAdmin: mocks.requireAdmin,
}));

import { ensureLocalStageCOfferingsBackfilled } from '@/lib/services/offerings';
import { ensureOrderSourcingInitialized } from '@/lib/services/order-sourcing';
import { GET as getQueueRoute } from '@/app/api/v1/admin/sourcing/queue/route';
import { GET as getPurchaseCompareRoute } from '@/app/api/v1/admin/sourcing/purchases/[purchaseId]/items/[itemRef]/compare/route';
import { POST as postPurchaseSwitchRoute } from '@/app/api/v1/admin/sourcing/purchases/[purchaseId]/items/[itemRef]/switch/route';
import { POST as postReconcileRoute } from '@/app/api/v1/admin/sourcing/purchases/[purchaseId]/reconcile/route';
import { GET as getApprovalsRoute } from '@/app/api/v1/admin/sourcing/approvals/route';
import { POST as postApprovalDecisionRoute } from '@/app/api/v1/admin/sourcing/approvals/[approvalId]/decision/route';
import * as sourcingHistoryRoute from '@/app/api/v1/admin/sourcing/history/route';

function makeAdmin(role: AdminUserRecord['role'] = 'OPERATIONS_MANAGER'): AdminUserRecord {
  return {
    id: role === 'SUPER_ADMIN' ? 'adm_super' : 'adm_ops',
    name: role === 'SUPER_ADMIN' ? 'Arjun Menon' : 'Divya Rao',
    email: role === 'SUPER_ADMIN' ? 'admin@zetaassist.in' : 'ops@zetaassist.in',
    passwordHash: 'scrypt:test:hash',
    role,
    status: 'ACTIVE',
    lastLoginAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

describe('Stage E sourcing API contracts, RBAC, and V1 extensions', () => {
  let persistedDb: ZetaDatabaseState;

  beforeEach(() => {
    persistedDb = createInitialSeedState();
    ensureLocalStageCOfferingsBackfilled(persistedDb);
    ensureOrderSourcingInitialized(persistedDb, { emitHistory: true });
    persistedDbRef.current = persistedDb;

    mocks.loadSourcingContext.mockReset();
    mocks.syncSourcingStateToPrisma.mockReset();
    mocks.requireAdmin.mockReset();

    mocks.loadSourcingContext.mockImplementation(async () => persistedDb);
    mocks.syncSourcingStateToPrisma.mockImplementation(async (_tx, _before, after) => {
      persistedDb = after;
      persistedDbRef.current = after;
    });
    mocks.requireAdmin.mockResolvedValue({
      ok: true as const,
      admin: makeAdmin('OPERATIONS_MANAGER'),
    });
  });

  it('rejects unauthenticated callers with 401 and allows OPERATIONS_MANAGER across sourcing endpoints', async () => {
    mocks.requireAdmin.mockResolvedValueOnce({
      ok: false as const,
      response: new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }),
    });
    const unauthRes = await getQueueRoute(
      new NextRequest('http://localhost:3000/api/v1/admin/sourcing/queue')
    );
    expect(unauthRes.status).toBe(401);

    const queueRes = await getQueueRoute(
      new NextRequest('http://localhost:3000/api/v1/admin/sourcing/queue')
    );
    expect(queueRes.status).toBe(200);
    const queueJson = await queueRes.json();
    expect(Array.isArray(queueJson.items)).toBe(true);
    expect(queueJson.items.length).toBeGreaterThan(0);

    const firstPurchaseItem = queueJson.items.find(
      (i: { entityType: string }) => i.entityType === 'PURCHASE_ITEM'
    );
    const compareRes = await getPurchaseCompareRoute(
      new NextRequest(
        `http://localhost:3000/api/v1/admin/sourcing/purchases/${firstPurchaseItem.orderId}/items/${firstPurchaseItem.itemRef}/compare?isConnectedStore=true`
      ),
      {
        params: Promise.resolve({
          purchaseId: firstPurchaseItem.orderId,
          itemRef: firstPurchaseItem.itemRef,
        }),
      }
    );
    expect(compareRes.status).toBe(200);
    const compareJson = await compareRes.json();
    expect(compareJson.comparison.isConnectedStore).toBe(true);
    expect(compareJson.comparison.pricingContextStatus).toBe('EXPLICIT_INPUT');
  });

  it('runs lower-price switch -> reconcile -> higher-price validation -> approvals', async () => {
    const db = persistedDb;
    const storeB = db.stores[1];
    storeB.status = 'ACTIVE';
    storeB.isActive = true;
    const prod = db.products.find((p) => p.id === 'prod_01')!;
    prod.isActive = true;
    prod.mrpApplicable = false;

    const purchase = db.purchases[0];
    purchase.items = [
      {
        productId: 'prod_01',
        productName: prod.name,
        quantity: 1,
        unitLabel: prod.unitLabel,
        unitPrice: 250,
        subtotal: 250,
      },
    ];
    purchase.totalAmount = 250;
    purchase.paymentStatus = 'PAID';
    purchase.paymentAmount = 250;
    purchase.refundStatus = 'NOT_APPLICABLE';
    purchase.fulfilmentStatus = 'PENDING';
    delete purchase.originalTotalAmount;
    delete purchase.revisedAcceptedTotalAmount;
    delete purchase.paymentReconciliation;
    db.purchaseItemSources = db.purchaseItemSources.filter((s) => s.purchaseId !== purchase.id);
    ensureOrderSourcingInitialized(db, { emitHistory: false });
    const itemRef = purchase.items[0].itemRef!;

    const offeringB = db.storeProductOfferings.find(
      (o) => o.storeId === storeB.id && o.productId === prod.id
    )!;
    offeringB.availabilityStatus = 'AVAILABLE';
    offeringB.storeSellingPrice = 180;
    offeringB.storeSellingPricePaise = 18000;

    // 1. Lower-price switch
    const lowerRes = await postPurchaseSwitchRoute(
      new NextRequest(
        `http://localhost:3000/api/v1/admin/sourcing/purchases/${purchase.id}/items/${itemRef}/switch`,
        {
          method: 'POST',
          body: JSON.stringify({
            targetOfferingId: offeringB.id,
            reason: 'Cheaper stock at Store B',
            isConnectedStore: true,
          }),
        }
      ),
      { params: Promise.resolve({ purchaseId: purchase.id, itemRef }) }
    );
    expect(lowerRes.status).toBe(200);

    // 2. Manual reconcile
    const reconcileRes = await postReconcileRoute(
      new NextRequest(
        `http://localhost:3000/api/v1/admin/sourcing/purchases/${purchase.id}/reconcile`,
        {
          method: 'POST',
          body: JSON.stringify({
            reconciliationReference: 'SETTLE-001',
            reconciliationNotes: 'Customer refunded difference in cash',
            confirmManualSettlement: true,
          }),
        }
      ),
      { params: Promise.resolve({ purchaseId: purchase.id }) }
    );
    expect(reconcileRes.status).toBe(200);

    // 3. Higher-price switch requires approval
    const storeA = db.stores[0];
    storeA.status = 'ACTIVE';
    storeA.isActive = true;
    const offeringA = db.storeProductOfferings.find(
      (o) => o.storeId === storeA.id && o.productId === prod.id
    )!;
    offeringA.availabilityStatus = 'AVAILABLE';
    offeringA.storeSellingPrice = 220;
    offeringA.storeSellingPricePaise = 22000;

    const approvalReqRes = await postPurchaseSwitchRoute(
      new NextRequest(
        `http://localhost:3000/api/v1/admin/sourcing/purchases/${purchase.id}/items/${itemRef}/switch`,
        {
          method: 'POST',
          body: JSON.stringify({
            targetOfferingId: offeringA.id,
            reason: 'Store B ran out',
            isConnectedStore: true,
            requestPriceApproval: true,
          }),
        }
      ),
      { params: Promise.resolve({ purchaseId: purchase.id, itemRef }) }
    );
    expect(approvalReqRes.status).toBe(200);

    const approvalsRes = await getApprovalsRoute(
      new NextRequest('http://localhost:3000/api/v1/admin/sourcing/approvals?status=PENDING_APPROVAL')
    );
    expect(approvalsRes.status).toBe(200);
    const approvalsJson = await approvalsRes.json();
    expect(approvalsJson.items.length).toBeGreaterThan(0);
    const approvalId = approvalsJson.items[0].id;

    // Missing customerApprovalReference on APPROVE -> 400
    const invalidApproveRes = await postApprovalDecisionRoute(
      new NextRequest(
        `http://localhost:3000/api/v1/admin/sourcing/approvals/${approvalId}/decision`,
        {
          method: 'POST',
          body: JSON.stringify({
            decision: 'APPROVE',
            customerApprovalMethod: 'PHONE_CALL',
            decisionNotes: 'Missing reference should fail Zod',
          }),
        }
      ),
      { params: Promise.resolve({ approvalId }) }
    );
    expect(invalidApproveRes.status).toBe(400);
  });

  it('keeps /api/v1/admin/sourcing/history strictly read-only and exposes isConnectedStore and pricingContextStatus', async () => {
    expect('POST' in sourcingHistoryRoute).toBe(false);
    expect('PATCH' in sourcingHistoryRoute).toBe(false);
    expect('PUT' in sourcingHistoryRoute).toBe(false);
    expect('DELETE' in sourcingHistoryRoute).toBe(false);

    const res = await sourcingHistoryRoute.GET(
      new NextRequest('http://localhost:3000/api/v1/admin/sourcing/history?entityType=PURCHASE_ITEM')
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(Array.isArray(json.items)).toBe(true);
    expect(json.items.length).toBeGreaterThan(0);
    expect(typeof json.items[0].isConnectedStore).toBe('boolean');
    expect(json.items[0].pricingContextStatus).toBe('UNKNOWN_DEFERRED');
  });
});
