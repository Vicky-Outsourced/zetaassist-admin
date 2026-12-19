import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { generateId, getStore, paginateList, persistStore } from '@/lib/db/store';
import { recordAuditLog } from '@/lib/services/audit';
import { notificationSchema } from '@/lib/validations/schemas';

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const db = getStore();
  const { searchParams } = new URL(req.url);
  const search = (searchParams.get('search') || '').trim().toLowerCase();

  const filtered = db.notifications.filter((n) => {
    if (!search) return true;
    return (
      n.title.toLowerCase().includes(search) ||
      n.message.toLowerCase().includes(search) ||
      n.sentByName.toLowerCase().includes(search)
    );
  });

  return NextResponse.json({
    ...paginateList(filtered, searchParams.get('page'), searchParams.get('pageSize')),
    customers: db.customers.map((c) => ({
      id: c.id,
      name: c.name,
      mobile: c.mobile,
      status: c.status,
    })),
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

  const parsed = notificationSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid notification payload.' },
      { status: 400 }
    );
  }

  const db = getStore();
  let recipientIds: string[] = [];
  if (parsed.data.targetAudience === 'ALL_CUSTOMERS') {
    recipientIds = db.customers.filter((c) => c.status === 'ACTIVE').map((c) => c.id);
  } else {
    const validActiveIds = new Set(db.customers.map((c) => c.id));
    recipientIds = Array.from(
      new Set(parsed.data.targetCustomerIds.filter((cid) => validActiveIds.has(cid)))
    );
    if (recipientIds.length === 0) {
      return NextResponse.json(
        { error: 'Select at least one valid target customer.' },
        { status: 400 }
      );
    }
  }

  const now = new Date().toISOString();
  const created = {
    id: generateId('not'),
    title: parsed.data.title,
    message: parsed.data.message,
    targetAudience: parsed.data.targetAudience,
    targetCustomerIds:
      parsed.data.targetAudience === 'SELECTED_CUSTOMERS' ? recipientIds : [],
    recipientCount: recipientIds.length,
    sentByAdminId: auth.admin.id,
    sentByName: auth.admin.name,
    deliveryStatus: 'DISPATCHED',
    createdAt: now,
  };

  db.notifications.unshift(created);
  await persistStore();

  await recordAuditLog({
    actorAdminId: auth.admin.id,
    actorName: auth.admin.name,
    actorRole: auth.admin.role,
    action: 'NOTIFICATION_SENT',
    module: 'Notifications',
    recordId: created.id,
    updatedValue: {
      title: created.title,
      targetAudience: created.targetAudience,
      recipientCount: created.recipientCount,
    },
  });

  return NextResponse.json({ notification: created }, { status: 201 });
}
