import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { prisma } from '@/lib/db/prisma';
import { paginateList } from '@/lib/db/store';
import { recordAuditLog } from '@/lib/services/audit';
import { contactInfoSchema, faqSchema } from '@/lib/validations/schemas';
import type { ContactInfoRecord, FaqEntryRecord } from '@/types';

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

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(req.url);
  const search = (searchParams.get('search') || '').trim().toLowerCase();
  const status = searchParams.get('status') || '';

  const [rows, support] = await Promise.all([
    prisma.fAQ.findMany({ orderBy: { displayOrder: 'asc' } }),
    prisma.supportConfiguration.findUnique({ where: { singletonKey: 'GLOBAL' } }),
  ]);

  const filtered = rows
    .map(mapFaq)
    .filter((f) => {
      if (status && status !== 'ALL' && f.status !== status) return false;
      if (!search) return true;
      return (
        f.question.toLowerCase().includes(search) ||
        f.answer.toLowerCase().includes(search)
      );
    });

  const contactInfo: ContactInfoRecord = {
    phone: support?.phoneNumber ?? '',
    email: '',
    supportHours: support?.supportHours ?? '',
    supportNote: '',
    status: 'PUBLISHED',
    updatedAt: support?.updatedAt.toISOString() ?? new Date(0).toISOString(),
  };

  return NextResponse.json({
    ...paginateList(filtered, searchParams.get('page'), searchParams.get('pageSize')),
    contactInfo,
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

  const row = await prisma.fAQ.create({
    data: {
      category: 'GENERAL_QUESTIONS',
      question: parsed.data.question,
      answer: parsed.data.answer,
      displayOrder: parsed.data.displayOrder,
      isActive: parsed.data.status === 'PUBLISHED',
    },
  });
  const created = mapFaq(row);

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

  const prev = await prisma.supportConfiguration.findUnique({ where: { singletonKey: 'GLOBAL' } });
  const updated = await prisma.supportConfiguration.upsert({
    where: { singletonKey: 'GLOBAL' },
    create: {
      singletonKey: 'GLOBAL',
      phoneNumber: parsed.data.phone,
      whatsappNumber: '',
      supportHours: parsed.data.supportHours,
    },
    update: {
      phoneNumber: parsed.data.phone,
      supportHours: parsed.data.supportHours,
    },
  });

  const contactInfo: ContactInfoRecord = {
    phone: updated.phoneNumber,
    email: parsed.data.email,
    supportHours: updated.supportHours,
    supportNote: parsed.data.supportNote,
    status: parsed.data.status,
    updatedAt: updated.updatedAt.toISOString(),
  };

  await recordAuditLog({
    actorAdminId: auth.admin.id,
    actorName: auth.admin.name,
    actorRole: auth.admin.role,
    action: 'CONTACT_INFO_UPDATED',
    module: 'FAQs & Contact',
    recordId: 'support_contact',
    previousValue: prev
      ? {
          supportPhone: prev.phoneNumber,
          whatsappNumber: prev.whatsappNumber,
          supportHours: prev.supportHours,
        }
      : null,
    updatedValue: { ...contactInfo },
  });

  return NextResponse.json({ contactInfo });
}
