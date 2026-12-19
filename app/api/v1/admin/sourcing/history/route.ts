import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { paginateList } from '@/lib/db/store';
import {
  ensureOrderSourcingInitialized,
  loadSourcingContext,
  ORDER_SOURCING_HISTORY_SNAPSHOT_LIMIT,
} from '@/lib/services/order-sourcing';

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const db = await loadSourcingContext();
  ensureOrderSourcingInitialized(db, { emitHistory: false });

  const { searchParams } = new URL(req.url);
  const entityType = searchParams.get('entityType') || '';
  const purchaseId = searchParams.get('purchaseId') || '';
  const bookingId = searchParams.get('bookingId') || '';
  const eventType = searchParams.get('eventType') || '';
  const search = (searchParams.get('search') || '').trim().toLowerCase();

  const filtered = db.orderSourcingHistory.filter((h) => {
    if (entityType && entityType !== 'ALL' && h.entityType !== entityType) return false;
    if (purchaseId && h.purchaseId !== purchaseId) return false;
    if (bookingId && h.bookingId !== bookingId) return false;
    if (eventType && eventType !== 'ALL' && h.eventType !== eventType) return false;
    if (!search) return true;
    return (
      h.orderReference.toLowerCase().includes(search) ||
      (h.purchaseItemRef ?? '').toLowerCase().includes(search) ||
      (h.previousStoreCode ?? '').toLowerCase().includes(search) ||
      (h.newStoreCode ?? '').toLowerCase().includes(search) ||
      h.actorName.toLowerCase().includes(search) ||
      (h.reason ?? '').toLowerCase().includes(search)
    );
  });

  return NextResponse.json({
    ...paginateList(filtered, searchParams.get('page'), searchParams.get('pageSize') || '25'),
    snapshotLimit: ORDER_SOURCING_HISTORY_SNAPSHOT_LIMIT,
    totalStoredCount: db.orderSourcingHistory.length,
  });
}
