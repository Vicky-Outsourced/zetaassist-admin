import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { getStore, mapPostgresError, persistStore } from '@/lib/db/store';
import { appendAuditLogEntry } from '@/lib/services/audit';
import {
  StoreTermsDomainError,
  appendStoreTermsAcceptanceRecord,
  classifyStoreTermsCompliance,
  getActiveStoreTermsVersion,
  runWithStoreTermsCriticalSection,
} from '@/lib/services/store-terms';
import { storeTermsAcceptanceSchema } from '@/lib/validations/schemas';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const db = getStore();
  const store = db.stores.find((s) => s.id === id);
  if (!store) {
    return NextResponse.json({ error: 'Store not found.' }, { status: 404 });
  }

  const compliance = classifyStoreTermsCompliance(db, store);
  return NextResponse.json({
    storeId: store.id,
    acceptances: compliance.acceptances,
    activeTermsVersion: compliance.activeVersion,
    complianceState: compliance.state,
    complianceLabel: compliance.label,
  });
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  const parsed = storeTermsAcceptanceSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid Terms acceptance details.' },
      { status: 400 }
    );
  }

  try {
    const result = await runWithStoreTermsCriticalSection(async (db) => {
      const store = db.stores.find((s) => s.id === id);
      if (!store) {
        throw new StoreTermsDomainError('Store not found.', 404);
      }

      const activeVersion = getActiveStoreTermsVersion(db.storeTermsVersions);
      if (!activeVersion) {
        throw new StoreTermsDomainError(
          'No active Store Terms version exists. Create and activate a Terms version first.',
          422
        );
      }

      if (parsed.data.termsVersionId !== activeVersion.id) {
        throw new StoreTermsDomainError(
          `Submitted Terms version does not match currently active version ${activeVersion.versionCode}.`,
          422
        );
      }

      const acceptance = appendStoreTermsAcceptanceRecord(db, {
        storeId: store.id,
        termsVersion: activeVersion,
        authorizedPersonName: parsed.data.authorizedPersonName,
        authorizedPersonRole: parsed.data.authorizedPersonRole ?? null,
        remarks: parsed.data.remarks ?? null,
        actorAdminId: auth.admin.id,
        actorName: auth.admin.name,
      });

      appendAuditLogEntry({
        actorAdminId: auth.admin.id,
        actorName: auth.admin.name,
        actorRole: auth.admin.role,
        action: 'STORE_TERMS_ACCEPTED',
        module: 'Stores',
        recordId: store.code,
        updatedValue: {
          acceptanceId: acceptance.id,
          storeId: store.id,
          termsVersionId: activeVersion.id,
          termsVersionCode: activeVersion.versionCode,
          termsChecksum: activeVersion.contentChecksum,
          authorizedPersonName: acceptance.authorizedPersonName,
          authorizedPersonRole: acceptance.authorizedPersonRole,
          acceptedManually: true,
        },
        remarks: acceptance.remarks || 'Recorded manual acceptance of active Store Terms.',
      });

      await persistStore();
      const compliance = classifyStoreTermsCompliance(db, store);
      return {
        acceptance,
        complianceState: compliance.state,
        complianceLabel: compliance.label,
      };
    });

    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    if (error instanceof StoreTermsDomainError) {
      return NextResponse.json({ error: error.message }, { status: error.httpStatus });
    }
    const mapped = mapPostgresError(error);
    return NextResponse.json({ error: mapped.error }, { status: mapped.httpStatus });
  }
}
