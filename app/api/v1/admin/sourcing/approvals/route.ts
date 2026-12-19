import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { paginateList } from '@/lib/db/store';
import { ensureOrderSourcingInitialized, loadSourcingContext } from '@/lib/services/order-sourcing';

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const db = await loadSourcingContext();
  ensureOrderSourcingInitialized(db, { emitHistory: false });

  const { searchParams } = new URL(req.url);
  const status = searchParams.get('status') || '';
  const entityType = searchParams.get('entityType') || '';
  const search = (searchParams.get('search') || '').trim().toLowerCase();

  const filtered = db.orderPriceApprovals.filter((a) => {
    if (status && status !== 'ALL' && a.status !== status) return false;
    if (entityType && entityType !== 'ALL' && a.entityType !== entityType) return false;
    if (!search) return true;
    return (
      a.orderReference.toLowerCase().includes(search) ||
      a.itemName.toLowerCase().includes(search) ||
      a.targetStoreCode.toLowerCase().includes(search) ||
      a.targetStoreName.toLowerCase().includes(search) ||
      (a.previousStoreCode ?? '').toLowerCase().includes(search)
    );
  });

  const pendingCount = db.orderPriceApprovals.filter(
    (a) => a.status === 'PENDING_APPROVAL'
  ).length;

  return NextResponse.json({
    ...paginateList(filtered, searchParams.get('page'), searchParams.get('pageSize') || '20'),
    pendingCount,
  });
}
