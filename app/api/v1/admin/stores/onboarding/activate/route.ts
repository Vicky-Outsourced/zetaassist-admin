import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { mapPostgresError, persistStore } from '@/lib/db/store';
import { appendAuditLogEntry } from '@/lib/services/audit';
import {
  StoreTermsDomainError,
  appendStoreTermsAcceptanceRecord,
  evaluateStoreActivationPrerequisites,
  getActiveStoreTermsVersion,
  runWithStoreTermsCriticalSection,
} from '@/lib/services/store-terms';
import { syncStoreIsActive } from '@/lib/services/store-lifecycle';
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
    const outcome = await runWithStoreTermsCriticalSection(async (db) => {
      const store = db.stores.find((s) => s.id === parsed.data.storeId);
      if (!store) {
        return {
          status: 404 as const,
          body: { error: 'Store not found.' },
        };
      }

      if (store.status !== 'DRAFT') {
        return {
          status: 409 as const,
          body: {
            error: `Store "${store.name}" (${store.code}) is already in ${store.status} status and cannot be re-activated via DRAFT onboarding.`,
          },
        };
      }

      const evaluation = evaluateStoreActivationPrerequisites(db, store, {
        mode: 'ONBOARDING_ACTIVATE',
        candidateAcceptance: {
          termsVersionId: parsed.data.termsVersionId,
          authorizedPersonName: parsed.data.authorizedPersonName,
          acceptedManually: parsed.data.acceptedManually,
        },
      });

      const activeTerms = getActiveStoreTermsVersion(db.storeTermsVersions);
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

      const now = new Date().toISOString();
      const acceptance = appendStoreTermsAcceptanceRecord(db, {
        storeId: store.id,
        termsVersion: activeTerms,
        authorizedPersonName: parsed.data.authorizedPersonName,
        authorizedPersonRole: parsed.data.authorizedPersonRole ?? null,
        remarks: parsed.data.remarks ?? null,
        actorAdminId: auth.admin.id,
        actorName: auth.admin.name,
        now,
      });

      const previousValue = {
        status: store.status,
        isActive: store.isActive,
        activatedAt: store.activatedAt,
        activatedBy: store.activatedBy,
      };

      store.status = 'ACTIVE';
      store.isActive = syncStoreIsActive('ACTIVE');
      store.statusReason = 'Onboarding Step 5 activation completed';
      store.statusUpdatedAt = now;
      store.statusUpdatedBy = auth.admin.id;
      store.activatedAt = now;
      store.activatedBy = auth.admin.id;
      store.updatedAt = now;

      appendAuditLogEntry({
        actorAdminId: auth.admin.id,
        actorName: auth.admin.name,
        actorRole: auth.admin.role,
        action: 'STORE_ONBOARDED_ACTIVATED',
        module: 'Stores',
        recordId: store.code,
        previousValue,
        updatedValue: {
          status: store.status,
          isActive: store.isActive,
          activatedAt: store.activatedAt,
          activatedBy: store.activatedBy,
          qrIdentifier: store.qrIdentifier,
          acceptanceId: acceptance.id,
          termsVersionId: activeTerms.id,
          termsVersionCode: activeTerms.versionCode,
          termsChecksum: activeTerms.contentChecksum,
          authorizedPersonName: acceptance.authorizedPersonName,
          catalogCoverageMode: evaluation.catalogCoverageMode,
        },
        remarks: parsed.data.remarks ?? 'Onboarding Step 5 activation completed.',
      });

      await persistStore();

      const postEvaluation = evaluateStoreActivationPrerequisites(db, store, {
        mode: 'OPERATIONAL_REACTIVATE',
      });

      return {
        status: 200 as const,
        body: {
          store,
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
