import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { prisma, paginateList } from '@/lib/db/store';
import { mapPrismaCustomRequestToRecord } from '@/lib/db/mappers';

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(req.url);
  const search = (searchParams.get('search') || '').trim().toLowerCase();
  const status = searchParams.get('status') || '';
  const date = searchParams.get('date') || '';
  const pendingOnly = searchParams.get('pending') === 'true';

  const [customRequests, metas] = await Promise.all([
    prisma.customRequest.findMany({
      include: { customer: true },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.adminEntityMeta.findMany({ where: { entityType: 'CUSTOM_REQUEST' } }),
  ]);

  const metaMap = new Map(metas.map((m) => [m.entityId, (m.payload ?? {}) as Record<string, unknown>]));

  const enriched = customRequests
    .map((raw) => {
      const cr = mapPrismaCustomRequestToRecord(raw, metaMap.get(raw.id));
      return {
        ...cr,
        customerName: raw.customer?.name || 'Unknown Customer',
        customerMobile: raw.customer?.mobile || '',
      };
    })
    .filter((cr) => {
      if (pendingOnly && cr.status !== 'PENDING_CONFIRMATION') {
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
