import { generateId, getStore, persistStore } from '@/lib/db/store';
import { recordAuditLog } from './audit';
import {
  ensureOrderSourcingInitialized,
  handleRecordRefundWithSourcing,
  syncPurchasePaymentReconciliationSnapshot,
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

export class BusinessRuleError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

const VALID_BOOKING_TRANSITIONS: Record<BookingStatus, BookingStatus[]> = {
  PENDING: ['CONFIRMED', 'REJECTED', 'CANCELLED'],
  CONFIRMED: ['IN_PROGRESS', 'COMPLETED', 'CANCELLED'],
  IN_PROGRESS: ['COMPLETED'],
  COMPLETED: [],
  REJECTED: [],
  CANCELLED: [],
};

const VALID_FULFILMENT_TRANSITIONS: Record<FulfilmentStatus, FulfilmentStatus[]> = {
  PENDING: ['PACKED', 'OUT_FOR_DELIVERY', 'FAILED', 'CANCELLED'],
  PACKED: ['OUT_FOR_DELIVERY', 'DELIVERED', 'FAILED', 'CANCELLED'],
  OUT_FOR_DELIVERY: ['DELIVERED', 'FAILED'],
  DELIVERED: [],
  FAILED: ['PENDING', 'PACKED', 'OUT_FOR_DELIVERY'],
  CANCELLED: [],
};

export async function adjustProductStock(params: {
  productId: string;
  type: StockAdjustmentType;
  quantity: number;
  reason: string;
  actor: AdminUserRecord;
}): Promise<{ product: ProductRecord; adjustment: StockAdjustmentRecord }> {
  const store = getStore();
  const product = store.products.find((p) => p.id === params.productId);
  if (!product) {
    throw new BusinessRuleError('Product not found.', 404);
  }
  if (!product.trackInventory) {
    throw new BusinessRuleError('Inventory tracking is disabled for this product.');
  }
  if (params.quantity <= 0) {
    throw new BusinessRuleError('Adjustment quantity must be greater than zero.');
  }

  const isReduction =
    params.type === 'REDUCTION' || params.type === 'PURCHASE_DEDUCTION';
  const delta = isReduction ? -params.quantity : params.quantity;
  const previousStock = product.stockQuantity;
  const previousAvailable = product.isAvailable;
  const newStock = previousStock + delta;

  if (newStock < 0) {
    throw new BusinessRuleError(
      `Insufficient stock. Current stock is ${previousStock}; cannot reduce by ${params.quantity}.`
    );
  }

  product.stockQuantity = newStock;
  // Rule 2 & 5 & 6:
  // - Tracked stock reaching 0 automatically makes the product unavailable.
  // - Restocking re-enables availability, NEVER auto-reactivates manually deactivated (isActive === false) product.
  if (newStock === 0) {
    product.isAvailable = false;
  } else if (previousStock === 0 && newStock > 0) {
    product.isAvailable = true;
  }
  product.updatedAt = new Date().toISOString();

  const adjustment: StockAdjustmentRecord = {
    id: generateId('stk'),
    productId: product.id,
    productName: product.name,
    type: params.type,
    quantityDelta: delta,
    previousStock,
    newStock,
    reason: params.reason,
    actorAdminId: params.actor.id,
    actorName: params.actor.name,
    createdAt: product.updatedAt,
  };

  store.stockAdjustments.unshift(adjustment);
  await persistStore();

  await recordAuditLog({
    actorAdminId: params.actor.id,
    actorName: params.actor.name,
    actorRole: params.actor.role,
    action: 'INVENTORY_ADJUSTED',
    module: 'Inventory',
    recordId: product.id,
    previousValue: {
      stockQuantity: previousStock,
      isAvailable: previousAvailable,
      isActive: product.isActive,
    },
    updatedValue: {
      stockQuantity: newStock,
      isAvailable: product.isAvailable,
      isActive: product.isActive,
      adjustmentType: params.type,
    },
    remarks: params.reason,
  });

  return { product, adjustment };
}

export async function applyBookingAction(
  bookingId: string,
  payload: z.infer<typeof bookingActionSchema>,
  actor: AdminUserRecord
): Promise<BookingRecord> {
  const store = getStore();
  const booking = store.bookings.find((b) => b.id === bookingId);
  if (!booking) {
    throw new BusinessRuleError('Booking not found.', 404);
  }

  const prevSnapshot = {
    status: booking.status,
    bookingDate: booking.bookingDate,
    preferredTime: booking.preferredTime,
    previousPreferredTime: booking.previousPreferredTime,
    cancellationRequest: booking.cancellationRequest,
    internalNotes: booking.internalNotes,
  };

  const now = new Date().toISOString();

  switch (payload.action) {
    case 'CONFIRM': {
      if (!VALID_BOOKING_TRANSITIONS[booking.status].includes('CONFIRMED')) {
        throw new BusinessRuleError(`Cannot confirm booking in ${booking.status} status.`);
      }
      booking.status = 'CONFIRMED';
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
      if (!VALID_BOOKING_TRANSITIONS[booking.status].includes('REJECTED')) {
        throw new BusinessRuleError(`Cannot reject booking in ${booking.status} status.`);
      }
      booking.status = 'REJECTED';
      booking.rejectionReason = payload.reason;
      if (payload.internalNotes !== undefined) {
        booking.internalNotes = payload.internalNotes;
      }
      booking.statusHistory.push({
        status: 'REJECTED',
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
      booking.status = payload.status;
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
      if (['COMPLETED', 'REJECTED', 'CANCELLED'].includes(booking.status)) {
        throw new BusinessRuleError(`Cannot reschedule booking in ${booking.status} status.`);
      }
      // Preserve previous preferred time per PRD 8.5
      booking.previousPreferredTime = `${booking.bookingDate} · ${booking.preferredTime}`;
      booking.bookingDate = payload.bookingDate;
      booking.preferredTime = payload.preferredTime;
      booking.statusHistory.push({
        status: booking.status,
        timestamp: now,
        actorName: actor.name,
        note: `Rescheduled from ${booking.previousPreferredTime} to ${payload.bookingDate} · ${payload.preferredTime} (${payload.reason})`,
      });
      break;
    }

    case 'APPROVE_CANCELLATION': {
      if (booking.cancellationRequest !== 'REQUESTED') {
        throw new BusinessRuleError('No pending cancellation request on this booking.');
      }
      if (!VALID_BOOKING_TRANSITIONS[booking.status].includes('CANCELLED')) {
        throw new BusinessRuleError(`Booking in ${booking.status} status cannot be cancelled.`);
      }
      booking.cancellationRequest = 'APPROVED';
      booking.status = 'CANCELLED';
      if (payload.reason) {
        booking.cancellationReason = payload.reason;
      }
      booking.statusHistory.push({
        status: 'CANCELLED',
        timestamp: now,
        actorName: actor.name,
        note: `Cancellation request approved${payload.reason ? `: ${payload.reason}` : ''}`,
      });
      break;
    }

    case 'REJECT_CANCELLATION': {
      if (booking.cancellationRequest !== 'REQUESTED') {
        throw new BusinessRuleError('No pending cancellation request on this booking.');
      }
      booking.cancellationRequest = 'REJECTED';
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

  booking.updatedAt = now;
  await persistStore();

  await recordAuditLog({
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
  });

  return booking;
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

  const store = getStore();
  const purchase = store.purchases.find((p) => p.id === purchaseId);
  if (!purchase) {
    throw new BusinessRuleError('Purchase not found.', 404);
  }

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
      // PRD 9.5: Payment corrections must require a reason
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
      ensureOrderSourcingInitialized(store, { emitHistory: false });
      syncPurchasePaymentReconciliationSnapshot(store, purchase);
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

      // PRD 9.6 & 18.4: Only restore stock when confirmed reusable AND guard against duplicate restoration
      if (payload.restoreStock && !purchase.stockRestored) {
        for (const item of purchase.items) {
          const prod = store.products.find((p) => p.id === item.productId);
          if (prod && prod.trackInventory) {
            await adjustProductStock({
              productId: prod.id,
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
      if (purchase.cancellationRequest !== 'REQUESTED') {
        throw new BusinessRuleError('No pending cancellation request on this purchase.');
      }
      purchase.cancellationRequest = 'REJECTED';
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
  await persistStore();

  await recordAuditLog({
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
  });

  return purchase;
}

export async function applyRecurringAction(
  recurringId: string,
  payload: z.infer<typeof recurringActionSchema>,
  actor: AdminUserRecord
): Promise<RecurringOrderRecord> {
  const store = getStore();
  const rec = store.recurringOrders.find((r) => r.id === recurringId);
  if (!rec) {
    throw new BusinessRuleError('Recurring order not found.', 404);
  }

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
      // PRD 10.5: Prevent duplicate scheduled deliveries
      const duplicate = rec.deliveryHistory.some(
        (d) => d.scheduledDate === payload.scheduledDate
      );
      if (duplicate) {
        throw new BusinessRuleError(
          `A scheduled delivery for ${payload.scheduledDate} already exists on this recurring order.`
        );
      }

      const customer = store.customers.find((c) => c.id === rec.customerId);
      const defaultAddr = customer?.addresses.find((a) => a.isDefault) || customer?.addresses[0];
      const addrStr = defaultAddr
        ? `${defaultAddr.line1}${defaultAddr.line2 ? `, ${defaultAddr.line2}` : ''}, ${defaultAddr.city} ${defaultAddr.postalCode}`
        : 'Customer default address';

      // Verify tracked inventory before creating purchase
      for (const item of rec.items) {
        const prod = store.products.find((p) => p.id === item.productId);
        if (prod && prod.trackInventory && prod.stockQuantity < item.quantity) {
          throw new BusinessRuleError(
            `Insufficient stock for ${prod.name} (available: ${prod.stockQuantity}, required: ${item.quantity}).`
          );
        }
      }

      const purchaseId = generateId('pur');
      const purchaseRef = `ZA-PO-2026-${Math.floor(2000 + Math.random() * 7999)}`;
      const totalAmount = rec.items.reduce((sum, i) => sum + i.subtotal, 0);

      for (const item of rec.items) {
        const prod = store.products.find((p) => p.id === item.productId);
        if (prod && prod.trackInventory) {
          await adjustProductStock({
            productId: prod.id,
            type: 'PURCHASE_DEDUCTION',
            quantity: item.quantity,
            reason: `Recurring order ${rec.reference} delivery (${purchaseRef})`,
            actor,
          });
        }
      }

      const newPurchase: PurchaseRecord = {
        id: purchaseId,
        reference: purchaseRef,
        customerId: rec.customerId,
        recurringOrderId: rec.id,
        items: rec.items,
        totalAmount,
        deliveryAddress: addrStr,
        preferredSlot: '06:30 AM - 08:30 AM',
        paymentStatus: 'PENDING',
        paymentMethod: null,
        paymentAmount: null,
        paymentReference: null,
        paymentDate: null,
        paymentUpdatedBy: null,
        refundStatus: null,
        refundNotes: null,
        fulfilmentStatus: 'PENDING',
        deliveryNotes: `Scheduled recurring delivery for ${payload.scheduledDate}`,
        failedReason: null,
        cancellationRequest: 'NONE',
        cancellationReason: null,
        stockRestored: false,
        internalNotes: `Generated from recurring order ${rec.reference}`,
        createdAt: now,
        updatedAt: now,
      };
      store.purchases.unshift(newPurchase);
      ensureOrderSourcingInitialized(store, { emitHistory: true });

      rec.deliveryHistory.unshift({
        id: generateId('rdel'),
        scheduledDate: payload.scheduledDate,
        purchaseId,
        purchaseReference: purchaseRef,
        status: 'PENDING',
        createdAt: now,
      });

      // Compute next scheduled date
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
  await persistStore();

  await recordAuditLog({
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
  });

  return rec;
}
