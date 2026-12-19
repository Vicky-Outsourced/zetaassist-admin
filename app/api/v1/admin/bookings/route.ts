import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { loadEntityMetaMap } from '@/lib/db/entity-meta';
import { prisma, paginateList } from '@/lib/db/store';
import { mapPrismaBookingToRecord, mapPrismaPriceApprovalToRecord } from '@/lib/db/mappers';

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(req.url);
  const search = (searchParams.get('search') || '').trim().toLowerCase();
  const status = searchParams.get('status') || '';
  const serviceId = searchParams.get('serviceId') || '';
  const storeId = searchParams.get('storeId') || '';
  const date = searchParams.get('date') || '';
  const cancellationParam = searchParams.get('cancellation');
  const cancellationOnly = cancellationParam === 'PENDING' || cancellationParam === 'REQUESTED';

  const [bookings, metas, services, stores] = await Promise.all([
    prisma.booking.findMany({
      include: {
        customer: true,
        service: true,
        store: true,
        cancellationRequests: { orderBy: { createdAt: 'desc' }, take: 1 },
        storePriceApprovals: {
          where: { status: 'PENDING' },
          orderBy: { createdAt: 'desc' },
        },
      },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.adminEntityMeta.findMany({ where: { entityType: 'BOOKING' } }),
    prisma.service.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    prisma.store.findMany({ select: { id: true, name: true }, orderBy: { name: 'asc' } }),
  ]);

  const metaMap = new Map(metas.map((m) => [m.entityId, (m.payload ?? {}) as Record<string, unknown>]));
  const approvalIds = bookings
    .map((b) => b.storePriceApprovals[0]?.id)
    .filter((aid): aid is string => Boolean(aid));
  const approvalMetas = await loadEntityMetaMap(prisma, 'STORE_PRICE_APPROVAL', approvalIds);

  const enriched = bookings
    .map((raw) => {
      const b = mapPrismaBookingToRecord(raw, metaMap.get(raw.id));
      const pendingRaw = raw.storePriceApprovals[0] ?? null;
      const pendingApproval = pendingRaw
        ? mapPrismaPriceApprovalToRecord(pendingRaw, approvalMetas.get(pendingRaw.id))
        : null;
      return {
        ...b,
        customerName: raw.customer?.name || 'Unknown Customer',
        customerMobile: raw.customer?.mobile || '',
        serviceName: raw.service?.name || raw.serviceNameSnapshot || 'Unknown Service',
        confirmationMode: 'MANUAL_REVIEW',
        storeName: raw.store?.name || raw.storeNameSnapshot || 'Unassigned',
        storeCode: raw.store?.code || null,
        pendingApproval,
      };
    })
    .filter((b) => {
      if (status && status !== 'ALL' && b.status !== status) return false;
      if (serviceId && serviceId !== 'ALL' && b.serviceId !== serviceId) return false;
      if (storeId && storeId !== 'ALL' && b.storeId !== storeId) return false;
      if (date && b.bookingDate !== date) return false;
      if (cancellationOnly && b.cancellationRequest !== 'PENDING') return false;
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
      services,
      stores,
    },
  });
}
