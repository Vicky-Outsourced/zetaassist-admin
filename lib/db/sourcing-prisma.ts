import { Prisma } from '@/lib/generated/prisma';
import type { PrismaTransactionClient } from '@/lib/db/prisma';
import { prisma } from '@/lib/db/prisma';
import {
  mapPrismaBookingToRecord,
  mapPrismaPaymentReconciliationToRecord,
  mapPrismaPriceApprovalToRecord,
  mapPrismaProductOfferingToRecord,
  mapPrismaProductToRecord,
  mapPrismaPurchaseItemSourceToRecord,
  mapPrismaPurchaseToRecord,
  mapPrismaServiceOfferingToRecord,
  mapPrismaServiceToRecord,
  mapPrismaSourceChangeToHistoryRecord,
  mapPrismaStoreToRecord,
  paiseToDecimalString,
} from '@/lib/db/mappers';
import type { ZetaDatabaseState } from '@/lib/db/seed-data';
import type {
  AdminRole,
  CustomerRecord,
  OrderPriceApprovalRecord,
  OrderSourcingHistoryRecord,
  PurchasePaymentReconciliation,
  PurchaseRecord,
  SystemSettingsRecord,
} from '@/types';

type DbClient = PrismaTransactionClient | typeof prisma;

const APPROVAL_STATUS_TO_PRISMA: Record<
  OrderPriceApprovalRecord['status'],
  'PENDING' | 'APPROVED' | 'REJECTED' | 'SUPERSEDED'
> = {
  PENDING_APPROVAL: 'PENDING',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
  CANCELLED: 'SUPERSEDED',
};

function mapEventTypeToChangeType(
  eventType: OrderSourcingHistoryRecord['eventType']
): 'SAME_OR_LOWER_AUTO' | 'HIGHER_APPROVED' {
  if (
    eventType === 'PRICE_APPROVAL_APPROVED' ||
    eventType === 'PRICE_APPROVAL_REQUESTED'
  ) {
    return 'HIGHER_APPROVED';
  }
  return 'SAME_OR_LOWER_AUTO';
}

export async function loadSourcingContext(client: DbClient = prisma): Promise<ZetaDatabaseState> {
  const [
    rawStores,
    rawProducts,
    rawProductExts,
    rawServices,
    rawServiceExts,
    rawCustomers,
    rawBookings,
    rawPurchases,
    rawProductOfferings,
    rawServiceOfferings,
    rawItemSources,
    rawApprovals,
    rawHistory,
    rawReconciliations,
    rawMetas,
    rawSettings,
  ] = await Promise.all([
    client.store.findMany({ orderBy: { createdAt: 'desc' } }),
    client.product.findMany(),
    client.adminProductCatalogExt.findMany(),
    client.service.findMany(),
    client.adminServiceCatalogExt.findMany(),
    client.customer.findMany({ include: { addresses: true } }),
    client.booking.findMany({
      include: {
        cancellationRequests: { orderBy: { createdAt: 'desc' }, take: 1 },
        storePriceApprovals: { orderBy: { createdAt: 'desc' } },
      },
      orderBy: { createdAt: 'desc' },
    }),
    client.purchase.findMany({
      include: {
        store: true,
        cancellationRequests: { orderBy: { createdAt: 'desc' }, take: 1 },
      },
      orderBy: { createdAt: 'desc' },
    }),
    client.storeProductOffering.findMany(),
    client.storeServiceOffering.findMany(),
    client.adminPurchaseItemSource.findMany(),
    client.storePriceApproval.findMany({ orderBy: { createdAt: 'desc' } }),
    client.storeSourceChange.findMany({ orderBy: { createdAt: 'desc' }, take: 1000 }),
    client.adminPurchasePaymentReconciliation.findMany(),
    client.adminEntityMeta.findMany({
      where: { entityType: { in: ['BOOKING', 'PURCHASE', 'PRODUCT', 'SERVICE'] } },
    }),
    client.adminSettings.findFirst(),
  ]);

  const productExtMap = new Map(rawProductExts.map((e) => [e.productId, e]));
  const serviceExtMap = new Map(rawServiceExts.map((e) => [e.serviceId, e]));
  const bookingMetaMap = new Map(
    rawMetas
      .filter((m) => m.entityType === 'BOOKING')
      .map((m) => [m.entityId, (m.payload ?? {}) as Record<string, unknown>])
  );
  const purchaseMetaMap = new Map(
    rawMetas
      .filter((m) => m.entityType === 'PURCHASE')
      .map((m) => [m.entityId, (m.payload ?? {}) as Record<string, unknown>])
  );
  const productMetaMap = new Map(
    rawMetas
      .filter((m) => m.entityType === 'PRODUCT')
      .map((m) => [m.entityId, (m.payload ?? {}) as Record<string, unknown>])
  );
  const serviceMetaMap = new Map(
    rawMetas
      .filter((m) => m.entityType === 'SERVICE')
      .map((m) => [m.entityId, (m.payload ?? {}) as Record<string, unknown>])
  );
  const recMap = new Map(rawReconciliations.map((r) => [r.purchaseId, r]));

  const customers: CustomerRecord[] = rawCustomers.map((c) => ({
    id: c.id,
    name: c.name,
    mobile: c.mobile ?? '',
    email: c.email,
    status: c.deletedAt ? 'INACTIVE' : 'ACTIVE',
    addresses: c.addresses.map((a) => ({
      id: a.id,
      label: a.label,
      line1: a.fullAddress,
      line2: undefined,
      city: '',
      state: '',
      postalCode: '',
      isDefault: a.isDefault,
    })),
    registeredAt: c.createdAt.toISOString(),
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
  }));

  const settingsPayload = ((rawSettings?.payload ?? {}) as Record<string, unknown>) || {};
  const settings: SystemSettingsRecord = {
    deliveryWindowStart:
      typeof settingsPayload.deliveryWindowStart === 'string'
        ? settingsPayload.deliveryWindowStart
        : '07:00',
    deliveryWindowEnd:
      typeof settingsPayload.deliveryWindowEnd === 'string'
        ? settingsPayload.deliveryWindowEnd
        : '21:00',
    perishableCutoffTime:
      typeof settingsPayload.perishableCutoffTime === 'string'
        ? settingsPayload.perishableCutoffTime
        : '18:00',
    defaultLowStockThreshold:
      typeof settingsPayload.defaultLowStockThreshold === 'number'
        ? settingsPayload.defaultLowStockThreshold
        : 5,
    sessionExpiryHours:
      typeof settingsPayload.sessionExpiryHours === 'number'
        ? settingsPayload.sessionExpiryHours
        : 12,
    maxLoginAttempts:
      typeof settingsPayload.maxLoginAttempts === 'number'
        ? settingsPayload.maxLoginAttempts
        : 5,
    rateLimitWindowMinutes:
      typeof settingsPayload.rateLimitWindowMinutes === 'number'
        ? settingsPayload.rateLimitWindowMinutes
        : 15,
    maintenanceBannerEnabled:
      typeof settingsPayload.maintenanceBannerEnabled === 'boolean'
        ? settingsPayload.maintenanceBannerEnabled
        : false,
    maintenanceBannerText:
      typeof settingsPayload.maintenanceBannerText === 'string'
        ? settingsPayload.maintenanceBannerText
        : '',
    updatedAt: (rawSettings?.updatedAt ?? new Date()).toISOString(),
    updatedBy:
      typeof settingsPayload.updatedBy === 'string' ? settingsPayload.updatedBy : 'System',
  };

  return {
    adminUsers: [],
    auditLogs: [],
    productCategories: [],
    serviceCategories: [],
    products: rawProducts.map((p) =>
      mapPrismaProductToRecord(p, productExtMap.get(p.id), productMetaMap.get(p.id))
    ),
    services: rawServices.map((s) =>
      mapPrismaServiceToRecord(s, serviceExtMap.get(s.id), serviceMetaMap.get(s.id))
    ),
    stores: rawStores.map((st) => mapPrismaStoreToRecord(st)),
    storeTermsVersions: [],
    storeTermsAcceptances: [],
    storeProductOfferings: rawProductOfferings.map((o) => mapPrismaProductOfferingToRecord(o)),
    storeServiceOfferings: rawServiceOfferings.map((o) => mapPrismaServiceOfferingToRecord(o)),
    offeringAuditHistory: [],
    purchaseItemSources: rawItemSources.map((s) => mapPrismaPurchaseItemSourceToRecord(s)),
    orderPriceApprovals: rawApprovals.map((a) => mapPrismaPriceApprovalToRecord(a)),
    orderSourcingHistory: rawHistory.map((h) => mapPrismaSourceChangeToHistoryRecord(h)),
    customers,
    bookings: rawBookings.map((b) => mapPrismaBookingToRecord(b, bookingMetaMap.get(b.id))),
    purchases: rawPurchases.map((p) =>
      mapPrismaPurchaseToRecord(p, purchaseMetaMap.get(p.id), recMap.get(p.id))
    ),
    recurringOrders: [],
    customRequests: [],
    offers: [],
    notifications: [],
    faqs: [],
    banners: [],
    stockAdjustments: [],
    settings,
    meta: { version: 1, superAdminClaimed: true, dataSourceMode: 'POSTGRESQL_LIVE' },
    adminSessions: [],
    contactInfo: {
      phone: '',
      email: '',
      supportHours: '',
      supportNote: '',
      status: 'PUBLISHED',
      updatedAt: '',
    },
    mediaAssets: [],
  };
}

export async function syncPurchasePaymentReconciliationSnapshotInTx(
  tx: PrismaTransactionClient,
  purchase: PurchaseRecord
): Promise<PurchasePaymentReconciliation | undefined> {
  const rec = purchase.paymentReconciliation;
  if (!rec) return undefined;

  const row = await tx.adminPurchasePaymentReconciliation.upsert({
    where: { purchaseId: purchase.id },
    create: {
      purchaseId: purchase.id,
      status: rec.status,
      originalTotal: new Prisma.Decimal(paiseToDecimalString(rec.originalTotalPaise)),
      revisedAcceptedTotal: new Prisma.Decimal(paiseToDecimalString(rec.revisedAcceptedTotalPaise)),
      collectedAmount: new Prisma.Decimal(paiseToDecimalString(rec.collectedAmountPaise)),
      overpaymentDelta: new Prisma.Decimal(paiseToDecimalString(rec.overpaymentDeltaPaise)),
      settledOverpayment: new Prisma.Decimal(paiseToDecimalString(rec.settledOverpaymentPaise)),
      reconciledOverpayment: new Prisma.Decimal(paiseToDecimalString(rec.reconciledOverpaymentPaise)),
      remainingUnreconciled: new Prisma.Decimal(paiseToDecimalString(rec.remainingUnreconciledPaise)),
      effectiveNetCollected: new Prisma.Decimal(paiseToDecimalString(rec.effectiveNetCollectedPaise)),
      additionalAmountDue: new Prisma.Decimal(paiseToDecimalString(rec.additionalAmountDuePaise)),
      reconciledVia: rec.reconciledVia,
      reconciliationReference: rec.reconciliationReference,
      reconciliationNotes: rec.reconciliationNotes,
      flaggedAt: rec.flaggedAt ? new Date(rec.flaggedAt) : null,
      flaggedByAdminId: rec.flaggedByAdminId,
      flaggedByAdminName: rec.flaggedByAdminName,
      reconciledAt: rec.reconciledAt ? new Date(rec.reconciledAt) : null,
      reconciledByAdminId: rec.reconciledByAdminId,
      reconciledByAdminName: rec.reconciledByAdminName,
      history: rec.history as unknown as Prisma.InputJsonValue,
    },
    update: {
      status: rec.status,
      originalTotal: new Prisma.Decimal(paiseToDecimalString(rec.originalTotalPaise)),
      revisedAcceptedTotal: new Prisma.Decimal(paiseToDecimalString(rec.revisedAcceptedTotalPaise)),
      collectedAmount: new Prisma.Decimal(paiseToDecimalString(rec.collectedAmountPaise)),
      overpaymentDelta: new Prisma.Decimal(paiseToDecimalString(rec.overpaymentDeltaPaise)),
      settledOverpayment: new Prisma.Decimal(paiseToDecimalString(rec.settledOverpaymentPaise)),
      reconciledOverpayment: new Prisma.Decimal(paiseToDecimalString(rec.reconciledOverpaymentPaise)),
      remainingUnreconciled: new Prisma.Decimal(paiseToDecimalString(rec.remainingUnreconciledPaise)),
      effectiveNetCollected: new Prisma.Decimal(paiseToDecimalString(rec.effectiveNetCollectedPaise)),
      additionalAmountDue: new Prisma.Decimal(paiseToDecimalString(rec.additionalAmountDuePaise)),
      reconciledVia: rec.reconciledVia,
      reconciliationReference: rec.reconciliationReference,
      reconciliationNotes: rec.reconciliationNotes,
      flaggedAt: rec.flaggedAt ? new Date(rec.flaggedAt) : null,
      flaggedByAdminId: rec.flaggedByAdminId,
      flaggedByAdminName: rec.flaggedByAdminName,
      reconciledAt: rec.reconciledAt ? new Date(rec.reconciledAt) : null,
      reconciledByAdminId: rec.reconciledByAdminId,
      reconciledByAdminName: rec.reconciledByAdminName,
      history: rec.history as unknown as Prisma.InputJsonValue,
    },
  });

  return mapPrismaPaymentReconciliationToRecord(row);
}

export async function syncSourcingStateToPrisma(
  tx: PrismaTransactionClient,
  before: ZetaDatabaseState,
  after: ZetaDatabaseState
): Promise<void> {
  // 1. Bookings
  const beforeBookings = new Map(before.bookings.map((b) => [b.id, JSON.stringify(b)]));
  for (const b of after.bookings) {
    if (beforeBookings.get(b.id) === JSON.stringify(b)) continue;
    await tx.booking.update({
      where: { id: b.id },
      data: {
        storeId: b.storeId,
        storeServiceOfferingId: b.currentOfferingId ?? null,
        serviceChargeSnapshot:
          b.acceptedPricePaise !== undefined
            ? new Prisma.Decimal(paiseToDecimalString(b.acceptedPricePaise))
            : undefined,
      },
    });
    const existingMeta = await tx.adminEntityMeta.findUnique({
      where: { entityType_entityId: { entityType: 'BOOKING', entityId: b.id } },
    });
    const prevPayload = ((existingMeta?.payload ?? {}) as Record<string, unknown>) || {};
    const nextPayload = {
      ...prevPayload,
      originalStoreId: b.originalStoreId,
      acceptedPricePaise: b.acceptedPricePaise,
      originalAcceptedPricePaise: b.originalAcceptedPricePaise,
      currentPricePaise: b.currentPricePaise,
      sourcingStatus: b.sourcingStatus,
      pendingApprovalId: b.pendingApprovalId,
    };
    await tx.adminEntityMeta.upsert({
      where: { entityType_entityId: { entityType: 'BOOKING', entityId: b.id } },
      create: {
        entityType: 'BOOKING',
        entityId: b.id,
        payload: nextPayload as unknown as Prisma.InputJsonValue,
      },
      update: { payload: nextPayload as unknown as Prisma.InputJsonValue },
    });
  }

  // 2. Purchases + Reconciliations
  const beforePurchases = new Map(before.purchases.map((p) => [p.id, JSON.stringify(p)]));
  for (const p of after.purchases) {
    if (beforePurchases.get(p.id) === JSON.stringify(p)) continue;
    const existingMeta = await tx.adminEntityMeta.findUnique({
      where: { entityType_entityId: { entityType: 'PURCHASE', entityId: p.id } },
    });
    const prevPayload = ((existingMeta?.payload ?? {}) as Record<string, unknown>) || {};
    const nextPayload = {
      ...prevPayload,
      items: p.items,
      originalTotalAmount: p.originalTotalAmount,
      revisedAcceptedTotalAmount: p.revisedAcceptedTotalAmount,
      paymentStatus: p.paymentStatus,
      refundStatus: p.refundStatus,
      refundNotes: p.refundNotes,
    };
    await tx.adminEntityMeta.upsert({
      where: { entityType_entityId: { entityType: 'PURCHASE', entityId: p.id } },
      create: {
        entityType: 'PURCHASE',
        entityId: p.id,
        payload: nextPayload as unknown as Prisma.InputJsonValue,
      },
      update: { payload: nextPayload as unknown as Prisma.InputJsonValue },
    });
    if (p.paymentReconciliation) {
      await syncPurchasePaymentReconciliationSnapshotInTx(tx, p);
    }
  }

  // 3. Purchase Item Sources
  const beforeSources = new Map(before.purchaseItemSources.map((s) => [s.id, JSON.stringify(s)]));
  for (const s of after.purchaseItemSources) {
    if (beforeSources.get(s.id) === JSON.stringify(s)) continue;
    await tx.adminPurchaseItemSource.upsert({
      where: { id: s.id },
      create: {
        id: s.id,
        purchaseId: s.purchaseId,
        purchaseReference: s.purchaseReference,
        purchaseItemRef: s.purchaseItemRef,
        productId: s.productId,
        productName: s.productName,
        quantity: s.quantity,
        unitLabel: s.unitLabel,
        sourcingStatus: s.sourcingStatus,
        originalStoreId: s.originalStoreId,
        originalStoreCode: s.originalStoreCode,
        originalStoreName: s.originalStoreName,
        originalOfferingId: s.originalOfferingId,
        currentStoreId: s.currentStoreId,
        currentStoreCode: s.currentStoreCode,
        currentStoreName: s.currentStoreName,
        currentOfferingId: s.currentOfferingId,
        acceptedUnitPrice: new Prisma.Decimal(paiseToDecimalString(s.acceptedUnitPricePaise)),
        acceptedLineTotal: new Prisma.Decimal(paiseToDecimalString(s.acceptedLineTotalPaise)),
        currentUnitPrice: new Prisma.Decimal(paiseToDecimalString(s.currentUnitPricePaise)),
        currentLineTotal: new Prisma.Decimal(paiseToDecimalString(s.currentLineTotalPaise)),
        pendingApprovalId: s.pendingApprovalId,
        lastPricingContextStatus: s.lastPricingContextStatus,
        isConnectedStoreContext: s.isConnectedStoreContext,
        unavailabilityReason: s.unavailabilityReason,
        lastSwitchedAt: s.lastSwitchedAt ? new Date(s.lastSwitchedAt) : null,
        lastSwitchedByAdminId: s.lastSwitchedByAdminId,
        lastSwitchedByAdminName: s.lastSwitchedByAdminName,
      },
      update: {
        sourcingStatus: s.sourcingStatus,
        currentStoreId: s.currentStoreId,
        currentStoreCode: s.currentStoreCode,
        currentStoreName: s.currentStoreName,
        currentOfferingId: s.currentOfferingId,
        acceptedUnitPrice: new Prisma.Decimal(paiseToDecimalString(s.acceptedUnitPricePaise)),
        acceptedLineTotal: new Prisma.Decimal(paiseToDecimalString(s.acceptedLineTotalPaise)),
        currentUnitPrice: new Prisma.Decimal(paiseToDecimalString(s.currentUnitPricePaise)),
        currentLineTotal: new Prisma.Decimal(paiseToDecimalString(s.currentLineTotalPaise)),
        pendingApprovalId: s.pendingApprovalId,
        lastPricingContextStatus: s.lastPricingContextStatus,
        isConnectedStoreContext: s.isConnectedStoreContext,
        unavailabilityReason: s.unavailabilityReason,
        lastSwitchedAt: s.lastSwitchedAt ? new Date(s.lastSwitchedAt) : null,
        lastSwitchedByAdminId: s.lastSwitchedByAdminId,
        lastSwitchedByAdminName: s.lastSwitchedByAdminName,
      },
    });
  }

  // 4. Price Approvals
  const beforeApprovals = new Map(before.orderPriceApprovals.map((a) => [a.id, JSON.stringify(a)]));
  for (const a of after.orderPriceApprovals) {
    if (beforeApprovals.get(a.id) === JSON.stringify(a)) continue;
    const customerId =
      a.purchaseId
        ? after.purchases.find((p) => p.id === a.purchaseId)?.customerId
        : a.bookingId
        ? after.bookings.find((b) => b.id === a.bookingId)?.customerId
        : undefined;
    if (!customerId) continue;
    const isBooking = a.entityType === 'BOOKING';
    await tx.storePriceApproval.upsert({
      where: { id: a.id },
      create: {
        id: a.id,
        customerId,
        scope: isBooking ? 'BOOKING' : 'PURCHASE',
        purchaseId: a.purchaseId,
        purchaseItemRef: a.purchaseItemRef,
        bookingId: a.bookingId,
        orderReference: a.orderReference,
        originalStoreId: a.previousStoreId,
        originalStoreCode: a.previousStoreCode,
        originalStoreNameSnapshot: a.previousStoreName,
        originalOfferingId: a.previousOfferingId,
        proposedStoreId: a.targetStoreId,
        proposedStoreCode: a.targetStoreCode,
        proposedStoreNameSnapshot: a.targetStoreName,
        proposedStoreProductOfferingId: isBooking ? null : a.targetOfferingId || null,
        proposedStoreServiceOfferingId: isBooking ? a.targetOfferingId || null : null,
        originalPrice: new Prisma.Decimal(paiseToDecimalString(a.acceptedUnitPricePaise)),
        proposedPrice: new Prisma.Decimal(paiseToDecimalString(a.proposedUnitPricePaise)),
        priceDifference: new Prisma.Decimal(paiseToDecimalString(a.deltaPaise)),
        quantity: new Prisma.Decimal(a.quantity),
        orderTotalBefore: new Prisma.Decimal(paiseToDecimalString(a.orderTotalBeforePaise)),
        orderTotalAfter: new Prisma.Decimal(paiseToDecimalString(a.orderTotalAfterPaise)),
        isConnectedStore: a.isConnectedStore,
        pricingContextStatus: a.pricingContextStatus,
        reason: a.reason,
        status: APPROVAL_STATUS_TO_PRISMA[a.status],
        customerApprovalMethod: a.customerApprovalMethod,
        customerApprovalReference: a.customerApprovalReference,
        decisionNotes: a.decisionNotes,
        requestedByAdminId: a.requestedByAdminId || null,
        requestedByAdminName: a.requestedByAdminName,
        requestedAt: new Date(a.requestedAt),
        decidedByAdminId: a.decidedByAdminId,
        decidedByAdminName: a.decidedByAdminName,
        decidedAt: a.decidedAt ? new Date(a.decidedAt) : null,
      },
      update: {
        status: APPROVAL_STATUS_TO_PRISMA[a.status],
        customerApprovalMethod: a.customerApprovalMethod,
        customerApprovalReference: a.customerApprovalReference,
        decisionNotes: a.decisionNotes,
        decidedByAdminId: a.decidedByAdminId,
        decidedByAdminName: a.decidedByAdminName,
        decidedAt: a.decidedAt ? new Date(a.decidedAt) : null,
      },
    });
  }

  // 5. New Source Changes History
  const beforeHistoryIds = new Set(before.orderSourcingHistory.map((h) => h.id));
  for (const h of after.orderSourcingHistory) {
    if (beforeHistoryIds.has(h.id)) continue;
    const isBooking = h.entityType === 'BOOKING';
    const newStoreId = h.newStoreId ?? h.previousStoreId;
    if (!newStoreId) continue;
    await tx.storeSourceChange.create({
      data: {
        id: h.id,
        purchaseId: h.purchaseId,
        bookingId: h.bookingId,
        changeType: mapEventTypeToChangeType(h.eventType),
        eventType: h.eventType,
        purchaseItemRef: h.purchaseItemRef,
        orderReference: h.orderReference,
        previousStoreId: h.previousStoreId,
        previousStoreCode: h.previousStoreCode,
        previousStoreNameSnapshot: h.previousStoreCode,
        newStoreId,
        newStoreCode: h.newStoreCode,
        newStoreNameSnapshot: h.newStoreCode ?? newStoreId,
        previousStoreProductOfferingId: isBooking ? null : h.previousOfferingId,
        newStoreProductOfferingId: isBooking ? null : h.newOfferingId,
        previousStoreServiceOfferingId: isBooking ? h.previousOfferingId : null,
        newStoreServiceOfferingId: isBooking ? h.newOfferingId : null,
        previousPrice: new Prisma.Decimal(paiseToDecimalString(h.acceptedUnitPricePaise)),
        newPrice: new Prisma.Decimal(paiseToDecimalString(h.currentUnitPricePaise)),
        quantity: new Prisma.Decimal(h.quantity),
        orderTotalBefore: new Prisma.Decimal(paiseToDecimalString(h.orderTotalBeforePaise)),
        orderTotalAfter: new Prisma.Decimal(paiseToDecimalString(h.orderTotalAfterPaise)),
        isConnectedStore: h.isConnectedStore,
        pricingContextStatus: h.pricingContextStatus,
        approvalId: h.approvalId,
        actorAdminId: h.actorAdminId === 'SYSTEM_MIGRATION' ? null : h.actorAdminId,
        actorName: h.actorName,
        reason: h.reason,
        createdAt: new Date(h.createdAt),
      },
    });
  }
}

export type { AdminRole };
