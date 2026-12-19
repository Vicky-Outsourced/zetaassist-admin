import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { prisma } from '@/lib/db/prisma';
import { paginateList } from '@/lib/db/store';
import type { AdminRole } from '@/types';

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(req.url);
  const search = (searchParams.get('search') || '').trim().toLowerCase();
  const moduleFilter = searchParams.get('module') || '';
  const from = searchParams.get('from') || '';
  const to = searchParams.get('to') || '';

  const rows = await prisma.adminAuditLog.findMany({
    orderBy: { createdAt: 'desc' },
  });

  const mapped = rows.map((a) => ({
    id: a.id,
    actorAdminId: a.actorAdminId,
    actorName: a.actorName,
    actorRole: a.actorRole as AdminRole,
    action: a.action,
    module: a.module,
    recordId: a.recordId,
    previousValue: (a.previousValue as Record<string, unknown> | null) ?? null,
    updatedValue: (a.updatedValue as Record<string, unknown> | null) ?? null,
    remarks: a.remarks,
    createdAt: a.createdAt.toISOString(),
  }));

  const modules = Array.from(new Set(mapped.map((a) => a.module))).sort();

  const filtered = mapped.filter((entry) => {
    if (moduleFilter && moduleFilter !== 'ALL' && entry.module !== moduleFilter) return false;
    const d = entry.createdAt.slice(0, 10);
    if (from && d < from) return false;
    if (to && d > to) return false;
    if (!search) return true;
    return (
      entry.actorName.toLowerCase().includes(search) ||
      entry.action.toLowerCase().includes(search) ||
      entry.module.toLowerCase().includes(search) ||
      entry.recordId.toLowerCase().includes(search) ||
      (entry.remarks && entry.remarks.toLowerCase().includes(search))
    );
  });

  return NextResponse.json({
    ...paginateList(filtered, searchParams.get('page'), searchParams.get('pageSize') || '20'),
    modules,
  });
}
