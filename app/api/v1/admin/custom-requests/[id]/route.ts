import { Prisma } from '@/lib/generated/prisma';
import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { generateId, prisma } from '@/lib/db/store';
import { mapPrismaCustomRequestToRecord } from '@/lib/db/mappers';
import { recordAuditLog } from '@/lib/services/audit';
import { customRequestActionSchema } from '@/lib/validations/schemas';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const raw = await prisma.customRequest.findUnique({
    where: { id },
    include: { customer: true },
  });
  if (!raw) {
    return NextResponse.json({ error: 'Custom request not found.' }, { status: 404 });
  }
  const metaRow = await prisma.adminEntityMeta.findUnique({
    where: { entityType_entityId: { entityType: 'CUSTOM_REQUEST', entityId: raw.id } },
  });
  const cr = mapPrismaCustomRequestToRecord(
    raw,
    (metaRow?.payload ?? {}) as Record<string, unknown>
  );
  return NextResponse.json({
    customRequest: {
      ...cr,
      customerName: raw.customer?.name || 'Unknown Customer',
      customerMobile: raw.customer?.mobile || '',
      customerEmail: raw.customer?.email || null,
    },
  });
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const raw = await prisma.customRequest.findUnique({ where: { id } });
  if (!raw) {
    return NextResponse.json({ error: 'Custom request not found.' }, { status: 404 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  const parsed = customRequestActionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid update.' },
      { status: 400 }
    );
  }

  if (parsed.data.status === 'DECLINED' && !parsed.data.rejectionReason?.trim()) {
    return NextResponse.json(
      { error: 'A rejection reason is required when declining a custom request.' },
      { status: 400 }
    );
  }

  const metaRow = await prisma.adminEntityMeta.findUnique({
    where: { entityType_entityId: { entityType: 'CUSTOM_REQUEST', entityId: raw.id } },
  });
  const meta = ((metaRow?.payload ?? {}) as Record<string, unknown>) || {};
  const cr = mapPrismaCustomRequestToRecord(raw, meta);

  const prev = {
    status: cr.status,
    proposedPrice: cr.proposedPrice,
    rejectionReason: cr.rejectionReason,
  };
  const now = new Date().toISOString();

  if (parsed.data.status !== undefined) cr.status = parsed.data.status;
  if (parsed.data.proposedPrice !== undefined) cr.proposedPrice = parsed.data.proposedPrice;
  if (parsed.data.rejectionReason !== undefined) cr.rejectionReason = parsed.data.rejectionReason;
  if (parsed.data.internalNotes !== undefined) cr.internalNotes = parsed.data.internalNotes;
  if (parsed.data.communicationMessage?.trim()) {
    cr.communications.push({
      id: generateId('comm'),
      sender: 'ADMIN',
      senderName: auth.admin.name,
      message: parsed.data.communicationMessage.trim(),
      timestamp: now,
    });
  }
  cr.updatedAt = now;

  await prisma.$transaction(async (tx) => {
    if (parsed.data.status !== undefined) {
      await tx.customRequest.update({
        where: { id: raw.id },
        data: { status: parsed.data.status },
      });
    }
    const nextPayload = {
      ...meta,
      proposedPrice: cr.proposedPrice,
      rejectionReason: cr.rejectionReason,
      internalNotes: cr.internalNotes,
      communications: cr.communications,
    };
    await tx.adminEntityMeta.upsert({
      where: { entityType_entityId: { entityType: 'CUSTOM_REQUEST', entityId: raw.id } },
      create: {
        entityType: 'CUSTOM_REQUEST',
        entityId: raw.id,
        payload: nextPayload as unknown as Prisma.InputJsonValue,
      },
      update: {
        payload: nextPayload as unknown as Prisma.InputJsonValue,
      },
    });
    await recordAuditLog(
      {
        actorAdminId: auth.admin.id,
        actorName: auth.admin.name,
        actorRole: auth.admin.role,
        action: 'CUSTOM_REQUEST_UPDATED',
        module: 'Custom Requests',
        recordId: cr.reference,
        previousValue: prev,
        updatedValue: {
          status: cr.status,
          proposedPrice: cr.proposedPrice,
          rejectionReason: cr.rejectionReason,
        },
        remarks:
          parsed.data.communicationMessage || parsed.data.rejectionReason || cr.internalNotes,
      },
      tx
    );
  });

  return NextResponse.json({ customRequest: cr });
}
