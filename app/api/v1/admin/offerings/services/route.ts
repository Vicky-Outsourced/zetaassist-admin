import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { prisma } from '@/lib/db/prisma';
import { paginateList } from '@/lib/db/store';
import { buildServiceOfferingView, loadOfferingsContextFromPrisma } from '@/lib/services/offerings';

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const db = await loadOfferingsContextFromPrisma(prisma);
  const { searchParams } = new URL(req.url);
  const storeId = searchParams.get('storeId') || '';
  const categoryId = searchParams.get('categoryId') || '';
  const availability = searchParams.get('availability') || '';
  const search = (searchParams.get('search') || '').trim().toLowerCase();

  const allViews = db.storeServiceOfferings
    .map((o) => buildServiceOfferingView(db, o))
    .filter((v): v is NonNullable<typeof v> => v !== null);

  const filtered = allViews.filter((v) => {
    if (storeId && storeId !== 'ALL' && v.storeId !== storeId) return false;
    if (categoryId && categoryId !== 'ALL' && v.categoryId !== categoryId) return false;
    if (availability && availability !== 'ALL' && v.availabilityStatus !== availability) {
      return false;
    }
    if (!search) return true;
    return (
      v.serviceName.toLowerCase().includes(search) ||
      v.serviceScope.toLowerCase().includes(search) ||
      v.storeName.toLowerCase().includes(search) ||
      v.storeCode.toLowerCase().includes(search) ||
      v.categoryName.toLowerCase().includes(search)
    );
  });

  const stats = {
    total: allViews.length,
    available: allViews.filter((v) => v.availabilityStatus === 'AVAILABLE').length,
    blocked: allViews.filter((v) => !v.isEligibleForPublication).length,
  };

  return NextResponse.json({
    ...paginateList(filtered, searchParams.get('page'), searchParams.get('pageSize') || '20'),
    stats,
    options: {
      stores: db.stores.map((s) => ({ id: s.id, name: s.name, code: s.code, status: s.status })),
      categories: db.serviceCategories.map((c) => ({ id: c.id, name: c.name, isActive: c.isActive })),
    },
  });
}
