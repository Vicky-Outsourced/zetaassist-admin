import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { prisma } from '@/lib/db/prisma';
import { recordAuditLog } from '@/lib/services/audit';
import {
  buildPublicMediaUrl,
  findExistingPublicAssetIds,
  resolveAssetId,
} from '@/lib/services/media-storage';
import { categorySchema } from '@/lib/validations/schemas';
import type { ProductCategoryRecord } from '@/types';

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const target = await prisma.productCategory.findUnique({ where: { id } });
  if (!target) {
    return NextResponse.json({ error: 'Product category not found.' }, { status: 404 });
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  const prev = {
    name: target.name,
    isActive: target.isActive,
    displayOrder: target.displayOrder,
    imageAssetId: target.imageAssetId,
  };
  let updatedRow;
  if (Object.keys(body).length === 1 && typeof body.isActive === 'boolean') {
    updatedRow = await prisma.productCategory.update({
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

    const rawImageRef = parsed.data.imageAssetId ?? parsed.data.imageUrl;
    const requestedAssetId = rawImageRef ? resolveAssetId(rawImageRef) : null;
    if (parsed.data.imageAssetId && !requestedAssetId) {
      return NextResponse.json({ error: 'Invalid image asset identifier.' }, { status: 400 });
    }
    if (requestedAssetId) {
      const existingAssets = await findExistingPublicAssetIds([requestedAssetId]);
      if (!existingAssets.has(requestedAssetId)) {
        return NextResponse.json(
          { error: 'Selected image asset does not exist or is not public.' },
          { status: 400 }
        );
      }
    }

    const dup = await prisma.productCategory.findFirst({
      where: { id: { not: id }, name: { equals: parsed.data.name, mode: 'insensitive' } },
    });
    if (dup) {
      return NextResponse.json(
        { error: 'A product category with this name already exists.' },
        { status: 409 }
      );
    }
    updatedRow = await prisma.productCategory.update({
      where: { id },
      data: {
        name: parsed.data.name,
        description: parsed.data.description,
        imageAssetId: requestedAssetId,
        displayOrder: parsed.data.displayOrder,
        isActive: parsed.data.isActive,
      },
    });
  }

  const category: ProductCategoryRecord = {
    id: updatedRow.id,
    name: updatedRow.name,
    description: updatedRow.description ?? '',
    imageAssetId: updatedRow.imageAssetId ?? null,
    imageUrl: updatedRow.imageAssetId ? buildPublicMediaUrl({ id: updatedRow.imageAssetId }) : '',
    displayOrder: updatedRow.displayOrder,
    isActive: updatedRow.isActive,
    createdAt: updatedRow.createdAt.toISOString(),
    updatedAt: updatedRow.updatedAt.toISOString(),
  };

  await recordAuditLog({
    actorAdminId: auth.admin.id,
    actorName: auth.admin.name,
    actorRole: auth.admin.role,
    action: 'PRODUCT_CATEGORY_UPDATED',
    module: 'Product Categories',
    recordId: category.id,
    previousValue: prev,
    updatedValue: {
      name: category.name,
      isActive: category.isActive,
      displayOrder: category.displayOrder,
      imageAssetId: category.imageAssetId,
    },
  });

  return NextResponse.json({ category });
}
