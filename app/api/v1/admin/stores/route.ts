import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import {
  generateId,
  getStore,
  mapPostgresError,
  paginateList,
  persistStore,
} from '@/lib/db/store';
import { recordAuditLog } from '@/lib/services/audit';
import { syncStoreIsActive } from '@/lib/services/store-lifecycle';
import {
  extractQrIdentifierFromInput,
  findStoreByQrIdentifier,
  parseStoreQrUrl,
} from '@/lib/services/store-qr';
import { storeSchema } from '@/lib/validations/schemas';
import type { StoreRecord } from '@/types';

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const store = getStore();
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

    const conflict = findStoreByQrIdentifier(store.stores, parsed.identifier, excludeStoreId);
    if (conflict) {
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

  const filtered = store.stores.filter((s) => {
    if (status === 'ACTIVE' && s.status !== 'ACTIVE') return false;
    if (status === 'DRAFT' && s.status !== 'DRAFT') return false;
    if (status === 'TEMPORARILY_DISABLED' && s.status !== 'TEMPORARILY_DISABLED') return false;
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
      products: store.products.map((p) => ({ id: p.id, name: p.name, isActive: p.isActive })),
      services: store.services.map((s) => ({ id: s.id, name: s.name, isActive: s.isActive })),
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

  const db = getStore();
  const normalizedCode = parsed.data.code.toUpperCase();
  if (db.stores.some((s) => s.code.toUpperCase() === normalizedCode)) {
    return NextResponse.json(
      { error: `Store code "${normalizedCode}" already exists.` },
      { status: 409 }
    );
  }

  if (qrIdentifier) {
    const qrConflict = findStoreByQrIdentifier(db.stores, qrIdentifier);
    if (qrConflict) {
      return NextResponse.json(
        {
          error: `QR identifier "${qrIdentifier}" is already assigned to ${qrConflict.name} (${qrConflict.code}).`,
        },
        { status: 409 }
      );
    }
  }

  const now = new Date().toISOString();
  const created: StoreRecord = {
    id: generateId('str'),
    name: parsed.data.name,
    code: normalizedCode,
    branchIdentifier: parsed.data.branchIdentifier,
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
    status: 'DRAFT',
    statusReason: parsed.data.statusReason ?? null,
    statusUpdatedAt: now,
    statusUpdatedBy: auth.admin.id,
    activatedAt: null,
    activatedBy: null,
    onboardedByAdminId: auth.admin.id,
    qrIdentifier,
    isActive: syncStoreIsActive('DRAFT'),
    productIds: [],
    serviceIds: [],
    createdAt: now,
    updatedAt: now,
  };

  db.stores.unshift(created);
  try {
    await persistStore();
  } catch (error) {
    const mapped = mapPostgresError(error);
    return NextResponse.json({ error: mapped.error }, { status: mapped.httpStatus });
  }

  await recordAuditLog({
    actorAdminId: auth.admin.id,
    actorName: auth.admin.name,
    actorRole: auth.admin.role,
    action: 'STORE_CREATED',
    module: 'Stores',
    recordId: created.code,
    updatedValue: {
      name: created.name,
      code: created.code,
      branchIdentifier: created.branchIdentifier,
      status: created.status,
      isActive: created.isActive,
      qrIdentifier: created.qrIdentifier,
    },
  });

  return NextResponse.json({ store: created }, { status: 201 });
}
