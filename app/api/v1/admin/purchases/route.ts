import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { getStore, paginateList } from '@/lib/db/store';
import { ensureOrderSourcingInitialized } from '@/lib/services/order-sourcing';

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const store = getStore();
  ensureOrderSourcingInitialized(store, { emitHistory: false });

  const { searchParams } = new URL(req.url);
  const search = (searchParams.get('search') || '').trim().toLowerCase();
  const fulfilmentStatus = searchParams.get('fulfilmentStatus') || '';
  const paymentStatus = searchParams.get('paymentStatus') || '';
  const reconciliationStatus = searchParams.get('reconciliationStatus') || '';
  const date = searchParams.get('date') || '';
  const cancellationOnly = searchParams.get('cancellation') === 'REQUESTED';
  const fulfilmentQueueOnly = searchParams.get('queue') === 'ACTIVE';
  const pendingOnly = searchParams.get('pending') === 'true';

  const enriched = store.purchases
    .map((p) => {
      const customer = store.customers.find((c) => c.id === p.customerId);
      const itemSources = store.purchaseItemSources.filter((s) => s.purchaseId === p.id);
      const priceApprovals = store.orderPriceApprovals.filter(
        (a) => a.entityType === 'PURCHASE_ITEM' && a.purchaseId === p.id
      );
      return {
        ...p,
        originalTotalAmount: p.originalTotalAmount ?? p.totalAmount,
        revisedAcceptedTotalAmount: p.revisedAcceptedTotalAmount ?? p.totalAmount,
        itemSources,
        priceApprovals,
        customerName: customer?.name || 'Unknown Customer',
        customerMobile: customer?.mobile || '',
      };
    })
    .filter((p) => {
      if (pendingOnly && p.fulfilmentStatus !== 'PENDING' && p.paymentStatus !== 'PENDING') {
        return false;
      }
      if (
        fulfilmentQueueOnly &&
        !['PENDING', 'PACKED', 'OUT_FOR_DELIVERY', 'FAILED'].includes(p.fulfilmentStatus)
      ) {
        return false;
      }
      if (fulfilmentStatus && fulfilmentStatus !== 'ALL' && p.fulfilmentStatus !== fulfilmentStatus) {
        return false;
      }
      if (paymentStatus && paymentStatus !== 'ALL' && p.paymentStatus !== paymentStatus) {
        return false;
      }
      if (
        reconciliationStatus &&
        reconciliationStatus !== 'ALL' &&
        (p.paymentReconciliation?.status ?? 'NOT_REQUIRED') !== reconciliationStatus
      ) {
        return false;
      }
      if (date && !p.createdAt.startsWith(date)) return false;
      if (cancellationOnly && p.cancellationRequest !== 'REQUESTED') return false;
      if (!search) return true;
      return (
        p.reference.toLowerCase().includes(search) ||
        p.customerName.toLowerCase().includes(search) ||
        p.customerMobile.toLowerCase().includes(search)
      );
    });

  return NextResponse.json({
    ...paginateList(enriched, searchParams.get('page'), searchParams.get('pageSize')),
    deliveryConfig: {
      deliveryWindowStart: store.settings.deliveryWindowStart,
      deliveryWindowEnd: store.settings.deliveryWindowEnd,
      perishableCutoffTime: store.settings.perishableCutoffTime,
    },
  });
}
