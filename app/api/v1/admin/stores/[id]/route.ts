import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { loadEntityMeta, mergeEntityMeta } from '@/lib/db/entity-meta';
import {
  mapPrismaStoreToRecord,
  paiseToDecimalString,
} from '@/lib/db/mappers';
import { prisma } from '@/lib/db/prisma';
import { mapPostgresError } from '@/lib/db/store';
import { recordAuditLog } from '@/lib/services/audit';
import {
  OFFERING_TX_OPTIONS,
  buildProductOfferingView,
  buildServiceOfferingView,
  loadOfferingsContextFromPrisma,
  syncV1StoreAssignmentsToOfferings,
} from '@/lib/services/offerings';
import { validateStageBStatusTransition } from '@/lib/services/store-lifecycle';
import { formatStoreQrUrl } from '@/lib/services/store-qr';
import {
  classifyStoreTermsCompliance,
  evaluateStoreActivationPrerequisites,
  loadStoreActivationContextFromPrisma,
  runWithStoreTermsCriticalSection,
} from '@/lib/services/store-terms';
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
  const [offerCtx, termsCtx] = await Promise.all([
    loadOfferingsContextFromPrisma(prisma, id),
    loadStoreActivationContextFromPrisma(prisma, id),
  ]);

  const target = offerCtx.stores.find((s) => s.id === id);
  if (!target) {
    return NextResponse.json({ error: 'Store not found.' }, { status: 404 });
  }

  target.productIds = offerCtx.storeProductOfferings.map((o) => o.productId);
  target.serviceIds = offerCtx.storeServiceOfferings.map((o) => o.serviceId);

  const productOfferings = offerCtx.storeProductOfferings
    .filter((o) => o.storeId === id)
    .map((o) => buildProductOfferingView(offerCtx, o))
    .filter((v): v is NonNullable<typeof v> => v !== null);

  const serviceOfferings = offerCtx.storeServiceOfferings
    .filter((o) => o.storeId === id)
    .map((o) => buildServiceOfferingView(offerCtx, o))
    .filter((v): v is NonNullable<typeof v> => v !== null);

  const compliance = classifyStoreTermsCompliance(termsCtx, target);
  const activationEvaluation = evaluateStoreActivationPrerequisites(termsCtx, target, {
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
      products: offerCtx.products.map((p) => ({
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
      services: offerCtx.services.map((s) => ({
        id: s.id,
        name: s.name,
        categoryId: s.categoryId,
        price: s.price,
        durationMinutes: s.durationMinutes,
        confirmationMode: s.confirmationMode,
        scope: s.scope ?? '',
        isActive: s.isActive,
      })),
      productCategories: offerCtx.productCategories.map((c) => ({
        id: c.id,
        name: c.name,
        isActive: c.isActive,
      })),
      serviceCategories: offerCtx.serviceCategories.map((c) => ({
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

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  // Assignment update mode
  if ('productIds' in body || 'serviceIds' in body) {
    const parsedAssign = storeAssignmentsSchema.safeParse(body);
    if (!parsedAssign.success) {
      return NextResponse.json({ error: 'Invalid assignment payload.' }, { status: 400 });
    }

    try {
      const updatedStore = await prisma.$transaction(async (tx) => {
        const ctx = await loadOfferingsContextFromPrisma(tx, id);
        const target = ctx.stores.find((s) => s.id === id);
        if (!target) return null;

        target.productIds = ctx.storeProductOfferings.map((o) => o.productId);
        target.serviceIds = ctx.storeServiceOfferings.map((o) => o.serviceId);

        const prev = {
          productCount: target.productIds.length,
          serviceCount: target.serviceIds.length,
        };

        const validProductIds = new Set(ctx.products.map((p) => p.id));
        const validServiceIds = new Set(ctx.services.map((s) => s.id));
        const nextProductIds = parsedAssign.data.productIds
          ? Array.from(new Set(parsedAssign.data.productIds.filter((pid) => validProductIds.has(pid))))
          : undefined;
        const nextServiceIds = parsedAssign.data.serviceIds
          ? Array.from(new Set(parsedAssign.data.serviceIds.filter((sid) => validServiceIds.has(sid))))
          : undefined;

        const existingSpoIds = new Set(ctx.storeProductOfferings.map((o) => o.id));
        const existingSsoIds = new Set(ctx.storeServiceOfferings.map((o) => o.id));

        syncV1StoreAssignmentsToOfferings(ctx, target, {
          nextProductIds,
          nextServiceIds,
          actorAdminId: auth.admin.id,
          actorName: auth.admin.name,
        });

        for (const o of ctx.storeProductOfferings) {
          if (o.storeId !== id) continue;
          if (!existingSpoIds.has(o.id)) {
            await tx.storeProductOffering.create({
              data: {
                id: o.id,
                storeId: o.storeId,
                productId: o.productId,
                basePrice: paiseToDecimalString(o.storeSellingPricePaise),
                isAvailable: o.availabilityStatus === 'AVAILABLE',
                isActive: true,
              },
            });
          } else {
            await tx.storeProductOffering.update({
              where: { id: o.id },
              data: {
                isAvailable: o.availabilityStatus === 'AVAILABLE',
              },
            });
          }
          await mergeEntityMeta(tx, 'STORE_PRODUCT_OFFERING', o.id, {
            availabilityStatus: o.availabilityStatus,
          });
        }

        for (const o of ctx.storeServiceOfferings) {
          if (o.storeId !== id) continue;
          if (!existingSsoIds.has(o.id)) {
            await tx.storeServiceOffering.create({
              data: {
                id: o.id,
                storeId: o.storeId,
                serviceId: o.serviceId,
                storePrice: paiseToDecimalString(o.storePricePaise),
                isAvailable: o.availabilityStatus === 'AVAILABLE',
                isActive: true,
              },
            });
          } else {
            await tx.storeServiceOffering.update({
              where: { id: o.id },
              data: {
                isAvailable: o.availabilityStatus === 'AVAILABLE',
              },
            });
          }
          await mergeEntityMeta(tx, 'STORE_SERVICE_OFFERING', o.id, {
            availabilityStatus: o.availabilityStatus,
          });
        }

        for (const h of ctx.offeringAuditHistory) {
          await tx.adminOfferingAuditHistory.create({
            data: {
              offeringType: h.offeringType,
              offeringId: h.offeringId,
              storeId: h.storeId,
              storeCode: h.storeCode,
              itemId: h.itemId,
              itemName: h.itemName,
              eventType: h.eventType,
              previousPricePaise: h.previousPricePaise !== null ? BigInt(h.previousPricePaise) : null,
              newPricePaise: h.newPricePaise !== null ? BigInt(h.newPricePaise) : null,
              previousAvailability: h.previousAvailability,
              newAvailability: h.newAvailability,
              reason: h.reason,
              actorAdminId: h.actorAdminId,
              actorName: h.actorName,
            },
          });
        }

        await recordAuditLog(
          {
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
          },
          tx
        );

        return target;
      }, OFFERING_TX_OPTIONS);

      if (!updatedStore) {
        return NextResponse.json({ error: 'Store not found.' }, { status: 404 });
      }
      return NextResponse.json({ store: updatedStore });
    } catch (error) {
      const mapped = mapPostgresError(error);
      return NextResponse.json({ error: mapped.error }, { status: mapped.httpStatus });
    }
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

    try {
      const nextQr = parsedQr.data.qrIdentifier;
      const result = await prisma.$transaction(async (tx) => {
        const target = await tx.store.findUnique({ where: { id } });
        if (!target) return { status: 404 as const, body: { error: 'Store not found.' } };

        const conflict = await tx.store.findUnique({ where: { qrIdentifier: nextQr } });
        if (conflict && conflict.id !== id) {
          return {
            status: 409 as const,
            body: {
              error: `QR identifier "${nextQr}" is already assigned to ${conflict.name} (${conflict.code}).`,
            },
          };
        }

        const prevQr = target.qrIdentifier;
        const updated = await tx.store.update({
          where: { id },
          data: { qrIdentifier: nextQr },
        });
        const meta = await loadEntityMeta(tx, 'STORE', id);
        const record = mapPrismaStoreToRecord(updated, [], [], meta);

        await recordAuditLog(
          {
            actorAdminId: auth.admin.id,
            actorName: auth.admin.name,
            actorRole: auth.admin.role,
            action: 'STORE_QR_UPDATED',
            module: 'Stores',
            recordId: record.code,
            previousValue: { qrIdentifier: prevQr },
            updatedValue: { qrIdentifier: record.qrIdentifier },
            remarks: 'Replaced store QR identifier; previous printed QR URL no longer maps to this store.',
          },
          tx
        );

        return {
          status: 200 as const,
          body: {
            store: record,
            canonicalQrUrl: record.qrIdentifier ? formatStoreQrUrl(record.qrIdentifier) : null,
          },
        };
      });

      return NextResponse.json(result.body, { status: result.status });
    } catch (error) {
      const mapped = mapPostgresError(error);
      return NextResponse.json({ error: mapped.error }, { status: mapped.httpStatus });
    }
  }

  // Status-only update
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

    try {
      const outcome = await runWithStoreTermsCriticalSection(async (tx) => {
        const row = await tx.store.findUnique({ where: { id } });
        if (!row) {
          return { status: 404 as const, body: { error: 'Store not found.' } };
        }
        const existingMeta = await loadEntityMeta(tx, 'STORE', id);
        const lockedTarget = mapPrismaStoreToRecord(row, [], [], existingMeta);
        const transition = validateStageBStatusTransition(lockedTarget.status, targetStatus);
        if (!transition.valid) {
          return { status: 422 as const, body: { error: transition.error } };
        }

        if (targetStatus === 'ACTIVE' && lockedTarget.status !== 'ACTIVE') {
          const ctx = await loadStoreActivationContextFromPrisma(tx, lockedTarget.id, {
            preloadedStoreMeta: existingMeta,
          });
          const evalResult = evaluateStoreActivationPrerequisites(ctx, lockedTarget, {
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
        }

        const prev = {
          status: lockedTarget.status,
          isActive: lockedTarget.isActive,
          statusReason: lockedTarget.statusReason,
        };
        const reasonStr =
          typeof body.statusReason === 'string' && body.statusReason.trim()
            ? body.statusReason.trim().slice(0, 300)
            : lockedTarget.statusReason;

        const updatedRow = await tx.store.update({
          where: { id },
          data: {
            status: targetStatus,
          },
        });
        const nextMeta = await mergeEntityMeta(
          tx,
          'STORE',
          id,
          {
            statusReason: reasonStr,
            statusUpdatedAt: new Date().toISOString(),
            statusUpdatedBy: auth.admin.id,
          },
          existingMeta
        );
        const updatedRecord = mapPrismaStoreToRecord(updatedRow, [], [], nextMeta);

        await recordAuditLog(
          {
            actorAdminId: auth.admin.id,
            actorName: auth.admin.name,
            actorRole: auth.admin.role,
            action: 'STORE_STATUS_CHANGED',
            module: 'Stores',
            recordId: updatedRecord.code,
            previousValue: prev,
            updatedValue: {
              status: updatedRecord.status,
              isActive: updatedRecord.isActive,
              statusReason: updatedRecord.statusReason,
            },
            remarks: reasonStr ?? null,
          },
          tx
        );

        return { status: 200 as const, body: { store: updatedRecord } };
      });
      return NextResponse.json(outcome.body, { status: outcome.status });
    } catch (error) {
      const mapped = mapPostgresError(error);
      return NextResponse.json({ error: mapped.error }, { status: mapped.httpStatus });
    }
  }

  // Full store edit
  const parsed = storeSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid store details.' },
      { status: 400 }
    );
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      const row = await tx.store.findUnique({ where: { id } });
      if (!row) return { status: 404 as const, body: { error: 'Store not found.' } };
      const existingMeta = await loadEntityMeta(tx, 'STORE', id);
      const target = mapPrismaStoreToRecord(row, [], [], existingMeta);

      const normalizedCode = parsed.data.code.toUpperCase();
      const codeConflict = await tx.store.findUnique({ where: { code: normalizedCode } });
      if (codeConflict && codeConflict.id !== id) {
        return {
          status: 409 as const,
          body: { error: `Store code "${normalizedCode}" already exists.` },
        };
      }

      const nextQrIdentifier =
        parsed.data.qrIdentifier !== undefined ? parsed.data.qrIdentifier : target.qrIdentifier;
      if (nextQrIdentifier) {
        const qrConflict = await tx.store.findUnique({
          where: { qrIdentifier: nextQrIdentifier },
        });
        if (qrConflict && qrConflict.id !== id) {
          return {
            status: 409 as const,
            body: {
              error: `QR identifier "${nextQrIdentifier}" is already assigned to ${qrConflict.name} (${qrConflict.code}).`,
            },
          };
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
        return { status: 422 as const, body: { error: transition.error } };
      }

      if (nextStatus === 'ACTIVE' && target.status !== 'ACTIVE') {
        return {
          status: 422 as const,
          body: {
            error:
              'Reactivating an inactive or temporarily closed store requires /api/v1/admin/stores/[id]/status with a mandatory operational reason and Stage D prerequisite verification.',
          },
        };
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

      const updatedRow = await tx.store.update({
        where: { id },
        data: {
          name: parsed.data.name,
          code: normalizedCode,
          branchArea: parsed.data.branchIdentifier,
          qrIdentifier: nextQrIdentifier ?? row.qrIdentifier,
          status: nextStatus,
        },
      });
      const nextMeta = await mergeEntityMeta(
        tx,
        'STORE',
        id,
        {
          ownerContactName: parsed.data.ownerContactName,
          phone: parsed.data.phone,
          email: parsed.data.email,
          address: parsed.data.address,
          latitude: parsed.data.latitude,
          longitude: parsed.data.longitude,
          storeType: parsed.data.storeType,
          registrationType:
            parsed.data.registrationType !== undefined
              ? parsed.data.registrationType
              : target.registrationType,
          registrationNumber:
            parsed.data.registrationNumber !== undefined
              ? parsed.data.registrationNumber
              : target.registrationNumber,
          description: parsed.data.description,
          ...(parsed.data.statusReason !== undefined
            ? { statusReason: parsed.data.statusReason }
            : {}),
          ...(prev.status !== nextStatus
            ? { statusUpdatedAt: new Date().toISOString(), statusUpdatedBy: auth.admin.id }
            : {}),
        },
        existingMeta
      );
      const updated = mapPrismaStoreToRecord(updatedRow, [], [], nextMeta);

      await recordAuditLog(
        {
          actorAdminId: auth.admin.id,
          actorName: auth.admin.name,
          actorRole: auth.admin.role,
          action: 'STORE_UPDATED',
          module: 'Stores',
          recordId: updated.code,
          previousValue: prev,
          updatedValue: {
            name: updated.name,
            code: updated.code,
            branchIdentifier: updated.branchIdentifier,
            ownerContactName: updated.ownerContactName,
            storeType: updated.storeType,
            status: updated.status,
            isActive: updated.isActive,
            qrIdentifier: updated.qrIdentifier,
          },
        },
        tx
      );

      return {
        status: 200 as const,
        body: {
          store: updated,
          canonicalQrUrl: updated.qrIdentifier ? formatStoreQrUrl(updated.qrIdentifier) : null,
        },
      };
    });

    return NextResponse.json(result.body, { status: result.status });
  } catch (error) {
    const mapped = mapPostgresError(error);
    return NextResponse.json({ error: mapped.error }, { status: mapped.httpStatus });
  }
}
