import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createInitialSeedState, type ZetaDatabaseState } from '@/lib/db/seed-data';
import type { AdminUserRecord, PurchaseRecord } from '@/types';

let persistedDbRef: { current: ZetaDatabaseState } = { current: createInitialSeedState() };

const mocks = vi.hoisted(() => ({
  loadSourcingContext: vi.fn<() => Promise<ZetaDatabaseState>>(),
  syncSourcingStateToPrisma: vi.fn(),
  syncPurchasePaymentReconciliationSnapshotInTx: vi.fn(),
}));

let txQueue: Promise<unknown> = Promise.resolve();

vi.mock('@/lib/db/prisma', () => ({
  prisma: {
    $transaction: vi.fn((fn: (tx: unknown) => Promise<unknown>) => {
      const next = txQueue.catch(() => {}).then(() =>
        fn({
          adminAuditLog: {
            create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
              ...data,
              createdAt: new Date(),
            })),
          },
          purchase: {
            findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
              const p = persistedDbRef.current.purchases.find((item) => item.id === where.id);
              if (!p) return null;
              return {
                id: p.id,
                reference: p.reference,
                customerId: p.customerId,
                productId: p.items[0]?.productId ?? 'prd_01',
                recurringOrderId: p.recurringOrderId,
                storeId: p.items[0]?.currentStoreId ?? null,
                storeProductOfferingId: p.items[0]?.currentOfferingId ?? null,
                storeNameSnapshot: p.items[0]?.currentStoreName ?? null,
                productNameSnapshot: p.items[0]?.productName ?? 'Product',
                unitSnapshot: p.items[0]?.unitLabel ?? 'unit',
                quantity: p.items[0]?.quantity ?? 1,
                unitPriceSnapshot: p.items[0]?.unitPrice ?? p.totalAmount,
                totalPriceSnapshot: p.totalAmount,
                addressSnapshot: p.deliveryAddress,
                deliverySlot: p.preferredSlot,
                status: 'PENDING_CONFIRMATION',
                createdAt: new Date(p.createdAt),
                updatedAt: new Date(p.updatedAt),
                store: null,
                cancellationRequests: [],
              };
            }),
          },
          adminEntityMeta: {
            findUnique: vi.fn(async ({ where }: { where: { entityType_entityId: { entityType: string; entityId: string } } }) => {
              if (where.entityType_entityId.entityType !== 'PURCHASE') return null;
              const p = persistedDbRef.current.purchases.find(
                (item) => item.id === where.entityType_entityId.entityId
              );
              if (!p) return null;
              return {
                entityType: 'PURCHASE',
                entityId: p.id,
                payload: {
                  items: p.items,
                  originalTotalAmount: p.originalTotalAmount ?? p.totalAmount,
                  revisedAcceptedTotalAmount: p.revisedAcceptedTotalAmount ?? p.totalAmount,
                  paymentStatus: p.paymentStatus,
                  paymentMethod: p.paymentMethod,
                  paymentAmount: p.paymentAmount,
                  paymentReference: p.paymentReference,
                  paymentDate: p.paymentDate,
                  paymentUpdatedBy: p.paymentUpdatedBy,
                  refundStatus: p.refundStatus,
                  refundNotes: p.refundNotes,
                  fulfilmentStatus: p.fulfilmentStatus,
                  deliveryNotes: p.deliveryNotes,
                  failedReason: p.failedReason,
                  cancellationRequest: p.cancellationRequest,
                  cancellationReason: p.cancellationReason,
                  stockRestored: p.stockRestored,
                  internalNotes: p.internalNotes,
                },
              };
            }),
            upsert: vi.fn(async ({ where, create }: { where: { entityType_entityId: { entityType: string; entityId: string } }; create: { payload: Record<string, unknown> } }) => {
              const p = persistedDbRef.current.purchases.find(
                (item) => item.id === where.entityType_entityId.entityId
              );
              if (p && create.payload) {
                Object.assign(p, create.payload);
              }
              return create;
            }),
          },
          adminPurchasePaymentReconciliation: {
            findUnique: vi.fn(async ({ where }: { where: { purchaseId: string } }) => {
              const p = persistedDbRef.current.purchases.find((item) => item.id === where.purchaseId);
              if (!p?.paymentReconciliation) return null;
              const r = p.paymentReconciliation;
              return {
                purchaseId: p.id,
                status: r.status,
                originalTotal: (r.originalTotalPaise / 100).toFixed(2),
                revisedAcceptedTotal: (r.revisedAcceptedTotalPaise / 100).toFixed(2),
                collectedAmount: (r.collectedAmountPaise / 100).toFixed(2),
                overpaymentDelta: (r.overpaymentDeltaPaise / 100).toFixed(2),
                settledOverpayment: (r.settledOverpaymentPaise / 100).toFixed(2),
                reconciledOverpayment: (r.reconciledOverpaymentPaise / 100).toFixed(2),
                remainingUnreconciled: (r.remainingUnreconciledPaise / 100).toFixed(2),
                effectiveNetCollected: (r.effectiveNetCollectedPaise / 100).toFixed(2),
                additionalAmountDue: (r.additionalAmountDuePaise / 100).toFixed(2),
                reconciledVia: r.reconciledVia,
                reconciliationReference: r.reconciliationReference,
                reconciliationNotes: r.reconciliationNotes,
                flaggedAt: r.flaggedAt ? new Date(r.flaggedAt) : null,
                flaggedByAdminId: r.flaggedByAdminId,
                flaggedByAdminName: r.flaggedByAdminName,
                reconciledAt: r.reconciledAt ? new Date(r.reconciledAt) : null,
                reconciledByAdminId: r.reconciledByAdminId,
                reconciledByAdminName: r.reconciledByAdminName,
                history: r.history,
              };
            }),
          },
        })
      );
      txQueue = next;
      return next;
    }),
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

import { ensureLocalStageCOfferingsBackfilled } from '@/lib/services/offerings';
import { applyPurchaseAction } from '@/lib/services/operations';
import {
  compareBookingSourcing,
  comparePurchaseItemSourcing,
  decideOrderPriceApproval,
  ensureOrderSourcingInitialized,
  markBookingSourceUnavailable,
  markPurchaseItemSourceUnavailable,
  OrderSourcingDomainError,
  reconcilePurchaseOverpayment,
  runWithOrderSourcingCriticalSection,
  switchBookingSource,
  switchPurchaseItemSource,
} from '@/lib/services/order-sourcing';

function getStore(): ZetaDatabaseState {
  return persistedDbRef.current;
}

async function ensureStoreLoaded(): Promise<ZetaDatabaseState> {
  ensureOrderSourcingInitialized(persistedDbRef.current, { emitHistory: true });
  return persistedDbRef.current;
}

async function persistStore(): Promise<void> {
  // No-op in unit test harness; state is held in persistedDbRef.current
}

function makeActor(role: AdminUserRecord['role'] = 'OPERATIONS_MANAGER'): AdminUserRecord {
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

describe('Stage E order sourcing domain service, pricing, D4 Option A, and financial guards', () => {
  let persistedDb: ZetaDatabaseState;

  beforeEach(async () => {
    persistedDb = createInitialSeedState();
    ensureLocalStageCOfferingsBackfilled(persistedDb);
    persistedDbRef.current = persistedDb;

    mocks.loadSourcingContext.mockReset();
    mocks.syncSourcingStateToPrisma.mockReset();

    mocks.loadSourcingContext.mockImplementation(async () => persistedDb);
    mocks.syncSourcingStateToPrisma.mockImplementation(async (_tx, _before, after) => {
      persistedDb = after;
      persistedDbRef.current = after;
    });
  });

  it('assigns immutable itemRefs for duplicate products in the same purchase, preserves order-time snapshots, and emits UNKNOWN_DEFERRED initial history', async () => {
    const duplicatePurchase: PurchaseRecord = {
      id: 'pur_dup_test',
      reference: 'PUR-2026-9001',
      customerId: persistedDb.customers[0].id,
      items: [
        {
          productId: 'prod_01',
          productName: 'Aashirvaad Whole Wheat Atta',
          quantity: 1,
          unitLabel: '5 kg pack',
          unitPrice: 310,
          subtotal: 310,
        },
        {
          productId: 'prod_01',
          productName: 'Aashirvaad Whole Wheat Atta',
          quantity: 2,
          unitLabel: '5 kg pack',
          unitPrice: 310,
          subtotal: 620,
        },
      ],
      totalAmount: 930,
      paymentStatus: 'PAID',
      paymentMethod: 'UPI',
      paymentAmount: 930,
      paymentReference: 'UPI-9001',
      paymentDate: '2026-03-01',
      paymentUpdatedBy: 'Divya Rao',
      fulfilmentStatus: 'PENDING',
      deliveryNotes: '',
      deliveryAddress: '12th Main, Indiranagar, Bengaluru 560038',
      preferredSlot: '08:00-10:00',
      failedReason: null,
      cancellationRequest: 'NONE',
      cancellationReason: null,
      stockRestored: false,
      refundStatus: 'NOT_APPLICABLE',
      refundNotes: null,
      recurringOrderId: null,
      internalNotes: '',
      createdAt: '2026-03-01T09:00:00.000Z',
      updatedAt: '2026-03-01T09:00:00.000Z',
    };
    persistedDb.purchases.unshift(duplicatePurchase);

    // Mutate current catalogue price BEFORE initializing Stage E to prove historical price is never reconstructed
    const prod = persistedDb.products.find((p) => p.id === 'prod_01')!;
    prod.price = 499;

    await ensureStoreLoaded();
    const db = getStore();
    const loaded = db.purchases.find((p) => p.id === 'pur_dup_test')!;

    expect(loaded.items[0].itemRef).toBeTruthy();
    expect(loaded.items[1].itemRef).toBeTruthy();
    expect(loaded.items[0].itemRef).not.toBe(loaded.items[1].itemRef);

    const firstRef = loaded.items[0].itemRef!;
    const secondRef = loaded.items[1].itemRef!;

    // Reorder items in array and re-run initialization -> itemRefs & accepted prices remain pinned to original items
    loaded.items = [loaded.items[1], loaded.items[0]];
    ensureOrderSourcingInitialized(db, { emitHistory: false });
    expect(loaded.items[0].itemRef).toBe(secondRef);
    expect(loaded.items[1].itemRef).toBe(firstRef);

    const src1 = db.purchaseItemSources.find(
      (s) => s.purchaseId === 'pur_dup_test' && s.purchaseItemRef === firstRef
    )!;
    const src2 = db.purchaseItemSources.find(
      (s) => s.purchaseId === 'pur_dup_test' && s.purchaseItemRef === secondRef
    )!;
    expect(src1.acceptedUnitPricePaise).toBe(31000);
    expect(src1.acceptedLineTotalPaise).toBe(31000);
    expect(src2.acceptedUnitPricePaise).toBe(31000);
    expect(src2.acceptedLineTotalPaise).toBe(62000);

    const initHistory = db.orderSourcingHistory.find(
      (h) => h.purchaseId === 'pur_dup_test' && h.eventType === 'INITIAL_SNAPSHOT'
    )!;
    expect(initHistory.isConnectedStore).toBe(false);
    expect(initHistory.pricingContextStatus).toBe('UNKNOWN_DEFERRED');
  });

  it('applies D3 tie-break ordering (storeCode ASC) on equal lowest prices and differentiates Connected vs Standard (+5% MRP-capped) pricing', async () => {
    const storeA = persistedDb.stores[0]; // BLR-A01 / BLR-IND-01 etc.
    const storeB = persistedDb.stores[1];
    storeA.status = 'ACTIVE';
    storeA.isActive = true;
    storeB.status = 'ACTIVE';
    storeB.isActive = true;

    // Make sure storeA code < storeB code deterministically
    storeA.code = 'BLR-A01';
    storeB.code = 'BLR-B02';

    const prod = persistedDb.products.find((p) => p.id === 'prod_01')!;
    prod.isActive = true;
    prod.mrpApplicable = true;
    prod.mrpValue = 300;
    persistedDb.productCategories.find((c) => c.id === prod.categoryId)!.isActive = true;

    // Isolate offerings on prod_01 to ONLY storeA and storeB with identical base price (200 INR)
    persistedDb.storeProductOfferings = persistedDb.storeProductOfferings.filter(
      (o) => o.productId !== 'prod_01'
    );
    persistedDb.storeProductOfferings.push(
      {
        id: 'spo_tie_b',
        storeId: storeB.id,
        productId: 'prod_01',
        storeSellingPricePaise: 20000,
        storeSellingPrice: 200,
        availabilityStatus: 'AVAILABLE',
        storeAttributes: {},
        createdAt: '2026-03-01T00:00:00.000Z',
        updatedAt: '2026-03-01T00:00:00.000Z',
      },
      {
        id: 'spo_tie_a',
        storeId: storeA.id,
        productId: 'prod_01',
        storeSellingPricePaise: 20000,
        storeSellingPrice: 200,
        availabilityStatus: 'AVAILABLE',
        storeAttributes: {},
        createdAt: '2026-03-01T00:00:00.000Z',
        updatedAt: '2026-03-01T00:00:00.000Z',
      }
    );

    const purchase = persistedDb.purchases[0];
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

    await ensureStoreLoaded();
    const db = getStore();
    const itemRef = db.purchases.find((p) => p.id === purchase.id)!.items[0].itemRef!;

    const standardCmp = comparePurchaseItemSourcing(db, purchase.id, itemRef, {
      isConnectedStore: false,
    });
    expect(standardCmp.eligibleAlternatives).toHaveLength(2);
    expect(standardCmp.eligibleAlternatives[0].storeCode).toBe('BLR-A01');
    expect(standardCmp.eligibleAlternatives[0].isRecommendedTieBreakWinner).toBe(true);
    // Standard store adds +5% => 200 * 1.05 = 210.00 INR = 21000 paise
    expect(standardCmp.eligibleAlternatives[0].customerFacingUnitPaise).toBe(21000);

    const connectedCmp = comparePurchaseItemSourcing(db, purchase.id, itemRef, {
      isConnectedStore: true,
    });
    expect(connectedCmp.eligibleAlternatives[0].storeCode).toBe('BLR-A01');
    // Connected store adds 0% => 200.00 INR = 20000 paise
    expect(connectedCmp.eligibleAlternatives[0].customerFacingUnitPaise).toBe(20000);
  });

  it('commits lower-price switch immediately, preserves V1 totalAmount/paymentAmount, flags PENDING_RECONCILIATION, and reconciles manually', async () => {
    const actor = makeActor('OPERATIONS_MANAGER');
    const storeB = persistedDb.stores[1];
    storeB.status = 'ACTIVE';
    storeB.isActive = true;

    const prod = persistedDb.products.find((p) => p.id === 'prod_01')!;
    prod.isActive = true;
    prod.mrpApplicable = false;
    persistedDb.productCategories.find((c) => c.id === prod.categoryId)!.isActive = true;

    persistedDb.storeProductOfferings = persistedDb.storeProductOfferings.filter(
      (o) => !(o.storeId === storeB.id && o.productId === 'prod_01')
    );
    persistedDb.storeProductOfferings.push({
      id: 'spo_cheaper_b',
      storeId: storeB.id,
      productId: 'prod_01',
      storeSellingPricePaise: 15000,
      storeSellingPrice: 150,
      availabilityStatus: 'AVAILABLE',
      storeAttributes: {},
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T00:00:00.000Z',
    });

    const purchase = persistedDb.purchases[0];
    purchase.items = [
      {
        productId: 'prod_01',
        productName: prod.name,
        quantity: 2,
        unitLabel: prod.unitLabel,
        unitPrice: 200,
        subtotal: 400,
      },
    ];
    purchase.totalAmount = 400;
    purchase.paymentStatus = 'PAID';
    purchase.paymentAmount = 400;
    purchase.refundStatus = 'NOT_APPLICABLE';
    purchase.fulfilmentStatus = 'PENDING';

    await ensureStoreLoaded();
    const itemRef = getStore().purchases.find((p) => p.id === purchase.id)!.items[0].itemRef!;

    const switched = await switchPurchaseItemSource({
      purchaseId: purchase.id,
      itemRef,
      targetOfferingId: 'spo_cheaper_b',
      reason: 'Primary store out of stock, fulfilling from Store B at lower price',
      isConnectedStore: true,
      requestPriceApproval: false,
      actor,
    });

    expect(switched.outcome).toBe('SWITCHED');
    expect(switched.overpaymentFlagged).toBe(true);
    expect(switched.purchase.totalAmount).toBe(400);
    expect(switched.purchase.originalTotalAmount).toBe(400);
    expect(switched.purchase.paymentAmount).toBe(400);
    expect(switched.purchase.revisedAcceptedTotalAmount).toBe(300);
    expect(switched.purchase.paymentReconciliation?.status).toBe('PENDING_RECONCILIATION');
    expect(switched.purchase.paymentReconciliation?.remainingUnreconciledPaise).toBe(10000);

    const reconciled = await reconcilePurchaseOverpayment({
      purchaseId: purchase.id,
      reconciliationReference: 'UPI-REF-100',
      reconciliationNotes: 'Manual UPI overpayment refund issued to customer',
      actor,
    });

    expect(reconciled.paymentAmount).toBe(400);
    expect(reconciled.paymentReconciliation?.status).toBe('RECONCILED');
    expect(reconciled.paymentReconciliation?.settledOverpaymentPaise).toBe(10000);
    expect(reconciled.paymentReconciliation?.remainingUnreconciledPaise).toBe(0);
    expect(reconciled.paymentReconciliation?.effectiveNetCollectedPaise).toBe(30000);
  });

  it('closes pending overpayment reconciliation on V1 RECORD_REFUND and blocks subsequent sourcing actions with 409', async () => {
    const actor = makeActor('OPERATIONS_MANAGER');
    const storeB = persistedDb.stores[1];
    storeB.status = 'ACTIVE';
    storeB.isActive = true;

    const prod = persistedDb.products.find((p) => p.id === 'prod_01')!;
    prod.isActive = true;
    prod.mrpApplicable = false;
    persistedDb.productCategories.find((c) => c.id === prod.categoryId)!.isActive = true;

    persistedDb.storeProductOfferings = persistedDb.storeProductOfferings.filter(
      (o) => o.productId !== 'prod_01'
    );
    persistedDb.storeProductOfferings.push(
      {
        id: 'spo_refund_b',
        storeId: storeB.id,
        productId: 'prod_01',
        storeSellingPricePaise: 12000,
        storeSellingPrice: 120,
        availabilityStatus: 'AVAILABLE',
        storeAttributes: {},
        createdAt: '2026-03-01T00:00:00.000Z',
        updatedAt: '2026-03-01T00:00:00.000Z',
      },
      {
        id: 'spo_refund_a',
        storeId: persistedDb.stores[0].id,
        productId: 'prod_01',
        storeSellingPricePaise: 14000,
        storeSellingPrice: 140,
        availabilityStatus: 'AVAILABLE',
        storeAttributes: {},
        createdAt: '2026-03-01T00:00:00.000Z',
        updatedAt: '2026-03-01T00:00:00.000Z',
      }
    );

    const purchase = persistedDb.purchases[0];
    purchase.items = [
      {
        productId: 'prod_01',
        productName: prod.name,
        quantity: 1,
        unitLabel: prod.unitLabel,
        unitPrice: 200,
        subtotal: 200,
      },
    ];
    purchase.totalAmount = 200;
    purchase.paymentStatus = 'PAID';
    purchase.paymentAmount = 200;
    purchase.refundStatus = 'NOT_APPLICABLE';
    purchase.fulfilmentStatus = 'PENDING';

    await ensureStoreLoaded();
    const itemRef = getStore().purchases.find((p) => p.id === purchase.id)!.items[0].itemRef!;

    await switchPurchaseItemSource({
      purchaseId: purchase.id,
      itemRef,
      targetOfferingId: 'spo_refund_b',
      reason: 'Cheaper source available',
      isConnectedStore: true,
      requestPriceApproval: false,
      actor,
    });

    const refunded = await applyPurchaseAction(
      purchase.id,
      {
        action: 'RECORD_REFUND',
        refundStatus: 'REFUNDED',
        refundNotes: 'Full refund settled via bank transfer',
      },
      actor
    );

    expect(refunded.refundStatus).toBe('REFUNDED');
    expect(refunded.paymentStatus).toBe('REFUNDED');
    expect(refunded.paymentAmount).toBe(200);
    expect(refunded.paymentReconciliation?.status).toBe('RECONCILED');
    expect(refunded.paymentReconciliation?.reconciledVia).toBe('RECORD_REFUND');
    expect(refunded.paymentReconciliation?.effectiveNetCollectedPaise).toBe(0);
    expect(refunded.paymentReconciliation?.remainingUnreconciledPaise).toBe(0);

    await expect(
      switchPurchaseItemSource({
        purchaseId: purchase.id,
        itemRef,
        targetOfferingId: 'spo_refund_a',
        reason: 'Attempt switch after full refund',
        isConnectedStore: true,
        requestPriceApproval: false,
        actor,
      })
    ).rejects.toMatchObject({ httpStatus: 409 });

    await expect(
      markPurchaseItemSourceUnavailable({
        purchaseId: purchase.id,
        itemRef,
        reason: 'Attempt unavailable after refund',
        actor,
      })
    ).rejects.toMatchObject({ httpStatus: 409 });
  });

  it('blocks higher-price approval commit after prior overpayment settlement when effectiveNetCollectedPaise is exceeded, and unblocks after UPDATE_PAYMENT', async () => {
    const actor = makeActor('OPERATIONS_MANAGER');
    const storeA = persistedDb.stores[0];
    const storeB = persistedDb.stores[1];
    storeA.status = 'ACTIVE';
    storeA.isActive = true;
    storeB.status = 'ACTIVE';
    storeB.isActive = true;

    const prod = persistedDb.products.find((p) => p.id === 'prod_01')!;
    prod.isActive = true;
    prod.mrpApplicable = false;
    persistedDb.productCategories.find((c) => c.id === prod.categoryId)!.isActive = true;

    persistedDb.storeProductOfferings = persistedDb.storeProductOfferings.filter(
      (o) => o.productId !== 'prod_01'
    );
    persistedDb.storeProductOfferings.push(
      {
        id: 'spo_low_a',
        storeId: storeA.id,
        productId: 'prod_01',
        storeSellingPricePaise: 15000,
        storeSellingPrice: 150,
        availabilityStatus: 'AVAILABLE',
        storeAttributes: {},
        createdAt: '2026-03-01T00:00:00.000Z',
        updatedAt: '2026-03-01T00:00:00.000Z',
      },
      {
        id: 'spo_high_b',
        storeId: storeB.id,
        productId: 'prod_01',
        storeSellingPricePaise: 24000,
        storeSellingPrice: 240,
        availabilityStatus: 'AVAILABLE',
        storeAttributes: {},
        createdAt: '2026-03-01T00:00:00.000Z',
        updatedAt: '2026-03-01T00:00:00.000Z',
      }
    );

    const purchase = persistedDb.purchases[0];
    purchase.items = [
      {
        productId: 'prod_01',
        productName: prod.name,
        quantity: 1,
        unitLabel: prod.unitLabel,
        unitPrice: 200,
        subtotal: 200,
      },
    ];
    purchase.totalAmount = 200;
    purchase.paymentStatus = 'PAID';
    purchase.paymentMethod = 'UPI';
    purchase.paymentAmount = 200;
    purchase.refundStatus = 'NOT_APPLICABLE';
    purchase.fulfilmentStatus = 'PENDING';

    await ensureStoreLoaded();
    const itemRef = getStore().purchases.find((p) => p.id === purchase.id)!.items[0].itemRef!;

    // 1. Switch to cheaper store (150 INR) & manually reconcile 50 INR overpayment -> effective net collected = 150 INR
    await switchPurchaseItemSource({
      purchaseId: purchase.id,
      itemRef,
      targetOfferingId: 'spo_low_a',
      reason: 'Switch to Store A',
      isConnectedStore: true,
      requestPriceApproval: false,
      actor,
    });
    await reconcilePurchaseOverpayment({
      purchaseId: purchase.id,
      reconciliationReference: 'UPI-RET-50',
      reconciliationNotes: 'Settled 50 INR overpayment',
      actor,
    });

    // 2. Request higher-price switch (240 INR) -> creates PENDING_APPROVAL
    const reqApproval = await switchPurchaseItemSource({
      purchaseId: purchase.id,
      itemRef,
      targetOfferingId: 'spo_high_b',
      reason: 'Store A ran out, Store B costs 240 INR',
      isConnectedStore: true,
      requestPriceApproval: true,
      actor,
    });
    expect(reqApproval.outcome).toBe('PENDING_PRICE_APPROVAL');
    const approvalId = reqApproval.approval!.id;

    // 3. APPROVE must block with 409 because effective net collected is 150 INR < 240 INR (shortfall = 90 INR)
    await expect(
      decideOrderPriceApproval({
        approvalId,
        decision: 'APPROVE',
        customerApprovalMethod: 'WHATSAPP',
        customerApprovalReference: 'WA-7712',
        decisionNotes: 'Customer agreed on WhatsApp',
        actor,
      })
    ).rejects.toMatchObject({ httpStatus: 409 });

    // 4. Record additional offline payment so total gross collected is 290 INR (net collected after 50 refund = 240 INR)
    await applyPurchaseAction(
      purchase.id,
      {
        action: 'UPDATE_PAYMENT',
        paymentStatus: 'PAID',
        paymentMethod: 'UPI',
        paymentAmount: 290,
        paymentReference: 'UPI-ADD-90',
        reason: 'Collected Rs 90 additional offline payment for higher-price source',
      },
      actor
    );

    const committed = await decideOrderPriceApproval({
      approvalId,
      decision: 'APPROVE',
      customerApprovalMethod: 'WHATSAPP',
      customerApprovalReference: 'WA-7712',
      decisionNotes: 'Customer agreed and paid Rs 90 delta offline',
      actor,
    });

    expect(committed.approval.status).toBe('APPROVED');
    expect(committed.purchase?.revisedAcceptedTotalAmount).toBe(240);
    expect(committed.purchase?.totalAmount).toBe(200);
  });

  it('supports booking comparison, higher-price approval/rejection, terminal status block, and serializes concurrent requests safely', async () => {
    const actor = makeActor('OPERATIONS_MANAGER');
    const storeA = persistedDb.stores[0];
    const storeB = persistedDb.stores[1];
    storeA.status = 'ACTIVE';
    storeA.isActive = true;
    storeB.status = 'ACTIVE';
    storeB.isActive = true;

    const booking = persistedDb.bookings[0];
    booking.status = 'CONFIRMED';
    booking.storeId = storeA.id;
    const svc = persistedDb.services.find((s) => s.id === booking.serviceId)!;
    svc.isActive = true;
    persistedDb.serviceCategories.find((c) => c.id === svc.categoryId)!.isActive = true;

    persistedDb.storeServiceOfferings = persistedDb.storeServiceOfferings.filter(
      (o) => o.serviceId !== booking.serviceId
    );
    persistedDb.storeServiceOfferings.push(
      {
        id: 'sso_a',
        storeId: storeA.id,
        serviceId: booking.serviceId,
        storePricePaise: 50000,
        storePrice: 500,
        availabilityStatus: 'AVAILABLE',
        offeringNotes: '',
        serviceConfig: {},
        createdAt: '2026-03-01T00:00:00.000Z',
        updatedAt: '2026-03-01T00:00:00.000Z',
      },
      {
        id: 'sso_b_high',
        storeId: storeB.id,
        serviceId: booking.serviceId,
        storePricePaise: 65000,
        storePrice: 650,
        availabilityStatus: 'AVAILABLE',
        offeringNotes: '',
        serviceConfig: {},
        createdAt: '2026-03-01T00:00:00.000Z',
        updatedAt: '2026-03-01T00:00:00.000Z',
      }
    );

    await ensureStoreLoaded();
    const cmp = compareBookingSourcing(getStore(), booking.id);
    expect(cmp.eligibleAlternatives).toHaveLength(2);
    expect(cmp.pricingContextStatus).toBe('NOT_APPLICABLE_SERVICE');

    // Concurrent higher-price requests on the same booking: only 1 succeeds, second gets 409
    const [r1, r2] = await Promise.allSettled([
      switchBookingSource({
        bookingId: booking.id,
        targetOfferingId: 'sso_b_high',
        reason: 'Concurrent attempt 1',
        requestPriceApproval: true,
        actor,
      }),
      switchBookingSource({
        bookingId: booking.id,
        targetOfferingId: 'sso_b_high',
        reason: 'Concurrent attempt 2',
        requestPriceApproval: true,
        actor,
      }),
    ]);

    const fulfilled = [r1, r2].filter((r) => r.status === 'fulfilled');
    const rejected = [r1, r2].filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(OrderSourcingDomainError);

    const approvalId = (
      fulfilled[0] as PromiseFulfilledResult<Awaited<ReturnType<typeof switchBookingSource>>>
    ).value.approval!.id;

    // Reject restores original store and accepted price
    const rejectedRes = await decideOrderPriceApproval({
      approvalId,
      decision: 'REJECT',
      customerApprovalMethod: 'PHONE_CALL',
      customerApprovalReference: 'CALL-19',
      decisionNotes: 'Customer declined 150 INR surcharge',
      actor,
    });
    expect(rejectedRes.approval.status).toBe('REJECTED');
    expect(rejectedRes.booking?.storeId).toBe(storeA.id);
    expect(rejectedRes.booking?.acceptedPricePaise).toBe(50000);

    // Terminal booking status blocks markBookingSourceUnavailable
    await runWithOrderSourcingCriticalSection(async (db) => {
      db.bookings.find((b) => b.id === booking.id)!.status = 'COMPLETED';
      await persistStore();
    });
    await expect(
      markBookingSourceUnavailable({
        bookingId: booking.id,
        reason: 'Should fail when completed',
        actor,
      })
    ).rejects.toMatchObject({ httpStatus: 409 });
  });
});
