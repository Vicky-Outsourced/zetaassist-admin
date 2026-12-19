import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { mapPrismaTermsVersionToRecord } from '@/lib/db/mappers';
import { mapPostgresError } from '@/lib/db/store';
import { recordAuditLog } from '@/lib/services/audit';
import {
  StoreTermsDomainError,
  runWithStoreTermsCriticalSection,
} from '@/lib/services/store-terms';

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;

  try {
    const result = await runWithStoreTermsCriticalSection(async (tx) => {
      const target = await tx.adminStoreTermsVersion.findUnique({ where: { id } });
      if (!target) {
        throw new StoreTermsDomainError('Store Terms version not found.', 404);
      }

      const prevActive = await tx.adminStoreTermsVersion.findFirst({
        where: { isActive: true, id: { not: target.id } },
      });
      if (prevActive) {
        await tx.adminStoreTermsVersion.update({
          where: { id: prevActive.id },
          data: { isActive: false },
        });
      }

      const updatedRow = target.isActive
        ? target
        : await tx.adminStoreTermsVersion.update({
            where: { id: target.id },
            data: { isActive: true },
          });
      const activated = mapPrismaTermsVersionToRecord(updatedRow);
      const previousActiveVersionId = prevActive?.id ?? null;

      await recordAuditLog(
        {
          actorAdminId: auth.admin.id,
          actorName: auth.admin.name,
          actorRole: auth.admin.role,
          action: 'STORE_TERMS_VERSION_ACTIVATED',
          module: 'StoreTerms',
          recordId: activated.versionCode,
          previousValue: { activeVersionId: previousActiveVersionId },
          updatedValue: {
            activeVersionId: activated.id,
            versionCode: activated.versionCode,
            contentChecksum: activated.contentChecksum,
            isActive: true,
          },
          remarks: 'Switched active Store Terms version; historical acceptance records preserved.',
        },
        tx
      );

      return {
        version: activated,
        previousActiveVersionId,
      };
    });

    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof StoreTermsDomainError) {
      return NextResponse.json({ error: error.message }, { status: error.httpStatus });
    }
    const mapped = mapPostgresError(error);
    return NextResponse.json({ error: mapped.error }, { status: mapped.httpStatus });
  }
}
