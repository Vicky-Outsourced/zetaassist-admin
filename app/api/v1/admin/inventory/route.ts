import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { mapPrismaProductToRecord } from '@/lib/db/mappers';
import { prisma } from '@/lib/db/prisma';
import { paginateList } from '@/lib/db/store';
import { adjustProductStock, BusinessRuleError } from '@/lib/services/operations';
import { stockAdjustmentSchema } from '@/lib/validations/schemas';

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(req.url);
  const search = (searchParams.get('search') || '').trim().toLowerCase();
  const filter = searchParams.get('filter') || 'ALL';

  const [products, cats, exts, metas, adjustments] = await Promise.all([
    prisma.product.findMany({ orderBy: { name: 'asc' } }),
    prisma.productCategory.findMany(),
    prisma.adminProductCatalogExt.findMany(),
    prisma.adminEntityMeta.findMany({ where: { entityType: 'PRODUCT' } }),
    prisma.adminStockAdjustment.findMany({ orderBy: { createdAt: 'desc' }, take: 50 }),
  ]);

  const catMap = new Map(cats.map((c) => [c.id, c.name]));
  const extMap = new Map(exts.map((e) => [e.productId, e]));
  const metaMap = new Map(metas.map((m) => [m.entityId, m.payload as Record<string, unknown>]));

  const items = products
    .map((p) => {
      const rec = mapPrismaProductToRecord(p, extMap.get(p.id), metaMap.get(p.id));
      const trackInventory = rec.stockQuantity !== null;
      const qty = rec.stockQuantity ?? 0;
      const threshold = rec.lowStockThreshold ?? 0;
      const stockState = !trackInventory
        ? 'UNTRACKED'
        : qty === 0
        ? 'OUT_OF_STOCK'
        : qty <= threshold
        ? 'LOW_STOCK'
        : 'IN_STOCK';
      return {
        ...rec,
        trackInventory,
        categoryName: catMap.get(p.categoryId) || 'Uncategorized',
        stockState,
      };
    })
    .filter((p) => {
      if (filter === 'TRACKED' && !p.trackInventory) return false;
      if (filter === 'LOW_STOCK' && p.stockState !== 'LOW_STOCK' && p.stockState !== 'OUT_OF_STOCK') {
        return false;
      }
      if (filter === 'OUT_OF_STOCK' && p.stockState !== 'OUT_OF_STOCK') return false;
      if (filter === 'UNTRACKED' && p.trackInventory) return false;
      if (!search) return true;
      return (
        p.name.toLowerCase().includes(search) ||
        p.categoryName.toLowerCase().includes(search)
      );
    });

  return NextResponse.json({
    ...paginateList(items, searchParams.get('page'), searchParams.get('pageSize')),
    history: adjustments.map((a) => ({
      id: a.id,
      productId: a.productId,
      productName: a.productName,
      type: a.delta >= 0 ? 'ADDITION' : 'REDUCTION',
      quantity: Math.abs(a.delta),
      previousStock: a.beforeQty,
      newStock: a.afterQty,
      reason: a.reason,
      actorAdminId: a.actorName,
      actorName: a.actorName,
      createdAt: a.createdAt.toISOString(),
    })),
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  const parsed = stockAdjustmentSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid stock adjustment.' },
      { status: 400 }
    );
  }

  try {
    const result = await adjustProductStock({
      productId: parsed.data.productId,
      type: parsed.data.type,
      quantity: parsed.data.quantity,
      reason: parsed.data.reason,
      actor: auth.admin,
    });
    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    if (err instanceof BusinessRuleError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Failed to adjust stock.' }, { status: 500 });
  }
}
