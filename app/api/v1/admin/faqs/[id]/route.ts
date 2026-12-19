import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { prisma } from '@/lib/db/prisma';
import { recordAuditLog } from '@/lib/services/audit';
import { faqSchema } from '@/lib/validations/schemas';
import type { FaqEntryRecord } from '@/types';

function mapFaq(f: {
  id: string;
  question: string;
  answer: string;
  displayOrder: number;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}): FaqEntryRecord {
  return {
    id: f.id,
    question: f.question,
    answer: f.answer,
    displayOrder: f.displayOrder,
    status: f.isActive ? 'PUBLISHED' : 'DRAFT',
    createdAt: f.createdAt.toISOString(),
    updatedAt: f.updatedAt.toISOString(),
  };
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const target = await prisma.fAQ.findUnique({ where: { id } });
  if (!target) {
    return NextResponse.json({ error: 'FAQ entry not found.' }, { status: 404 });
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  const prev = {
    question: target.question,
    status: target.isActive ? 'PUBLISHED' : 'DRAFT',
    displayOrder: target.displayOrder,
  };

  let updatedRow = target;
  if (Object.keys(body).length === 1 && (body.status === 'DRAFT' || body.status === 'PUBLISHED')) {
    updatedRow = await prisma.fAQ.update({
      where: { id },
      data: { isActive: body.status === 'PUBLISHED' },
    });
  } else {
    const parsed = faqSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Invalid FAQ update.' },
        { status: 400 }
      );
    }
    updatedRow = await prisma.fAQ.update({
      where: { id },
      data: {
        question: parsed.data.question,
        answer: parsed.data.answer,
        displayOrder: parsed.data.displayOrder,
        isActive: parsed.data.status === 'PUBLISHED',
      },
    });
  }

  const faq = mapFaq(updatedRow);
  await recordAuditLog({
    actorAdminId: auth.admin.id,
    actorName: auth.admin.name,
    actorRole: auth.admin.role,
    action: 'FAQ_UPDATED',
    module: 'FAQs & Contact',
    recordId: faq.id,
    previousValue: prev,
    updatedValue: { question: faq.question, status: faq.status, displayOrder: faq.displayOrder },
  });

  return NextResponse.json({ faq });
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const target = await prisma.fAQ.findUnique({ where: { id } });
  if (!target) {
    return NextResponse.json({ error: 'FAQ entry not found.' }, { status: 404 });
  }

  await prisma.$transaction(async (tx) => {
    await tx.fAQ.delete({ where: { id } });
    await recordAuditLog(
      {
        actorAdminId: auth.admin.id,
        actorName: auth.admin.name,
        actorRole: auth.admin.role,
        action: 'FAQ_DELETED',
        module: 'FAQs & Contact',
        recordId: target.id,
        previousValue: { question: target.question },
      },
      tx
    );
  });

  return NextResponse.json({ success: true });
}
