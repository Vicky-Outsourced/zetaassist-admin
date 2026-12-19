import { describe, expect, it } from 'vitest';
import {
  mapPrismaPriceApprovalToRecord,
  mapPrismaSourceChangeToHistoryRecord,
} from '@/lib/db/mappers';
import {
  ORDER_SOURCING_HISTORY_SNAPSHOT_LIMIT,
  trimOrderSourcingHistorySnapshot,
} from '@/lib/services/order-sourcing';
import { createInitialSeedState } from '@/lib/db/seed-data';

describe('Stage E Prisma sourcing mappers & snapshot retention', () => {
  it('maps StorePriceApproval and StoreSourceChange rows cleanly', () => {
    const approval = mapPrismaPriceApprovalToRecord({
      id: 'apr-1',
      scope: 'PURCHASE',
      purchaseId: 'pur-1',
      purchaseItemRef: 'item-1',
      bookingId: null,
      orderReference: 'ZA-PO-1',
      proposedStoreProductOfferingId: 'off-2',
      proposedStoreServiceOfferingId: null,
      originalStoreId: 'str-1',
      originalStoreCode: 'STR01',
      originalStoreNameSnapshot: 'Hub 1',
      originalOfferingId: 'off-1',
      proposedStoreId: 'str-2',
      proposedStoreCode: 'STR02',
      proposedStoreNameSnapshot: 'Hub 2',
      originalPrice: '100.00',
      proposedPrice: '110.00',
      priceDifference: '10.00',
      quantity: '1',
      orderTotalBefore: '100.00',
      orderTotalAfter: '110.00',
      isConnectedStore: false,
      pricingContextStatus: 'STANDARD_MARKUP',
      reason: 'Primary out of stock',
      status: 'PENDING',
      customerApprovalMethod: null,
      customerApprovalReference: null,
      decisionNotes: null,
      customerNote: null,
      requestedByAdminId: 'adm-1',
      requestedByAdminName: 'Ops',
      requestedAt: new Date('2026-12-15T00:00:00.000Z'),
      decidedByAdminId: null,
      decidedByAdminName: null,
      decidedAt: null,
      createdAt: new Date('2026-12-15T00:00:00.000Z'),
      updatedAt: new Date('2026-12-15T00:00:00.000Z'),
    });

    expect(approval.status).toBe('PENDING_APPROVAL');
    expect(approval.acceptedUnitPricePaise).toBe(10000);
    expect(approval.proposedUnitPricePaise).toBe(11000);

    const change = mapPrismaSourceChangeToHistoryRecord({
      id: 'chg-1',
      purchaseId: 'pur-1',
      purchaseItemRef: 'item-1',
      bookingId: null,
      orderReference: 'ZA-PO-1',
      changeType: 'SAME_OR_LOWER_AUTO',
      eventType: 'SWITCHED_SAME_OR_LOWER',
      previousStoreId: 'str-1',
      previousStoreCode: 'STR01',
      newStoreId: 'str-2',
      newStoreCode: 'STR02',
      previousStoreProductOfferingId: 'off-1',
      newStoreProductOfferingId: 'off-2',
      previousStoreServiceOfferingId: null,
      newStoreServiceOfferingId: null,
      previousPrice: '100.00',
      newPrice: '95.00',
      quantity: '1',
      orderTotalBefore: '100.00',
      orderTotalAfter: '95.00',
      isConnectedStore: false,
      pricingContextStatus: 'STANDARD_MARKUP',
      approvalId: null,
      reason: 'Lower price',
      actorAdminId: 'adm-1',
      actorName: 'Ops',
      createdAt: new Date('2026-12-15T00:00:00.000Z'),
    });

    expect(change.eventType).toBe('SWITCHED_SAME_OR_LOWER');
    expect(change.currentUnitPricePaise).toBe(9500);
  });

  it('trims orderSourcingHistory snapshot to configured limit', () => {
    const state = createInitialSeedState();
    trimOrderSourcingHistorySnapshot(state, ORDER_SOURCING_HISTORY_SNAPSHOT_LIMIT);
    expect(state.orderSourcingHistory.length).toBeLessThanOrEqual(
      ORDER_SOURCING_HISTORY_SNAPSHOT_LIMIT
    );
  });
});
