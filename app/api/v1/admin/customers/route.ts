import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { prisma } from '@/lib/db/prisma';
import { paginateList } from '@/lib/db/store';

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(req.url);
  const search = (searchParams.get('search') || '').trim().toLowerCase();
  const status = searchParams.get('status') || '';

  const [customers, bCounts, pCounts, rCounts] = await Promise.all([
    prisma.customer.findMany({
      include: { addresses: true },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.booking.groupBy({ by: ['customerId'], _count: { _all: true } }),
    prisma.purchase.groupBy({ by: ['customerId'], _count: { _all: true } }),
    prisma.recurringOrder.groupBy({ by: ['customerId'], _count: { _all: true } }),
  ]);

  const bMap = new Map(bCounts.map((x) => [x.customerId, x._count._all]));
  const pMap = new Map(pCounts.map((x) => [x.customerId, x._count._all]));
  const rMap = new Map(rCounts.map((x) => [x.customerId, x._count._all]));

  const filtered = customers
    .map((c) => {
      const cStatus: 'ACTIVE' | 'INACTIVE' = c.deletedAt ? 'INACTIVE' : 'ACTIVE';
      return {
        id: c.id,
        name: c.name,
        email: c.email,
        mobile: c.mobile ?? '',
        status: cStatus,
        addresses: c.addresses.map((a) => ({
          id: a.id,
          label: a.label,
          fullAddress: a.fullAddress,
          city: '',
          pincode: '',
          isDefault: a.isDefault,
        })),
        createdAt: c.createdAt.toISOString(),
        bookingCount: bMap.get(c.id) ?? 0,
        purchaseCount: pMap.get(c.id) ?? 0,
        recurringCount: rMap.get(c.id) ?? 0,
      };
    })
    .filter((c) => {
      if (status && status !== 'ALL' && c.status !== status) return false;
      if (!search) return true;
      return (
        c.name.toLowerCase().includes(search) ||
        c.mobile.toLowerCase().includes(search) ||
        (c.email && c.email.toLowerCase().includes(search))
      );
    });

  return NextResponse.json(
    paginateList(filtered, searchParams.get('page'), searchParams.get('pageSize'))
  );
}
