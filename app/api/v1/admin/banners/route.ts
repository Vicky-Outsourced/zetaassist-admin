import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { prisma } from '@/lib/db/prisma';
import { paginateList } from '@/lib/db/store';
import { recordAuditLog } from '@/lib/services/audit';
import {
  buildPublicMediaUrl,
  findExistingPublicAssetIds,
  resolveAssetId,
} from '@/lib/services/media-storage';
import { bannerSchema } from '@/lib/validations/schemas';
import type { BannerRecord, PublicationStatus } from '@/types';

function mapBanner(
  b: {
    id: string;
    title: string;
    description: string | null;
    imageAssetId: string;
    ctaLabel: string | null;
    serviceId: string | null;
    productId: string | null;
    serviceCategoryId: string | null;
    productCategoryId: string | null;
    offerId: string | null;
    displayOrder: number;
    isActive: boolean;
    createdAt: Date;
    updatedAt: Date;
  },
  meta?: Record<string, unknown> | null
): BannerRecord {
  return {
    id: b.id,
    title: b.title,
    description: b.description ?? '',
    imageAssetId: b.imageAssetId,
    imageUrl: b.imageAssetId ? buildPublicMediaUrl({ id: b.imageAssetId }) : '',
    destination: typeof meta?.destination === 'string' ? meta.destination : b.ctaLabel ?? '',
    displayOrder: b.displayOrder,
    startDate:
      typeof meta?.startDate === 'string' ? meta.startDate : b.createdAt.toISOString().slice(0, 10),
    endDate: typeof meta?.endDate === 'string' ? meta.endDate : '2099-12-31',
    status: (b.isActive ? 'PUBLISHED' : 'DRAFT') as PublicationStatus,
    createdAt: b.createdAt.toISOString(),
    updatedAt: b.updatedAt.toISOString(),
  };
}

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(req.url);
  const search = (searchParams.get('search') || '').trim().toLowerCase();
  const status = searchParams.get('status') || '';

  const [rows, metas] = await Promise.all([
    prisma.promotionalBanner.findMany({ orderBy: { displayOrder: 'asc' } }),
    prisma.adminEntityMeta.findMany({ where: { entityType: 'PROMOTIONAL_BANNER' } }),
  ]);
  const metaMap = new Map(metas.map((m) => [m.entityId, m.payload as Record<string, unknown>]));

  const filtered = rows
    .map((b) => mapBanner(b, metaMap.get(b.id)))
    .filter((b) => {
      if (status && status !== 'ALL' && b.status !== status) return false;
      if (!search) return true;
      return (
        b.title.toLowerCase().includes(search) ||
        b.destination.toLowerCase().includes(search)
      );
    });

  return NextResponse.json(
    paginateList(filtered, searchParams.get('page'), searchParams.get('pageSize'))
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

  const parsed = bannerSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid banner data.' },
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

  const created = await prisma.$transaction(async (tx) => {
    const row = await tx.promotionalBanner.create({
      data: {
        title: parsed.data.title,
        description: parsed.data.description || null,
        ctaLabel: parsed.data.destination,
        imageAssetId: requestedAssetId,
        displayOrder: parsed.data.displayOrder,
        isActive: parsed.data.status === 'PUBLISHED',
      },
    });
    const metaPayload = {
      destination: parsed.data.destination,
      startDate: parsed.data.startDate,
      endDate: parsed.data.endDate,
    };
    await tx.adminEntityMeta.upsert({
      where: { entityType_entityId: { entityType: 'PROMOTIONAL_BANNER', entityId: row.id } },
      create: { entityType: 'PROMOTIONAL_BANNER', entityId: row.id, payload: metaPayload },
      update: { payload: metaPayload },
    });
    const banner = mapBanner(row, metaPayload);
    await recordAuditLog(
      {
        actorAdminId: auth.admin.id,
        actorName: auth.admin.name,
        actorRole: auth.admin.role,
        action: 'BANNER_CREATED',
        module: 'Banners',
        recordId: banner.id,
        updatedValue: {
          title: banner.title,
          status: banner.status,
          imageAssetId: banner.imageAssetId,
        },
      },
      tx
    );
    return banner;
  });

  return NextResponse.json({ banner: created }, { status: 201 });
}
