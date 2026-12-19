import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { loadEntityMetaMap } from '@/lib/db/entity-meta';
import { prisma, paginateList } from '@/lib/db/store';
import {
  mapPrismaPriceApprovalToRecord,
  mapPrismaPurchaseItemSourceToRecord,
  mapPrismaPurchaseToRecord,
} from '@/lib/db/mappers';

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(req.url);
  const search = (searchParams.get('search') || '').trim().toLowerCase();
  const fulfilmentStatus = searchParams.get('fulfilmentStatus') || '';
  const paymentStatus = searchParams.get('paymentStatus') || '';
  const reconciliationStatus = searchParams.get('reconciliationStatus') || '';
  const date = searchParams.get('date') || '';
  const cancellationParam = searchParams.get('cancellation');
  const cancellationOnly = cancellationParam === 'PENDING' || cancellationParam === 'REQUESTED';
  const fulfilmentQueueOnly = searchParams.get('queue') === 'ACTIVE';
  const pendingOnly = searchParams.get('pending') === 'true';

  const [purchases, metas, reconciliations, itemSources, approvals, settingsRow] =
    await Promise.all([
      prisma.purchase.findMany({
        include: {
          customer: true,
          store: true,
          cancellationRequests: { orderBy: { createdAt: 'desc' }, take: 1 },
        },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.adminEntityMeta.findMany({ where: { entityType: 'PURCHASE' } }),
      prisma.adminPurchasePaymentReconciliation.findMany(),
      prisma.adminPurchaseItemSource.findMany(),
      prisma.storePriceApproval.findMany({
        where: { scope: 'PURCHASE' },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.adminSettings.findFirst(),
    ]);

  const metaMap = new Map(metas.map((m) => [m.entityId, (m.payload ?? {}) as Record<string, unknown>]));
  const recMap = new Map(reconciliations.map((r) => [r.purchaseId, r]));
  const approvalMetas = await loadEntityMetaMap(
    prisma,
    'STORE_PRICE_APPROVAL',
    approvals.map((a) => a.id)
  );

  const enriched = purchases
    .map((raw) => {
      const p = mapPrismaPurchaseToRecord(raw, metaMap.get(raw.id), recMap.get(raw.id));
      const sources = itemSources
        .filter((s) => s.purchaseId === raw.id)
        .map(mapPrismaPurchaseItemSourceToRecord);
      const priceApprovals = approvals
        .filter((a) => a.purchaseId === raw.id)
        .map((a) => mapPrismaPriceApprovalToRecord(a, approvalMetas.get(a.id)));

      return {
        ...p,
        originalTotalAmount: p.originalTotalAmount ?? p.totalAmount,
        revisedAcceptedTotalAmount: p.revisedAcceptedTotalAmount ?? p.totalAmount,
        itemSources: sources,
        priceApprovals,
        customerName: raw.customer?.name || 'Unknown Customer',
        customerMobile: raw.customer?.mobile || '',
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
      if (cancellationOnly && p.cancellationRequest !== 'PENDING') return false;
      if (!search) return true;
      return (
        p.reference.toLowerCase().includes(search) ||
        p.customerName.toLowerCase().includes(search) ||
        p.customerMobile.toLowerCase().includes(search)
      );
    });

  const settingsPayload = ((settingsRow?.payload ?? {}) as Record<string, unknown>) || {};
  return NextResponse.json({
    ...paginateList(enriched, searchParams.get('page'), searchParams.get('pageSize')),
    deliveryConfig: {
      deliveryWindowStart:
        typeof settingsPayload.deliveryWindowStart === 'string'
          ? settingsPayload.deliveryWindowStart
          : '07:00',
      deliveryWindowEnd:
        typeof settingsPayload.deliveryWindowEnd === 'string'
          ? settingsPayload.deliveryWindowEnd
          : '21:00',
      perishableCutoffTime:
        typeof settingsPayload.perishableCutoffTime === 'string'
          ? settingsPayload.perishableCutoffTime
          : '18:00',
    },
  });
}
