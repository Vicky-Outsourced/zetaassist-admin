import { NextResponse } from 'next/server';
import { ensureStoreLoaded } from '@/lib/db/store';

// Customer-facing compatibility API (PRD 14.2, 15.4, 19.4, 20.4, 22.2, 30.2):
// Exposes ONLY active, published, currently valid items and active stores.
export async function GET() {
  const db = await ensureStoreLoaded();
  const today = new Date().toISOString().slice(0, 10);

  const activeStores = db.stores.filter((s) => s.isActive);
  const activeProductCategoryIds = new Set(
    db.productCategories.filter((c) => c.isActive).map((c) => c.id)
  );
  const activeServiceCategoryIds = new Set(
    db.serviceCategories.filter((c) => c.isActive).map((c) => c.id)
  );

  const products = db.products.filter(
    (p) =>
      p.isActive &&
      activeProductCategoryIds.has(p.categoryId) &&
      (!p.trackInventory || p.stockQuantity > 0) &&
      p.isAvailable
  );

  const services = db.services.filter(
    (s) => s.isActive && s.isAvailable && activeServiceCategoryIds.has(s.categoryId)
  );

  const banners = db.banners
    .filter((b) => b.status === 'PUBLISHED' && b.startDate <= today && b.endDate >= today)
    .sort((a, b) => a.displayOrder - b.displayOrder);

  const offers = db.offers.filter(
    (o) => o.isActive && o.startDate <= today && o.endDate >= today
  );

  const faqs = db.faqs
    .filter((f) => f.status === 'PUBLISHED')
    .sort((a, b) => a.displayOrder - b.displayOrder);

  return NextResponse.json({
    stores: activeStores.map(({ id, name, code, address, productIds, serviceIds }) => ({
      id,
      name,
      code,
      address,
      productIds,
      serviceIds,
    })),
    productCategories: db.productCategories
      .filter((c) => c.isActive)
      .sort((a, b) => a.displayOrder - b.displayOrder),
    products,
    serviceCategories: db.serviceCategories
      .filter((c) => c.isActive)
      .sort((a, b) => a.displayOrder - b.displayOrder),
    services,
    banners,
    offers,
    faqs,
    contactInfo: db.contactInfo.status === 'PUBLISHED' ? db.contactInfo : null,
    deliveryRules: {
      deliveryWindowStart: db.settings.deliveryWindowStart,
      deliveryWindowEnd: db.settings.deliveryWindowEnd,
      perishableCutoffTime: db.settings.perishableCutoffTime,
    },
  });
}
