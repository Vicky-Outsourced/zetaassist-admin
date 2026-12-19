import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import {
  mapPrismaStoreToRecord,
  mapPrismaTermsAcceptanceToRecord,
} from '@/lib/db/mappers';
import { prisma } from '@/lib/db/prisma';
import { mapPostgresError } from '@/lib/db/store';
import { recordAuditLog } from '@/lib/services/audit';
import {
  StoreTermsDomainError,
  classifyStoreTermsCompliance,
  getActiveStoreTermsVersion,
  loadStoreActivationContextFromPrisma,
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
  const storeRow = await prisma.store.findUnique({ where: { id } });
  if (!storeRow) {
    return NextResponse.json({ error: 'Store not found.' }, { status: 404 });
  }

  const store = mapPrismaStoreToRecord(storeRow);
  const ctx = await loadStoreActivationContextFromPrisma(prisma, store.id);
  const compliance = classifyStoreTermsCompliance(ctx, store);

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
    const result = await runWithStoreTermsCriticalSection(async (tx) => {
      const storeRow = await tx.store.findUnique({ where: { id } });
      if (!storeRow) {
        throw new StoreTermsDomainError('Store not found.', 404);
      }

      const store = mapPrismaStoreToRecord(storeRow);
      const ctx = await loadStoreActivationContextFromPrisma(tx, store.id);
      const activeVersion = getActiveStoreTermsVersion(ctx.storeTermsVersions);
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

      const acceptanceRow = await tx.adminStoreTermsAcceptance.create({
        data: {
          storeId: store.id,
          termsVersionId: activeVersion.id,
          termsVersionCodeSnapshot: activeVersion.versionCode,
          termsChecksumSnapshot: activeVersion.contentChecksum,
          authorizedPersonName: parsed.data.authorizedPersonName.trim(),
          authorizedPersonRole: parsed.data.authorizedPersonRole ?? null,
          acceptedManually: true,
          acceptanceMethod: 'MANUAL_ADMIN_ASSISTED',
          acceptedAt: new Date(),
          recordedByAdminId: auth.admin.id,
          recordedByAdminName: auth.admin.name,
          remarks: parsed.data.remarks ?? null,
        },
      });
      const acceptance = mapPrismaTermsAcceptanceToRecord(acceptanceRow);

      await recordAuditLog(
        {
          actorAdminId: auth.admin.id,
          actorName: auth.admin.name,
          actorRole: auth.admin.role,
          action: 'STORE_TERMS_ACCEPTANCE_RECORDED',
          module: 'StoreTerms',
          recordId: store.code,
          updatedValue: {
            acceptanceId: acceptance.id,
            termsVersionId: activeVersion.id,
            termsVersionCode: activeVersion.versionCode,
            authorizedPersonName: acceptance.authorizedPersonName,
            authorizedPersonRole: acceptance.authorizedPersonRole,
            acceptanceMethod: acceptance.acceptanceMethod,
          },
          remarks: parsed.data.remarks ?? null,
        },
        tx
      );

      const postCtx = {
        ...ctx,
        storeTermsAcceptances: [acceptance, ...ctx.storeTermsAcceptances],
      };
      const compliance = classifyStoreTermsCompliance(postCtx, store);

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
