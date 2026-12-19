import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { mapPrismaTermsVersionToRecord } from '@/lib/db/mappers';
import { prisma } from '@/lib/db/prisma';

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const activeRow = await prisma.adminStoreTermsVersion.findFirst({
    where: { isActive: true },
  });

  return NextResponse.json({
    activeVersion: activeRow ? mapPrismaTermsVersionToRecord(activeRow) : null,
  });
}
