import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { getStore, mapPostgresError, persistStore } from '@/lib/db/store';
import { appendAuditLogEntry } from '@/lib/services/audit';
import {
  StoreTermsDomainError,
  createStoreTermsVersionRecord,
  getActiveStoreTermsVersion,
  runWithStoreTermsCriticalSection,
} from '@/lib/services/store-terms';
import { createStoreTermsVersionSchema } from '@/lib/validations/schemas';

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const db = getStore();
  const versions = [...db.storeTermsVersions].sort((a, b) => {
    if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
    return b.createdAt.localeCompare(a.createdAt);
  });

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
    const result = await runWithStoreTermsCriticalSection(async (db) => {
      const created = createStoreTermsVersionRecord(db, {
        versionCode: parsed.data.versionCode,
        title: parsed.data.title,
        contentMarkdown: parsed.data.contentMarkdown,
        effectiveDate: parsed.data.effectiveDate,
        activateImmediately: parsed.data.activateImmediately,
        actorAdminId: auth.admin.id,
        actorName: auth.admin.name,
      });

      appendAuditLogEntry({
        actorAdminId: auth.admin.id,
        actorName: auth.admin.name,
        actorRole: auth.admin.role,
        action: 'STORE_TERMS_VERSION_CREATED',
        module: 'StoreTerms',
        recordId: created.version.versionCode,
        previousValue: created.deactivatedVersionId
          ? { activeVersionId: created.deactivatedVersionId }
          : null,
        updatedValue: {
          versionId: created.version.id,
          versionCode: created.version.versionCode,
          title: created.version.title,
          effectiveDate: created.version.effectiveDate,
          contentChecksum: created.version.contentChecksum,
          isActive: created.version.isActive,
        },
        remarks: created.version.isActive
          ? 'Created and immediately activated Store Terms version.'
          : 'Created inactive Store Terms version.',
      });

      await persistStore();
      return {
        version: created.version,
        activeVersion: getActiveStoreTermsVersion(db.storeTermsVersions),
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
