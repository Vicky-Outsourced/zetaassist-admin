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
  const date = searchParams.get('date') || '';
  const pendingOnly = searchParams.get('pending') === 'true';

  const enriched = store.customRequests
    .map((cr) => {
      const customer = store.customers.find((c) => c.id === cr.customerId);
      return {
        ...cr,
        customerName: customer?.name || 'Unknown Customer',
        customerMobile: customer?.mobile || '',
      };
    })
    .filter((cr) => {
      if (pendingOnly && cr.status !== 'SUBMITTED' && cr.status !== 'UNDER_REVIEW') {
        return false;
      }
      if (status && status !== 'ALL' && cr.status !== status) return false;
      if (date && !cr.createdAt.startsWith(date)) return false;
      if (!search) return true;
      return (
        cr.reference.toLowerCase().includes(search) ||
        cr.customerName.toLowerCase().includes(search) ||
        cr.description.toLowerCase().includes(search)
      );
    });

  return NextResponse.json(
    paginateList(enriched, searchParams.get('page'), searchParams.get('pageSize'))
  );
}
