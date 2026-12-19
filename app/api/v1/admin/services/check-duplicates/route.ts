import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { prisma } from '@/lib/db/prisma';
import { findPotentialDuplicateServices } from '@/lib/services/catalog-duplicates';
import { loadOfferingsContextFromPrisma } from '@/lib/services/offerings';
import { serviceDuplicateCheckSchema } from '@/lib/validations/schemas';

export async function POST(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  const parsed = serviceDuplicateCheckSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid duplicate check payload.' },
      { status: 400 }
    );
  }

  const db = await loadOfferingsContextFromPrisma(prisma);
  const matches = findPotentialDuplicateServices(db, {
    name: parsed.data.name,
    categoryId: parsed.data.categoryId,
    scope: parsed.data.scope,
    inclusions: parsed.data.inclusions,
    exclusions: parsed.data.exclusions,
    durationMinutes: parsed.data.durationMinutes,
    conditions: parsed.data.conditions ?? null,
    excludeServiceId: parsed.data.excludeServiceId,
  });

  return NextResponse.json({ matches });
}
