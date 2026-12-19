import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { getStore, paginateList } from '@/lib/db/store';
import { adjustProductStock, BusinessRuleError } from '@/lib/services/operations';
import { stockAdjustmentSchema } from '@/lib/validations/schemas';

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const db = getStore();
  const { searchParams } = new URL(req.url);
  const search = (searchParams.get('search') || '').trim().toLowerCase();
  const filter = searchParams.get('filter') || 'ALL';

  const items = db.products
    .map((p) => {
      const cat = db.productCategories.find((c) => c.id === p.categoryId);
      const stockState = !p.trackInventory
        ? 'UNTRACKED'
        : p.stockQuantity === 0
        ? 'OUT_OF_STOCK'
        : p.stockQuantity <= p.lowStockThreshold
        ? 'LOW_STOCK'
        : 'IN_STOCK';
      return {
        ...p,
        categoryName: cat?.name || 'Uncategorized',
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
    history: db.stockAdjustments.slice(0, 50),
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
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof BusinessRuleError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Failed to adjust inventory.' }, { status: 500 });
  }
}
