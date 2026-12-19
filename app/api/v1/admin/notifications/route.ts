import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { prisma } from '@/lib/db/prisma';
import { paginateList } from '@/lib/db/store';
import { recordAuditLog } from '@/lib/services/audit';
import { notificationSchema } from '@/lib/validations/schemas';
import type { NotificationRecord } from '@/types';

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(req.url);
  const search = (searchParams.get('search') || '').trim().toLowerCase();

  const [campaigns, customers] = await Promise.all([
    prisma.adminNotificationCampaign.findMany({ orderBy: { createdAt: 'desc' } }),
    prisma.customer.findMany({ where: { deletedAt: null }, orderBy: { name: 'asc' } }),
  ]);

  const mapped: NotificationRecord[] = campaigns.map((n) => ({
    id: n.id,
    title: n.title,
    message: n.message,
    targetAudience: n.targetAudience as NotificationRecord['targetAudience'],
    targetCustomerIds: Array.isArray(n.targetCustomerIds) ? (n.targetCustomerIds as string[]) : [],
    recipientCount: n.recipientCount,
    sentByAdminId: n.sentByAdminId,
    sentByName: n.sentByName,
    deliveryStatus: (n.deliveryStatus as NotificationRecord['deliveryStatus']) || 'DISPATCHED',
    createdAt: n.createdAt.toISOString(),
  }));

  const filtered = mapped.filter((n) => {
    if (!search) return true;
    return (
      n.title.toLowerCase().includes(search) ||
      n.message.toLowerCase().includes(search) ||
      n.sentByName.toLowerCase().includes(search)
    );
  });

  return NextResponse.json({
    ...paginateList(filtered, searchParams.get('page'), searchParams.get('pageSize')),
    customers: customers.map((c) => ({
      id: c.id,
      name: c.name,
      mobile: c.mobile ?? '',
      status: c.deletedAt ? 'INACTIVE' : 'ACTIVE',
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

  const activeCustomers = await prisma.customer.findMany({
    where: { deletedAt: null },
    select: { id: true },
  });
  const activeIdSet = new Set(activeCustomers.map((c) => c.id));

  let recipientIds: string[] = [];
  if (parsed.data.targetAudience === 'ALL_CUSTOMERS') {
    recipientIds = activeCustomers.map((c) => c.id);
  } else {
    recipientIds = Array.from(
      new Set(parsed.data.targetCustomerIds.filter((cid) => activeIdSet.has(cid)))
    );
    if (recipientIds.length === 0) {
      return NextResponse.json(
        { error: 'Select at least one valid target customer.' },
        { status: 400 }
      );
    }
  }

  const created = await prisma.$transaction(async (tx) => {
    const campaign = await tx.adminNotificationCampaign.create({
      data: {
        title: parsed.data.title,
        message: parsed.data.message,
        targetAudience: parsed.data.targetAudience,
        targetCustomerIds: parsed.data.targetAudience === 'SELECTED_CUSTOMERS' ? recipientIds : [],
        recipientCount: recipientIds.length,
        sentByAdminId: auth.admin.id,
        sentByName: auth.admin.name,
        deliveryStatus: 'DISPATCHED',
      },
    });

    if (recipientIds.length > 0) {
      await tx.notification.createMany({
        data: recipientIds.map((customerId) => ({
          customerId,
          title: parsed.data.title,
          message: parsed.data.message,
          type: 'GENERAL_ANNOUNCEMENT',
          relatedRecordType: 'GENERAL',
        })),
      });
    }

    const record: NotificationRecord = {
      id: campaign.id,
      title: campaign.title,
      message: campaign.message,
      targetAudience: campaign.targetAudience as NotificationRecord['targetAudience'],
      targetCustomerIds: Array.isArray(campaign.targetCustomerIds)
        ? (campaign.targetCustomerIds as string[])
        : [],
      recipientCount: campaign.recipientCount,
      sentByAdminId: campaign.sentByAdminId,
      sentByName: campaign.sentByName,
      deliveryStatus: (campaign.deliveryStatus as NotificationRecord['deliveryStatus']) || 'DISPATCHED',
      createdAt: campaign.createdAt.toISOString(),
    };

    await recordAuditLog(
      {
        actorAdminId: auth.admin.id,
        actorName: auth.admin.name,
        actorRole: auth.admin.role,
        action: 'NOTIFICATION_DISPATCHED',
        module: 'Notifications',
        recordId: record.id,
        updatedValue: {
          title: record.title,
          targetAudience: record.targetAudience,
          recipientCount: record.recipientCount,
        },
      },
      tx
    );

    return record;
  });

  return NextResponse.json({ notification: created }, { status: 201 });
}
