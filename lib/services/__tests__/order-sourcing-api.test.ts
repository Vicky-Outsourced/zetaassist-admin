import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createInitialSeedState, type ZetaDatabaseState } from '@/lib/db/seed-data';
import type { AdminUserRecord } from '@/types';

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
import { ensureLocalStageCOfferingsBackfilled } from '@/lib/services/offerings';
import { GET as getQueueRoute } from '@/app/api/v1/admin/sourcing/queue/route';
import { GET as getPurchaseCompareRoute } from '@/app/api/v1/admin/sourcing/purchases/[purchaseId]/items/[itemRef]/compare/route';
import { POST as postPurchaseSwitchRoute } from '@/app/api/v1/admin/sourcing/purchases/[purchaseId]/items/[itemRef]/switch/route';
import { POST as postPurchaseUnavailableRoute } from '@/app/api/v1/admin/sourcing/purchases/[purchaseId]/items/[itemRef]/unavailable/route';
import { POST as postReconcileRoute } from '@/app/api/v1/admin/sourcing/purchases/[purchaseId]/reconcile/route';
import { GET as getApprovalsRoute } from '@/app/api/v1/admin/sourcing/approvals/route';
import { POST as postApprovalDecisionRoute } from '@/app/api/v1/admin/sourcing/approvals/[approvalId]/decision/route';
import * as sourcingHistoryRoute from '@/app/api/v1/admin/sourcing/history/route';
import { GET as getPurchasesRoute } from '@/app/api/v1/admin/purchases/route';
import { GET as getPurchaseDetailRoute } from '@/app/api/v1/admin/purchases/[id]/route';
import { GET as getBookingsRoute } from '@/app/api/v1/admin/bookings/route';
import { GET as getBookingDetailRoute } from '@/app/api/v1/admin/bookings/[id]/route';
import { GET as getDashboardRoute } from '@/app/api/v1/admin/dashboard/route';
import { GET as getReportsRoute } from '@/app/api/v1/admin/reports/route';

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

  beforeEach(async () => {
    delete globalThis.__zetaDbState;
    delete globalThis.__zetaDbSnapshot;
    delete globalThis.__zetaPgWriteQueue;
    delete globalThis.__zetaPgWriteSeq;
    delete globalThis.__zetaOrderSourcingLockQueue;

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
      return { ok: true as const, admin: makeAdmin('OPERATIONS_MANAGER') };
    });

    await ensureStoreLoaded();
  });

  it('rejects unauthenticated callers with 401 and allows OPERATIONS_MANAGER across sourcing endpoints', async () => {
    mocks.requireAdmin.mockResolvedValueOnce({
      ok: false as const,
      response: new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }),
    });
    const unauthRes = await getQueueRoute(new NextRequest('http://localhost:3000/api/v1/admin/sourcing/queue'));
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

  it('runs lower-price switch -> reconciliation filter -> reconcile -> higher-price validation -> approvals -> extended purchases/bookings/dashboard/reports', async () => {
    const db = getStore();
    const storeB = db.stores[1];
    storeB.status = 'ACTIVE';
    storeB.isActive = true;
    const prod = db.products.find((p) => p.id === 'prod_01')!;
    prod.isActive = true;
    prod.mrpApplicable = false;
    db.productCategories.find((c) => c.id === prod.categoryId)!.isActive = true;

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

    // Sync into persistedDb cleanly
    db.storeProductOfferings = db.storeProductOfferings.filter((o) => o.productId !== 'prod_01');
    db.storeProductOfferings.push(
      {
        id: 'spo_api_low',
        storeId: storeB.id,
        productId: 'prod_01',
        storeSellingPricePaise: 18000,
        storeSellingPrice: 180,
        availabilityStatus: 'AVAILABLE',
        storeAttributes: {},
        createdAt: '2026-03-01T00:00:00.000Z',
        updatedAt: '2026-03-01T00:00:00.000Z',
      },
      {
        id: 'spo_api_high',
        storeId: db.stores[0].id,
        productId: 'prod_01',
        storeSellingPricePaise: 24000,
        storeSellingPrice: 240,
        availabilityStatus: 'AVAILABLE',
        storeAttributes: {},
        createdAt: '2026-03-01T00:00:00.000Z',
        updatedAt: '2026-03-01T00:00:00.000Z',
      }
    );
    db.stores[0].status = 'ACTIVE';
    db.stores[0].isActive = true;
    db.purchaseItemSources = db.purchaseItemSources.filter((s) => s.purchaseId !== purchase.id);
    persistedDb = structuredClone(db);
    delete globalThis.__zetaDbState;
    await ensureStoreLoaded();

    const itemRef = getStore().purchases.find((p) => p.id === purchase.id)!.items[0].itemRef!;

    // 1. Mark unavailable
    const unavailRes = await postPurchaseUnavailableRoute(
      new NextRequest(
        `http://localhost:3000/api/v1/admin/sourcing/purchases/${purchase.id}/items/${itemRef}/unavailable`,
        { method: 'POST', body: JSON.stringify({ reason: 'Original store stock depleted' }) }
      ),
      { params: Promise.resolve({ purchaseId: purchase.id, itemRef }) }
    );
    expect(unavailRes.status).toBe(200);

    // 2. Lower-price switch
    const switchRes = await postPurchaseSwitchRoute(
      new NextRequest(
        `http://localhost:3000/api/v1/admin/sourcing/purchases/${purchase.id}/items/${itemRef}/switch`,
        {
          method: 'POST',
          body: JSON.stringify({
            targetOfferingId: 'spo_api_low',
            reason: 'Switch to Store B lower price',
            isConnectedStore: true,
            requestPriceApproval: false,
          }),
        }
      ),
      { params: Promise.resolve({ purchaseId: purchase.id, itemRef }) }
    );
    expect(switchRes.status).toBe(200);
    const switchJson = await switchRes.json();
    expect(switchJson.overpaymentFlagged).toBe(true);

    // 3. Purchases list supports reconciliationStatus filter and preserves totalAmount + revisedAcceptedTotalAmount
    const purchasesRes = await getPurchasesRoute(
      new NextRequest(
        'http://localhost:3000/api/v1/admin/purchases?reconciliationStatus=PENDING_RECONCILIATION'
      )
    );
    expect(purchasesRes.status).toBe(200);
    const purchasesJson = await purchasesRes.json();
    const matched = purchasesJson.items.find((p: { id: string }) => p.id === purchase.id);
    expect(matched).toBeDefined();
    expect(matched.totalAmount).toBe(250);
    expect(matched.originalTotalAmount).toBe(250);
    expect(matched.revisedAcceptedTotalAmount).toBe(180);

    // 4. Dashboard reflects sourcingExceptions
    const dashRes = await getDashboardRoute(
      new NextRequest('http://localhost:3000/api/v1/admin/dashboard')
    );
    expect(dashRes.status).toBe(200);
    const dashJson = await dashRes.json();
    expect(dashJson.sourcingExceptions).toBeGreaterThanOrEqual(1);

    // 5. Reconcile requires confirmManualSettlement === true (400 if omitted)
    const badReconRes = await postReconcileRoute(
      new NextRequest(
        `http://localhost:3000/api/v1/admin/sourcing/purchases/${purchase.id}/reconcile`,
        {
          method: 'POST',
          body: JSON.stringify({
            reconciliationReference: 'REF-1',
            reconciliationNotes: 'Missing confirmation flag',
            confirmManualSettlement: false,
          }),
        }
      ),
      { params: Promise.resolve({ purchaseId: purchase.id }) }
    );
    expect(badReconRes.status).toBe(400);

    const goodReconRes = await postReconcileRoute(
      new NextRequest(
        `http://localhost:3000/api/v1/admin/sourcing/purchases/${purchase.id}/reconcile`,
        {
          method: 'POST',
          body: JSON.stringify({
            reconciliationReference: 'UPI-REF-70',
            reconciliationNotes: 'Manual settlement verified',
            confirmManualSettlement: true,
          }),
        }
      ),
      { params: Promise.resolve({ purchaseId: purchase.id }) }
    );
    expect(goodReconRes.status).toBe(200);

    // 6. Create a higher-price approval request and check Zod 400 when customerApprovalReference missing
    const highReqRes = await postPurchaseSwitchRoute(
      new NextRequest(
        `http://localhost:3000/api/v1/admin/sourcing/purchases/${purchase.id}/items/${itemRef}/switch`,
        {
          method: 'POST',
          body: JSON.stringify({
            targetOfferingId: 'spo_api_high',
            reason: 'Higher price approval test',
            isConnectedStore: true,
            requestPriceApproval: true,
          }),
        }
      ),
      { params: Promise.resolve({ purchaseId: purchase.id, itemRef }) }
    );
    expect(highReqRes.status).toBe(200);
    const highReqJson = await highReqRes.json();
    expect(highReqJson.outcome).toBe('PENDING_PRICE_APPROVAL');
    const approvalId = highReqJson.approval.id;

    const approvalsRes = await getApprovalsRoute(
      new NextRequest('http://localhost:3000/api/v1/admin/sourcing/approvals?status=PENDING_APPROVAL')
    );
    expect(approvalsRes.status).toBe(200);
    const approvalsJson = await approvalsRes.json();
    expect(approvalsJson.items.some((a: { id: string }) => a.id === approvalId)).toBe(true);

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

    // 7. Purchase detail & Booking routes expose Stage E fields
    const detailRes = await getPurchaseDetailRoute(
      new NextRequest(`http://localhost:3000/api/v1/admin/purchases/${purchase.id}`),
      { params: Promise.resolve({ id: purchase.id }) }
    );
    expect(detailRes.status).toBe(200);
    const detailJson = await detailRes.json();
    expect(Array.isArray(detailJson.itemSources)).toBe(true);
    expect(Array.isArray(detailJson.priceApprovals)).toBe(true);

    const bookingsRes = await getBookingsRoute(
      new NextRequest('http://localhost:3000/api/v1/admin/bookings')
    );
    expect(bookingsRes.status).toBe(200);
    const bookingsJson = await bookingsRes.json();
    const firstBooking = bookingsJson.items[0];
    expect(firstBooking).toHaveProperty('sourcingStatus');

    const bookingDetailRes = await getBookingDetailRoute(
      new NextRequest(`http://localhost:3000/api/v1/admin/bookings/${firstBooking.id}`),
      { params: Promise.resolve({ id: firstBooking.id }) }
    );
    expect(bookingDetailRes.status).toBe(200);
    const bookingDetailJson = await bookingDetailRes.json();
    expect(bookingDetailJson).toHaveProperty('acceptedPricePaise');
    expect(Array.isArray(bookingDetailJson.priceApprovals)).toBe(true);

    // 8. Reports JSON & CSV preserve totalAmount + paymentAmount + expose revisedAcceptedTotalAmount
    const reportsJsonRes = await getReportsRoute(
      new NextRequest('http://localhost:3000/api/v1/admin/reports?type=purchases')
    );
    expect(reportsJsonRes.status).toBe(200);
    const reportsJson = await reportsJsonRes.json();
    const reportRow = reportsJson.items.find(
      (r: { reference: string }) => r.reference === purchase.reference
    );
    expect(reportRow).toBeDefined();
    expect(reportRow.totalAmount).toBe(250);
    expect(reportRow.revisedAcceptedTotalAmount).toBe(180);
    expect(reportRow.reconciliationStatus).toBe('RECONCILED');

    const paymentsCsvRes = await getReportsRoute(
      new NextRequest('http://localhost:3000/api/v1/admin/reports?type=payments&format=csv')
    );
    expect(paymentsCsvRes.status).toBe(200);
    const csvText = await paymentsCsvRes.text();
    expect(csvText).toContain('revisedAcceptedTotalAmount');
    expect(csvText).toContain('reconciliationStatus');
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
