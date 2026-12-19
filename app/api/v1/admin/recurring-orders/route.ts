import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { prisma, paginateList } from '@/lib/db/store';
import { mapPrismaRecurringOrderToRecord } from '@/lib/db/mappers';

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(req.url);
  const search = (searchParams.get('search') || '').trim().toLowerCase();
  const status = searchParams.get('status') || '';
  const schedule = searchParams.get('schedule') || '';
  const requestsOnly = searchParams.get('pendingRequest') === 'true';

  const [recurringOrders, metas] = await Promise.all([
    prisma.recurringOrder.findMany({
      include: {
        customer: true,
        product: true,
        deliveries: { orderBy: { deliveryDate: 'desc' } },
        cancellationRequests: { orderBy: { createdAt: 'desc' }, take: 1 },
      },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.adminEntityMeta.findMany({ where: { entityType: 'RECURRING_ORDER' } }),
  ]);

  const metaMap = new Map(metas.map((m) => [m.entityId, (m.payload ?? {}) as Record<string, unknown>]));

  const enriched = recurringOrders
    .map((raw) => {
      const r = mapPrismaRecurringOrderToRecord(raw, metaMap.get(raw.id));
      return {
        ...r,
        customerName: raw.customer?.name || 'Unknown Customer',
        customerMobile: raw.customer?.mobile || '',
        relatedPurchasesCount: raw.deliveries.length,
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
