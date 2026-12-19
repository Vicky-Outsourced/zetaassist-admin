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

  const filtered = store.customers
    .filter((c) => {
      if (status && status !== 'ALL' && c.status !== status) return false;
      if (!search) return true;
      return (
        c.name.toLowerCase().includes(search) ||
        c.mobile.toLowerCase().includes(search) ||
        (c.email && c.email.toLowerCase().includes(search))
      );
    })
    .map((c) => ({
      ...c,
      bookingCount: store.bookings.filter((b) => b.customerId === c.id).length,
      purchaseCount: store.purchases.filter((p) => p.customerId === c.id).length,
      recurringCount: store.recurringOrders.filter((r) => r.customerId === c.id).length,
    }));

  return NextResponse.json(
    paginateList(filtered, searchParams.get('page'), searchParams.get('pageSize'))
  );
}
