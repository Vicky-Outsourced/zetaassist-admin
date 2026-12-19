import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin, toAdminUserRecord, toPublicAdmin } from '@/lib/auth/session';
import { prisma } from '@/lib/db/prisma';
import { paginateList } from '@/lib/db/store';

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req, { requireSuperAdmin: true });
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(req.url);
  const search = (searchParams.get('search') || '').trim().toLowerCase();
  const role = searchParams.get('role') || '';
  const status = searchParams.get('status') || '';

  const users = await prisma.adminUser.findMany({
    orderBy: { createdAt: 'asc' },
  });

  const filtered = users
    .map(toAdminUserRecord)
    .filter((u) => {
      if (role && role !== 'ALL' && u.role !== role) return false;
      if (status && status !== 'ALL' && u.status !== status) return false;
      if (!search) return true;
      return u.name.toLowerCase().includes(search) || u.email.toLowerCase().includes(search);
    })
    .map((u) => ({
      ...toPublicAdmin(u),
      hasPasswordConfigured: Boolean(u.passwordHash),
    }));

  return NextResponse.json(
    paginateList(filtered, searchParams.get('page'), searchParams.get('pageSize'))
  );
}
