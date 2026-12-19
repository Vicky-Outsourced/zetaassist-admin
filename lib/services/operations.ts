import { Prisma } from '@/lib/generated/prisma';
import { prisma, generateId } from '@/lib/db/store';
import {
  mapPrismaBookingToRecord,
  mapPrismaProductToRecord,
  mapPrismaPurchaseToRecord,
  mapPrismaRecurringOrderToRecord,
  paiseToRupeesNumber,
} from '@/lib/db/mappers';
import { recordAuditLog } from './audit';
import {
  handleRecordRefundWithSourcing,
  syncPurchasePaymentReconciliationSnapshotInTx,
} from './order-sourcing';
import type {
  AdminUserRecord,
  BookingRecord,
  BookingStatus,
  FulfilmentStatus,
  ProductRecord,
  PurchaseRecord,
  RecurringOrderRecord,
  StockAdjustmentRecord,
  StockAdjustmentType,
} from '@/types';
import type { z } from 'zod';
import type {
  bookingActionSchema,
  purchaseActionSchema,
  recurringActionSchema,
} from '@/lib/validations/schemas';
import type { PrismaTransactionClient } from '@/lib/db/prisma';

export class BusinessRuleError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export const VALID_BOOKING_TRANSITIONS: Record<BookingStatus, BookingStatus[]> = {
  PENDING_CONFIRMATION: ['CONFIRMED', 'DECLINED', 'CANCELLED'],
  CONFIRMED: ['IN_PROGRESS', 'COMPLETED', 'CANCELLED'],
  IN_PROGRESS: ['COMPLETED', 'CANCELLED'],
  COMPLETED: [],
  DECLINED: [],
  CANCELLED: [],
};

export const VALID_FULFILMENT_TRANSITIONS: Record<FulfilmentStatus, FulfilmentStatus[]> = {
  PENDING: ['PACKED', 'OUT_FOR_DELIVERY', 'DELIVERED', 'FAILED', 'CANCELLED'],
  PACKED: ['OUT_FOR_DELIVERY', 'DELIVERED', 'FAILED', 'CANCELLED'],
  OUT_FOR_DELIVERY: ['DELIVERED', 'FAILED', 'CANCELLED'],
  DELIVERED: [],
  FAILED: ['PACKED', 'OUT_FOR_DELIVERY', 'CANCELLED'],
  CANCELLED: [],
};

const FULFILMENT_TO_PRISMA_PURCHASE_STATUS: Record<
  FulfilmentStatus,
  'PENDING_CONFIRMATION' | 'CONFIRMED' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | 'CANCELLED'
> = {
  PENDING: 'PENDING_CONFIRMATION',
  PACKED: 'CONFIRMED',
  OUT_FOR_DELIVERY: 'OUT_FOR_DELIVERY',
  DELIVERED: 'DELIVERED',
  FAILED: 'CANCELLED',
  CANCELLED: 'CANCELLED',
};

async function getEntityMetaPayload(
  tx: PrismaTransactionClient,
  entityType: string,
  entityId: string
): Promise<Record<string, unknown>> {
  const row = await tx.adminEntityMeta.findUnique({
    where: { entityType_entityId: { entityType, entityId } },
  });
  return ((row?.payload ?? {}) as Record<string, unknown>) || {};
}

async function upsertEntityMetaPayload(
  tx: PrismaTransactionClient,
  entityType: string,
  entityId: string,
  payload: Record<string, unknown>
): Promise<void> {
  await tx.adminEntityMeta.upsert({
    where: { entityType_entityId: { entityType, entityId } },
    create: {
      entityType,
      entityId,
      payload: payload as Prisma.InputJsonValue,
    },
    update: {
      payload: payload as Prisma.InputJsonValue,
    },
  });
}

async function adjustProductStockWithTx(
  tx: PrismaTransactionClient,
  params: {
    productId: string;
    type: StockAdjustmentType;
    quantity: number;
    reason: string;
    actor: AdminUserRecord;
  }
): Promise<{ product: ProductRecord; adjustment: StockAdjustmentRecord }> {
  const [rawProduct, ext, productMeta] = await Promise.all([
    tx.product.findUnique({ where: { id: params.productId } }),
    tx.adminProductCatalogExt.findUnique({ where: { productId: params.productId } }),
    getEntityMetaPayload(tx, 'PRODUCT', params.productId),
  ]);
  if (!rawProduct) {
    throw new BusinessRuleError('Product not found.', 404);
  }
  const current = mapPrismaProductToRecord(rawProduct, ext, productMeta);
  const trackInventory = Boolean(productMeta.trackInventory);
  if (!trackInventory) {
    throw new BusinessRuleError('Inventory tracking is disabled for this product.');
  }
  if (params.quantity <= 0) {
    throw new BusinessRuleError('Adjustment quantity must be greater than zero.');
  }

  const isReduction =
    params.type === 'REDUCTION' || params.type === 'PURCHASE_DEDUCTION';
  const delta = isReduction ? -params.quantity : params.quantity;
  const previousStock = current.stockQuantity;
  const previousAvailable = rawProduct.isAvailable;
  const newStock = previousStock + delta;

  if (newStock < 0) {
    throw new BusinessRuleError(
      `Insufficient stock. Current stock is ${previousStock}; cannot reduce by ${params.quantity}.`
    );
  }

  let newIsAvailable = previousAvailable;
  if (newStock === 0) {
    newIsAvailable = false;
  } else if (previousStock === 0 && newStock > 0) {
    newIsAvailable = true;
  }

  const nextProductMeta = {
    ...productMeta,
    stockQuantity: newStock,
  };
  await upsertEntityMetaPayload(tx, 'PRODUCT', rawProduct.id, nextProductMeta);

  if (rawProduct.isAvailable !== newIsAvailable) {
    await tx.product.update({
      where: { id: rawProduct.id },
      data: { isAvailable: newIsAvailable },
    });
  }

  const createdAdj = await tx.adminStockAdjustment.create({
    data: {
      id: generateId('stk'),
      productId: rawProduct.id,
      productName: rawProduct.name,
      adjustmentType: params.type,
      quantityDelta: delta,
      previousStock,
      newStock,
      reason: params.reason,
      actorAdminId: params.actor.id,
      actorName: params.actor.name,
    },
  });

  const updatedRaw = await tx.product.findUniqueOrThrow({ where: { id: rawProduct.id } });
  const updatedProduct = mapPrismaProductToRecord(updatedRaw, ext, nextProductMeta);

  const adjustment: StockAdjustmentRecord = {
    id: createdAdj.id,
    productId: createdAdj.productId,
    productName: createdAdj.productName,
    type: createdAdj.adjustmentType as StockAdjustmentType,
    quantityDelta: createdAdj.quantityDelta,
    previousStock: createdAdj.previousStock,
    newStock: createdAdj.newStock,
    reason: createdAdj.reason,
    actorAdminId: createdAdj.actorAdminId,
    actorName: createdAdj.actorName,
    createdAt: createdAdj.createdAt.toISOString(),
  };

  await recordAuditLog(
    {
      actorAdminId: params.actor.id,
      actorName: params.actor.name,
      actorRole: params.actor.role,
      action: 'INVENTORY_ADJUSTED',
      module: 'Inventory',
      recordId: rawProduct.id,
      previousValue: {
        stockQuantity: previousStock,
        isAvailable: previousAvailable,
        isActive: current.isActive,
      },
      updatedValue: {
        stockQuantity: newStock,
        isAvailable: updatedRaw.isAvailable,
        isActive: updatedProduct.isActive,
        adjustmentType: params.type,
      },
      remarks: params.reason,
    },
    tx
  );

  return { product: updatedProduct, adjustment };
}

export async function adjustProductStock(params: {
  productId: string;
  type: StockAdjustmentType;
  quantity: number;
  reason: string;
  actor: AdminUserRecord;
}): Promise<{ product: ProductRecord; adjustment: StockAdjustmentRecord }> {
  return prisma.$transaction((tx) => adjustProductStockWithTx(tx, params));
}

export async function applyBookingAction(
  bookingId: string,
  payload: z.infer<typeof bookingActionSchema>,
  actor: AdminUserRecord
): Promise<BookingRecord> {
  return prisma.$transaction(async (tx) => {
    const raw = await tx.booking.findUnique({
      where: { id: bookingId },
      include: {
        cancellationRequests: { orderBy: { createdAt: 'desc' }, take: 1 },
        storePriceApprovals: { where: { status: 'PENDING' } },
      },
    });
    if (!raw) {
      throw new BusinessRuleError('Booking not found.', 404);
    }

    const meta = await getEntityMetaPayload(tx, 'BOOKING', raw.id);
    const booking = mapPrismaBookingToRecord(raw, meta);

    const prevSnapshot = {
      status: booking.status,
      bookingDate: booking.bookingDate,
      preferredTime: booking.preferredTime,
      previousPreferredTime: booking.previousPreferredTime,
      cancellationRequest: booking.cancellationRequest,
      internalNotes: booking.internalNotes,
    };

    const now = new Date().toISOString();
    let nextStatus: BookingStatus = booking.status;
    let nextPreferredDate = raw.preferredDate;
    let nextPreferredTime = raw.preferredTime;

    switch (payload.action) {
      case 'CONFIRM': {
        if (!VALID_BOOKING_TRANSITIONS[booking.status].includes('CONFIRMED')) {
          throw new BusinessRuleError(`Cannot confirm booking in ${booking.status} status.`);
        }
        nextStatus = 'CONFIRMED';
        if (payload.internalNotes !== undefined) {
          booking.internalNotes = payload.internalNotes;
        }
        booking.statusHistory.push({
          status: 'CONFIRMED',
          timestamp: now,
          actorName: actor.name,
          note: payload.internalNotes || 'Booking confirmed by operations',
        });
        break;
      }

      case 'REJECT': {
        if (!VALID_BOOKING_TRANSITIONS[booking.status].includes('DECLINED')) {
          throw new BusinessRuleError(`Cannot reject booking in ${booking.status} status.`);
        }
        nextStatus = 'DECLINED';
        booking.rejectionReason = payload.reason;
        if (payload.internalNotes !== undefined) {
          booking.internalNotes = payload.internalNotes;
        }
        booking.statusHistory.push({
          status: 'DECLINED',
          timestamp: now,
          actorName: actor.name,
          note: `Rejected: ${payload.reason}`,
        });
        break;
      }

      case 'UPDATE_STATUS': {
        if (!VALID_BOOKING_TRANSITIONS[booking.status].includes(payload.status)) {
          throw new BusinessRuleError(
            `Invalid transition from ${booking.status} to ${payload.status}.`
          );
        }
        nextStatus = payload.status;
        if (payload.internalNotes !== undefined) {
          booking.internalNotes = payload.internalNotes;
        }
        booking.statusHistory.push({
          status: payload.status,
          timestamp: now,
          actorName: actor.name,
          note: payload.internalNotes || `Updated to ${payload.status}`,
        });
        break;
      }

      case 'RESCHEDULE': {
        if (['COMPLETED', 'DECLINED', 'CANCELLED'].includes(booking.status)) {
          throw new BusinessRuleError(`Cannot reschedule booking in ${booking.status} status.`);
        }
        booking.previousPreferredTime = `${booking.bookingDate} · ${booking.preferredTime}`;
        booking.bookingDate = payload.bookingDate;
        booking.preferredTime = payload.preferredTime;
        nextPreferredDate = new Date(`${payload.bookingDate}T00:00:00.000Z`);
        nextPreferredTime = payload.preferredTime;
        booking.statusHistory.push({
          status: booking.status,
          timestamp: now,
          actorName: actor.name,
          note: `Rescheduled from ${booking.previousPreferredTime} to ${payload.bookingDate} · ${payload.preferredTime} (${payload.reason})`,
        });
        break;
      }

      case 'APPROVE_CANCELLATION': {
        if (booking.cancellationRequest !== 'PENDING') {
          throw new BusinessRuleError('No pending cancellation request on this booking.');
        }
        if (!VALID_BOOKING_TRANSITIONS[booking.status].includes('CANCELLED')) {
          throw new BusinessRuleError(`Booking in ${booking.status} status cannot be cancelled.`);
        }
        booking.cancellationRequest = 'APPROVED';
        nextStatus = 'CANCELLED';
        if (payload.reason) {
          booking.cancellationReason = payload.reason;
        }
        await tx.bookingCancellationRequest.updateMany({
          where: { bookingId: raw.id, status: 'PENDING' },
          data: { status: 'APPROVED', reviewedAt: new Date() },
        });
        booking.statusHistory.push({
          status: 'CANCELLED',
          timestamp: now,
          actorName: actor.name,
          note: `Cancellation request approved${payload.reason ? `: ${payload.reason}` : ''}`,
        });
        break;
      }

      case 'REJECT_CANCELLATION': {
        if (booking.cancellationRequest !== 'PENDING') {
          throw new BusinessRuleError('No pending cancellation request on this booking.');
        }
        booking.cancellationRequest = 'DECLINED';
        await tx.bookingCancellationRequest.updateMany({
          where: { bookingId: raw.id, status: 'PENDING' },
          data: { status: 'DECLINED', reviewedAt: new Date() },
        });
        booking.statusHistory.push({
          status: booking.status,
          timestamp: now,
          actorName: actor.name,
          note: `Cancellation request rejected: ${payload.reason}`,
        });
        break;
      }

      case 'UPDATE_NOTES': {
        booking.internalNotes = payload.internalNotes;
        break;
      }
    }

    booking.status = nextStatus;
    booking.updatedAt = now;

    await tx.booking.update({
      where: { id: raw.id },
      data: {
        status: nextStatus,
        preferredDate: nextPreferredDate,
        preferredTime: nextPreferredTime,
      },
    });

    await upsertEntityMetaPayload(tx, 'BOOKING', raw.id, {
      ...meta,
      previousPreferredTime: booking.previousPreferredTime,
      cancellationRequest: booking.cancellationRequest,
      cancellationReason: booking.cancellationReason,
      rejectionReason: booking.rejectionReason,
      internalNotes: booking.internalNotes,
      statusHistory: booking.statusHistory,
    });

    await recordAuditLog(
      {
        actorAdminId: actor.id,
        actorName: actor.name,
        actorRole: actor.role,
        action: `BOOKING_${payload.action}`,
        module: 'Bookings',
        recordId: booking.reference,
        previousValue: prevSnapshot,
        updatedValue: {
          status: booking.status,
          bookingDate: booking.bookingDate,
          preferredTime: booking.preferredTime,
          previousPreferredTime: booking.previousPreferredTime,
          cancellationRequest: booking.cancellationRequest,
        },
        remarks: 'reason' in payload ? payload.reason : booking.internalNotes,
      },
      tx
    );

    return booking;
  });
}

export async function applyPurchaseAction(
  purchaseId: string,
  payload: z.infer<typeof purchaseActionSchema>,
  actor: AdminUserRecord
): Promise<PurchaseRecord> {
  if (payload.action === 'RECORD_REFUND') {
    return handleRecordRefundWithSourcing({
      purchaseId,
      refundStatus: payload.refundStatus,
      refundNotes: payload.refundNotes,
      actor,
    });
  }

  return prisma.$transaction(async (tx) => {
    const raw = await tx.purchase.findUnique({
      where: { id: purchaseId },
      include: {
        store: true,
        cancellationRequests: { orderBy: { createdAt: 'desc' }, take: 1 },
      },
    });
    if (!raw) {
      throw new BusinessRuleError('Purchase not found.', 404);
    }

    const [meta, rec] = await Promise.all([
      getEntityMetaPayload(tx, 'PURCHASE', raw.id),
      tx.adminPurchasePaymentReconciliation.findUnique({ where: { purchaseId: raw.id } }),
    ]);

    const purchase = mapPrismaPurchaseToRecord(raw, meta, rec);

    const prevSnapshot = {
      paymentStatus: purchase.paymentStatus,
      paymentMethod: purchase.paymentMethod,
      paymentAmount: purchase.paymentAmount,
      paymentReference: purchase.paymentReference,
      fulfilmentStatus: purchase.fulfilmentStatus,
      cancellationRequest: purchase.cancellationRequest,
      stockRestored: purchase.stockRestored,
      refundStatus: purchase.refundStatus,
    };

    const now = new Date().toISOString();

    switch (payload.action) {
      case 'UPDATE_PAYMENT': {
        const isCorrection =
          purchase.paymentStatus !== 'PENDING' &&
          (purchase.paymentStatus !== payload.paymentStatus ||
            purchase.paymentAmount !== (payload.paymentAmount ?? purchase.paymentAmount));

        if (isCorrection && (!payload.reason || payload.reason.trim().length < 3)) {
          throw new BusinessRuleError(
            'A correction reason (min 3 characters) is required when modifying a previously recorded payment.'
          );
        }

        if (
          (payload.paymentStatus === 'PAID' || payload.paymentStatus === 'PARTIALLY_PAID') &&
          !payload.paymentMethod
        ) {
          throw new BusinessRuleError('Offline payment method is required when recording payment.');
        }

        purchase.paymentStatus = payload.paymentStatus;
        purchase.paymentMethod = payload.paymentMethod ?? null;
        purchase.paymentAmount = payload.paymentAmount ?? null;
        purchase.paymentReference = payload.paymentReference ?? null;
        purchase.paymentDate = payload.paymentDate || now.slice(0, 10);
        purchase.paymentUpdatedBy = actor.name;

        const updatedRec = await syncPurchasePaymentReconciliationSnapshotInTx(tx, purchase);
        if (updatedRec) {
          purchase.paymentReconciliation = updatedRec;
        }
        break;
      }

      case 'UPDATE_FULFILMENT': {
        if (purchase.fulfilmentStatus === 'CANCELLED') {
          throw new BusinessRuleError('Cancelled purchases cannot change fulfilment status.');
        }
        if (
          purchase.fulfilmentStatus !== payload.fulfilmentStatus &&
          !VALID_FULFILMENT_TRANSITIONS[purchase.fulfilmentStatus].includes(payload.fulfilmentStatus)
        ) {
          throw new BusinessRuleError(
            `Invalid fulfilment transition from ${purchase.fulfilmentStatus} to ${payload.fulfilmentStatus}.`
          );
        }
        if (payload.fulfilmentStatus === 'FAILED' && !payload.failedReason?.trim()) {
          throw new BusinessRuleError('Failed delivery reason is required.');
        }
        purchase.fulfilmentStatus = payload.fulfilmentStatus;
        if (payload.deliveryNotes !== undefined) {
          purchase.deliveryNotes = payload.deliveryNotes;
        }
        purchase.failedReason =
          payload.fulfilmentStatus === 'FAILED' ? payload.failedReason ?? null : null;

        await tx.purchase.update({
          where: { id: raw.id },
          data: { status: FULFILMENT_TO_PRISMA_PURCHASE_STATUS[payload.fulfilmentStatus] },
        });
        break;
      }

      case 'APPROVE_CANCELLATION': {
        if (purchase.fulfilmentStatus === 'DELIVERED') {
          throw new BusinessRuleError('Delivered purchases cannot be cancelled.');
        }
        if (purchase.fulfilmentStatus === 'CANCELLED') {
          throw new BusinessRuleError('Purchase is already cancelled.');
        }
        purchase.cancellationRequest = 'APPROVED';
        purchase.cancellationReason = payload.reason;
        purchase.fulfilmentStatus = 'CANCELLED';

        await tx.purchase.update({
          where: { id: raw.id },
          data: { status: 'CANCELLED' },
        });
        await tx.purchaseCancellationRequest.updateMany({
          where: { purchaseId: raw.id, status: 'PENDING' },
          data: { status: 'APPROVED', reviewedAt: new Date() },
        });

        if (payload.restoreStock && !purchase.stockRestored) {
          for (const item of purchase.items) {
            const pMeta = await getEntityMetaPayload(tx, 'PRODUCT', item.productId);
            if (pMeta.trackInventory) {
              await adjustProductStockWithTx(tx, {
                productId: item.productId,
                type: 'CANCELLATION_RESTORATION',
                quantity: item.quantity,
                reason: `Stock restored from cancelled purchase ${purchase.reference}: ${payload.reason}`,
                actor,
              });
            }
          }
          purchase.stockRestored = true;
        }

        if (purchase.paymentStatus === 'PAID' || purchase.paymentStatus === 'PARTIALLY_PAID') {
          purchase.refundStatus = 'REFUND_PENDING';
          purchase.paymentStatus = 'REFUND_PENDING';
        }
        break;
      }

      case 'REJECT_CANCELLATION': {
        if (purchase.cancellationRequest !== 'PENDING') {
          throw new BusinessRuleError('No pending cancellation request on this purchase.');
        }
        purchase.cancellationRequest = 'DECLINED';
        await tx.purchaseCancellationRequest.updateMany({
          where: { purchaseId: raw.id, status: 'PENDING' },
          data: { status: 'DECLINED', reviewedAt: new Date() },
        });
        purchase.internalNotes = [purchase.internalNotes, `Cancellation rejected: ${payload.reason}`]
          .filter(Boolean)
          .join('\n');
        break;
      }

      case 'UPDATE_NOTES': {
        purchase.internalNotes = payload.internalNotes;
        break;
      }
    }

    purchase.updatedAt = now;

    await upsertEntityMetaPayload(tx, 'PURCHASE', raw.id, {
      ...meta,
      paymentStatus: purchase.paymentStatus,
      paymentMethod: purchase.paymentMethod,
      paymentAmount: purchase.paymentAmount,
      paymentReference: purchase.paymentReference,
      paymentDate: purchase.paymentDate,
      paymentUpdatedBy: purchase.paymentUpdatedBy,
      refundStatus: purchase.refundStatus,
      refundNotes: purchase.refundNotes,
      fulfilmentStatus: purchase.fulfilmentStatus,
      deliveryNotes: purchase.deliveryNotes,
      failedReason: purchase.failedReason,
      cancellationRequest: purchase.cancellationRequest,
      cancellationReason: purchase.cancellationReason,
      stockRestored: purchase.stockRestored,
      internalNotes: purchase.internalNotes,
    });

    await recordAuditLog(
      {
        actorAdminId: actor.id,
        actorName: actor.name,
        actorRole: actor.role,
        action: `PURCHASE_${payload.action}`,
        module: 'Purchases',
        recordId: purchase.reference,
        previousValue: prevSnapshot,
        updatedValue: {
          paymentStatus: purchase.paymentStatus,
          paymentMethod: purchase.paymentMethod,
          paymentAmount: purchase.paymentAmount,
          fulfilmentStatus: purchase.fulfilmentStatus,
          cancellationRequest: purchase.cancellationRequest,
          stockRestored: purchase.stockRestored,
          refundStatus: purchase.refundStatus,
        },
        remarks:
          'reason' in payload
            ? payload.reason ?? null
            : purchase.deliveryNotes || purchase.internalNotes,
      },
      tx
    );

    return purchase;
  });
}

export async function applyRecurringAction(
  recurringId: string,
  payload: z.infer<typeof recurringActionSchema>,
  actor: AdminUserRecord
): Promise<RecurringOrderRecord> {
  return prisma.$transaction(async (tx) => {
    const raw = await tx.recurringOrder.findUnique({
      where: { id: recurringId },
      include: {
        product: true,
        deliveries: { orderBy: { deliveryDate: 'desc' } },
        cancellationRequests: { orderBy: { createdAt: 'desc' }, take: 1 },
      },
    });
    if (!raw) {
      throw new BusinessRuleError('Recurring order not found.', 404);
    }

    const meta = await getEntityMetaPayload(tx, 'RECURRING_ORDER', raw.id);
    const rec = mapPrismaRecurringOrderToRecord(raw, meta);

    const prevSnapshot = {
      status: rec.status,
      pendingRequest: rec.pendingRequest,
      nextDeliveryDate: rec.nextDeliveryDate,
    };
    const now = new Date().toISOString();

    switch (payload.action) {
      case 'APPROVE_REQUEST': {
        if (rec.pendingRequest === 'NONE') {
          throw new BusinessRuleError('No pending customer request on this recurring order.');
        }
        if (rec.pendingRequest === 'PAUSE_REQUESTED') {
          rec.status = 'PAUSED';
        } else if (rec.pendingRequest === 'RESUME_REQUESTED') {
          rec.status = 'ACTIVE';
        } else if (rec.pendingRequest === 'CANCEL_REQUESTED') {
          rec.status = 'CANCELLED';
          rec.nextDeliveryDate = null;
          await tx.recurringOrderCancellationRequest.updateMany({
            where: { recurringOrderId: raw.id, status: 'PENDING' },
            data: { status: 'APPROVED', reviewedAt: new Date() },
          });
        }
        rec.pendingRequest = 'NONE';
        rec.requestReason = null;
        if (payload.remarks) {
          rec.internalNotes = [rec.internalNotes, payload.remarks].filter(Boolean).join('\n');
        }
        break;
      }

      case 'REJECT_REQUEST': {
        if (rec.pendingRequest === 'NONE') {
          throw new BusinessRuleError('No pending customer request to reject.');
        }
        if (rec.pendingRequest === 'CANCEL_REQUESTED') {
          await tx.recurringOrderCancellationRequest.updateMany({
            where: { recurringOrderId: raw.id, status: 'PENDING' },
            data: { status: 'DECLINED', reviewedAt: new Date() },
          });
        }
        rec.internalNotes = [
          rec.internalNotes,
          `Rejected ${rec.pendingRequest}: ${payload.remarks}`,
        ]
          .filter(Boolean)
          .join('\n');
        rec.pendingRequest = 'NONE';
        rec.requestReason = null;
        break;
      }

      case 'SET_STATUS': {
        if (rec.status === 'CANCELLED') {
          throw new BusinessRuleError('Cancelled recurring orders cannot be modified.');
        }
        rec.status = payload.status;
        if (payload.status === 'CANCELLED') {
          rec.nextDeliveryDate = null;
        }
        rec.internalNotes = [rec.internalNotes, `Status set to ${payload.status}: ${payload.remarks}`]
          .filter(Boolean)
          .join('\n');
        break;
      }

      case 'GENERATE_DELIVERY': {
        if (rec.status !== 'ACTIVE') {
          throw new BusinessRuleError('Deliveries can only be generated for ACTIVE recurring orders.');
        }
        if (rec.endDate && payload.scheduledDate > rec.endDate) {
          throw new BusinessRuleError(
            `Scheduled date ${payload.scheduledDate} exceeds recurring order end date ${rec.endDate}.`
          );
        }
        const duplicate = rec.deliveryHistory.some(
          (d) => d.scheduledDate === payload.scheduledDate
        );
        if (duplicate) {
          throw new BusinessRuleError(
            `A scheduled delivery for ${payload.scheduledDate} already exists on this recurring order.`
          );
        }

        const primaryItem = rec.items[0];
        const [prod, prodMeta] = await Promise.all([
          tx.product.findUnique({ where: { id: primaryItem?.productId ?? raw.productId } }),
          getEntityMetaPayload(tx, 'PRODUCT', primaryItem?.productId ?? raw.productId),
        ]);
        const currentStock = typeof prodMeta.stockQuantity === 'number' ? prodMeta.stockQuantity : 0;
        if (prod && prodMeta.trackInventory && currentStock < (primaryItem?.quantity ?? Number(raw.quantity))) {
          throw new BusinessRuleError(
            `Insufficient stock for ${prod.name} (available: ${currentStock}, required: ${primaryItem?.quantity ?? Number(raw.quantity)}).`
          );
        }

        const purchaseRef = `ZA-PO-2026-${Math.floor(2000 + Math.random() * 7999)}`;
        const qty = primaryItem?.quantity ?? Number(raw.quantity);
        const unitPrice = primaryItem?.unitPrice ?? paiseToRupeesNumber(0);
        const totalAmount = rec.items.reduce((sum, i) => sum + i.subtotal, 0);

        for (const item of rec.items) {
          const itemMeta = await getEntityMetaPayload(tx, 'PRODUCT', item.productId);
          if (itemMeta.trackInventory) {
            await adjustProductStockWithTx(tx, {
              productId: item.productId,
              type: 'PURCHASE_DEDUCTION',
              quantity: item.quantity,
              reason: `Recurring order ${rec.reference} delivery (${purchaseRef})`,
              actor,
            });
          }
        }

        const createdPurchase = await tx.purchase.create({
          data: {
            reference: purchaseRef,
            customerId: raw.customerId,
            productId: raw.productId,
            addressId: raw.addressId,
            recurringOrderId: raw.id,
            storeId: raw.preferredStoreId,
            storeProductOfferingId: raw.preferredStoreProductOfferingId,
            storeNameSnapshot: raw.preferredStoreNameSnapshot,
            productNameSnapshot: primaryItem?.productName ?? raw.product?.name ?? 'Product',
            unitSnapshot: raw.unitSnapshot,
            quantity: new Prisma.Decimal(qty),
            unitPriceSnapshot: new Prisma.Decimal(unitPrice.toFixed(2)),
            totalPriceSnapshot: new Prisma.Decimal(totalAmount.toFixed(2)),
            addressSnapshot: raw.addressSnapshot as Prisma.InputJsonValue,
            latitude: raw.latitude,
            longitude: raw.longitude,
            deliveryDate: new Date(`${payload.scheduledDate}T00:00:00.000Z`),
            deliverySlot: raw.deliverySlot,
            status: 'PENDING_CONFIRMATION',
          },
        });

        await upsertEntityMetaPayload(tx, 'PURCHASE', createdPurchase.id, {
          items: rec.items,
          originalTotalAmount: totalAmount,
          revisedAcceptedTotalAmount: totalAmount,
          paymentStatus: 'PENDING',
          fulfilmentStatus: 'PENDING',
          deliveryNotes: `Scheduled recurring delivery for ${payload.scheduledDate}`,
          cancellationRequest: 'NONE',
          stockRestored: false,
          internalNotes: `Generated from recurring order ${rec.reference}`,
        });

        rec.deliveryHistory.unshift({
          id: generateId('rdel'),
          scheduledDate: payload.scheduledDate,
          purchaseId: createdPurchase.id,
          purchaseReference: purchaseRef,
          status: 'PENDING',
          createdAt: now,
        });

        const dt = new Date(`${payload.scheduledDate}T00:00:00Z`);
        if (rec.schedule === 'DAILY') dt.setUTCDate(dt.getUTCDate() + 1);
        else if (rec.schedule === 'WEEKLY') dt.setUTCDate(dt.getUTCDate() + 7);
        else dt.setUTCMonth(dt.getUTCMonth() + 1);
        const nextStr = dt.toISOString().slice(0, 10);
        rec.nextDeliveryDate = rec.endDate && nextStr > rec.endDate ? null : nextStr;
        break;
      }

      case 'UPDATE_NOTES': {
        rec.internalNotes = payload.internalNotes;
        break;
      }
    }

    rec.updatedAt = now;

    await tx.recurringOrder.update({
      where: { id: raw.id },
      data: { status: rec.status },
    });

    await upsertEntityMetaPayload(tx, 'RECURRING_ORDER', raw.id, {
      ...meta,
      nextDeliveryDate: rec.nextDeliveryDate,
      pendingRequest: rec.pendingRequest,
      requestReason: rec.requestReason,
      deliveryHistory: rec.deliveryHistory,
      internalNotes: rec.internalNotes,
    });

    await recordAuditLog(
      {
        actorAdminId: actor.id,
        actorName: actor.name,
        actorRole: actor.role,
        action: `RECURRING_${payload.action}`,
        module: 'Recurring Orders',
        recordId: rec.reference,
        previousValue: prevSnapshot,
        updatedValue: {
          status: rec.status,
          pendingRequest: rec.pendingRequest,
          nextDeliveryDate: rec.nextDeliveryDate,
        },
        remarks: 'remarks' in payload ? payload.remarks ?? null : null,
      },
      tx
    );

    return rec;
  });
}
