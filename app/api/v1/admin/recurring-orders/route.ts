import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { getStore, paginateList } from '@/lib/db/store';

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const store = getStore();
  const { searchParams } = new URL(req.url);
  const search = (searchParams.get('search') || '').trim().toLowerCase();
  const status = searchParams.get('status') || '';
  const schedule = searchParams.get('schedule') || '';
  const requestsOnly = searchParams.get('pendingRequest') === 'true';

  const enriched = store.recurringOrders
    .map((r) => {
      const customer = store.customers.find((c) => c.id === r.customerId);
      const relatedPurchases = store.purchases.filter((p) => p.recurringOrderId === r.id);
      return {
        ...r,
        customerName: customer?.name || 'Unknown Customer',
        customerMobile: customer?.mobile || '',
        relatedPurchasesCount: relatedPurchases.length,
      };
    })
    .filter((r) => {
      if (status && status !== 'ALL' && r.status !== status) return false;
      if (schedule && schedule !== 'ALL' && r.schedule !== schedule) return false;
      if (requestsOnly && r.pendingRequest === 'NONE') return false;
      if (!search) return true;
      return (
        r.reference.toLowerCase().includes(search) ||
        r.customerName.toLowerCase().includes(search) ||
        r.customerMobile.toLowerCase().includes(search)
      );
    });

  return NextResponse.json(
    paginateList(enriched, searchParams.get('page'), searchParams.get('pageSize'))
  );
}
