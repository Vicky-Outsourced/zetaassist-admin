import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { generateId, getStore, persistStore } from '@/lib/db/store';
import { recordAuditLog } from '@/lib/services/audit';
import { customRequestActionSchema } from '@/lib/validations/schemas';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const store = getStore();
  const cr = store.customRequests.find((item) => item.id === id);
  if (!cr) {
    return NextResponse.json({ error: 'Custom request not found.' }, { status: 404 });
  }
  const customer = store.customers.find((c) => c.id === cr.customerId);
  return NextResponse.json({
    customRequest: {
      ...cr,
      customerName: customer?.name || 'Unknown Customer',
      customerMobile: customer?.mobile || '',
      customerEmail: customer?.email || null,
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
  const store = getStore();
  const cr = store.customRequests.find((item) => item.id === id);
  if (!cr) {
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

  if (parsed.data.status === 'REJECTED' && !parsed.data.rejectionReason?.trim()) {
    return NextResponse.json(
      { error: 'A rejection reason is required when rejecting a custom request.' },
      { status: 400 }
    );
  }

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
  await persistStore();

  await recordAuditLog({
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
    remarks: parsed.data.communicationMessage || parsed.data.rejectionReason || cr.internalNotes,
  });

  return NextResponse.json({ customRequest: cr });
}
