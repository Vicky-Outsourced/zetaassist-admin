import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { getStore, persistStore } from '@/lib/db/store';
import { recordAuditLog } from '@/lib/services/audit';
import { faqSchema } from '@/lib/validations/schemas';

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const db = getStore();
  const target = db.faqs.find((f) => f.id === id);
  if (!target) {
    return NextResponse.json({ error: 'FAQ entry not found.' }, { status: 404 });
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  const prev = { question: target.question, status: target.status, displayOrder: target.displayOrder };
  const now = new Date().toISOString();

  if (Object.keys(body).length === 1 && (body.status === 'DRAFT' || body.status === 'PUBLISHED')) {
    target.status = body.status;
    target.updatedAt = now;
  } else {
    const parsed = faqSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Invalid FAQ update.' },
        { status: 400 }
      );
    }
    Object.assign(target, parsed.data, { updatedAt: now });
  }

  await persistStore();

  await recordAuditLog({
    actorAdminId: auth.admin.id,
    actorName: auth.admin.name,
    actorRole: auth.admin.role,
    action: 'FAQ_UPDATED',
    module: 'FAQs & Contact',
    recordId: target.id,
    previousValue: prev,
    updatedValue: { question: target.question, status: target.status, displayOrder: target.displayOrder },
  });

  return NextResponse.json({ faq: target });
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const db = getStore();
  const idx = db.faqs.findIndex((f) => f.id === id);
  if (idx === -1) {
    return NextResponse.json({ error: 'FAQ entry not found.' }, { status: 404 });
  }

  const [removed] = db.faqs.splice(idx, 1);
  await persistStore();

  await recordAuditLog({
    actorAdminId: auth.admin.id,
    actorName: auth.admin.name,
    actorRole: auth.admin.role,
    action: 'FAQ_DELETED',
    module: 'FAQs & Contact',
    recordId: removed.id,
    previousValue: { question: removed.question },
  });

  return NextResponse.json({ success: true });
}
