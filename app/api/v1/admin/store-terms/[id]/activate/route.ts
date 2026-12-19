import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { mapPostgresError, persistStore } from '@/lib/db/store';
import { appendAuditLogEntry } from '@/lib/services/audit';
import {
  StoreTermsDomainError,
  activateStoreTermsVersionRecord,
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
    const result = await runWithStoreTermsCriticalSection(async (db) => {
      const { activated, previousActiveVersionId } = activateStoreTermsVersionRecord(db, id);

      appendAuditLogEntry({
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
      });

      await persistStore();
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
