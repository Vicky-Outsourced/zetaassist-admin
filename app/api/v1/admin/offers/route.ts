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
import { offerSchema } from '@/lib/validations/schemas';
import type { OfferRecord } from '@/types';

function mapOffer(o: {
  id: string;
  title: string;
  description: string;
  imageAssetId: string | null;
  startDate: Date;
  endDate: Date;
  terms: string | null;
  eligibility: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
  linkedProducts: { productId: string }[];
  linkedServices: { serviceId: string }[];
}): OfferRecord {
  return {
    id: o.id,
    name: o.title,
    description: o.description,
    imageAssetId: o.imageAssetId ?? null,
    imageUrl: o.imageAssetId ? buildPublicMediaUrl({ id: o.imageAssetId }) : null,
    eligibility: o.eligibility ?? '',
    startDate: o.startDate.toISOString().slice(0, 10),
    endDate: o.endDate.toISOString().slice(0, 10),
    applicableProductIds: o.linkedProducts.map((p) => p.productId),
    applicableServiceIds: o.linkedServices.map((s) => s.serviceId),
    isActive: o.isActive,
    createdAt: o.createdAt.toISOString(),
    updatedAt: o.updatedAt.toISOString(),
  };
}

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(req.url);
  const search = (searchParams.get('search') || '').trim().toLowerCase();
  const status = searchParams.get('status') || '';

  const [rows, products, services] = await Promise.all([
    prisma.offer.findMany({
      include: { linkedProducts: true, linkedServices: true },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.product.findMany({ select: { id: true, name: true } }),
    prisma.service.findMany({ select: { id: true, name: true } }),
  ]);

  const today = new Date().toISOString().slice(0, 10);
  const enriched = rows
    .map(mapOffer)
    .map((o) => ({
      ...o,
      isExpired: o.endDate < today,
      isCurrentlyValid: o.isActive && o.startDate <= today && o.endDate >= today,
    }))
    .filter((o) => {
      if (status === 'ACTIVE' && !o.isActive) return false;
      if (status === 'INACTIVE' && o.isActive) return false;
      if (!search) return true;
      return (
        o.name.toLowerCase().includes(search) ||
        o.description.toLowerCase().includes(search) ||
        o.eligibility.toLowerCase().includes(search)
      );
    });

  return NextResponse.json({
    ...paginateList(enriched, searchParams.get('page'), searchParams.get('pageSize')),
    options: { products, services },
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

  const parsed = offerSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid offer details.' },
      { status: 400 }
    );
  }

  if (parsed.data.endDate < parsed.data.startDate) {
    return NextResponse.json(
      { error: 'Offer end date must be on or after start date.' },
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

  const created = await prisma.$transaction(async (tx) => {
    const row = await tx.offer.create({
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

    const offer = mapOffer(row);
    await recordAuditLog(
      {
        actorAdminId: auth.admin.id,
        actorName: auth.admin.name,
        actorRole: auth.admin.role,
        action: 'OFFER_CREATED',
        module: 'Offers',
        recordId: offer.id,
        updatedValue: {
          name: offer.name,
          isActive: offer.isActive,
          imageAssetId: offer.imageAssetId,
        },
      },
      tx
    );
    return offer;
  });

  return NextResponse.json({ offer: created }, { status: 201 });
}
