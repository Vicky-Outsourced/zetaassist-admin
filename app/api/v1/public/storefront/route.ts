import { NextResponse } from 'next/server';
import { loadEntityMetaMap } from '@/lib/db/entity-meta';
import { prisma } from '@/lib/db/prisma';
import { mapPostgresError } from '@/lib/db/store';

export async function GET() {
  try {
    const now = new Date();
    const [
      activeStores,
      productCategories,
      products,
      serviceCategories,
      services,
      banners,
      offers,
      faqs,
      supportConfig,
      settingsRow,
    ] = await Promise.all([
      prisma.store.findMany({ where: { status: 'ACTIVE' }, orderBy: { code: 'asc' } }),
      prisma.productCategory.findMany({ where: { isActive: true }, orderBy: { displayOrder: 'asc' } }),
      prisma.product.findMany({ where: { isActive: true, isAvailable: true } }),
      prisma.serviceCategory.findMany({ where: { isActive: true }, orderBy: { displayOrder: 'asc' } }),
      prisma.service.findMany({ where: { isActive: true } }),
      prisma.promotionalBanner.findMany({ where: { isActive: true }, orderBy: { displayOrder: 'asc' } }),
      prisma.offer.findMany({
        where: {
          isActive: true,
          isPublished: true,
          startDate: { lte: now },
          endDate: { gte: now },
        },
      }),
      prisma.fAQ.findMany({ where: { isActive: true }, orderBy: { displayOrder: 'asc' } }),
      prisma.supportConfiguration.findUnique({ where: { singletonKey: 'GLOBAL' } }),
      prisma.adminSettings.findUnique({ where: { singletonKey: 'GLOBAL' } }),
    ]);

    const storeMetas = await loadEntityMetaMap(
      prisma,
      'STORE',
      activeStores.map((s) => s.id)
    );

    const activeProdCatIds = new Set(productCategories.map((c) => c.id));
    const activeSrvCatIds = new Set(serviceCategories.map((c) => c.id));
    const settingsPayload = (settingsRow?.payload ?? {}) as Record<string, unknown>;

    return NextResponse.json({
      stores: activeStores.map((s) => {
        const meta = storeMetas.get(s.id);
        return {
          id: s.id,
          name: s.name,
          code: s.code,
          branchArea: s.branchArea,
          address: typeof meta?.address === 'string' ? meta.address : '',
        };
      }),
      productCategories,
      products: products.filter((p) => activeProdCatIds.has(p.categoryId)),
      serviceCategories,
      services: services.filter((s) => activeSrvCatIds.has(s.categoryId)),
      banners,
      offers,
      faqs,
      contactInfo: supportConfig,
      deliveryRules: {
        defaultPerishableCutoffIst: settingsPayload.defaultPerishableCutoffIst ?? '20:30',
      },
    });
  } catch (error) {
    const mapped = mapPostgresError(error);
    return NextResponse.json({ error: mapped.error }, { status: mapped.httpStatus });
  }
}
