import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { prisma } from '@/lib/db/prisma';
import { paginateList } from '@/lib/db/store';
import { recordAuditLog } from '@/lib/services/audit';
import { categorySchema } from '@/lib/validations/schemas';
import type { ProductCategoryRecord } from '@/types';

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(req.url);
  const search = (searchParams.get('search') || '').trim().toLowerCase();
  const status = searchParams.get('status') || '';

  const [cats, prodCounts] = await Promise.all([
    prisma.productCategory.findMany({ orderBy: { displayOrder: 'asc' } }),
    prisma.product.groupBy({ by: ['categoryId'], _count: { _all: true } }),
  ]);
  const countMap = new Map(prodCounts.map((c) => [c.categoryId, c._count._all]));

  const sorted = cats
    .map((c) => ({
      id: c.id,
      name: c.name,
      description: c.description ?? '',
      imageUrl: '',
      displayOrder: c.displayOrder,
      isActive: c.isActive,
      createdAt: c.createdAt.toISOString(),
      updatedAt: c.updatedAt.toISOString(),
      productCount: countMap.get(c.id) ?? 0,
    }))
    .filter((cat) => {
      if (status === 'ACTIVE' && !cat.isActive) return false;
      if (status === 'INACTIVE' && cat.isActive) return false;
      if (!search) return true;
      return (
        cat.name.toLowerCase().includes(search) ||
        cat.description.toLowerCase().includes(search)
      );
    });

  return NextResponse.json(
    paginateList(sorted, searchParams.get('page'), searchParams.get('pageSize'))
  );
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

  const parsed = categorySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid category details.' },
      { status: 400 }
    );
  }

  const existing = await prisma.productCategory.findFirst({
    where: { name: { equals: parsed.data.name, mode: 'insensitive' } },
  });
  if (existing) {
    return NextResponse.json(
      { error: 'A product category with this name already exists.' },
      { status: 409 }
    );
  }

  const row = await prisma.productCategory.create({
    data: {
      name: parsed.data.name,
      description: parsed.data.description,
      displayOrder: parsed.data.displayOrder,
      isActive: parsed.data.isActive,
    },
  });

  const created: ProductCategoryRecord = {
    id: row.id,
    name: row.name,
    description: row.description ?? '',
    imageUrl: parsed.data.imageUrl ?? null,
    displayOrder: row.displayOrder,
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };

  await recordAuditLog({
    actorAdminId: auth.admin.id,
    actorName: auth.admin.name,
    actorRole: auth.admin.role,
    action: 'PRODUCT_CATEGORY_CREATED',
    module: 'Product Categories',
    recordId: created.id,
    updatedValue: { name: created.name, displayOrder: created.displayOrder },
  });

  return NextResponse.json({ category: created }, { status: 201 });
}
