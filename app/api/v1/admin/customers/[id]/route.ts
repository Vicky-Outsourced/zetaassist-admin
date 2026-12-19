import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { prisma } from '@/lib/db/prisma';
import { recordAuditLog } from '@/lib/services/audit';
import { updateCustomerStatusSchema } from '@/lib/validations/schemas';

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const customerRow = await prisma.customer.findUnique({
    where: { id },
    include: { addresses: true },
  });
  if (!customerRow) {
    return NextResponse.json({ error: 'Customer not found.' }, { status: 404 });
  }

  const [bookings, purchases, recurringOrders, customRequests] = await Promise.all([
    prisma.booking.findMany({
      where: { customerId: id },
      include: { service: { select: { name: true } } },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.purchase.findMany({ where: { customerId: id }, orderBy: { createdAt: 'desc' } }),
    prisma.recurringOrder.findMany({ where: { customerId: id }, orderBy: { createdAt: 'desc' } }),
    prisma.customRequest.findMany({ where: { customerId: id }, orderBy: { createdAt: 'desc' } }),
  ]);

  return NextResponse.json({
    customer: {
      id: customerRow.id,
      name: customerRow.name,
      email: customerRow.email,
      mobile: customerRow.mobile ?? '',
      status: customerRow.deletedAt ? 'INACTIVE' : 'ACTIVE',
      addresses: customerRow.addresses.map((a) => ({
        id: a.id,
        label: a.label,
        fullAddress: a.fullAddress,
        city: '',
        pincode: '',
        isDefault: a.isDefault,
      })),
      createdAt: customerRow.createdAt.toISOString(),
    },
    bookings: bookings.map((b) => ({
      ...b,
      serviceName: b.service?.name || b.serviceNameSnapshot || 'Unknown Service',
    })),
    purchases,
    recurringOrders,
    customRequests,
  });
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const customerRow = await prisma.customer.findUnique({ where: { id } });
  if (!customerRow) {
    return NextResponse.json({ error: 'Customer not found.' }, { status: 404 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  const parsed = updateCustomerStatusSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Invalid status update.' },
      { status: 400 }
    );
  }

  const previousStatus = customerRow.deletedAt ? 'INACTIVE' : 'ACTIVE';
  const updated = await prisma.customer.update({
    where: { id },
    data: {
      deletedAt: parsed.data.status === 'INACTIVE' ? new Date() : null,
    },
  });

  await recordAuditLog({
    actorAdminId: auth.admin.id,
    actorName: auth.admin.name,
    actorRole: auth.admin.role,
    action: parsed.data.status === 'ACTIVE' ? 'CUSTOMER_ACTIVATED' : 'CUSTOMER_DEACTIVATED',
    module: 'Customers',
    recordId: updated.id,
    previousValue: { status: previousStatus },
    updatedValue: { status: parsed.data.status },
  });

  return NextResponse.json({
    customer: {
      id: updated.id,
      name: updated.name,
      email: updated.email,
      mobile: updated.mobile ?? '',
      status: updated.deletedAt ? 'INACTIVE' : 'ACTIVE',
      createdAt: updated.createdAt.toISOString(),
    },
  });
}
