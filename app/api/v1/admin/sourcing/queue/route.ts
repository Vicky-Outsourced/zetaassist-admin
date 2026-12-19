import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { paginateList } from '@/lib/db/store';
import { buildSourcingQueue, loadSourcingContext } from '@/lib/services/order-sourcing';

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const db = await loadSourcingContext();
  const { searchParams } = new URL(req.url);
  const entityType = searchParams.get('entityType') || '';
  const sourcingStatus = searchParams.get('sourcingStatus') || '';
  const reconciliationStatus = searchParams.get('reconciliationStatus') || '';
  const search = (searchParams.get('search') || '').trim().toLowerCase();

  const allItems = buildSourcingQueue(db);

  const summary = {
    totalItems: allItems.length,
    unassignedCount: allItems.filter((i) => i.sourcingStatus === 'UNASSIGNED').length,
    unavailableCount: allItems.filter((i) => i.sourcingStatus === 'SOURCE_UNAVAILABLE').length,
    pendingApprovalCount: allItems.filter(
      (i) => i.sourcingStatus === 'PENDING_PRICE_APPROVAL' || Boolean(i.pendingApprovalId)
    ).length,
    pendingReconciliationCount: new Set(
      allItems
        .filter(
          (i) =>
            i.entityType === 'PURCHASE_ITEM' &&
            i.reconciliationStatus === 'PENDING_RECONCILIATION'
        )
        .map((i) => i.orderId)
    ).size,
  };

  const filtered = allItems.filter((item) => {
    if (entityType && entityType !== 'ALL' && item.entityType !== entityType) {
      return false;
    }
    if (sourcingStatus && sourcingStatus !== 'ALL' && item.sourcingStatus !== sourcingStatus) {
      return false;
    }
    if (
      reconciliationStatus &&
      reconciliationStatus !== 'ALL' &&
      item.reconciliationStatus !== reconciliationStatus
    ) {
      return false;
    }
    if (!search) return true;
    return (
      item.orderReference.toLowerCase().includes(search) ||
      item.itemName.toLowerCase().includes(search) ||
      item.customerName.toLowerCase().includes(search) ||
      item.customerMobile.toLowerCase().includes(search) ||
      (item.currentStoreCode ?? '').toLowerCase().includes(search) ||
      (item.currentStoreName ?? '').toLowerCase().includes(search)
    );
  });

  return NextResponse.json({
    ...paginateList(filtered, searchParams.get('page'), searchParams.get('pageSize') || '20'),
    summary,
  });
}
