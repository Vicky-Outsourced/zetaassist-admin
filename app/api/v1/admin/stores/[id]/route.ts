import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { getStore, mapPostgresError, persistStore } from '@/lib/db/store';
import { appendAuditLogEntry, recordAuditLog } from '@/lib/services/audit';
import {
  syncStoreIsActive,
  validateStageBStatusTransition,
} from '@/lib/services/store-lifecycle';
import {
  classifyStoreTermsCompliance,
  evaluateStoreActivationPrerequisites,
  runWithStoreTermsCriticalSection,
} from '@/lib/services/store-terms';
import { findStoreByQrIdentifier, formatStoreQrUrl } from '@/lib/services/store-qr';
import {
  buildProductOfferingView,
  buildServiceOfferingView,
  syncV1StoreAssignmentsToOfferings,
} from '@/lib/services/offerings';
import {
  storeAssignmentsSchema,
  storeLifecycleStatusSchema,
  storeQrUpdateSchema,
  storeSchema,
} from '@/lib/validations/schemas';
import type { StoreLifecycleStatus } from '@/types';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const db = getStore();
  const target = db.stores.find((s) => s.id === id);
  if (!target) {
    return NextResponse.json({ error: 'Store not found.' }, { status: 404 });
  }

  const productOfferings = db.storeProductOfferings
    .filter((o) => o.storeId === id)
    .map((o) => buildProductOfferingView(db, o))
    .filter((v): v is NonNullable<typeof v> => v !== null);

  const serviceOfferings = db.storeServiceOfferings
    .filter((o) => o.storeId === id)
    .map((o) => buildServiceOfferingView(db, o))
    .filter((v): v is NonNullable<typeof v> => v !== null);

  const compliance = classifyStoreTermsCompliance(db, target);
  const activationEvaluation = evaluateStoreActivationPrerequisites(db, target, {
    mode: target.status === 'DRAFT' ? 'ONBOARDING_ACTIVATE' : 'OPERATIONAL_REACTIVATE',
  });

  return NextResponse.json({
    store: target,
    canonicalQrUrl: target.qrIdentifier ? formatStoreQrUrl(target.qrIdentifier) : null,
    productOfferings,
    serviceOfferings,
    activeTermsVersion: compliance.activeVersion,
    termsAcceptances: compliance.acceptances,
    termsComplianceState: compliance.state,
    termsComplianceLabel: compliance.label,
    activationEvaluation,
    catalogOptions: {
      products: db.products.map((p) => ({
        id: p.id,
        name: p.name,
        categoryId: p.categoryId,
        price: p.price,
        unitLabel: p.unitLabel,
        brand: p.brand ?? '',
        variant: p.variant ?? '',
        packSize: p.packSize ?? p.unitLabel,
        mrpApplicable: Boolean(p.mrpApplicable),
        mrpValue: p.mrpValue ?? null,
        isActive: p.isActive,
      })),
      services: db.services.map((s) => ({
        id: s.id,
        name: s.name,
        categoryId: s.categoryId,
        price: s.price,
        durationMinutes: s.durationMinutes,
        confirmationMode: s.confirmationMode,
        scope: s.scope ?? '',
        isActive: s.isActive,
      })),
      productCategories: db.productCategories.map((c) => ({
        id: c.id,
        name: c.name,
        isActive: c.isActive,
      })),
      serviceCategories: db.serviceCategories.map((c) => ({
        id: c.id,
        name: c.name,
        isActive: c.isActive,
      })),
    },
  });
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const db = getStore();
  const target = db.stores.find((s) => s.id === id);
  if (!target) {
    return NextResponse.json({ error: 'Store not found.' }, { status: 404 });
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  const now = new Date().toISOString();

  // Assignment update mode (deduplicated product & service availability mappings synchronized with offerings)
  if ('productIds' in body || 'serviceIds' in body) {
    const parsedAssign = storeAssignmentsSchema.safeParse(body);
    if (!parsedAssign.success) {
      return NextResponse.json({ error: 'Invalid assignment payload.' }, { status: 400 });
    }
    const prev = {
      productCount: target.productIds.length,
      serviceCount: target.serviceIds.length,
    };
    const nextProductIds = parsedAssign.data.productIds
      ? Array.from(
          new Set(
            parsedAssign.data.productIds.filter((pid) =>
              db.products.some((p) => p.id === pid)
            )
          )
        )
      : undefined;
    const nextServiceIds = parsedAssign.data.serviceIds
      ? Array.from(
          new Set(
            parsedAssign.data.serviceIds.filter((sid) =>
              db.services.some((s) => s.id === sid)
            )
          )
        )
      : undefined;

    syncV1StoreAssignmentsToOfferings(db, target, {
      nextProductIds,
      nextServiceIds,
      actorAdminId: auth.admin.id,
      actorName: auth.admin.name,
    });
    target.updatedAt = now;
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
      action: 'STORE_ASSIGNMENTS_UPDATED',
      module: 'Stores',
      recordId: target.code,
      previousValue: prev,
      updatedValue: {
        productCount: target.productIds.length,
        serviceCount: target.serviceIds.length,
      },
      remarks: 'Synchronized store catalogue assignments and normalized offerings.',
    });

    return NextResponse.json({ store: target });
  }

  // Dedicated QR identifier edit mode
  const bodyKeys = Object.keys(body);
  if (bodyKeys.length === 1 && bodyKeys[0] === 'qrIdentifier') {
    const parsedQr = storeQrUpdateSchema.safeParse(body);
    if (!parsedQr.success) {
      return NextResponse.json(
        { error: parsedQr.error.issues[0]?.message || 'Invalid QR identifier.' },
        { status: 400 }
      );
    }

    const nextQr = parsedQr.data.qrIdentifier;
    const conflict = findStoreByQrIdentifier(db.stores, nextQr, id);
    if (conflict) {
      return NextResponse.json(
        {
          error: `QR identifier "${nextQr}" is already assigned to ${conflict.name} (${conflict.code}).`,
        },
        { status: 409 }
      );
    }

    const prevQr = target.qrIdentifier;
    target.qrIdentifier = nextQr;
    target.updatedAt = now;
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
      action: 'STORE_QR_UPDATED',
      module: 'Stores',
      recordId: target.code,
      previousValue: { qrIdentifier: prevQr },
      updatedValue: { qrIdentifier: target.qrIdentifier },
      remarks: 'Replaced store QR identifier; previous printed QR URL no longer maps to this store.',
    });

    return NextResponse.json({
      store: target,
      canonicalQrUrl: formatStoreQrUrl(target.qrIdentifier),
    });
  }

  // Status-only update (supports V1 { isActive } toggle and Stage B { status, statusReason })
  const isStatusOnly =
    (bodyKeys.length === 1 && typeof body.isActive === 'boolean') ||
    ('status' in body &&
      bodyKeys.every((k) => k === 'status' || k === 'statusReason' || k === 'isActive'));

  if (isStatusOnly) {
    let targetStatus: StoreLifecycleStatus;
    if ('status' in body && body.status !== undefined) {
      const parsedStatus = storeLifecycleStatusSchema.safeParse(body.status);
      if (!parsedStatus.success) {
        return NextResponse.json({ error: 'Invalid store status.' }, { status: 400 });
      }
      targetStatus = parsedStatus.data;
    } else {
      targetStatus = body.isActive ? 'ACTIVE' : 'INACTIVE';
    }

    const transition = validateStageBStatusTransition(target.status, targetStatus);
    if (!transition.valid) {
      return NextResponse.json({ error: transition.error }, { status: 422 });
    }

    if (targetStatus === 'ACTIVE' && target.status !== 'ACTIVE') {
      try {
        const outcome = await runWithStoreTermsCriticalSection(async (lockedDb) => {
          const lockedTarget = lockedDb.stores.find((s) => s.id === id);
          if (!lockedTarget) {
            return { status: 404 as const, body: { error: 'Store not found.' } };
          }
          const recheck = validateStageBStatusTransition(lockedTarget.status, targetStatus);
          if (!recheck.valid) {
            return { status: 422 as const, body: { error: recheck.error } };
          }
          const evalResult = evaluateStoreActivationPrerequisites(lockedDb, lockedTarget, {
            mode: 'OPERATIONAL_REACTIVATE',
          });
          if (!evalResult.readyForActivation) {
            const failedCheck = evalResult.checks.find((c) => !c.passed);
            return {
              status: 422 as const,
              body: {
                error:
                  failedCheck?.blockingReasons[0] ||
                  failedCheck?.message ||
                  'Store does not satisfy reactivation prerequisites.',
                evaluation: evalResult,
              },
            };
          }
          const reason =
            typeof body.statusReason === 'string' && body.statusReason.trim()
              ? body.statusReason.trim().slice(0, 300)
              : '';
          if (reason.length < 3) {
            return {
              status: 400 as const,
              body: { error: 'An operational reason (at least 3 characters) is required.' },
            };
          }
          const prev = {
            status: lockedTarget.status,
            isActive: lockedTarget.isActive,
            statusReason: lockedTarget.statusReason,
          };
          lockedTarget.status = 'ACTIVE';
          lockedTarget.isActive = syncStoreIsActive('ACTIVE');
          lockedTarget.statusReason = reason;
          lockedTarget.statusUpdatedAt = now;
          lockedTarget.statusUpdatedBy = auth.admin.id;
          lockedTarget.updatedAt = now;

          appendAuditLogEntry({
            actorAdminId: auth.admin.id,
            actorName: auth.admin.name,
            actorRole: auth.admin.role,
            action: 'STORE_STATUS_CHANGED',
            module: 'Stores',
            recordId: lockedTarget.code,
            previousValue: prev,
            updatedValue: {
              status: lockedTarget.status,
              isActive: lockedTarget.isActive,
              statusReason: lockedTarget.statusReason,
            },
            remarks: reason,
          });

          await persistStore();
          return { status: 200 as const, body: { store: lockedTarget } };
        });
        return NextResponse.json(outcome.body, { status: outcome.status });
      } catch (error) {
        const mapped = mapPostgresError(error);
        return NextResponse.json({ error: mapped.error }, { status: mapped.httpStatus });
      }
    }

    const prevState = {
      status: target.status,
      isActive: target.isActive,
      statusReason: target.statusReason,
    };

    target.status = targetStatus;
    target.isActive = syncStoreIsActive(targetStatus);
    target.statusReason =
      typeof body.statusReason === 'string' && body.statusReason.trim()
        ? body.statusReason.trim().slice(0, 300)
        : target.statusReason;
    target.statusUpdatedAt = now;
    target.statusUpdatedBy = auth.admin.id;
    target.updatedAt = now;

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
      action: 'STORE_STATUS_CHANGED',
      module: 'Stores',
      recordId: target.code,
      previousValue: prevState,
      updatedValue: {
        status: target.status,
        isActive: target.isActive,
        statusReason: target.statusReason,
      },
    });

    return NextResponse.json({ store: target });
  }

  // Full store edit
  const parsed = storeSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid store details.' },
      { status: 400 }
    );
  }

  const normalizedCode = parsed.data.code.toUpperCase();
  if (db.stores.some((s) => s.id !== id && s.code.toUpperCase() === normalizedCode)) {
    return NextResponse.json(
      { error: `Store code "${normalizedCode}" already exists.` },
      { status: 409 }
    );
  }

  const nextQrIdentifier =
    parsed.data.qrIdentifier !== undefined ? parsed.data.qrIdentifier : target.qrIdentifier;
  if (nextQrIdentifier) {
    const qrConflict = findStoreByQrIdentifier(db.stores, nextQrIdentifier, id);
    if (qrConflict) {
      return NextResponse.json(
        {
          error: `QR identifier "${nextQrIdentifier}" is already assigned to ${qrConflict.name} (${qrConflict.code}).`,
        },
        { status: 409 }
      );
    }
  }

  let nextStatus: StoreLifecycleStatus = target.status;
  if (parsed.data.status !== undefined) {
    nextStatus = parsed.data.status;
  } else if (
    typeof parsed.data.isActive === 'boolean' &&
    parsed.data.isActive !== target.isActive
  ) {
    nextStatus = parsed.data.isActive ? 'ACTIVE' : 'INACTIVE';
  }

  const transition = validateStageBStatusTransition(target.status, nextStatus);
  if (!transition.valid) {
    return NextResponse.json({ error: transition.error }, { status: 422 });
  }

  if (nextStatus === 'ACTIVE' && target.status !== 'ACTIVE') {
    return NextResponse.json(
      {
        error:
          'Reactivating an inactive or temporarily disabled store requires /api/v1/admin/stores/[id]/status with a mandatory operational reason and Stage D prerequisite verification.',
      },
      { status: 422 }
    );
  }

  const prev = {
    name: target.name,
    code: target.code,
    branchIdentifier: target.branchIdentifier,
    ownerContactName: target.ownerContactName,
    storeType: target.storeType,
    status: target.status,
    isActive: target.isActive,
    qrIdentifier: target.qrIdentifier,
  };

  target.name = parsed.data.name;
  target.code = normalizedCode;
  target.branchIdentifier = parsed.data.branchIdentifier;
  target.ownerContactName = parsed.data.ownerContactName;
  target.phone = parsed.data.phone;
  target.email = parsed.data.email;
  target.address = parsed.data.address;
  target.latitude = parsed.data.latitude;
  target.longitude = parsed.data.longitude;
  target.storeType = parsed.data.storeType;
  target.registrationType =
    parsed.data.registrationType !== undefined
      ? parsed.data.registrationType
      : target.registrationType;
  target.registrationNumber =
    parsed.data.registrationNumber !== undefined
      ? parsed.data.registrationNumber
      : target.registrationNumber;
  target.description = parsed.data.description;
  target.qrIdentifier = nextQrIdentifier;
  target.status = nextStatus;
  target.isActive = syncStoreIsActive(nextStatus);
  if (parsed.data.statusReason !== undefined) {
    target.statusReason = parsed.data.statusReason;
  }
  if (prev.status !== nextStatus) {
    target.statusUpdatedAt = now;
    target.statusUpdatedBy = auth.admin.id;
  }
  target.updatedAt = now;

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
    action: 'STORE_UPDATED',
    module: 'Stores',
    recordId: target.code,
    previousValue: prev,
    updatedValue: {
      name: target.name,
      code: target.code,
      branchIdentifier: target.branchIdentifier,
      ownerContactName: target.ownerContactName,
      storeType: target.storeType,
      status: target.status,
      isActive: target.isActive,
      qrIdentifier: target.qrIdentifier,
    },
  });

  return NextResponse.json({
    store: target,
    canonicalQrUrl: target.qrIdentifier ? formatStoreQrUrl(target.qrIdentifier) : null,
  });
}
