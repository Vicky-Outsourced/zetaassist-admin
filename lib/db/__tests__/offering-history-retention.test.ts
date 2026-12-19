import { describe, expect, it } from 'vitest';
import { mapPrismaOfferingAuditToRecord } from '@/lib/db/mappers';

describe('offering audit history Prisma mapper', () => {
  it('maps Prisma AdminOfferingAuditHistory product rows into OfferingAuditHistoryRecord', () => {
    const mapped = mapPrismaOfferingAuditToRecord({
      id: 'aud-1',
      storeId: 'str-1',
      storeCode: 'BLR-01',
      offeringType: 'PRODUCT',
      offeringId: 'off-1',
      itemId: 'prd-1',
      itemName: 'Organic Milk',
      eventType: 'PRICE_UPDATED',
      previousPrice: '50.00',
      newPrice: '55.00',
      previousAvailability: 'AVAILABLE',
      newAvailability: 'AVAILABLE',
      reason: 'Supplier update',
      actorAdminId: 'adm-1',
      actorName: 'Ops Lead',
      createdAt: new Date('2026-12-15T10:00:00.000Z'),
    });

    expect(mapped).toMatchObject({
      id: 'aud-1',
      storeId: 'str-1',
      offeringType: 'PRODUCT',
      previousPricePaise: 5000,
      newPricePaise: 5500,
      actorName: 'Ops Lead',
    });
  });
});
