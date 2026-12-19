import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { generateId, getStore, paginateList, persistStore } from '@/lib/db/store';
import { recordAuditLog } from '@/lib/services/audit';
import { contactInfoSchema, faqSchema } from '@/lib/validations/schemas';

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const db = getStore();
  const { searchParams } = new URL(req.url);
  const search = (searchParams.get('search') || '').trim().toLowerCase();
  const status = searchParams.get('status') || '';

  const sorted = [...db.faqs]
    .sort((a, b) => a.displayOrder - b.displayOrder)
    .filter((f) => {
      if (status && status !== 'ALL' && f.status !== status) return false;
      if (!search) return true;
      return (
        f.question.toLowerCase().includes(search) ||
        f.answer.toLowerCase().includes(search)
      );
    });

  return NextResponse.json({
    ...paginateList(sorted, searchParams.get('page'), searchParams.get('pageSize')),
    contactInfo: db.contactInfo,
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

  const parsed = faqSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid FAQ entry.' },
      { status: 400 }
    );
  }

  const db = getStore();
  const now = new Date().toISOString();
  const created = {
    id: generateId('faq'),
    ...parsed.data,
    createdAt: now,
    updatedAt: now,
  };

  db.faqs.push(created);
  await persistStore();

  await recordAuditLog({
    actorAdminId: auth.admin.id,
    actorName: auth.admin.name,
    actorRole: auth.admin.role,
    action: 'FAQ_CREATED',
    module: 'FAQs & Contact',
    recordId: created.id,
    updatedValue: { question: created.question, status: created.status },
  });

  return NextResponse.json({ faq: created }, { status: 201 });
}

export async function PUT(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  const parsed = contactInfoSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid contact information.' },
      { status: 400 }
    );
  }

  const db = getStore();
  const prev = { ...db.contactInfo };
  db.contactInfo = {
    ...parsed.data,
    updatedAt: new Date().toISOString(),
  };
  await persistStore();

  await recordAuditLog({
    actorAdminId: auth.admin.id,
    actorName: auth.admin.name,
    actorRole: auth.admin.role,
    action: 'CONTACT_INFO_UPDATED',
    module: 'FAQs & Contact',
    recordId: 'contact_info',
    previousValue: prev,
    updatedValue: { ...db.contactInfo },
  });

  return NextResponse.json({ contactInfo: db.contactInfo });
}
