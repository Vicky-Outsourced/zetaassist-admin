import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { prisma } from '@/lib/db/prisma';
import { recordAuditLog } from '@/lib/services/audit';
import {
  buildPublicMediaUrl,
  findExistingPublicAssetIds,
  resolveAssetId,
} from '@/lib/services/media-storage';
import { bannerSchema } from '@/lib/validations/schemas';
import type { BannerRecord, PublicationStatus } from '@/types';

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const target = await prisma.promotionalBanner.findUnique({ where: { id } });
  if (!target) {
    return NextResponse.json({ error: 'Banner not found.' }, { status: 404 });
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  const prevStatus: PublicationStatus = target.isActive ? 'PUBLISHED' : 'DRAFT';
  const prev = {
    title: target.title,
    status: prevStatus,
    displayOrder: target.displayOrder,
    imageAssetId: target.imageAssetId,
  };

  let updatedRow = target;
  if (Object.keys(body).length === 1 && (body.status === 'DRAFT' || body.status === 'PUBLISHED')) {
    updatedRow = await prisma.promotionalBanner.update({
      where: { id },
      data: { isActive: body.status === 'PUBLISHED' },
    });
  } else {
    const parsed = bannerSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Invalid banner update.' },
        { status: 400 }
      );
    }
    if (parsed.data.endDate < parsed.data.startDate) {
      return NextResponse.json(
        { error: 'Banner end date must be on or after start date.' },
        { status: 400 }
      );
    }

    const requestedAssetId = resolveAssetId(parsed.data.imageAssetId ?? parsed.data.imageUrl);
    if (!requestedAssetId) {
      return NextResponse.json(
        { error: 'Select a valid uploaded banner image asset.' },
        { status: 400 }
      );
    }
    const existingAssets = await findExistingPublicAssetIds([requestedAssetId]);
    if (!existingAssets.has(requestedAssetId)) {
      return NextResponse.json(
        { error: 'Selected banner image asset does not exist or is not public.' },
        { status: 400 }
      );
    }

    updatedRow = await prisma.$transaction(async (tx) => {
      const row = await tx.promotionalBanner.update({
        where: { id },
        data: {
          title: parsed.data.title,
          description: parsed.data.description || null,
          ctaLabel: parsed.data.destination,
          imageAssetId: requestedAssetId,
          displayOrder: parsed.data.displayOrder,
          isActive: parsed.data.status === 'PUBLISHED',
        },
      });
      await tx.adminEntityMeta.upsert({
        where: { entityType_entityId: { entityType: 'PROMOTIONAL_BANNER', entityId: id } },
        create: {
          entityType: 'PROMOTIONAL_BANNER',
          entityId: id,
          payload: {
            destination: parsed.data.destination,
            startDate: parsed.data.startDate,
            endDate: parsed.data.endDate,
          },
        },
        update: {
          payload: {
            destination: parsed.data.destination,
            startDate: parsed.data.startDate,
            endDate: parsed.data.endDate,
          },
        },
      });
      return row;
    });
  }

  const meta = await prisma.adminEntityMeta.findUnique({
    where: { entityType_entityId: { entityType: 'PROMOTIONAL_BANNER', entityId: id } },
  });
  const mp = (meta?.payload ?? {}) as Record<string, unknown>;
  const banner: BannerRecord = {
    id: updatedRow.id,
    title: updatedRow.title,
    description: updatedRow.description ?? '',
    imageAssetId: updatedRow.imageAssetId,
    imageUrl: updatedRow.imageAssetId ? buildPublicMediaUrl({ id: updatedRow.imageAssetId }) : '',
    destination: typeof mp.destination === 'string' ? mp.destination : updatedRow.ctaLabel ?? '',
    displayOrder: updatedRow.displayOrder,
    startDate:
      typeof mp.startDate === 'string' ? mp.startDate : updatedRow.createdAt.toISOString().slice(0, 10),
    endDate: typeof mp.endDate === 'string' ? mp.endDate : '2099-12-31',
    status: updatedRow.isActive ? 'PUBLISHED' : 'DRAFT',
    createdAt: updatedRow.createdAt.toISOString(),
    updatedAt: updatedRow.updatedAt.toISOString(),
  };

  await recordAuditLog({
    actorAdminId: auth.admin.id,
    actorName: auth.admin.name,
    actorRole: auth.admin.role,
    action: 'BANNER_UPDATED',
    module: 'Banners',
    recordId: banner.id,
    previousValue: prev,
    updatedValue: {
      title: banner.title,
      status: banner.status,
      displayOrder: banner.displayOrder,
      imageAssetId: banner.imageAssetId,
    },
  });

  return NextResponse.json({ banner });
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const target = await prisma.promotionalBanner.findUnique({ where: { id } });
  if (!target) {
    return NextResponse.json({ error: 'Banner not found.' }, { status: 404 });
  }

  await prisma.$transaction(async (tx) => {
    await tx.promotionalBanner.delete({ where: { id } });
    await tx.adminEntityMeta.deleteMany({
      where: { entityType: 'PROMOTIONAL_BANNER', entityId: id },
    });
    await recordAuditLog(
      {
        actorAdminId: auth.admin.id,
        actorName: auth.admin.name,
        actorRole: auth.admin.role,
        action: 'BANNER_DELETED',
        module: 'Banners',
        recordId: target.id,
        previousValue: { title: target.title },
      },
      tx
    );
  });

  return NextResponse.json({ success: true });
}
