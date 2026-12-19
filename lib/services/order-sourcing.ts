import crypto from 'crypto';
import type { ZetaDatabaseState } from '@/lib/db/seed-data';
import { ensureStoreLoaded, generateId, getStore, persistStore } from '@/lib/db/store';
import { recordAuditLog } from '@/lib/services/audit';
import {
  paiseToRupees,
  paiseToRupeesNumber,
  parseRupeesToPaise,
  resolveProductOfferingPrice,
  resolveServiceOfferingPrice,
  selectCheapestEligibleProductOffering,
} from '@/lib/services/pricing';
import type {
  AdminUserRecord,
  BookingRecord,
  CustomerApprovalMethod,
  OrderPriceApprovalRecord,
  OrderSourcingHistoryEventType,
  OrderSourcingHistoryRecord,
  OrderSourcingStatus,
  ProductOfferingCandidateInput,
  PurchaseItem,
  PurchaseItemSourceRecord,
  PurchasePaymentReconciliation,
  PurchaseRecord,
  SourcingComparisonCandidate,
  SourcingComparisonResult,
  SourcingPriceDirection,
  SourcingPricingContextStatus,
  SourcingQueueItem,
  StoreProductOfferingRecord,
  StoreRecord,
  StoreServiceOfferingRecord,
} from '@/types';

export const ORDER_SOURCING_HISTORY_SNAPSHOT_LIMIT = 1000;
export const STAGE_E_BACKFILL_MARKER_KEY = 'stage_e_sourcing_backfill_v1';
export const SYSTEM_MIGRATION_ACTOR_ID = 'SYSTEM_MIGRATION';
export const SYSTEM_MIGRATION_ACTOR_NAME = 'System Historical Backfill';
export const MEMBERSHIP_DEFERRED_NOTICE =
  'Store membership is not stored on Customer or Store records in V1; specify whether the target order is for a Connected Store (0% markup) or Standard Store (+5% markup capped at MRP).';

declare global {
  var __zetaOrderSourcingLockQueue: Promise<void> | undefined;
}

export class OrderSourcingDomainError extends Error {
  httpStatus: number;
  constructor(message: string, httpStatus = 400) {
    super(message);
    this.name = 'OrderSourcingDomainError';
    this.httpStatus = httpStatus;
  }
}

/**
 * Serializes concurrent Stage E sourcing, approval, reconciliation, and refund-reconciliation
 * operations inside this Node.js process after refreshing live PostgreSQL state.
 */
export async function runWithOrderSourcingCriticalSection<T>(
  operation: (db: ZetaDatabaseState) => Promise<T>
): Promise<T> {
  const prior = globalThis.__zetaOrderSourcingLockQueue ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  globalThis.__zetaOrderSourcingLockQueue = prior.catch(() => {}).then(() => gate);

  await prior.catch(() => {});
  try {
    await ensureStoreLoaded();
    const db = getStore();
    return await operation(db);
  } finally {
    release();
  }
}

export function trimOrderSourcingHistorySnapshot(
  state: ZetaDatabaseState,
  limit = ORDER_SOURCING_HISTORY_SNAPSHOT_LIMIT
): void {
  if (!Array.isArray(state.orderSourcingHistory)) {
    state.orderSourcingHistory = [];
    return;
  }
  if (state.orderSourcingHistory.length > limit) {
    state.orderSourcingHistory = state.orderSourcingHistory.slice(0, limit);
  }
}

function generateDeterministicItemRef(purchaseId: string, index: number, productId: string): string {
  const hash = crypto
    .createHash('sha256')
    .update(`${purchaseId}:${index}:${productId}`)
    .digest('hex')
    .slice(0, 12);
  return `item_${hash}`;
}

export function isPurchaseFullyRefunded(
  purchase: Pick<PurchaseRecord, 'refundStatus' | 'paymentStatus'>
): boolean {
  return purchase.refundStatus === 'REFUNDED' || purchase.paymentStatus === 'REFUNDED';
}

export function isBookingTerminal(booking: Pick<BookingRecord, 'status'>): boolean {
  return ['COMPLETED', 'REJECTED', 'CANCELLED'].includes(booking.status);
}

function resolveCollectedPaise(purchase: PurchaseRecord): number {
  const paidStatuses = new Set(['PAID', 'PARTIALLY_PAID', 'REFUND_PENDING', 'REFUNDED']);
  if (!paidStatuses.has(purchase.paymentStatus)) {
    return 0;
  }
  if (purchase.paymentAmount === null || purchase.paymentAmount === undefined) {
    return 0;
  }
  return parseRupeesToPaise(purchase.paymentAmount, { allowZero: true });
}

function getStoreMeta(
  db: Pick<ZetaDatabaseState, 'stores'>,
  storeId: string | null | undefined
): StoreRecord | null {
  if (!storeId) return null;
  return db.stores.find((s) => s.id === storeId) ?? null;
}

function getPurchaseAcceptedTotalPaise(
  db: Pick<ZetaDatabaseState, 'purchaseItemSources'>,
  purchase: PurchaseRecord
): number {
  const sourceByRef = new Map<string, PurchaseItemSourceRecord>();
  for (const s of db.purchaseItemSources) {
    if (s.purchaseId === purchase.id) {
      sourceByRef.set(s.purchaseItemRef, s);
    }
  }
  let total = 0;
  for (const item of purchase.items) {
    const src = item.itemRef ? sourceByRef.get(item.itemRef) : undefined;
    if (src) {
      total += src.acceptedLineTotalPaise;
    } else {
      total += parseRupeesToPaise(item.subtotal ?? item.unitPrice * item.quantity, {
        allowZero: true,
      });
    }
  }
  return total;
}

export function syncPurchasePaymentReconciliationSnapshot(
  db: Pick<ZetaDatabaseState, 'purchaseItemSources'>,
  purchase: PurchaseRecord
): boolean {
  let changed = false;
  const originalTotalPaise = parseRupeesToPaise(
    purchase.originalTotalAmount ?? purchase.totalAmount,
    { allowZero: true }
  );
  const revisedAcceptedTotalPaise = getPurchaseAcceptedTotalPaise(db, purchase);
  const collectedAmountPaise = resolveCollectedPaise(purchase);
  const prev = purchase.paymentReconciliation;
  const prevSettled = prev?.settledOverpaymentPaise ?? 0;

  let nextRecon: PurchasePaymentReconciliation;

  if (isPurchaseFullyRefunded(purchase)) {
    const rawDelta = Math.max(0, collectedAmountPaise - revisedAcceptedTotalPaise);
    const settled = Math.max(prevSettled, rawDelta);
    nextRecon = {
      status: settled > 0 ? 'RECONCILED' : 'NOT_REQUIRED',
      originalTotalPaise,
      revisedAcceptedTotalPaise,
      collectedAmountPaise,
      overpaymentDeltaPaise: rawDelta,
      settledOverpaymentPaise: settled,
      reconciledOverpaymentPaise: settled,
      remainingUnreconciledPaise: 0,
      effectiveNetCollectedPaise: 0,
      additionalAmountDuePaise: 0,
      reconciledVia: prev?.reconciledVia ?? (settled > 0 ? 'RECORD_REFUND' : null),
      reconciliationReference: prev?.reconciliationReference ?? null,
      reconciliationNotes: prev?.reconciliationNotes ?? null,
      flaggedAt: prev?.flaggedAt ?? null,
      flaggedByAdminId: prev?.flaggedByAdminId ?? null,
      flaggedByAdminName: prev?.flaggedByAdminName ?? null,
      reconciledAt: prev?.reconciledAt ?? null,
      reconciledByAdminId: prev?.reconciledByAdminId ?? null,
      reconciledByAdminName: prev?.reconciledByAdminName ?? null,
      history: prev?.history ? [...prev.history] : [],
    };
  } else {
    const effectiveNetCollectedPaise = Math.max(0, collectedAmountPaise - prevSettled);
    const overpaymentDeltaPaise = Math.max(
      0,
      effectiveNetCollectedPaise - revisedAcceptedTotalPaise
    );
    const additionalAmountDuePaise =
      prevSettled > 0 && revisedAcceptedTotalPaise > effectiveNetCollectedPaise
        ? revisedAcceptedTotalPaise - effectiveNetCollectedPaise
        : 0;

    let status: PurchasePaymentReconciliation['status'] = 'NOT_REQUIRED';
    if (overpaymentDeltaPaise > 0) {
      status = 'PENDING_RECONCILIATION';
    } else if (prevSettled > 0) {
      status = 'RECONCILED';
    }

    nextRecon = {
      status,
      originalTotalPaise,
      revisedAcceptedTotalPaise,
      collectedAmountPaise,
      overpaymentDeltaPaise,
      settledOverpaymentPaise: prevSettled,
      reconciledOverpaymentPaise: prevSettled,
      remainingUnreconciledPaise: overpaymentDeltaPaise,
      effectiveNetCollectedPaise,
      additionalAmountDuePaise,
      reconciledVia: prev?.reconciledVia ?? null,
      reconciliationReference: prev?.reconciliationReference ?? null,
      reconciliationNotes: prev?.reconciliationNotes ?? null,
      flaggedAt: prev?.flaggedAt ?? null,
      flaggedByAdminId: prev?.flaggedByAdminId ?? null,
      flaggedByAdminName: prev?.flaggedByAdminName ?? null,
      reconciledAt: prev?.reconciledAt ?? null,
      reconciledByAdminId: prev?.reconciledByAdminId ?? null,
      reconciledByAdminName: prev?.reconciledByAdminName ?? null,
      history: prev?.history ? [...prev.history] : [],
    };
  }

  if (JSON.stringify(prev) !== JSON.stringify(nextRecon)) {
    purchase.paymentReconciliation = nextRecon;
    changed = true;
  }

  const nextRevisedRupees = paiseToRupeesNumber(revisedAcceptedTotalPaise);
  if (purchase.revisedAcceptedTotalAmount !== nextRevisedRupees) {
    purchase.revisedAcceptedTotalAmount = nextRevisedRupees;
    changed = true;
  }
  if (purchase.originalTotalAmount !== purchase.totalAmount) {
    purchase.originalTotalAmount = purchase.totalAmount;
    changed = true;
  }

  return changed;
}

function appendOrderSourcingHistory(
  db: ZetaDatabaseState,
  entry: Omit<OrderSourcingHistoryRecord, 'id'>
): OrderSourcingHistoryRecord {
  const rec: OrderSourcingHistoryRecord = {
    id: generateId('osh'),
    ...entry,
  };
  db.orderSourcingHistory.unshift(rec);
  return rec;
}

/**
 * Ensures every Purchase line has an immutable `itemRef` and corresponding `PurchaseItemSourceRecord`,
 * every Booking has price/sourcing snapshot metadata, and initial snapshots preserve original prices
 * without consulting live master catalogue prices.
 */
export function ensureOrderSourcingInitialized(
  db: ZetaDatabaseState,
  options: { emitHistory?: boolean } = {}
): boolean {
  const emitHistory = options.emitHistory ?? false;
  let changed = false;

  if (!Array.isArray(db.purchaseItemSources)) {
    db.purchaseItemSources = [];
    changed = true;
  }
  if (!Array.isArray(db.orderPriceApprovals)) {
    db.orderPriceApprovals = [];
    changed = true;
  }
  if (!Array.isArray(db.orderSourcingHistory)) {
    db.orderSourcingHistory = [];
    changed = true;
  }

  const existingInitialPurchaseRefs = new Set<string>();
  const existingInitialBookingIds = new Set<string>();
  for (const h of db.orderSourcingHistory) {
    if (h.eventType === 'INITIAL_SNAPSHOT') {
      if (h.entityType === 'PURCHASE_ITEM' && h.purchaseId && h.purchaseItemRef) {
        existingInitialPurchaseRefs.add(`${h.purchaseId}:${h.purchaseItemRef}`);
      } else if (h.entityType === 'BOOKING' && h.bookingId) {
        existingInitialBookingIds.add(h.bookingId);
      }
    }
  }

  const sourceByKey = new Map<string, PurchaseItemSourceRecord>();
  for (const src of db.purchaseItemSources) {
    sourceByKey.set(`${src.purchaseId}:${src.purchaseItemRef}`, src);
  }

  const now = new Date().toISOString();

  for (const purchase of db.purchases) {
    if (purchase.originalTotalAmount === undefined) {
      purchase.originalTotalAmount = purchase.totalAmount;
      changed = true;
    }

    const usedRefs = new Set<string>();
    for (const item of purchase.items) {
      if (item.itemRef) {
        usedRefs.add(item.itemRef);
      }
    }

    for (let idx = 0; idx < purchase.items.length; idx++) {
      const item = purchase.items[idx];
      if (!item.itemRef) {
        let candidateRef = generateDeterministicItemRef(purchase.id, idx, item.productId);
        let salt = 1;
        while (usedRefs.has(candidateRef)) {
          candidateRef = `${generateDeterministicItemRef(purchase.id, idx, item.productId)}_${salt}`;
          salt += 1;
        }
        item.itemRef = candidateRef;
        usedRefs.add(candidateRef);
        changed = true;
      }

      const key = `${purchase.id}:${item.itemRef}`;
      let src = sourceByKey.get(key);
      if (!src) {
        const unitPaise = parseRupeesToPaise(item.unitPrice, { allowZero: true });
        const linePaise = parseRupeesToPaise(
          item.subtotal ?? item.unitPrice * item.quantity,
          { allowZero: true }
        );
        const origStore = getStoreMeta(db, item.currentStoreId ?? null);
        const initialStatus: OrderSourcingStatus =
          item.sourcingStatus ?? (origStore ? 'ASSIGNED' : 'UNASSIGNED');

        src = {
          id: generateId('pis'),
          purchaseId: purchase.id,
          purchaseReference: purchase.reference,
          purchaseItemRef: item.itemRef,
          productId: item.productId,
          productName: item.productName,
          quantity: item.quantity,
          unitLabel: item.unitLabel,
          sourcingStatus: initialStatus,
          originalStoreId: origStore?.id ?? null,
          originalStoreCode: origStore?.code ?? null,
          originalStoreName: origStore?.name ?? null,
          originalOfferingId: item.currentOfferingId ?? null,
          currentStoreId: origStore?.id ?? null,
          currentStoreCode: origStore?.code ?? null,
          currentStoreName: origStore?.name ?? null,
          currentOfferingId: item.currentOfferingId ?? null,
          acceptedUnitPricePaise: unitPaise,
          acceptedLineTotalPaise: linePaise,
          currentUnitPricePaise: unitPaise,
          currentLineTotalPaise: linePaise,
          pendingApprovalId: null,
          lastPricingContextStatus: item.lastPricingContextStatus ?? 'UNKNOWN_DEFERRED',
          isConnectedStoreContext: false,
          unavailabilityReason: null,
          lastSwitchedAt: null,
          lastSwitchedByAdminId: null,
          lastSwitchedByAdminName: null,
          createdAt: purchase.createdAt || now,
          updatedAt: purchase.updatedAt || now,
        };
        db.purchaseItemSources.push(src);
        sourceByKey.set(key, src);
        changed = true;
      }

      if (emitHistory && !existingInitialPurchaseRefs.has(key)) {
        const origOrderPaise = parseRupeesToPaise(
          purchase.originalTotalAmount ?? purchase.totalAmount,
          { allowZero: true }
        );
        appendOrderSourcingHistory(db, {
          entityType: 'PURCHASE_ITEM',
          purchaseId: purchase.id,
          purchaseItemRef: item.itemRef,
          bookingId: null,
          orderReference: purchase.reference,
          eventType: 'INITIAL_SNAPSHOT',
          previousStoreId: src.originalStoreId,
          previousStoreCode: src.originalStoreCode,
          newStoreId: src.currentStoreId,
          newStoreCode: src.currentStoreCode,
          previousOfferingId: src.originalOfferingId,
          newOfferingId: src.currentOfferingId,
          acceptedUnitPricePaise: src.acceptedUnitPricePaise,
          acceptedLineTotalPaise: src.acceptedLineTotalPaise,
          currentUnitPricePaise: src.currentUnitPricePaise,
          currentLineTotalPaise: src.currentLineTotalPaise,
          quantity: src.quantity,
          orderTotalBeforePaise: origOrderPaise,
          orderTotalAfterPaise: origOrderPaise,
          isConnectedStore: false,
          pricingContextStatus: 'UNKNOWN_DEFERRED',
          approvalId: null,
          reason: 'Initial purchase line sourcing snapshot',
          actorAdminId: SYSTEM_MIGRATION_ACTOR_ID,
          actorName: SYSTEM_MIGRATION_ACTOR_NAME,
          createdAt: src.createdAt,
        });
        existingInitialPurchaseRefs.add(key);
        changed = true;
      }

      // Synchronize non-destructive view fields onto PurchaseItem without touching V1 unitPrice/subtotal
      const revisedUnit = paiseToRupeesNumber(src.acceptedUnitPricePaise);
      const revisedSub = paiseToRupeesNumber(src.acceptedLineTotalPaise);
      if (
        item.revisedAcceptedUnitPrice !== revisedUnit ||
        item.revisedAcceptedSubtotal !== revisedSub ||
        item.sourcingStatus !== src.sourcingStatus ||
        item.currentStoreId !== src.currentStoreId ||
        item.currentStoreCode !== src.currentStoreCode ||
        item.currentStoreName !== src.currentStoreName ||
        item.currentOfferingId !== src.currentOfferingId ||
        item.lastPricingContextStatus !== src.lastPricingContextStatus
      ) {
        item.revisedAcceptedUnitPrice = revisedUnit;
        item.revisedAcceptedSubtotal = revisedSub;
        item.sourcingStatus = src.sourcingStatus;
        item.currentStoreId = src.currentStoreId;
        item.currentStoreCode = src.currentStoreCode;
        item.currentStoreName = src.currentStoreName;
        item.currentOfferingId = src.currentOfferingId;
        item.lastPricingContextStatus = src.lastPricingContextStatus;
        changed = true;
      }
    }

    if (syncPurchasePaymentReconciliationSnapshot(db, purchase)) {
      changed = true;
    }
  }

  for (const booking of db.bookings) {
    if (booking.originalStoreId === undefined) {
      booking.originalStoreId = booking.storeId ?? null;
      changed = true;
    }
    if (booking.acceptedPricePaise === undefined || booking.acceptedPricePaise === null) {
      const matchingOffering = booking.storeId
        ? db.storeServiceOfferings.find(
            (o) => o.storeId === booking.storeId && o.serviceId === booking.serviceId
          )
        : undefined;
      const svc = db.services.find((s) => s.id === booking.serviceId);
      const fallbackPaise = matchingOffering
        ? matchingOffering.storePricePaise
        : svc
          ? parseRupeesToPaise(svc.price, { allowZero: true })
          : 0;
      booking.acceptedPricePaise = fallbackPaise;
      booking.originalAcceptedPricePaise = booking.originalAcceptedPricePaise ?? fallbackPaise;
      booking.currentPricePaise = booking.currentPricePaise ?? fallbackPaise;
      booking.currentOfferingId = booking.currentOfferingId ?? matchingOffering?.id ?? null;
      changed = true;
    }
    if (booking.originalAcceptedPricePaise === undefined || booking.originalAcceptedPricePaise === null) {
      booking.originalAcceptedPricePaise = booking.acceptedPricePaise;
      changed = true;
    }
    if (booking.currentPricePaise === undefined || booking.currentPricePaise === null) {
      booking.currentPricePaise = booking.acceptedPricePaise;
      changed = true;
    }
    if (!booking.sourcingStatus) {
      booking.sourcingStatus = booking.storeId ? 'ASSIGNED' : 'UNASSIGNED';
      changed = true;
    }
    if (booking.pendingApprovalId === undefined) {
      booking.pendingApprovalId = null;
      changed = true;
    }

    if (emitHistory && !existingInitialBookingIds.has(booking.id)) {
      const st = getStoreMeta(db, booking.storeId);
      const pricePaise = booking.acceptedPricePaise ?? 0;
      appendOrderSourcingHistory(db, {
        entityType: 'BOOKING',
        purchaseId: null,
        purchaseItemRef: null,
        bookingId: booking.id,
        orderReference: booking.reference,
        eventType: 'INITIAL_SNAPSHOT',
        previousStoreId: booking.originalStoreId ?? booking.storeId ?? null,
        previousStoreCode: getStoreMeta(db, booking.originalStoreId ?? booking.storeId)?.code ?? null,
        newStoreId: booking.storeId ?? null,
        newStoreCode: st?.code ?? null,
        previousOfferingId: booking.currentOfferingId ?? null,
        newOfferingId: booking.currentOfferingId ?? null,
        acceptedUnitPricePaise: pricePaise,
        acceptedLineTotalPaise: pricePaise,
        currentUnitPricePaise: pricePaise,
        currentLineTotalPaise: pricePaise,
        quantity: 1,
        orderTotalBeforePaise: pricePaise,
        orderTotalAfterPaise: pricePaise,
        isConnectedStore: false,
        pricingContextStatus: 'NOT_APPLICABLE_SERVICE',
        approvalId: null,
        reason: 'Initial booking sourcing snapshot',
        actorAdminId: SYSTEM_MIGRATION_ACTOR_ID,
        actorName: SYSTEM_MIGRATION_ACTOR_NAME,
        createdAt: booking.createdAt || now,
      });
      existingInitialBookingIds.add(booking.id);
      changed = true;
    }
  }

  return changed;
}

export function ensureLocalStageESourcingBackfilled(state: ZetaDatabaseState): boolean {
  const changed = ensureOrderSourcingInitialized(state, { emitHistory: true });
  if (!state.meta.stageESourcingBackfilled) {
    state.meta.stageESourcingBackfilled = true;
  }
  return changed;
}

function getPriorNonPendingStatus(
  src: Pick<PurchaseItemSourceRecord, 'unavailabilityReason' | 'originalStoreId' | 'currentStoreId' | 'lastSwitchedAt'>
): OrderSourcingStatus {
  if (src.unavailabilityReason) return 'SOURCE_UNAVAILABLE';
  if (src.lastSwitchedAt) return 'REASSIGNED';
  return src.currentStoreId ? 'ASSIGNED' : 'UNASSIGNED';
}

function getPriorBookingStatus(booking: BookingRecord): OrderSourcingStatus {
  if (booking.originalStoreId && booking.storeId && booking.originalStoreId !== booking.storeId) {
    return 'REASSIGNED';
  }
  return booking.storeId ? 'ASSIGNED' : 'UNASSIGNED';
}

function getPurchaseItemOrThrow(
  db: ZetaDatabaseState,
  purchaseId: string,
  itemRef: string
): {
  purchase: PurchaseRecord;
  item: PurchaseItem;
  source: PurchaseItemSourceRecord;
} {
  ensureOrderSourcingInitialized(db, { emitHistory: false });
  const purchase = db.purchases.find((p) => p.id === purchaseId);
  if (!purchase) {
    throw new OrderSourcingDomainError('Purchase not found.', 404);
  }
  const item = purchase.items.find((i) => i.itemRef === itemRef);
  if (!item) {
    throw new OrderSourcingDomainError('Purchase line item not found.', 404);
  }
  const source = db.purchaseItemSources.find(
    (s) => s.purchaseId === purchase.id && s.purchaseItemRef === itemRef
  );
  if (!source) {
    throw new OrderSourcingDomainError('Purchase item sourcing record not found.', 404);
  }
  return { purchase, item, source };
}

function buildProductCandidateInputs(
  db: ZetaDatabaseState,
  productId: string
): ProductOfferingCandidateInput[] {
  const product = db.products.find((p) => p.id === productId);
  const category = product
    ? db.productCategories.find((c) => c.id === product.categoryId)
    : undefined;
  const storeById = new Map(db.stores.map((s) => [s.id, s]));

  return db.storeProductOfferings
    .filter((o) => o.productId === productId)
    .map((off) => {
      const store = storeById.get(off.storeId);
      return {
        offeringId: off.id,
        storeId: off.storeId,
        storeCode: store?.code ?? off.storeId,
        productId: off.productId,
        storeStatus: store?.status ?? 'INACTIVE',
        availabilityStatus: off.availabilityStatus,
        isMasterProductActive: Boolean(product?.isActive),
        isProductCategoryActive: Boolean(category?.isActive),
        storeBaseUnitRupees: paiseToRupees(off.storeSellingPricePaise),
        mrpApplicable: Boolean(product?.mrpApplicable),
        mrpRupees:
          product?.mrpApplicable && product.mrpValue !== null && product.mrpValue !== undefined
            ? product.mrpValue
            : null,
      };
    });
}

function resolvePriceDirection(deltaPaise: number): SourcingPriceDirection {
  if (deltaPaise < 0) return 'LOWER';
  if (deltaPaise > 0) return 'HIGHER';
  return 'EQUAL';
}

export function comparePurchaseItemSourcing(
  db: ZetaDatabaseState,
  purchaseId: string,
  itemRef: string,
  options: { isConnectedStore?: boolean } = {}
): SourcingComparisonResult {
  const { purchase, source } = getPurchaseItemOrThrow(db, purchaseId, itemRef);

  const hasExplicitContext = typeof options.isConnectedStore === 'boolean';
  const isConnectedStore = options.isConnectedStore ?? false;
  const pricingContextStatus: SourcingPricingContextStatus = hasExplicitContext
    ? 'EXPLICIT_INPUT'
    : 'UNKNOWN_DEFERRED';

  const product = db.products.find((p) => p.id === source.productId);
  const mrpApplicable = Boolean(product?.mrpApplicable);
  const mrpPaise =
    mrpApplicable && product?.mrpValue !== null && product?.mrpValue !== undefined
      ? parseRupeesToPaise(product.mrpValue, { allowZero: true })
      : null;

  const storeById = new Map(db.stores.map((s) => [s.id, s]));
  const offeringById = new Map(db.storeProductOfferings.map((o) => [o.id, o]));
  const candidateInputs = buildProductCandidateInputs(db, source.productId);
  const selection = selectCheapestEligibleProductOffering(candidateInputs, {
    isConnectedStore,
  });

  const recon = purchase.paymentReconciliation;
  const orderOriginalTotalPaise = parseRupeesToPaise(
    purchase.originalTotalAmount ?? purchase.totalAmount,
    { allowZero: true }
  );
  const orderRevisedAcceptedTotalPaise = getPurchaseAcceptedTotalPaise(db, purchase);
  const settledOverpaymentPaise = recon?.settledOverpaymentPaise ?? 0;
  const collectedAmountPaise = recon?.collectedAmountPaise ?? resolveCollectedPaise(purchase);
  const effectiveNetCollectedPaise = recon?.effectiveNetCollectedPaise ?? Math.max(0, collectedAmountPaise - settledOverpaymentPaise);

  const mapCandidate = (
    cand: (typeof selection.eligibleCandidates)[number],
    eligible: boolean
  ): SourcingComparisonCandidate => {
    const store = storeById.get(cand.storeId);
    const off = offeringById.get(cand.offeringId);
    const unitPaise = cand.customerFacingUnitPaise;
    const lineTotalPaise = unitPaise !== null ? unitPaise * source.quantity : null;
    const deltaUnitPaise = unitPaise !== null ? unitPaise - source.acceptedUnitPricePaise : null;
    const deltaLinePaise =
      lineTotalPaise !== null ? lineTotalPaise - source.acceptedLineTotalPaise : null;

    const projectedOrderTotalPaise =
      deltaLinePaise !== null ? orderRevisedAcceptedTotalPaise + deltaLinePaise : null;
    const projectedAdditionalAmountDuePaise =
      projectedOrderTotalPaise !== null &&
      settledOverpaymentPaise > 0 &&
      projectedOrderTotalPaise > effectiveNetCollectedPaise
        ? projectedOrderTotalPaise - effectiveNetCollectedPaise
        : 0;
    const blockedByPostReconciliationShortfall =
      settledOverpaymentPaise > 0 && projectedAdditionalAmountDuePaise > 0;

    return {
      offeringId: cand.offeringId,
      storeId: cand.storeId,
      storeCode: cand.storeCode ?? store?.code ?? cand.storeId,
      storeName: store?.name ?? 'Unknown Store',
      storeStatus: store?.status ?? 'INACTIVE',
      availabilityStatus: off?.availabilityStatus ?? 'UNAVAILABLE',
      eligible,
      ineligibleReasons: cand.ineligibleReasons,
      isCurrentSource: source.currentOfferingId === cand.offeringId,
      isRecommendedTieBreakWinner:
        eligible && selection.winner?.offeringId === cand.offeringId,
      storeBaseUnitPaise: cand.pricing?.storeBaseUnitPaise ?? (off?.storeSellingPricePaise ?? 0),
      customerFacingUnitPaise: unitPaise,
      lineTotalPaise,
      deltaUnitPaise,
      deltaLinePaise,
      priceDirection: deltaUnitPaise !== null ? resolvePriceDirection(deltaUnitPaise) : null,
      markupBps: cand.pricing?.markupBps ?? 0,
      mrpApplicable,
      mrpPaise,
      wasCappedAtMrp: cand.pricing?.wasCappedAtMrp ?? false,
      projectedOrderTotalPaise,
      projectedAdditionalAmountDuePaise,
      blockedByPostReconciliationShortfall,
    };
  };

  const eligibleAlternatives = selection.eligibleCandidates
    .map((c) => mapCandidate(c, true))
    .sort((a, b) => {
      if (a.isRecommendedTieBreakWinner !== b.isRecommendedTieBreakWinner) {
        return a.isRecommendedTieBreakWinner ? -1 : 1;
      }
      return (a.customerFacingUnitPaise ?? 0) - (b.customerFacingUnitPaise ?? 0);
    });

  const ineligibleAlternatives = selection.rejectedCandidates.map((c) => mapCandidate(c, false));

  const pendingApproval = source.pendingApprovalId
    ? db.orderPriceApprovals.find(
        (a) => a.id === source.pendingApprovalId && a.status === 'PENDING_APPROVAL'
      ) ?? null
    : null;

  return {
    entityType: 'PURCHASE_ITEM',
    orderId: purchase.id,
    orderReference: purchase.reference,
    itemRef: source.purchaseItemRef,
    itemName: source.productName,
    quantity: source.quantity,
    sourcingStatus: source.sourcingStatus,
    isPurchaseRefunded: isPurchaseFullyRefunded(purchase),
    isBookingTerminal: false,
    pendingApproval,
    currentStoreId: source.currentStoreId,
    currentStoreCode: source.currentStoreCode,
    currentStoreName: source.currentStoreName,
    currentOfferingId: source.currentOfferingId,
    acceptedUnitPricePaise: source.acceptedUnitPricePaise,
    acceptedLineTotalPaise: source.acceptedLineTotalPaise,
    isConnectedStore,
    pricingContextStatus,
    membershipDeferredNotice: MEMBERSHIP_DEFERRED_NOTICE,
    orderOriginalTotalPaise,
    orderRevisedAcceptedTotalPaise,
    collectedAmountPaise,
    settledOverpaymentPaise,
    effectiveNetCollectedPaise,
    eligibleAlternatives,
    ineligibleAlternatives,
  };
}

export function compareBookingSourcing(
  db: ZetaDatabaseState,
  bookingId: string
): SourcingComparisonResult {
  ensureOrderSourcingInitialized(db, { emitHistory: false });
  const booking = db.bookings.find((b) => b.id === bookingId);
  if (!booking) {
    throw new OrderSourcingDomainError('Booking not found.', 404);
  }

  const service = db.services.find((s) => s.id === booking.serviceId);
  const category = service
    ? db.serviceCategories.find((c) => c.id === service.categoryId)
    : undefined;
  const storeById = new Map(db.stores.map((s) => [s.id, s]));

  const acceptedPricePaise = booking.acceptedPricePaise ?? 0;
  const eligibleRaw: Array<{
    offering: StoreServiceOfferingRecord;
    store: StoreRecord | undefined;
    pricePaise: number;
  }> = [];
  const ineligibleAlternatives: SourcingComparisonCandidate[] = [];

  for (const off of db.storeServiceOfferings.filter((o) => o.serviceId === booking.serviceId)) {
    const store = storeById.get(off.storeId);
    const reasons: string[] = [];
    if (!store || store.status !== 'ACTIVE') {
      reasons.push(`Store status is ${store?.status ?? 'MISSING'} (must be ACTIVE).`);
    }
    if (off.availabilityStatus !== 'AVAILABLE') {
      reasons.push(`Offering availability is ${off.availabilityStatus} (must be AVAILABLE).`);
    }
    if (!service?.isActive) {
      reasons.push('Master service is inactive.');
    }
    if (!category?.isActive) {
      reasons.push('Service category is inactive.');
    }

    let resolvedPricePaise: number | null = null;
    try {
      const resolved = resolveServiceOfferingPrice({
        storePriceRupees: paiseToRupees(off.storePricePaise),
      });
      resolvedPricePaise = resolved.customerFacingUnitPaise;
    } catch (err) {
      reasons.push(err instanceof Error ? err.message : 'Invalid service offering price.');
    }

    if (reasons.length === 0 && resolvedPricePaise !== null) {
      eligibleRaw.push({ offering: off, store, pricePaise: resolvedPricePaise });
    } else {
      ineligibleAlternatives.push({
        offeringId: off.id,
        storeId: off.storeId,
        storeCode: store?.code ?? off.storeId,
        storeName: store?.name ?? 'Unknown Store',
        storeStatus: store?.status ?? 'INACTIVE',
        availabilityStatus: off.availabilityStatus,
        eligible: false,
        ineligibleReasons: reasons,
        isCurrentSource:
          booking.currentOfferingId === off.id ||
          (!booking.currentOfferingId && booking.storeId === off.storeId),
        isRecommendedTieBreakWinner: false,
        storeBaseUnitPaise: off.storePricePaise,
        customerFacingUnitPaise: resolvedPricePaise,
        lineTotalPaise: resolvedPricePaise,
        deltaUnitPaise:
          resolvedPricePaise !== null ? resolvedPricePaise - acceptedPricePaise : null,
        deltaLinePaise:
          resolvedPricePaise !== null ? resolvedPricePaise - acceptedPricePaise : null,
        priceDirection:
          resolvedPricePaise !== null
            ? resolvePriceDirection(resolvedPricePaise - acceptedPricePaise)
            : null,
        markupBps: 0,
        mrpApplicable: false,
        mrpPaise: null,
        wasCappedAtMrp: false,
        projectedOrderTotalPaise: resolvedPricePaise,
        projectedAdditionalAmountDuePaise: 0,
        blockedByPostReconciliationShortfall: false,
      });
    }
  }

  eligibleRaw.sort((a, b) => {
    if (a.pricePaise !== b.pricePaise) return a.pricePaise - b.pricePaise;
    const codeA = a.store?.code ?? a.offering.storeId;
    const codeB = b.store?.code ?? b.offering.storeId;
    if (codeA !== codeB) return codeA < codeB ? -1 : 1;
    if (a.offering.storeId !== b.offering.storeId) {
      return a.offering.storeId < b.offering.storeId ? -1 : 1;
    }
    return a.offering.id < b.offering.id ? -1 : 1;
  });

  const winnerOfferingId = eligibleRaw[0]?.offering.id ?? null;
  const eligibleAlternatives: SourcingComparisonCandidate[] = eligibleRaw.map((item) => {
    const delta = item.pricePaise - acceptedPricePaise;
    return {
      offeringId: item.offering.id,
      storeId: item.offering.storeId,
      storeCode: item.store?.code ?? item.offering.storeId,
      storeName: item.store?.name ?? 'Unknown Store',
      storeStatus: item.store?.status ?? 'INACTIVE',
      availabilityStatus: item.offering.availabilityStatus,
      eligible: true,
      ineligibleReasons: [],
      isCurrentSource:
        booking.currentOfferingId === item.offering.id ||
        (!booking.currentOfferingId && booking.storeId === item.offering.storeId),
      isRecommendedTieBreakWinner: item.offering.id === winnerOfferingId,
      storeBaseUnitPaise: item.pricePaise,
      customerFacingUnitPaise: item.pricePaise,
      lineTotalPaise: item.pricePaise,
      deltaUnitPaise: delta,
      deltaLinePaise: delta,
      priceDirection: resolvePriceDirection(delta),
      markupBps: 0,
      mrpApplicable: false,
      mrpPaise: null,
      wasCappedAtMrp: false,
      projectedOrderTotalPaise: item.pricePaise,
      projectedAdditionalAmountDuePaise: 0,
      blockedByPostReconciliationShortfall: false,
    };
  });

  const curStore = getStoreMeta(db, booking.storeId);
  const pendingApproval = booking.pendingApprovalId
    ? db.orderPriceApprovals.find(
        (a) => a.id === booking.pendingApprovalId && a.status === 'PENDING_APPROVAL'
      ) ?? null
    : null;

  return {
    entityType: 'BOOKING',
    orderId: booking.id,
    orderReference: booking.reference,
    itemRef: null,
    itemName: service?.name ?? 'Unknown Service',
    quantity: 1,
    sourcingStatus: booking.sourcingStatus ?? (booking.storeId ? 'ASSIGNED' : 'UNASSIGNED'),
    isPurchaseRefunded: false,
    isBookingTerminal: isBookingTerminal(booking),
    pendingApproval,
    currentStoreId: booking.storeId ?? null,
    currentStoreCode: curStore?.code ?? null,
    currentStoreName: curStore?.name ?? null,
    currentOfferingId: booking.currentOfferingId ?? null,
    acceptedUnitPricePaise: acceptedPricePaise,
    acceptedLineTotalPaise: acceptedPricePaise,
    isConnectedStore: false,
    pricingContextStatus: 'NOT_APPLICABLE_SERVICE',
    membershipDeferredNotice:
      'Service offerings use direct Store service pricing with 0% markup and no MRP cap.',
    orderOriginalTotalPaise: booking.originalAcceptedPricePaise ?? acceptedPricePaise,
    orderRevisedAcceptedTotalPaise: acceptedPricePaise,
    collectedAmountPaise: 0,
    settledOverpaymentPaise: 0,
    effectiveNetCollectedPaise: 0,
    eligibleAlternatives,
    ineligibleAlternatives,
  };
}

function validateEligibleProductOffering(
  db: ZetaDatabaseState,
  productId: string,
  offeringId: string,
  isConnectedStore: boolean
): {
  offering: StoreProductOfferingRecord;
  store: StoreRecord;
  customerFacingUnitPaise: number;
} {
  const offering = db.storeProductOfferings.find(
    (o) => o.id === offeringId && o.productId === productId
  );
  if (!offering) {
    throw new OrderSourcingDomainError(
      'Target Store product offering was not found for this product.',
      404
    );
  }
  const store = db.stores.find((s) => s.id === offering.storeId);
  if (!store || store.status !== 'ACTIVE') {
    throw new OrderSourcingDomainError(
      `Target store must be ACTIVE to accept sourced orders (current status: ${store?.status ?? 'MISSING'}).`,
      422
    );
  }
  if (offering.availabilityStatus !== 'AVAILABLE') {
    throw new OrderSourcingDomainError(
      `Target offering availability must be AVAILABLE (current: ${offering.availabilityStatus}).`,
      422
    );
  }
  const product = db.products.find((p) => p.id === productId);
  const category = product
    ? db.productCategories.find((c) => c.id === product.categoryId)
    : undefined;
  if (!product?.isActive || !category?.isActive) {
    throw new OrderSourcingDomainError(
      'Master product and its category must both be active.',
      422
    );
  }

  const pricing = resolveProductOfferingPrice({
    storeBaseUnitRupees: paiseToRupees(offering.storeSellingPricePaise),
    mrpApplicable: Boolean(product.mrpApplicable),
    mrpRupees:
      product.mrpApplicable && product.mrpValue !== null && product.mrpValue !== undefined
        ? product.mrpValue
        : null,
    isConnectedStore,
  });

  if (!pricing.eligible || pricing.customerFacingUnitPaise === null) {
    throw new OrderSourcingDomainError(
      pricing.ineligibleReason || 'Target product offering violates MRP compliance rules.',
      422
    );
  }

  return {
    offering,
    store,
    customerFacingUnitPaise: pricing.customerFacingUnitPaise,
  };
}

function validateEligibleServiceOffering(
  db: ZetaDatabaseState,
  serviceId: string,
  offeringId: string
): {
  offering: StoreServiceOfferingRecord;
  store: StoreRecord;
  customerFacingUnitPaise: number;
} {
  const offering = db.storeServiceOfferings.find(
    (o) => o.id === offeringId && o.serviceId === serviceId
  );
  if (!offering) {
    throw new OrderSourcingDomainError(
      'Target Store service offering was not found for this service.',
      404
    );
  }
  const store = db.stores.find((s) => s.id === offering.storeId);
  if (!store || store.status !== 'ACTIVE') {
    throw new OrderSourcingDomainError(
      `Target store must be ACTIVE (current status: ${store?.status ?? 'MISSING'}).`,
      422
    );
  }
  if (offering.availabilityStatus !== 'AVAILABLE') {
    throw new OrderSourcingDomainError(
      `Target service offering must be AVAILABLE (current: ${offering.availabilityStatus}).`,
      422
    );
  }
  const service = db.services.find((s) => s.id === serviceId);
  const category = service
    ? db.serviceCategories.find((c) => c.id === service.categoryId)
    : undefined;
  if (!service?.isActive || !category?.isActive) {
    throw new OrderSourcingDomainError(
      'Master service and its category must both be active.',
      422
    );
  }

  const resolved = resolveServiceOfferingPrice({
    storePriceRupees: paiseToRupees(offering.storePricePaise),
  });

  return {
    offering,
    store,
    customerFacingUnitPaise: resolved.customerFacingUnitPaise,
  };
}

export async function switchPurchaseItemSource(params: {
  purchaseId: string;
  itemRef: string;
  targetOfferingId: string;
  reason: string;
  isConnectedStore: boolean;
  requestPriceApproval: boolean;
  actor: AdminUserRecord;
}): Promise<{
  outcome: 'SWITCHED' | 'PENDING_PRICE_APPROVAL';
  overpaymentFlagged: boolean;
  purchase: PurchaseRecord;
  source: PurchaseItemSourceRecord;
  approval: OrderPriceApprovalRecord | null;
}> {
  return runWithOrderSourcingCriticalSection(async (db) => {
    const { purchase, item, source } = getPurchaseItemOrThrow(
      db,
      params.purchaseId,
      params.itemRef
    );

    if (isPurchaseFullyRefunded(purchase)) {
      throw new OrderSourcingDomainError(
        'This purchase has been fully refunded and cannot be resourced.',
        409
      );
    }
    if (purchase.fulfilmentStatus === 'CANCELLED') {
      throw new OrderSourcingDomainError(
        'Cancelled purchases cannot be resourced.',
        409
      );
    }
    if (
      source.pendingApprovalId &&
      db.orderPriceApprovals.some(
        (a) => a.id === source.pendingApprovalId && a.status === 'PENDING_APPROVAL'
      )
    ) {
      throw new OrderSourcingDomainError(
        'A pending higher-price approval already exists for this purchase item. Decide or cancel it before starting another switch.',
        409
      );
    }

    const { offering, store, customerFacingUnitPaise } = validateEligibleProductOffering(
      db,
      source.productId,
      params.targetOfferingId,
      params.isConnectedStore
    );

    if (source.currentOfferingId === offering.id && source.sourcingStatus !== 'SOURCE_UNAVAILABLE') {
      throw new OrderSourcingDomainError(
        'Target offering is already the active sourcing assignment for this line item.',
        409
      );
    }

    const now = new Date().toISOString();
    const orderTotalBeforePaise = getPurchaseAcceptedTotalPaise(db, purchase);
    const proposedLineTotalPaise = customerFacingUnitPaise * source.quantity;
    const deltaPaise = proposedLineTotalPaise - source.acceptedLineTotalPaise;
    const orderTotalAfterPaise = orderTotalBeforePaise + deltaPaise;

    // Higher price path -> requires customer price approval
    if (customerFacingUnitPaise > source.acceptedUnitPricePaise) {
      if (!params.requestPriceApproval) {
        throw new OrderSourcingDomainError(
          `Target store price (${paiseToRupees(customerFacingUnitPaise)}) is higher than accepted unit price (${paiseToRupees(source.acceptedUnitPricePaise)}). Submit a customer price-approval request first.`,
          409
        );
      }

      const approval: OrderPriceApprovalRecord = {
        id: generateId('opa'),
        entityType: 'PURCHASE_ITEM',
        purchaseId: purchase.id,
        purchaseItemRef: source.purchaseItemRef,
        bookingId: null,
        orderReference: purchase.reference,
        productId: source.productId,
        serviceId: null,
        itemName: source.productName,
        quantity: source.quantity,
        status: 'PENDING_APPROVAL',
        previousStoreId: source.currentStoreId,
        previousStoreCode: source.currentStoreCode,
        previousStoreName: source.currentStoreName,
        previousOfferingId: source.currentOfferingId,
        targetStoreId: store.id,
        targetStoreCode: store.code,
        targetStoreName: store.name,
        targetOfferingId: offering.id,
        acceptedUnitPricePaise: source.acceptedUnitPricePaise,
        proposedUnitPricePaise: customerFacingUnitPaise,
        acceptedTotalPaise: source.acceptedLineTotalPaise,
        proposedTotalPaise: proposedLineTotalPaise,
        deltaPaise,
        orderTotalBeforePaise,
        orderTotalAfterPaise,
        isConnectedStore: params.isConnectedStore,
        pricingContextStatus: 'EXPLICIT_INPUT',
        reason: params.reason,
        customerApprovalMethod: null,
        customerApprovalReference: null,
        decisionNotes: null,
        requestedByAdminId: params.actor.id,
        requestedByAdminName: params.actor.name,
        requestedAt: now,
        decidedByAdminId: null,
        decidedByAdminName: null,
        decidedAt: null,
        createdAt: now,
        updatedAt: now,
      };

      const prevSnapshot = {
        sourcingStatus: source.sourcingStatus,
        currentOfferingId: source.currentOfferingId,
        acceptedUnitPricePaise: source.acceptedUnitPricePaise,
      };

      db.orderPriceApprovals.unshift(approval);
      source.sourcingStatus = 'PENDING_PRICE_APPROVAL';
      source.pendingApprovalId = approval.id;
      source.currentUnitPricePaise = customerFacingUnitPaise;
      source.currentLineTotalPaise = proposedLineTotalPaise;
      source.lastPricingContextStatus = 'EXPLICIT_INPUT';
      source.isConnectedStoreContext = params.isConnectedStore;
      source.updatedAt = now;
      item.sourcingStatus = 'PENDING_PRICE_APPROVAL';
      item.lastPricingContextStatus = 'EXPLICIT_INPUT';
      purchase.updatedAt = now;

      appendOrderSourcingHistory(db, {
        entityType: 'PURCHASE_ITEM',
        purchaseId: purchase.id,
        purchaseItemRef: source.purchaseItemRef,
        bookingId: null,
        orderReference: purchase.reference,
        eventType: 'PRICE_APPROVAL_REQUESTED',
        previousStoreId: source.currentStoreId,
        previousStoreCode: source.currentStoreCode,
        newStoreId: store.id,
        newStoreCode: store.code,
        previousOfferingId: source.currentOfferingId,
        newOfferingId: offering.id,
        acceptedUnitPricePaise: source.acceptedUnitPricePaise,
        acceptedLineTotalPaise: source.acceptedLineTotalPaise,
        currentUnitPricePaise: customerFacingUnitPaise,
        currentLineTotalPaise: proposedLineTotalPaise,
        quantity: source.quantity,
        orderTotalBeforePaise,
        orderTotalAfterPaise,
        isConnectedStore: params.isConnectedStore,
        pricingContextStatus: 'EXPLICIT_INPUT',
        approvalId: approval.id,
        reason: params.reason,
        actorAdminId: params.actor.id,
        actorName: params.actor.name,
        createdAt: now,
      });

      await persistStore();
      await recordAuditLog({
        actorAdminId: params.actor.id,
        actorName: params.actor.name,
        actorRole: params.actor.role,
        action: 'ORDER_PRICE_APPROVAL_REQUESTED',
        module: 'Order Sourcing',
        recordId: `${purchase.reference}:${source.purchaseItemRef}`,
        previousValue: prevSnapshot,
        updatedValue: {
          approvalId: approval.id,
          targetStoreCode: store.code,
          proposedUnitPricePaise: customerFacingUnitPaise,
          deltaPaise,
        },
        remarks: params.reason,
      });

      return {
        outcome: 'PENDING_PRICE_APPROVAL',
        overpaymentFlagged: false,
        purchase,
        source,
        approval,
      };
    }

    // Lower or equal price path -> immediate switch + D4 Option A overpayment detection
    const prevStoreId = source.currentStoreId;
    const prevStoreCode = source.currentStoreCode;
    const prevOfferingId = source.currentOfferingId;
    const prevReconStatus = purchase.paymentReconciliation?.status ?? 'NOT_REQUIRED';

    source.sourcingStatus = 'REASSIGNED';
    source.currentStoreId = store.id;
    source.currentStoreCode = store.code;
    source.currentStoreName = store.name;
    source.currentOfferingId = offering.id;
    source.acceptedUnitPricePaise = customerFacingUnitPaise;
    source.acceptedLineTotalPaise = proposedLineTotalPaise;
    source.currentUnitPricePaise = customerFacingUnitPaise;
    source.currentLineTotalPaise = proposedLineTotalPaise;
    source.pendingApprovalId = null;
    source.unavailabilityReason = null;
    source.lastPricingContextStatus = 'EXPLICIT_INPUT';
    source.isConnectedStoreContext = params.isConnectedStore;
    source.lastSwitchedAt = now;
    source.lastSwitchedByAdminId = params.actor.id;
    source.lastSwitchedByAdminName = params.actor.name;
    source.updatedAt = now;

    // Update revised item display fields while NEVER altering V1 item.unitPrice / item.subtotal / purchase.totalAmount
    item.revisedAcceptedUnitPrice = paiseToRupeesNumber(customerFacingUnitPaise);
    item.revisedAcceptedSubtotal = paiseToRupeesNumber(proposedLineTotalPaise);
    item.sourcingStatus = 'REASSIGNED';
    item.currentStoreId = store.id;
    item.currentStoreCode = store.code;
    item.currentStoreName = store.name;
    item.currentOfferingId = offering.id;
    item.lastPricingContextStatus = 'EXPLICIT_INPUT';

    syncPurchasePaymentReconciliationSnapshot(db, purchase);

    const recon = purchase.paymentReconciliation!;
    const overpaymentFlagged = recon.status === 'PENDING_RECONCILIATION' && recon.remainingUnreconciledPaise > 0;
    if (overpaymentFlagged && prevReconStatus !== 'PENDING_RECONCILIATION') {
      recon.flaggedAt = now;
      recon.flaggedByAdminId = params.actor.id;
      recon.flaggedByAdminName = params.actor.name;
      recon.history.unshift({
        id: generateId('prh'),
        eventType: 'OVERPAYMENT_FLAGGED',
        amountPaise: recon.remainingUnreconciledPaise,
        method: null,
        reference: offering.id,
        notes: `Lower-price sourcing switch created ${paiseToRupees(recon.remainingUnreconciledPaise)} INR overpayment pending offline settlement.`,
        actorAdminId: params.actor.id,
        actorName: params.actor.name,
        createdAt: now,
      });
    }

    purchase.updatedAt = now;

    appendOrderSourcingHistory(db, {
      entityType: 'PURCHASE_ITEM',
      purchaseId: purchase.id,
      purchaseItemRef: source.purchaseItemRef,
      bookingId: null,
      orderReference: purchase.reference,
      eventType: 'SOURCE_SWITCHED',
      previousStoreId: prevStoreId,
      previousStoreCode: prevStoreCode,
      newStoreId: store.id,
      newStoreCode: store.code,
      previousOfferingId: prevOfferingId,
      newOfferingId: offering.id,
      acceptedUnitPricePaise: source.acceptedUnitPricePaise,
      acceptedLineTotalPaise: source.acceptedLineTotalPaise,
      currentUnitPricePaise: source.currentUnitPricePaise,
      currentLineTotalPaise: source.currentLineTotalPaise,
      quantity: source.quantity,
      orderTotalBeforePaise,
      orderTotalAfterPaise,
      isConnectedStore: params.isConnectedStore,
      pricingContextStatus: 'EXPLICIT_INPUT',
      approvalId: null,
      reason: params.reason,
      actorAdminId: params.actor.id,
      actorName: params.actor.name,
      createdAt: now,
    });

    await persistStore();
    await recordAuditLog({
      actorAdminId: params.actor.id,
      actorName: params.actor.name,
      actorRole: params.actor.role,
      action: 'PURCHASE_ITEM_SOURCE_SWITCHED',
      module: 'Order Sourcing',
      recordId: `${purchase.reference}:${source.purchaseItemRef}`,
      previousValue: {
        storeId: prevStoreId,
        storeCode: prevStoreCode,
        offeringId: prevOfferingId,
        orderTotalBeforePaise,
      },
      updatedValue: {
        storeId: store.id,
        storeCode: store.code,
        offeringId: offering.id,
        acceptedUnitPricePaise: customerFacingUnitPaise,
        orderTotalAfterPaise,
        reconciliationStatus: recon.status,
      },
      remarks: params.reason,
    });

    return {
      outcome: 'SWITCHED',
      overpaymentFlagged,
      purchase,
      source,
      approval: null,
    };
  });
}

export async function switchBookingSource(params: {
  bookingId: string;
  targetOfferingId: string;
  reason: string;
  requestPriceApproval: boolean;
  actor: AdminUserRecord;
}): Promise<{
  outcome: 'SWITCHED' | 'PENDING_PRICE_APPROVAL';
  booking: BookingRecord;
  approval: OrderPriceApprovalRecord | null;
}> {
  return runWithOrderSourcingCriticalSection(async (db) => {
    ensureOrderSourcingInitialized(db, { emitHistory: false });
    const booking = db.bookings.find((b) => b.id === params.bookingId);
    if (!booking) {
      throw new OrderSourcingDomainError('Booking not found.', 404);
    }
    if (isBookingTerminal(booking)) {
      throw new OrderSourcingDomainError(
        `Bookings in ${booking.status} status cannot be resourced.`,
        409
      );
    }
    if (
      booking.pendingApprovalId &&
      db.orderPriceApprovals.some(
        (a) => a.id === booking.pendingApprovalId && a.status === 'PENDING_APPROVAL'
      )
    ) {
      throw new OrderSourcingDomainError(
        'A pending higher-price approval already exists for this booking.',
        409
      );
    }

    const { offering, store, customerFacingUnitPaise } = validateEligibleServiceOffering(
      db,
      booking.serviceId,
      params.targetOfferingId
    );

    if (booking.currentOfferingId === offering.id && booking.sourcingStatus !== 'SOURCE_UNAVAILABLE') {
      throw new OrderSourcingDomainError(
        'Target service offering is already assigned to this booking.',
        409
      );
    }

    const now = new Date().toISOString();
    const acceptedPricePaise = booking.acceptedPricePaise ?? 0;
    const prevStoreId = booking.storeId ?? null;
    const prevStore = getStoreMeta(db, prevStoreId);
    const prevOfferingId = booking.currentOfferingId ?? null;
    const service = db.services.find((s) => s.id === booking.serviceId);

    if (customerFacingUnitPaise > acceptedPricePaise) {
      if (!params.requestPriceApproval) {
        throw new OrderSourcingDomainError(
          `Target store service price (${paiseToRupees(customerFacingUnitPaise)}) is higher than accepted booking price (${paiseToRupees(acceptedPricePaise)}). Submit a customer price-approval request first.`,
          409
        );
      }

      const approval: OrderPriceApprovalRecord = {
        id: generateId('opa'),
        entityType: 'BOOKING',
        purchaseId: null,
        purchaseItemRef: null,
        bookingId: booking.id,
        orderReference: booking.reference,
        productId: null,
        serviceId: booking.serviceId,
        itemName: service?.name ?? 'Service Booking',
        quantity: 1,
        status: 'PENDING_APPROVAL',
        previousStoreId: prevStoreId,
        previousStoreCode: prevStore?.code ?? null,
        previousStoreName: prevStore?.name ?? null,
        previousOfferingId: prevOfferingId,
        targetStoreId: store.id,
        targetStoreCode: store.code,
        targetStoreName: store.name,
        targetOfferingId: offering.id,
        acceptedUnitPricePaise: acceptedPricePaise,
        proposedUnitPricePaise: customerFacingUnitPaise,
        acceptedTotalPaise: acceptedPricePaise,
        proposedTotalPaise: customerFacingUnitPaise,
        deltaPaise: customerFacingUnitPaise - acceptedPricePaise,
        orderTotalBeforePaise: acceptedPricePaise,
        orderTotalAfterPaise: customerFacingUnitPaise,
        isConnectedStore: false,
        pricingContextStatus: 'NOT_APPLICABLE_SERVICE',
        reason: params.reason,
        customerApprovalMethod: null,
        customerApprovalReference: null,
        decisionNotes: null,
        requestedByAdminId: params.actor.id,
        requestedByAdminName: params.actor.name,
        requestedAt: now,
        decidedByAdminId: null,
        decidedByAdminName: null,
        decidedAt: null,
        createdAt: now,
        updatedAt: now,
      };

      db.orderPriceApprovals.unshift(approval);
      booking.sourcingStatus = 'PENDING_PRICE_APPROVAL';
      booking.pendingApprovalId = approval.id;
      booking.currentPricePaise = customerFacingUnitPaise;
      booking.updatedAt = now;

      appendOrderSourcingHistory(db, {
        entityType: 'BOOKING',
        purchaseId: null,
        purchaseItemRef: null,
        bookingId: booking.id,
        orderReference: booking.reference,
        eventType: 'PRICE_APPROVAL_REQUESTED',
        previousStoreId: prevStoreId,
        previousStoreCode: prevStore?.code ?? null,
        newStoreId: store.id,
        newStoreCode: store.code,
        previousOfferingId: prevOfferingId,
        newOfferingId: offering.id,
        acceptedUnitPricePaise: acceptedPricePaise,
        acceptedLineTotalPaise: acceptedPricePaise,
        currentUnitPricePaise: customerFacingUnitPaise,
        currentLineTotalPaise: customerFacingUnitPaise,
        quantity: 1,
        orderTotalBeforePaise: acceptedPricePaise,
        orderTotalAfterPaise: customerFacingUnitPaise,
        isConnectedStore: false,
        pricingContextStatus: 'NOT_APPLICABLE_SERVICE',
        approvalId: approval.id,
        reason: params.reason,
        actorAdminId: params.actor.id,
        actorName: params.actor.name,
        createdAt: now,
      });

      await persistStore();
      await recordAuditLog({
        actorAdminId: params.actor.id,
        actorName: params.actor.name,
        actorRole: params.actor.role,
        action: 'BOOKING_PRICE_APPROVAL_REQUESTED',
        module: 'Order Sourcing',
        recordId: booking.reference,
        previousValue: { storeId: prevStoreId, acceptedPricePaise },
        updatedValue: {
          approvalId: approval.id,
          targetStoreCode: store.code,
          proposedPricePaise: customerFacingUnitPaise,
        },
        remarks: params.reason,
      });

      return { outcome: 'PENDING_PRICE_APPROVAL', booking, approval };
    }

    booking.storeId = store.id;
    booking.currentOfferingId = offering.id;
    booking.acceptedPricePaise = customerFacingUnitPaise;
    booking.currentPricePaise = customerFacingUnitPaise;
    booking.sourcingStatus = 'REASSIGNED';
    booking.pendingApprovalId = null;
    booking.updatedAt = now;
    booking.statusHistory.push({
      status: booking.status,
      timestamp: now,
      actorName: params.actor.name,
      note: `Service store switched from ${prevStore?.code ?? 'Unassigned'} to ${store.code} (₹${paiseToRupees(customerFacingUnitPaise)}): ${params.reason}`,
    });

    appendOrderSourcingHistory(db, {
      entityType: 'BOOKING',
      purchaseId: null,
      purchaseItemRef: null,
      bookingId: booking.id,
      orderReference: booking.reference,
      eventType: 'SOURCE_SWITCHED',
      previousStoreId: prevStoreId,
      previousStoreCode: prevStore?.code ?? null,
      newStoreId: store.id,
      newStoreCode: store.code,
      previousOfferingId: prevOfferingId,
      newOfferingId: offering.id,
      acceptedUnitPricePaise: customerFacingUnitPaise,
      acceptedLineTotalPaise: customerFacingUnitPaise,
      currentUnitPricePaise: customerFacingUnitPaise,
      currentLineTotalPaise: customerFacingUnitPaise,
      quantity: 1,
      orderTotalBeforePaise: acceptedPricePaise,
      orderTotalAfterPaise: customerFacingUnitPaise,
      isConnectedStore: false,
      pricingContextStatus: 'NOT_APPLICABLE_SERVICE',
      approvalId: null,
      reason: params.reason,
      actorAdminId: params.actor.id,
      actorName: params.actor.name,
      createdAt: now,
    });

    await persistStore();
    await recordAuditLog({
      actorAdminId: params.actor.id,
      actorName: params.actor.name,
      actorRole: params.actor.role,
      action: 'BOOKING_SOURCE_SWITCHED',
      module: 'Order Sourcing',
      recordId: booking.reference,
      previousValue: { storeId: prevStoreId, offeringId: prevOfferingId, acceptedPricePaise },
      updatedValue: {
        storeId: store.id,
        storeCode: store.code,
        offeringId: offering.id,
        acceptedPricePaise: customerFacingUnitPaise,
      },
      remarks: params.reason,
    });

    return { outcome: 'SWITCHED', booking, approval: null };
  });
}

export async function markPurchaseItemSourceUnavailable(params: {
  purchaseId: string;
  itemRef: string;
  reason: string;
  actor: AdminUserRecord;
}): Promise<{ purchase: PurchaseRecord; source: PurchaseItemSourceRecord }> {
  return runWithOrderSourcingCriticalSection(async (db) => {
    const { purchase, item, source } = getPurchaseItemOrThrow(
      db,
      params.purchaseId,
      params.itemRef
    );
    if (isPurchaseFullyRefunded(purchase)) {
      throw new OrderSourcingDomainError(
        'This purchase has been fully refunded and cannot be resourced.',
        409
      );
    }
    if (purchase.fulfilmentStatus === 'CANCELLED') {
      throw new OrderSourcingDomainError('Cancelled purchases cannot be modified.', 409);
    }

    const now = new Date().toISOString();
    const orderTotalPaise = getPurchaseAcceptedTotalPaise(db, purchase);
    const prevStatus = source.sourcingStatus;

    source.sourcingStatus = 'SOURCE_UNAVAILABLE';
    source.unavailabilityReason = params.reason;
    source.updatedAt = now;
    item.sourcingStatus = 'SOURCE_UNAVAILABLE';
    purchase.updatedAt = now;

    appendOrderSourcingHistory(db, {
      entityType: 'PURCHASE_ITEM',
      purchaseId: purchase.id,
      purchaseItemRef: source.purchaseItemRef,
      bookingId: null,
      orderReference: purchase.reference,
      eventType: 'MARKED_UNAVAILABLE',
      previousStoreId: source.currentStoreId,
      previousStoreCode: source.currentStoreCode,
      newStoreId: source.currentStoreId,
      newStoreCode: source.currentStoreCode,
      previousOfferingId: source.currentOfferingId,
      newOfferingId: source.currentOfferingId,
      acceptedUnitPricePaise: source.acceptedUnitPricePaise,
      acceptedLineTotalPaise: source.acceptedLineTotalPaise,
      currentUnitPricePaise: source.currentUnitPricePaise,
      currentLineTotalPaise: source.currentLineTotalPaise,
      quantity: source.quantity,
      orderTotalBeforePaise: orderTotalPaise,
      orderTotalAfterPaise: orderTotalPaise,
      isConnectedStore: source.isConnectedStoreContext,
      pricingContextStatus: source.lastPricingContextStatus,
      approvalId: null,
      reason: params.reason,
      actorAdminId: params.actor.id,
      actorName: params.actor.name,
      createdAt: now,
    });

    await persistStore();
    await recordAuditLog({
      actorAdminId: params.actor.id,
      actorName: params.actor.name,
      actorRole: params.actor.role,
      action: 'PURCHASE_ITEM_SOURCE_UNAVAILABLE',
      module: 'Order Sourcing',
      recordId: `${purchase.reference}:${source.purchaseItemRef}`,
      previousValue: { sourcingStatus: prevStatus },
      updatedValue: { sourcingStatus: 'SOURCE_UNAVAILABLE', reason: params.reason },
      remarks: params.reason,
    });

    return { purchase, source };
  });
}

export async function markBookingSourceUnavailable(params: {
  bookingId: string;
  reason: string;
  actor: AdminUserRecord;
}): Promise<BookingRecord> {
  return runWithOrderSourcingCriticalSection(async (db) => {
    ensureOrderSourcingInitialized(db, { emitHistory: false });
    const booking = db.bookings.find((b) => b.id === params.bookingId);
    if (!booking) {
      throw new OrderSourcingDomainError('Booking not found.', 404);
    }
    if (isBookingTerminal(booking)) {
      throw new OrderSourcingDomainError(
        `Bookings in ${booking.status} status cannot be modified.`,
        409
      );
    }

    const now = new Date().toISOString();
    const prevStatus = booking.sourcingStatus;
    const pricePaise = booking.acceptedPricePaise ?? 0;
    const st = getStoreMeta(db, booking.storeId);

    booking.sourcingStatus = 'SOURCE_UNAVAILABLE';
    booking.updatedAt = now;
    booking.statusHistory.push({
      status: booking.status,
      timestamp: now,
      actorName: params.actor.name,
      note: `Assigned store source marked unavailable: ${params.reason}`,
    });

    appendOrderSourcingHistory(db, {
      entityType: 'BOOKING',
      purchaseId: null,
      purchaseItemRef: null,
      bookingId: booking.id,
      orderReference: booking.reference,
      eventType: 'MARKED_UNAVAILABLE',
      previousStoreId: booking.storeId,
      previousStoreCode: st?.code ?? null,
      newStoreId: booking.storeId,
      newStoreCode: st?.code ?? null,
      previousOfferingId: booking.currentOfferingId ?? null,
      newOfferingId: booking.currentOfferingId ?? null,
      acceptedUnitPricePaise: pricePaise,
      acceptedLineTotalPaise: pricePaise,
      currentUnitPricePaise: pricePaise,
      currentLineTotalPaise: pricePaise,
      quantity: 1,
      orderTotalBeforePaise: pricePaise,
      orderTotalAfterPaise: pricePaise,
      isConnectedStore: false,
      pricingContextStatus: 'NOT_APPLICABLE_SERVICE',
      approvalId: null,
      reason: params.reason,
      actorAdminId: params.actor.id,
      actorName: params.actor.name,
      createdAt: now,
    });

    await persistStore();
    await recordAuditLog({
      actorAdminId: params.actor.id,
      actorName: params.actor.name,
      actorRole: params.actor.role,
      action: 'BOOKING_SOURCE_UNAVAILABLE',
      module: 'Order Sourcing',
      recordId: booking.reference,
      previousValue: { sourcingStatus: prevStatus },
      updatedValue: { sourcingStatus: 'SOURCE_UNAVAILABLE', reason: params.reason },
      remarks: params.reason,
    });

    return booking;
  });
}

export async function decideOrderPriceApproval(params: {
  approvalId: string;
  decision: 'APPROVE' | 'REJECT' | 'CANCEL';
  customerApprovalMethod?: CustomerApprovalMethod | null;
  customerApprovalReference?: string | null;
  decisionNotes: string;
  actor: AdminUserRecord;
}): Promise<{
  approval: OrderPriceApprovalRecord;
  purchase?: PurchaseRecord;
  source?: PurchaseItemSourceRecord;
  booking?: BookingRecord;
}> {
  return runWithOrderSourcingCriticalSection(async (db) => {
    ensureOrderSourcingInitialized(db, { emitHistory: false });
    const approval = db.orderPriceApprovals.find((a) => a.id === params.approvalId);
    if (!approval) {
      throw new OrderSourcingDomainError('Price approval request not found.', 404);
    }
    if (approval.status !== 'PENDING_APPROVAL') {
      throw new OrderSourcingDomainError(
        `Price approval request is already ${approval.status} and cannot be modified.`,
        409
      );
    }

    const now = new Date().toISOString();

    if (approval.entityType === 'PURCHASE_ITEM') {
      const { purchase, item, source } = getPurchaseItemOrThrow(
        db,
        approval.purchaseId!,
        approval.purchaseItemRef!
      );

      if (params.decision === 'APPROVE') {
        if (isPurchaseFullyRefunded(purchase)) {
          throw new OrderSourcingDomainError(
            'This purchase has been fully refunded and cannot commit a higher-price approval.',
            409
          );
        }
        if (purchase.fulfilmentStatus === 'CANCELLED') {
          throw new OrderSourcingDomainError(
            'Cancelled purchases cannot commit a higher-price approval.',
            409
          );
        }

        const { offering, store, customerFacingUnitPaise } = validateEligibleProductOffering(
          db,
          source.productId,
          approval.targetOfferingId,
          approval.isConnectedStore
        );

        const newLineTotalPaise = customerFacingUnitPaise * source.quantity;
        const orderTotalBeforePaise = getPurchaseAcceptedTotalPaise(db, purchase);
        const orderTotalAfterPaise =
          orderTotalBeforePaise + (newLineTotalPaise - source.acceptedLineTotalPaise);

        // Post-reconciliation additional-amount-due protection
        syncPurchasePaymentReconciliationSnapshot(db, purchase);
        const recon = purchase.paymentReconciliation!;
        if (
          recon.settledOverpaymentPaise > 0 &&
          orderTotalAfterPaise > recon.effectiveNetCollectedPaise
        ) {
          const additionalDue = orderTotalAfterPaise - recon.effectiveNetCollectedPaise;
          throw new OrderSourcingDomainError(
            `Cannot commit higher-price switch: Rs ${paiseToRupees(additionalDue)} additional offline payment must be collected first (net collected after prior refund reconciliation: Rs ${paiseToRupees(recon.effectiveNetCollectedPaise)} vs projected order total: Rs ${paiseToRupees(orderTotalAfterPaise)}).`,
            409
          );
        }

        const prevStoreId = source.currentStoreId;
        const prevStoreCode = source.currentStoreCode;
        const prevOfferingId = source.currentOfferingId;

        source.sourcingStatus = 'REASSIGNED';
        source.currentStoreId = store.id;
        source.currentStoreCode = store.code;
        source.currentStoreName = store.name;
        source.currentOfferingId = offering.id;
        source.acceptedUnitPricePaise = customerFacingUnitPaise;
        source.acceptedLineTotalPaise = newLineTotalPaise;
        source.currentUnitPricePaise = customerFacingUnitPaise;
        source.currentLineTotalPaise = newLineTotalPaise;
        source.pendingApprovalId = null;
        source.unavailabilityReason = null;
        source.lastPricingContextStatus = approval.pricingContextStatus;
        source.isConnectedStoreContext = approval.isConnectedStore;
        source.lastSwitchedAt = now;
        source.lastSwitchedByAdminId = params.actor.id;
        source.lastSwitchedByAdminName = params.actor.name;
        source.updatedAt = now;

        item.revisedAcceptedUnitPrice = paiseToRupeesNumber(customerFacingUnitPaise);
        item.revisedAcceptedSubtotal = paiseToRupeesNumber(newLineTotalPaise);
        item.sourcingStatus = 'REASSIGNED';
        item.currentStoreId = store.id;
        item.currentStoreCode = store.code;
        item.currentStoreName = store.name;
        item.currentOfferingId = offering.id;
        item.lastPricingContextStatus = approval.pricingContextStatus;

        syncPurchasePaymentReconciliationSnapshot(db, purchase);
        purchase.updatedAt = now;

        approval.status = 'APPROVED';
        approval.proposedUnitPricePaise = customerFacingUnitPaise;
        approval.proposedTotalPaise = newLineTotalPaise;
        approval.deltaPaise = newLineTotalPaise - approval.acceptedTotalPaise;
        approval.orderTotalAfterPaise = orderTotalAfterPaise;
        approval.customerApprovalMethod = params.customerApprovalMethod ?? null;
        approval.customerApprovalReference = params.customerApprovalReference ?? null;
        approval.decisionNotes = params.decisionNotes;
        approval.decidedByAdminId = params.actor.id;
        approval.decidedByAdminName = params.actor.name;
        approval.decidedAt = now;
        approval.updatedAt = now;

        appendOrderSourcingHistory(db, {
          entityType: 'PURCHASE_ITEM',
          purchaseId: purchase.id,
          purchaseItemRef: source.purchaseItemRef,
          bookingId: null,
          orderReference: purchase.reference,
          eventType: 'PRICE_APPROVAL_APPROVED',
          previousStoreId: prevStoreId,
          previousStoreCode: prevStoreCode,
          newStoreId: store.id,
          newStoreCode: store.code,
          previousOfferingId: prevOfferingId,
          newOfferingId: offering.id,
          acceptedUnitPricePaise: source.acceptedUnitPricePaise,
          acceptedLineTotalPaise: source.acceptedLineTotalPaise,
          currentUnitPricePaise: source.currentUnitPricePaise,
          currentLineTotalPaise: source.currentLineTotalPaise,
          quantity: source.quantity,
          orderTotalBeforePaise,
          orderTotalAfterPaise,
          isConnectedStore: approval.isConnectedStore,
          pricingContextStatus: approval.pricingContextStatus,
          approvalId: approval.id,
          reason: params.decisionNotes,
          actorAdminId: params.actor.id,
          actorName: params.actor.name,
          createdAt: now,
        });

        await persistStore();
        await recordAuditLog({
          actorAdminId: params.actor.id,
          actorName: params.actor.name,
          actorRole: params.actor.role,
          action: 'ORDER_PRICE_APPROVAL_APPROVED',
          module: 'Order Sourcing',
          recordId: `${purchase.reference}:${source.purchaseItemRef}`,
          previousValue: { storeId: prevStoreId, orderTotalBeforePaise },
          updatedValue: {
            approvalId: approval.id,
            storeCode: store.code,
            acceptedUnitPricePaise: customerFacingUnitPaise,
            orderTotalAfterPaise,
            customerApprovalMethod: params.customerApprovalMethod,
            customerApprovalReference: params.customerApprovalReference,
          },
          remarks: params.decisionNotes,
        });

        return { approval, purchase, source };
      }

      // REJECT or CANCEL -> restore prior non-pending status without touching accepted prices
      const restoredStatus = getPriorNonPendingStatus(source);
      const orderTotalPaise = getPurchaseAcceptedTotalPaise(db, purchase);
      const eventType: OrderSourcingHistoryEventType =
        params.decision === 'REJECT' ? 'PRICE_APPROVAL_REJECTED' : 'PRICE_APPROVAL_CANCELLED';

      source.sourcingStatus = restoredStatus;
      source.currentUnitPricePaise = source.acceptedUnitPricePaise;
      source.currentLineTotalPaise = source.acceptedLineTotalPaise;
      source.pendingApprovalId = null;
      source.updatedAt = now;
      item.sourcingStatus = restoredStatus;
      purchase.updatedAt = now;

      approval.status = params.decision === 'REJECT' ? 'REJECTED' : 'CANCELLED';
      approval.customerApprovalMethod = params.customerApprovalMethod ?? null;
      approval.customerApprovalReference = params.customerApprovalReference ?? null;
      approval.decisionNotes = params.decisionNotes;
      approval.decidedByAdminId = params.actor.id;
      approval.decidedByAdminName = params.actor.name;
      approval.decidedAt = now;
      approval.updatedAt = now;

      appendOrderSourcingHistory(db, {
        entityType: 'PURCHASE_ITEM',
        purchaseId: purchase.id,
        purchaseItemRef: source.purchaseItemRef,
        bookingId: null,
        orderReference: purchase.reference,
        eventType,
        previousStoreId: source.currentStoreId,
        previousStoreCode: source.currentStoreCode,
        newStoreId: approval.targetStoreId,
        newStoreCode: approval.targetStoreCode,
        previousOfferingId: source.currentOfferingId,
        newOfferingId: approval.targetOfferingId,
        acceptedUnitPricePaise: source.acceptedUnitPricePaise,
        acceptedLineTotalPaise: source.acceptedLineTotalPaise,
        currentUnitPricePaise: source.acceptedUnitPricePaise,
        currentLineTotalPaise: source.acceptedLineTotalPaise,
        quantity: source.quantity,
        orderTotalBeforePaise: orderTotalPaise,
        orderTotalAfterPaise: orderTotalPaise,
        isConnectedStore: approval.isConnectedStore,
        pricingContextStatus: approval.pricingContextStatus,
        approvalId: approval.id,
        reason: params.decisionNotes,
        actorAdminId: params.actor.id,
        actorName: params.actor.name,
        createdAt: now,
      });

      await persistStore();
      await recordAuditLog({
        actorAdminId: params.actor.id,
        actorName: params.actor.name,
        actorRole: params.actor.role,
        action:
          params.decision === 'REJECT'
            ? 'ORDER_PRICE_APPROVAL_REJECTED'
            : 'ORDER_PRICE_APPROVAL_CANCELLED',
        module: 'Order Sourcing',
        recordId: `${purchase.reference}:${source.purchaseItemRef}`,
        previousValue: { status: 'PENDING_APPROVAL' },
        updatedValue: { status: approval.status, restoredSourcingStatus: restoredStatus },
        remarks: params.decisionNotes,
      });

      return { approval, purchase, source };
    }

    // BOOKING path
    const booking = db.bookings.find((b) => b.id === approval.bookingId);
    if (!booking) {
      throw new OrderSourcingDomainError('Booking not found.', 404);
    }

    if (params.decision === 'APPROVE') {
      if (isBookingTerminal(booking)) {
        throw new OrderSourcingDomainError(
          `Bookings in ${booking.status} status cannot commit a price approval.`,
          409
        );
      }

      const { offering, store, customerFacingUnitPaise } = validateEligibleServiceOffering(
        db,
        booking.serviceId,
        approval.targetOfferingId
      );

      const prevStoreId = booking.storeId ?? null;
      const prevStore = getStoreMeta(db, prevStoreId);
      const prevOfferingId = booking.currentOfferingId ?? null;
      const prevAccepted = booking.acceptedPricePaise ?? 0;

      booking.storeId = store.id;
      booking.currentOfferingId = offering.id;
      booking.acceptedPricePaise = customerFacingUnitPaise;
      booking.currentPricePaise = customerFacingUnitPaise;
      booking.sourcingStatus = 'REASSIGNED';
      booking.pendingApprovalId = null;
      booking.updatedAt = now;
      booking.statusHistory.push({
        status: booking.status,
        timestamp: now,
        actorName: params.actor.name,
        note: `Customer approved price change to ₹${paiseToRupees(customerFacingUnitPaise)} via ${params.customerApprovalMethod} (${params.customerApprovalReference}): switched to ${store.code}`,
      });

      approval.status = 'APPROVED';
      approval.proposedUnitPricePaise = customerFacingUnitPaise;
      approval.proposedTotalPaise = customerFacingUnitPaise;
      approval.deltaPaise = customerFacingUnitPaise - prevAccepted;
      approval.orderTotalAfterPaise = customerFacingUnitPaise;
      approval.customerApprovalMethod = params.customerApprovalMethod ?? null;
      approval.customerApprovalReference = params.customerApprovalReference ?? null;
      approval.decisionNotes = params.decisionNotes;
      approval.decidedByAdminId = params.actor.id;
      approval.decidedByAdminName = params.actor.name;
      approval.decidedAt = now;
      approval.updatedAt = now;

      appendOrderSourcingHistory(db, {
        entityType: 'BOOKING',
        purchaseId: null,
        purchaseItemRef: null,
        bookingId: booking.id,
        orderReference: booking.reference,
        eventType: 'PRICE_APPROVAL_APPROVED',
        previousStoreId: prevStoreId,
        previousStoreCode: prevStore?.code ?? null,
        newStoreId: store.id,
        newStoreCode: store.code,
        previousOfferingId: prevOfferingId,
        newOfferingId: offering.id,
        acceptedUnitPricePaise: customerFacingUnitPaise,
        acceptedLineTotalPaise: customerFacingUnitPaise,
        currentUnitPricePaise: customerFacingUnitPaise,
        currentLineTotalPaise: customerFacingUnitPaise,
        quantity: 1,
        orderTotalBeforePaise: prevAccepted,
        orderTotalAfterPaise: customerFacingUnitPaise,
        isConnectedStore: false,
        pricingContextStatus: 'NOT_APPLICABLE_SERVICE',
        approvalId: approval.id,
        reason: params.decisionNotes,
        actorAdminId: params.actor.id,
        actorName: params.actor.name,
        createdAt: now,
      });

      await persistStore();
      await recordAuditLog({
        actorAdminId: params.actor.id,
        actorName: params.actor.name,
        actorRole: params.actor.role,
        action: 'BOOKING_PRICE_APPROVAL_APPROVED',
        module: 'Order Sourcing',
        recordId: booking.reference,
        previousValue: { storeId: prevStoreId, acceptedPricePaise: prevAccepted },
        updatedValue: {
          approvalId: approval.id,
          storeCode: store.code,
          acceptedPricePaise: customerFacingUnitPaise,
        },
        remarks: params.decisionNotes,
      });

      return { approval, booking };
    }

    const restoredStatus = getPriorBookingStatus(booking);
    const accepted = booking.acceptedPricePaise ?? 0;
    const curStore = getStoreMeta(db, booking.storeId);
    const eventType: OrderSourcingHistoryEventType =
      params.decision === 'REJECT' ? 'PRICE_APPROVAL_REJECTED' : 'PRICE_APPROVAL_CANCELLED';

    booking.sourcingStatus = restoredStatus;
    booking.currentPricePaise = accepted;
    booking.pendingApprovalId = null;
    booking.updatedAt = now;

    approval.status = params.decision === 'REJECT' ? 'REJECTED' : 'CANCELLED';
    approval.customerApprovalMethod = params.customerApprovalMethod ?? null;
    approval.customerApprovalReference = params.customerApprovalReference ?? null;
    approval.decisionNotes = params.decisionNotes;
    approval.decidedByAdminId = params.actor.id;
    approval.decidedByAdminName = params.actor.name;
    approval.decidedAt = now;
    approval.updatedAt = now;

    appendOrderSourcingHistory(db, {
      entityType: 'BOOKING',
      purchaseId: null,
      purchaseItemRef: null,
      bookingId: booking.id,
      orderReference: booking.reference,
      eventType,
      previousStoreId: booking.storeId,
      previousStoreCode: curStore?.code ?? null,
      newStoreId: approval.targetStoreId,
      newStoreCode: approval.targetStoreCode,
      previousOfferingId: booking.currentOfferingId ?? null,
      newOfferingId: approval.targetOfferingId,
      acceptedUnitPricePaise: accepted,
      acceptedLineTotalPaise: accepted,
      currentUnitPricePaise: accepted,
      currentLineTotalPaise: accepted,
      quantity: 1,
      orderTotalBeforePaise: accepted,
      orderTotalAfterPaise: accepted,
      isConnectedStore: false,
      pricingContextStatus: 'NOT_APPLICABLE_SERVICE',
      approvalId: approval.id,
      reason: params.decisionNotes,
      actorAdminId: params.actor.id,
      actorName: params.actor.name,
      createdAt: now,
    });

    await persistStore();
    await recordAuditLog({
      actorAdminId: params.actor.id,
      actorName: params.actor.name,
      actorRole: params.actor.role,
      action:
        params.decision === 'REJECT'
          ? 'BOOKING_PRICE_APPROVAL_REJECTED'
          : 'BOOKING_PRICE_APPROVAL_CANCELLED',
      module: 'Order Sourcing',
      recordId: booking.reference,
      previousValue: { status: 'PENDING_APPROVAL' },
      updatedValue: { status: approval.status, restoredSourcingStatus: restoredStatus },
      remarks: params.decisionNotes,
    });

    return { approval, booking };
  });
}

export async function reconcilePurchaseOverpayment(params: {
  purchaseId: string;
  reconciliationReference: string;
  reconciliationNotes: string;
  actor: AdminUserRecord;
}): Promise<PurchaseRecord> {
  return runWithOrderSourcingCriticalSection(async (db) => {
    ensureOrderSourcingInitialized(db, { emitHistory: false });
    const purchase = db.purchases.find((p) => p.id === params.purchaseId);
    if (!purchase) {
      throw new OrderSourcingDomainError('Purchase not found.', 404);
    }
    if (isPurchaseFullyRefunded(purchase)) {
      throw new OrderSourcingDomainError(
        'Purchase is already fully refunded; manual overpayment settlement cannot be applied.',
        409
      );
    }

    syncPurchasePaymentReconciliationSnapshot(db, purchase);
    const recon = purchase.paymentReconciliation!;
    if (recon.status !== 'PENDING_RECONCILIATION' || recon.remainingUnreconciledPaise <= 0) {
      throw new OrderSourcingDomainError(
        'This purchase does not have an unreconciled overpayment delta.',
        409
      );
    }

    const now = new Date().toISOString();
    const settledNow = recon.remainingUnreconciledPaise;
    recon.settledOverpaymentPaise += settledNow;
    recon.reconciledOverpaymentPaise = recon.settledOverpaymentPaise;
    recon.remainingUnreconciledPaise = 0;
    recon.overpaymentDeltaPaise = 0;
    recon.effectiveNetCollectedPaise = Math.max(
      0,
      recon.collectedAmountPaise - recon.settledOverpaymentPaise
    );
    recon.status = 'RECONCILED';
    recon.reconciledVia = 'MANUAL_SETTLEMENT';
    recon.reconciliationReference = params.reconciliationReference;
    recon.reconciliationNotes = params.reconciliationNotes;
    recon.reconciledAt = now;
    recon.reconciledByAdminId = params.actor.id;
    recon.reconciledByAdminName = params.actor.name;
    recon.history.unshift({
      id: generateId('prh'),
      eventType: 'RECONCILED_MANUALLY',
      amountPaise: settledNow,
      method: 'MANUAL_SETTLEMENT',
      reference: params.reconciliationReference,
      notes: params.reconciliationNotes,
      actorAdminId: params.actor.id,
      actorName: params.actor.name,
      createdAt: now,
    });
    purchase.updatedAt = now;

    await persistStore();
    await recordAuditLog({
      actorAdminId: params.actor.id,
      actorName: params.actor.name,
      actorRole: params.actor.role,
      action: 'PURCHASE_OVERPAYMENT_RECONCILED',
      module: 'Order Sourcing',
      recordId: purchase.reference,
      previousValue: { remainingUnreconciledPaise: settledNow },
      updatedValue: {
        status: 'RECONCILED',
        settledOverpaymentPaise: recon.settledOverpaymentPaise,
        effectiveNetCollectedPaise: recon.effectiveNetCollectedPaise,
        reference: params.reconciliationReference,
      },
      remarks: params.reconciliationNotes,
    });

    return purchase;
  });
}

/**
 * Handles existing V1 `RECORD_REFUND` action inside the Stage E critical section so
 * pending overpayment reconciliations are automatically closed when refundStatus === 'REFUNDED'
 * without altering historical `paymentAmount`.
 */
export async function handleRecordRefundWithSourcing(params: {
  purchaseId: string;
  refundStatus: 'NOT_APPLICABLE' | 'REFUND_PENDING' | 'REFUNDED';
  refundNotes: string;
  actor: AdminUserRecord;
}): Promise<PurchaseRecord> {
  return runWithOrderSourcingCriticalSection(async (db) => {
    ensureOrderSourcingInitialized(db, { emitHistory: false });
    const purchase = db.purchases.find((p) => p.id === params.purchaseId);
    if (!purchase) {
      throw new OrderSourcingDomainError('Purchase not found.', 404);
    }

    const prevSnapshot = {
      paymentStatus: purchase.paymentStatus,
      paymentAmount: purchase.paymentAmount,
      refundStatus: purchase.refundStatus,
      reconciliationStatus: purchase.paymentReconciliation?.status ?? null,
    };

    const now = new Date().toISOString();
    purchase.refundStatus = params.refundStatus;
    purchase.refundNotes = params.refundNotes;

    if (params.refundStatus === 'REFUNDED') {
      purchase.paymentStatus = 'REFUNDED';
      syncPurchasePaymentReconciliationSnapshot(db, purchase);
      const recon = purchase.paymentReconciliation!;
      if (recon.status === 'PENDING_RECONCILIATION' || recon.remainingUnreconciledPaise > 0) {
        const delta = Math.max(recon.remainingUnreconciledPaise, recon.overpaymentDeltaPaise);
        recon.settledOverpaymentPaise += delta;
        recon.reconciledOverpaymentPaise = recon.settledOverpaymentPaise;
        recon.remainingUnreconciledPaise = 0;
        recon.effectiveNetCollectedPaise = 0;
        recon.status = 'RECONCILED';
        recon.reconciledVia = 'RECORD_REFUND';
        recon.reconciliationReference = 'RECORD_REFUND';
        recon.reconciliationNotes = params.refundNotes;
        recon.reconciledAt = now;
        recon.reconciledByAdminId = params.actor.id;
        recon.reconciledByAdminName = params.actor.name;
        recon.history.unshift({
          id: generateId('prh'),
          eventType: 'RECONCILED_VIA_REFUND',
          amountPaise: delta,
          method: 'RECORD_REFUND',
          reference: 'RECORD_REFUND',
          notes: params.refundNotes,
          actorAdminId: params.actor.id,
          actorName: params.actor.name,
          createdAt: now,
        });
      }
    } else if (params.refundStatus === 'REFUND_PENDING') {
      purchase.paymentStatus = 'REFUND_PENDING';
    }

    purchase.updatedAt = now;
    await persistStore();

    await recordAuditLog({
      actorAdminId: params.actor.id,
      actorName: params.actor.name,
      actorRole: params.actor.role,
      action: 'PURCHASE_RECORD_REFUND',
      module: 'Purchases',
      recordId: purchase.reference,
      previousValue: prevSnapshot,
      updatedValue: {
        paymentStatus: purchase.paymentStatus,
        paymentAmount: purchase.paymentAmount,
        refundStatus: purchase.refundStatus,
        reconciliationStatus: purchase.paymentReconciliation?.status ?? null,
      },
      remarks: params.refundNotes,
    });

    return purchase;
  });
}

export function buildSourcingQueue(db: ZetaDatabaseState): SourcingQueueItem[] {
  ensureOrderSourcingInitialized(db, { emitHistory: false });
  const customerById = new Map(db.customers.map((c) => [c.id, c]));
  const serviceById = new Map(db.services.map((s) => [s.id, s]));
  const storeById = new Map(db.stores.map((s) => [s.id, s]));

  const prodAltCounts = new Map<string, number>();
  for (const off of db.storeProductOfferings) {
    const st = storeById.get(off.storeId);
    if (st?.status === 'ACTIVE' && off.availabilityStatus === 'AVAILABLE') {
      prodAltCounts.set(off.productId, (prodAltCounts.get(off.productId) ?? 0) + 1);
    }
  }
  const svcAltCounts = new Map<string, number>();
  for (const off of db.storeServiceOfferings) {
    const st = storeById.get(off.storeId);
    if (st?.status === 'ACTIVE' && off.availabilityStatus === 'AVAILABLE') {
      svcAltCounts.set(off.serviceId, (svcAltCounts.get(off.serviceId) ?? 0) + 1);
    }
  }

  const queue: SourcingQueueItem[] = [];

  for (const purchase of db.purchases) {
    const customer = customerById.get(purchase.customerId);
    const origPaise = parseRupeesToPaise(purchase.originalTotalAmount ?? purchase.totalAmount, {
      allowZero: true,
    });
    const revPaise = parseRupeesToPaise(
      purchase.revisedAcceptedTotalAmount ?? purchase.totalAmount,
      { allowZero: true }
    );
    const recon = purchase.paymentReconciliation;

    for (const item of purchase.items) {
      const src = db.purchaseItemSources.find(
        (s) => s.purchaseId === purchase.id && s.purchaseItemRef === item.itemRef
      );
      if (!src) continue;
      queue.push({
        entityType: 'PURCHASE_ITEM',
        orderId: purchase.id,
        orderReference: purchase.reference,
        itemRef: src.purchaseItemRef,
        productId: src.productId,
        serviceId: null,
        itemName: src.productName,
        quantity: src.quantity,
        customerName: customer?.name ?? 'Unknown Customer',
        customerMobile: customer?.mobile ?? '',
        orderStatus: purchase.fulfilmentStatus,
        paymentStatus: purchase.paymentStatus,
        refundStatus: purchase.refundStatus,
        sourcingStatus: src.sourcingStatus,
        currentStoreId: src.currentStoreId,
        currentStoreCode: src.currentStoreCode,
        currentStoreName: src.currentStoreName,
        currentOfferingId: src.currentOfferingId,
        acceptedUnitPricePaise: src.acceptedUnitPricePaise,
        acceptedLineTotalPaise: src.acceptedLineTotalPaise,
        orderTotalPaise: origPaise,
        orderRevisedTotalPaise: revPaise,
        reconciliationStatus: recon?.status ?? 'NOT_REQUIRED',
        remainingUnreconciledPaise: recon?.remainingUnreconciledPaise ?? 0,
        additionalAmountDuePaise: recon?.additionalAmountDuePaise ?? 0,
        pendingApprovalId: src.pendingApprovalId,
        eligibleAlternativeCount: prodAltCounts.get(src.productId) ?? 0,
        updatedAt: src.updatedAt,
      });
    }
  }

  for (const booking of db.bookings) {
    const customer = customerById.get(booking.customerId);
    const service = serviceById.get(booking.serviceId);
    const st = getStoreMeta(db, booking.storeId);
    const pricePaise = booking.acceptedPricePaise ?? 0;

    queue.push({
      entityType: 'BOOKING',
      orderId: booking.id,
      orderReference: booking.reference,
      itemRef: null,
      productId: null,
      serviceId: booking.serviceId,
      itemName: service?.name ?? 'Service Booking',
      quantity: 1,
      customerName: customer?.name ?? 'Unknown Customer',
      customerMobile: customer?.mobile ?? '',
      orderStatus: booking.status,
      paymentStatus: null,
      refundStatus: null,
      sourcingStatus: booking.sourcingStatus ?? (booking.storeId ? 'ASSIGNED' : 'UNASSIGNED'),
      currentStoreId: booking.storeId ?? null,
      currentStoreCode: st?.code ?? null,
      currentStoreName: st?.name ?? null,
      currentOfferingId: booking.currentOfferingId ?? null,
      acceptedUnitPricePaise: pricePaise,
      acceptedLineTotalPaise: pricePaise,
      orderTotalPaise: booking.originalAcceptedPricePaise ?? pricePaise,
      orderRevisedTotalPaise: pricePaise,
      reconciliationStatus: null,
      remainingUnreconciledPaise: 0,
      additionalAmountDuePaise: 0,
      pendingApprovalId: booking.pendingApprovalId ?? null,
      eligibleAlternativeCount: svcAltCounts.get(booking.serviceId) ?? 0,
      updatedAt: booking.updatedAt,
    });
  }

  return queue.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}
