import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { mapPrismaOfferingAuditToRecord } from '@/lib/db/mappers';
import { prisma } from '@/lib/db/prisma';
import { paginateList } from '@/lib/db/store';
import { OFFERING_HISTORY_SNAPSHOT_LIMIT } from '@/lib/services/offerings';

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(req.url);
  const offeringType = searchParams.get('offeringType') || '';
  const storeId = searchParams.get('storeId') || '';
  const offeringId = searchParams.get('offeringId') || '';
  const eventType = searchParams.get('eventType') || '';
  const search = (searchParams.get('search') || '').trim().toLowerCase();

  const [rows, stores] = await Promise.all([
    prisma.adminOfferingAuditHistory.findMany({
      orderBy: { createdAt: 'desc' },
      take: OFFERING_HISTORY_SNAPSHOT_LIMIT,
    }),
    prisma.store.findMany({ select: { id: true, name: true, code: true }, orderBy: { code: 'asc' } }),
  ]);

  const mapped = rows.map(mapPrismaOfferingAuditToRecord);

  const filtered = mapped.filter((entry) => {
    if (offeringType && offeringType !== 'ALL' && entry.offeringType !== offeringType) return false;
    if (storeId && storeId !== 'ALL' && entry.storeId !== storeId) return false;
    if (offeringId && offeringId !== entry.offeringId) return false;
    if (eventType && eventType !== 'ALL' && entry.eventType !== eventType) return false;
    if (!search) return true;
    return (
      entry.itemName.toLowerCase().includes(search) ||
      entry.storeCode.toLowerCase().includes(search) ||
      entry.actorName.toLowerCase().includes(search) ||
      (entry.reason && entry.reason.toLowerCase().includes(search))
    );
  });

  const eventTypes = Array.from(new Set(mapped.map((h) => h.eventType))).sort();

  return NextResponse.json({
    ...paginateList(filtered, searchParams.get('page'), searchParams.get('pageSize') || '25'),
    snapshotLimit: OFFERING_HISTORY_SNAPSHOT_LIMIT,
    snapshotWindowBounded: true,
    options: {
      stores,
      eventTypes,
    },
  });
}
