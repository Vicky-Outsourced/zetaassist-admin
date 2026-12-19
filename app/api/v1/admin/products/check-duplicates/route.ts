import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { prisma } from '@/lib/db/prisma';
import { findPotentialDuplicateProducts } from '@/lib/services/catalog-duplicates';
import { loadOfferingsContextFromPrisma } from '@/lib/services/offerings';
import { productDuplicateCheckSchema } from '@/lib/validations/schemas';

export async function POST(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  const parsed = productDuplicateCheckSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid duplicate check payload.' },
      { status: 400 }
    );
  }

  const db = await loadOfferingsContextFromPrisma(prisma);
  const mrpValueNum =
    parsed.data.mrpValue === null || parsed.data.mrpValue === undefined
      ? null
      : Number(parsed.data.mrpValue);

  const matches = findPotentialDuplicateProducts(db, {
    name: parsed.data.name,
    categoryId: parsed.data.categoryId,
    brand: parsed.data.brand,
    variant: parsed.data.variant,
    unitLabel: parsed.data.unitLabel,
    packSize: parsed.data.packSize,
    mrpValue: Number.isFinite(mrpValueNum) ? mrpValueNum : null,
    excludeProductId: parsed.data.excludeProductId,
  });

  return NextResponse.json({ matches });
}
