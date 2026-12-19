import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { loadEntityMetaMap, mergeEntityMeta } from '@/lib/db/entity-meta';
import { mapPrismaStoreToRecord } from '@/lib/db/mappers';
import { prisma } from '@/lib/db/prisma';
import { mapPostgresError, paginateList } from '@/lib/db/store';
import { recordAuditLog } from '@/lib/services/audit';
import {
  extractQrIdentifierFromInput,
  parseStoreQrUrl,
} from '@/lib/services/store-qr';
import { storeSchema } from '@/lib/validations/schemas';

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(req.url);

  const qrUrlParam = searchParams.get('qrUrl');
  const qrIdentifierParam = searchParams.get('qrIdentifier');
  if (qrUrlParam !== null || qrIdentifierParam !== null) {
    const excludeStoreId = searchParams.get('excludeStoreId') || undefined;
    const parsed =
      qrUrlParam !== null
        ? parseStoreQrUrl(qrUrlParam)
        : extractQrIdentifierFromInput(qrIdentifierParam || '');

    if (!parsed.valid) {
      return NextResponse.json({
        valid: false,
        identifier: null,
        canonicalUrl: null,
        available: false,
        assignedStore: null,
        error: parsed.error,
      });
    }

    const conflict = await prisma.store.findUnique({
      where: { qrIdentifier: parsed.identifier },
      select: { id: true, name: true, code: true },
    });
    if (conflict && conflict.id !== excludeStoreId) {
      return NextResponse.json({
        valid: true,
        identifier: parsed.identifier,
        canonicalUrl: parsed.canonicalUrl,
        available: false,
        assignedStore: {
          id: conflict.id,
          name: conflict.name,
          code: conflict.code,
        },
        error: `This QR identifier is already assigned to ${conflict.name} (${conflict.code}).`,
      });
    }

    return NextResponse.json({
      valid: true,
      identifier: parsed.identifier,
      canonicalUrl: parsed.canonicalUrl,
      available: true,
      assignedStore: null,
      error: null,
    });
  }

  const search = (searchParams.get('search') || '').trim().toLowerCase();
  const status = searchParams.get('status') || '';

  const [stores, spo, sso, products, services, storeMetas] = await Promise.all([
    prisma.store.findMany({ orderBy: { createdAt: 'desc' } }),
    prisma.storeProductOffering.findMany({ select: { storeId: true, productId: true } }),
    prisma.storeServiceOffering.findMany({ select: { storeId: true, serviceId: true } }),
    prisma.product.findMany({ select: { id: true, name: true, isActive: true } }),
    prisma.service.findMany({ select: { id: true, name: true, isActive: true } }),
    loadEntityMetaMap(prisma, 'STORE'),
  ]);

  const prodMap = new Map<string, string[]>();
  for (const row of spo) {
    const arr = prodMap.get(row.storeId) ?? [];
    arr.push(row.productId);
    prodMap.set(row.storeId, arr);
  }
  const srvMap = new Map<string, string[]>();
  for (const row of sso) {
    const arr = srvMap.get(row.storeId) ?? [];
    arr.push(row.serviceId);
    srvMap.set(row.storeId, arr);
  }

  const mappedStores = stores.map((s) =>
    mapPrismaStoreToRecord(
      s,
      prodMap.get(s.id) ?? [],
      srvMap.get(s.id) ?? [],
      storeMetas.get(s.id)
    )
  );

  const filtered = mappedStores.filter((s) => {
    if (status === 'ACTIVE' && s.status !== 'ACTIVE') return false;
    if (status === 'DRAFT' && s.status !== 'DRAFT') return false;
    if (status === 'TEMPORARILY_CLOSED' && s.status !== 'TEMPORARILY_CLOSED') return false;
    if (status === 'INACTIVE' && s.status !== 'INACTIVE') return false;
    if (!search) return true;
    return (
      s.name.toLowerCase().includes(search) ||
      s.code.toLowerCase().includes(search) ||
      s.branchIdentifier.toLowerCase().includes(search) ||
      s.ownerContactName.toLowerCase().includes(search) ||
      s.address.toLowerCase().includes(search) ||
      (s.qrIdentifier ? s.qrIdentifier.toLowerCase().includes(search) : false)
    );
  });

  return NextResponse.json({
    ...paginateList(filtered, searchParams.get('page'), searchParams.get('pageSize')),
    catalogOptions: {
      products: products.map((p) => ({ id: p.id, name: p.name, isActive: p.isActive })),
      services: services.map((s) => ({ id: s.id, name: s.name, isActive: s.isActive })),
    },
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

  const parsed = storeSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid store details.' },
      { status: 400 }
    );
  }

  if (parsed.data.status && parsed.data.status !== 'DRAFT') {
    return NextResponse.json(
      { error: 'New stores must start in DRAFT status and cannot be activated in Stage B.' },
      { status: 422 }
    );
  }

  if (parsed.data.onboarding && parsed.data.isActive === true) {
    return NextResponse.json(
      { error: 'Onboarding stores must remain inactive in DRAFT status during Stage B.' },
      { status: 422 }
    );
  }

  const qrIdentifier = parsed.data.qrIdentifier ?? null;
  if (parsed.data.onboarding && !qrIdentifier) {
    return NextResponse.json(
      { error: 'A valid Store QR identifier is required to complete onboarding Step 2.' },
      { status: 400 }
    );
  }

  const normalizedCode = parsed.data.code.toUpperCase();

  try {
    const created = await prisma.$transaction(async (tx) => {
      const existingCode = await tx.store.findUnique({ where: { code: normalizedCode } });
      if (existingCode) {
        return { conflict: 409 as const, error: `Store code "${normalizedCode}" already exists.` };
      }

      if (qrIdentifier) {
        const qrConflict = await tx.store.findUnique({ where: { qrIdentifier } });
        if (qrConflict) {
          return {
            conflict: 409 as const,
            error: `QR identifier "${qrIdentifier}" is already assigned to ${qrConflict.name} (${qrConflict.code}).`,
          };
        }
      }

      const now = new Date();
      const row = await tx.store.create({
        data: {
          name: parsed.data.name,
          code: normalizedCode,
          branchArea: parsed.data.branchIdentifier,
          status: 'DRAFT',
          qrIdentifier: qrIdentifier ?? `draft-${normalizedCode.toLowerCase()}`,
        },
      });

      const metaPayload = await mergeEntityMeta(tx, 'STORE', row.id, {
        ownerContactName: parsed.data.ownerContactName,
        phone: parsed.data.phone,
        email: parsed.data.email,
        address: parsed.data.address,
        latitude: parsed.data.latitude,
        longitude: parsed.data.longitude,
        storeType: parsed.data.storeType,
        registrationType: parsed.data.registrationType ?? null,
        registrationNumber: parsed.data.registrationNumber ?? null,
        description: parsed.data.description,
        statusReason: parsed.data.statusReason ?? null,
        statusUpdatedAt: now.toISOString(),
        statusUpdatedBy: auth.admin.id,
        onboardedByAdminId: auth.admin.id,
      });

      const storeRecord = mapPrismaStoreToRecord(row, [], [], metaPayload);

      await recordAuditLog(
        {
          actorAdminId: auth.admin.id,
          actorName: auth.admin.name,
          actorRole: auth.admin.role,
          action: 'STORE_CREATED',
          module: 'Stores',
          recordId: storeRecord.code,
          updatedValue: {
            name: storeRecord.name,
            code: storeRecord.code,
            branchIdentifier: storeRecord.branchIdentifier,
            status: storeRecord.status,
            isActive: storeRecord.isActive,
            qrIdentifier: storeRecord.qrIdentifier,
          },
        },
        tx
      );

      return { store: storeRecord };
    });

    if ('conflict' in created) {
      return NextResponse.json({ error: created.error }, { status: created.conflict });
    }

    return NextResponse.json({ store: created.store }, { status: 201 });
  } catch (error) {
    const mapped = mapPostgresError(error);
    return NextResponse.json({ error: mapped.error }, { status: mapped.httpStatus });
  }
}
