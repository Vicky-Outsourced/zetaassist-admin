import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { prisma } from '@/lib/db/prisma';
import { recordAuditLog } from '@/lib/services/audit';
import {
  buildPublicMediaUrl,
  findExistingPublicAssetIds,
  resolveAssetId,
} from '@/lib/services/media-storage';
import { offerSchema } from '@/lib/validations/schemas';
import type { OfferRecord } from '@/types';

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const target = await prisma.offer.findUnique({ where: { id } });
  if (!target) {
    return NextResponse.json({ error: 'Offer not found.' }, { status: 404 });
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  const prev = {
    name: target.title,
    isActive: target.isActive,
    imageAssetId: target.imageAssetId,
  };

  const updated = await prisma.$transaction(async (tx) => {
    let row;
    if (Object.keys(body).length === 1 && typeof body.isActive === 'boolean') {
      row = await tx.offer.update({
        where: { id },
        data: { isActive: body.isActive, isPublished: body.isActive },
        include: { linkedProducts: true, linkedServices: true },
      });
    } else {
      const parsed = offerSchema.safeParse(body);
      if (!parsed.success) {
        return { error: parsed.error.issues[0]?.message || 'Invalid offer update.' };
      }
      if (parsed.data.endDate < parsed.data.startDate) {
        return { error: 'Offer end date must be on or after start date.' };
      }

      const rawImageRef = parsed.data.imageAssetId ?? parsed.data.imageUrl;
      const requestedAssetId = rawImageRef ? resolveAssetId(rawImageRef) : null;
      if (parsed.data.imageAssetId && !requestedAssetId) {
        return { error: 'Invalid image asset identifier.' };
      }
      if (requestedAssetId) {
        const existingAssets = await findExistingPublicAssetIds([requestedAssetId]);
        if (!existingAssets.has(requestedAssetId)) {
          return { error: 'Selected image asset does not exist or is not public.' };
        }
      }

      await tx.offerProduct.deleteMany({ where: { offerId: id } });
      await tx.offerService.deleteMany({ where: { offerId: id } });
      row = await tx.offer.update({
        where: { id },
        data: {
          title: parsed.data.name,
          description: parsed.data.description,
          imageAssetId: requestedAssetId,
          eligibility: parsed.data.eligibility,
          startDate: new Date(`${parsed.data.startDate}T00:00:00.000Z`),
          endDate: new Date(`${parsed.data.endDate}T23:59:59.999Z`),
          isActive: parsed.data.isActive,
          isPublished: parsed.data.isActive,
          linkedProducts: {
            create: parsed.data.applicableProductIds.map((productId) => ({ productId })),
          },
          linkedServices: {
            create: parsed.data.applicableServiceIds.map((serviceId) => ({ serviceId })),
          },
        },
        include: { linkedProducts: true, linkedServices: true },
      });
    }

    const offer: OfferRecord = {
      id: row.id,
      name: row.title,
      description: row.description,
      imageAssetId: row.imageAssetId ?? null,
      imageUrl: row.imageAssetId ? buildPublicMediaUrl({ id: row.imageAssetId }) : null,
      eligibility: row.eligibility ?? '',
      startDate: row.startDate.toISOString().slice(0, 10),
      endDate: row.endDate.toISOString().slice(0, 10),
      applicableProductIds: row.linkedProducts.map((p) => p.productId),
      applicableServiceIds: row.linkedServices.map((s) => s.serviceId),
      isActive: row.isActive,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };

    await recordAuditLog(
      {
        actorAdminId: auth.admin.id,
        actorName: auth.admin.name,
        actorRole: auth.admin.role,
        action: 'OFFER_UPDATED',
        module: 'Offers',
        recordId: offer.id,
        previousValue: prev,
        updatedValue: {
          name: offer.name,
          isActive: offer.isActive,
          imageAssetId: offer.imageAssetId,
        },
      },
      tx
    );
    return { offer };
  });

  if ('error' in updated) {
    return NextResponse.json({ error: updated.error }, { status: 400 });
  }

  return NextResponse.json({ offer: updated.offer });
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const target = await prisma.offer.findUnique({ where: { id } });
  if (!target) {
    return NextResponse.json({ error: 'Offer not found.' }, { status: 404 });
  }

  await prisma.$transaction(async (tx) => {
    await tx.offer.delete({ where: { id } });
    await recordAuditLog(
      {
        actorAdminId: auth.admin.id,
        actorName: auth.admin.name,
        actorRole: auth.admin.role,
        action: 'OFFER_DELETED',
        module: 'Offers',
        recordId: target.id,
        previousValue: { name: target.title },
      },
      tx
    );
  });

  return NextResponse.json({ success: true });
}
