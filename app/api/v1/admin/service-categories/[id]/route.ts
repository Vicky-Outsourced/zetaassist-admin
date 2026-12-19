import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { prisma } from '@/lib/db/prisma';
import { recordAuditLog } from '@/lib/services/audit';
import { categorySchema } from '@/lib/validations/schemas';
import type { ServiceCategoryRecord } from '@/types';

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const target = await prisma.serviceCategory.findUnique({ where: { id } });
  if (!target) {
    return NextResponse.json({ error: 'Service category not found.' }, { status: 404 });
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  const prev = { name: target.name, isActive: target.isActive, displayOrder: target.displayOrder };
  let updatedRow;
  if (Object.keys(body).length === 1 && typeof body.isActive === 'boolean') {
    updatedRow = await prisma.serviceCategory.update({
      where: { id },
      data: { isActive: body.isActive },
    });
  } else {
    const parsed = categorySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Invalid category update.' },
        { status: 400 }
      );
    }
    const dup = await prisma.serviceCategory.findFirst({
      where: { id: { not: id }, name: { equals: parsed.data.name, mode: 'insensitive' } },
    });
    if (dup) {
      return NextResponse.json(
        { error: 'A service category with this name already exists.' },
        { status: 409 }
      );
    }
    updatedRow = await prisma.serviceCategory.update({
      where: { id },
      data: {
        name: parsed.data.name,
        description: parsed.data.description,
        displayOrder: parsed.data.displayOrder,
        isActive: parsed.data.isActive,
      },
    });
  }

  const category: ServiceCategoryRecord = {
    id: updatedRow.id,
    name: updatedRow.name,
    description: updatedRow.description ?? '',
    imageUrl: '',
    displayOrder: updatedRow.displayOrder,
    isActive: updatedRow.isActive,
    createdAt: updatedRow.createdAt.toISOString(),
    updatedAt: updatedRow.updatedAt.toISOString(),
  };

  await recordAuditLog({
    actorAdminId: auth.admin.id,
    actorName: auth.admin.name,
    actorRole: auth.admin.role,
    action: 'SERVICE_CATEGORY_UPDATED',
    module: 'Service Categories',
    recordId: category.id,
    previousValue: prev,
    updatedValue: { name: category.name, isActive: category.isActive, displayOrder: category.displayOrder },
  });

  return NextResponse.json({ category });
}
