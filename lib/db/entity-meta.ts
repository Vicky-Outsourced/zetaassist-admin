import type { Prisma } from '@/lib/generated/prisma';
import type { PrismaTransactionClient } from '@/lib/db/prisma';
import { prisma } from '@/lib/db/prisma';

type DbClient = PrismaTransactionClient | typeof prisma;

export type EntityMetaType =
  | 'STORE'
  | 'STORE_PRODUCT_OFFERING'
  | 'STORE_SERVICE_OFFERING'
  | 'STORE_PRICE_APPROVAL'
  | 'STORE_SOURCE_CHANGE'
  | 'BOOKING'
  | 'PURCHASE'
  | 'RECURRING_ORDER'
  | 'CUSTOM_REQUEST'
  | 'PRODUCT'
  | 'SERVICE';

export async function loadEntityMetaMap(
  client: DbClient,
  entityType: EntityMetaType,
  entityIds?: string[]
): Promise<Map<string, Record<string, unknown>>> {
  if (entityIds && entityIds.length === 0) {
    return new Map();
  }
  const rows = await client.adminEntityMeta.findMany({
    where: {
      entityType,
      ...(entityIds ? { entityId: { in: entityIds } } : {}),
    },
  });
  return new Map(
    rows.map((r) => [r.entityId, ((r.payload ?? {}) as Record<string, unknown>) || {}])
  );
}

export async function loadEntityMeta(
  client: DbClient,
  entityType: EntityMetaType,
  entityId: string
): Promise<Record<string, unknown>> {
  const row = await client.adminEntityMeta.findUnique({
    where: { entityType_entityId: { entityType, entityId } },
  });
  return ((row?.payload ?? {}) as Record<string, unknown>) || {};
}

export async function mergeEntityMeta(
  client: DbClient,
  entityType: EntityMetaType,
  entityId: string,
  patch: Record<string, unknown>,
  preloadedPrev?: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const prev = preloadedPrev ?? (await loadEntityMeta(client, entityType, entityId));
  const next = { ...prev, ...patch };
  await client.adminEntityMeta.upsert({
    where: { entityType_entityId: { entityType, entityId } },
    create: {
      entityType,
      entityId,
      payload: next as Prisma.InputJsonValue,
    },
    update: {
      payload: next as Prisma.InputJsonValue,
    },
  });
  return next;
}
