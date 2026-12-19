import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { loadEntityMeta, mergeEntityMeta } from '@/lib/db/entity-meta';
import {
  mapPrismaStoreToRecord,
  mapPrismaTermsAcceptanceToRecord,
} from '@/lib/db/mappers';
import { mapPostgresError } from '@/lib/db/store';
import { recordAuditLog } from '@/lib/services/audit';
import {
  StoreTermsDomainError,
  evaluateStoreActivationPrerequisites,
  getActiveStoreTermsVersion,
  loadStoreActivationContextFromPrisma,
  runWithStoreTermsCriticalSection,
} from '@/lib/services/store-terms';
import { storeOnboardingActivateSchema } from '@/lib/validations/schemas';

export async function POST(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  const parsed = storeOnboardingActivateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid onboarding activation payload.' },
      { status: 400 }
    );
  }

  try {
    const outcome = await runWithStoreTermsCriticalSection(async (tx) => {
      const storeRow = await tx.store.findUnique({ where: { id: parsed.data.storeId } });
      if (!storeRow) {
        return {
          status: 404 as const,
          body: { error: 'Store not found.' },
        };
      }

      const existingMeta = await loadEntityMeta(tx, 'STORE', storeRow.id);
      const store = mapPrismaStoreToRecord(storeRow, [], [], existingMeta);

      if (store.status !== 'DRAFT') {
        return {
          status: 409 as const,
          body: {
            error: `Store "${store.name}" (${store.code}) is already in ${store.status} status and cannot be re-activated via DRAFT onboarding.`,
          },
        };
      }

      const ctx = await loadStoreActivationContextFromPrisma(tx, store.id, {
        preloadedStoreMeta: existingMeta,
      });
      const evaluation = evaluateStoreActivationPrerequisites(ctx, store, {
        mode: 'ONBOARDING_ACTIVATE',
        candidateAcceptance: {
          termsVersionId: parsed.data.termsVersionId,
          authorizedPersonName: parsed.data.authorizedPersonName,
          acceptedManually: parsed.data.acceptedManually,
        },
      });

      const activeTerms = getActiveStoreTermsVersion(ctx.storeTermsVersions);
      if (!evaluation.readyForActivation || !activeTerms || activeTerms.id !== parsed.data.termsVersionId) {
        const failedCheck = evaluation.checks.find((c) => !c.passed);
        return {
          status: 422 as const,
          body: {
            error:
              failedCheck?.blockingReasons[0] ||
              failedCheck?.message ||
              'Store does not satisfy all six onboarding activation prerequisites.',
            evaluation,
          },
        };
      }

      const now = new Date();
      const acceptanceRow = await tx.adminStoreTermsAcceptance.create({
        data: {
          storeId: store.id,
          termsVersionId: activeTerms.id,
          termsVersionCodeSnapshot: activeTerms.versionCode,
          termsChecksumSnapshot: activeTerms.contentChecksum,
          authorizedPersonName: parsed.data.authorizedPersonName.trim(),
          authorizedPersonRole: parsed.data.authorizedPersonRole ?? null,
          acceptedManually: true,
          acceptanceMethod: 'MANUAL_ADMIN_ASSISTED',
          acceptedAt: now,
          recordedByAdminId: auth.admin.id,
          recordedByAdminName: auth.admin.name,
          remarks: parsed.data.remarks ?? null,
        },
      });
      const acceptance = mapPrismaTermsAcceptanceToRecord(acceptanceRow);

      const previousValue = {
        status: store.status,
        isActive: store.isActive,
        activatedAt: store.activatedAt,
        activatedBy: store.activatedBy,
      };

      const updatedRow = await tx.store.update({
        where: { id: store.id },
        data: {
          status: 'ACTIVE',
        },
      });
      const nextMeta = await mergeEntityMeta(
        tx,
        'STORE',
        store.id,
        {
          statusReason: 'Onboarding Step 5 activation completed',
          statusUpdatedAt: now.toISOString(),
          statusUpdatedBy: auth.admin.id,
          activatedAt: now.toISOString(),
          activatedBy: auth.admin.id,
        },
        existingMeta
      );
      const updatedStore = mapPrismaStoreToRecord(updatedRow, [], [], nextMeta);

      await recordAuditLog(
        {
          actorAdminId: auth.admin.id,
          actorName: auth.admin.name,
          actorRole: auth.admin.role,
          action: 'STORE_ONBOARDED_ACTIVATED',
          module: 'Stores',
          recordId: updatedStore.code,
          previousValue,
          updatedValue: {
            status: updatedStore.status,
            isActive: updatedStore.isActive,
            activatedAt: updatedStore.activatedAt,
            activatedBy: updatedStore.activatedBy,
            qrIdentifier: updatedStore.qrIdentifier,
            acceptanceId: acceptance.id,
            termsVersionId: activeTerms.id,
            termsVersionCode: activeTerms.versionCode,
          },
          remarks: parsed.data.remarks ?? 'Store onboarding Step 5 completed and activated.',
        },
        tx
      );

      const postContext = {
        ...ctx,
        stores: ctx.stores.map((s) => (s.id === updatedStore.id ? updatedStore : s)),
        storeTermsAcceptances: [acceptance, ...ctx.storeTermsAcceptances],
      };
      const postEvaluation = evaluateStoreActivationPrerequisites(postContext, updatedStore, {
        mode: 'OPERATIONAL_REACTIVATE',
      });

      return {
        status: 200 as const,
        body: {
          store: updatedStore,
          acceptance,
          evaluation: postEvaluation,
        },
      };
    });

    return NextResponse.json(outcome.body, { status: outcome.status });
  } catch (error) {
    if (error instanceof StoreTermsDomainError) {
      return NextResponse.json({ error: error.message }, { status: error.httpStatus });
    }
    const mapped = mapPostgresError(error);
    return NextResponse.json({ error: mapped.error }, { status: mapped.httpStatus });
  }
}
