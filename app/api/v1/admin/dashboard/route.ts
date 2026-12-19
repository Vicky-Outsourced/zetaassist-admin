import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { getStore } from '@/lib/db/store';
import { ensureOrderSourcingInitialized } from '@/lib/services/order-sourcing';
import type { DashboardSummary } from '@/types';

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const store = getStore();
  ensureOrderSourcingInitialized(store, { emitHistory: false });

  const pendingBookings = store.bookings.filter((b) => b.status === 'PENDING').length;
  const pendingPurchases = store.purchases.filter(
    (p) => p.fulfilmentStatus === 'PENDING' || p.paymentStatus === 'PENDING'
  ).length;
  const cancellationRequests =
    store.bookings.filter((b) => b.cancellationRequest === 'REQUESTED').length +
    store.purchases.filter((p) => p.cancellationRequest === 'REQUESTED').length;
  const pendingCustomRequests = store.customRequests.filter(
    (c) => c.status === 'SUBMITTED' || c.status === 'UNDER_REVIEW'
  ).length;
  const recurringOrderRequests = store.recurringOrders.filter(
    (r) => r.pendingRequest !== 'NONE'
  ).length;
  const lowStockProducts = store.products.filter(
    (p) => p.trackInventory && p.stockQuantity <= p.lowStockThreshold
  ).length;

  const sourcingExceptions =
    store.purchaseItemSources.filter(
      (s) => s.sourcingStatus === 'SOURCE_UNAVAILABLE' || s.sourcingStatus === 'UNASSIGNED'
    ).length +
    store.bookings.filter(
      (b) => b.sourcingStatus === 'SOURCE_UNAVAILABLE' || b.sourcingStatus === 'UNASSIGNED'
    ).length +
    store.purchases.filter(
      (p) => p.paymentReconciliation?.status === 'PENDING_RECONCILIATION'
    ).length;

  const pendingPriceApprovals = store.orderPriceApprovals.filter(
    (a) => a.status === 'PENDING_APPROVAL'
  ).length;

  const summary: DashboardSummary = {
    pendingBookings,
    pendingPurchases,
    cancellationRequests,
    pendingCustomRequests,
    recurringOrderRequests,
    lowStockProducts,
    sourcingExceptions,
    pendingPriceApprovals,
    recentActivity: store.auditLogs.slice(0, 12),
  };

  return NextResponse.json(summary);
}
