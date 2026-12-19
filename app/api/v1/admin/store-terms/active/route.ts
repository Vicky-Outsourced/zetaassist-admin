import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { getStore } from '@/lib/db/store';
import { getActiveStoreTermsVersion } from '@/lib/services/store-terms';

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const db = getStore();
  return NextResponse.json({
    activeVersion: getActiveStoreTermsVersion(db.storeTermsVersions),
  });
}
