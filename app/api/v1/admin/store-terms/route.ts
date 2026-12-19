import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { mapPrismaTermsVersionToRecord } from '@/lib/db/mappers';
import { prisma } from '@/lib/db/prisma';
import { mapPostgresError } from '@/lib/db/store';
import { recordAuditLog } from '@/lib/services/audit';
import {
  StoreTermsDomainError,
  computeTermsContentChecksum,
  getActiveStoreTermsVersion,
  normalizeTermsMarkdown,
  runWithStoreTermsCriticalSection,
} from '@/lib/services/store-terms';
import { createStoreTermsVersionSchema } from '@/lib/validations/schemas';

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const rows = await prisma.adminStoreTermsVersion.findMany({
    orderBy: [{ isActive: 'desc' }, { createdAt: 'desc' }],
  });
  const versions = rows.map(mapPrismaTermsVersionToRecord);

  return NextResponse.json({
    versions,
    activeVersion: getActiveStoreTermsVersion(versions),
    total: versions.length,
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

  const parsed = createStoreTermsVersionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid Store Terms version details.' },
      { status: 400 }
    );
  }

  try {
    const result = await runWithStoreTermsCriticalSection(async (tx) => {
      const normalizedCode = parsed.data.versionCode.trim();
      const duplicate = await tx.adminStoreTermsVersion.findFirst({
        where: { versionCode: { equals: normalizedCode, mode: 'insensitive' } },
      });
      if (duplicate) {
        throw new StoreTermsDomainError(
          `Store Terms version code "${normalizedCode}" already exists.`,
          409
        );
      }

      const normalizedMarkdown = normalizeTermsMarkdown(parsed.data.contentMarkdown);
      const checksum = computeTermsContentChecksum(normalizedMarkdown);

      let deactivatedVersionId: string | null = null;
      if (parsed.data.activateImmediately) {
        const currentActive = await tx.adminStoreTermsVersion.findFirst({
          where: { isActive: true },
        });
        if (currentActive) {
          deactivatedVersionId = currentActive.id;
          await tx.adminStoreTermsVersion.update({
            where: { id: currentActive.id },
            data: { isActive: false },
          });
        }
      }

      const createdRow = await tx.adminStoreTermsVersion.create({
        data: {
          versionCode: normalizedCode,
          title: parsed.data.title.trim(),
          contentMarkdown: normalizedMarkdown,
          contentChecksum: checksum,
          effectiveDate: new Date(`${parsed.data.effectiveDate}T00:00:00.000Z`),
          isActive: Boolean(parsed.data.activateImmediately),
          createdByAdminId: auth.admin.id,
          createdByAdminName: auth.admin.name,
        },
      });
      const version = mapPrismaTermsVersionToRecord(createdRow);

      await recordAuditLog(
        {
          actorAdminId: auth.admin.id,
          actorName: auth.admin.name,
          actorRole: auth.admin.role,
          action: 'STORE_TERMS_VERSION_CREATED',
          module: 'StoreTerms',
          recordId: version.versionCode,
          previousValue: deactivatedVersionId ? { activeVersionId: deactivatedVersionId } : null,
          updatedValue: {
            versionId: version.id,
            versionCode: version.versionCode,
            title: version.title,
            effectiveDate: version.effectiveDate,
            contentChecksum: version.contentChecksum,
            isActive: version.isActive,
          },
          remarks: version.isActive
            ? 'Created and immediately activated Store Terms version.'
            : 'Created inactive Store Terms version.',
        },
        tx
      );

      const activeRow = await tx.adminStoreTermsVersion.findFirst({ where: { isActive: true } });
      return {
        version,
        activeVersion: activeRow ? mapPrismaTermsVersionToRecord(activeRow) : null,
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
