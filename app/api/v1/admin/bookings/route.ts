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
  const status = searchParams.get('status') || '';
  const serviceId = searchParams.get('serviceId') || '';
  const storeId = searchParams.get('storeId') || '';
  const date = searchParams.get('date') || '';
  const cancellationOnly = searchParams.get('cancellation') === 'REQUESTED';

  const enriched = store.bookings
    .map((b) => {
      const customer = store.customers.find((c) => c.id === b.customerId);
      const service = store.services.find((s) => s.id === b.serviceId);
      const st = b.storeId ? store.stores.find((s) => s.id === b.storeId) : null;
      const pendingApproval = b.pendingApprovalId
        ? store.orderPriceApprovals.find(
            (a) => a.id === b.pendingApprovalId && a.status === 'PENDING_APPROVAL'
          ) ?? null
        : null;
      return {
        ...b,
        customerName: customer?.name || 'Unknown Customer',
        customerMobile: customer?.mobile || '',
        serviceName: service?.name || 'Unknown Service',
        confirmationMode: service?.confirmationMode || 'MANUAL_REVIEW',
        storeName: st?.name || 'Unassigned',
        storeCode: st?.code || null,
        pendingApproval,
      };
    })
    .filter((b) => {
      if (status && status !== 'ALL' && b.status !== status) return false;
      if (serviceId && serviceId !== 'ALL' && b.serviceId !== serviceId) return false;
      if (storeId && storeId !== 'ALL' && b.storeId !== storeId) return false;
      if (date && b.bookingDate !== date) return false;
      if (cancellationOnly && b.cancellationRequest !== 'REQUESTED') return false;
      if (!search) return true;
      return (
        b.reference.toLowerCase().includes(search) ||
        b.customerName.toLowerCase().includes(search) ||
        b.customerMobile.toLowerCase().includes(search) ||
        b.serviceName.toLowerCase().includes(search)
      );
    });

  return NextResponse.json({
    ...paginateList(enriched, searchParams.get('page'), searchParams.get('pageSize')),
    filters: {
      services: store.services.map((s) => ({ id: s.id, name: s.name })),
      stores: store.stores.map((s) => ({ id: s.id, name: s.name })),
    },
  });
}
