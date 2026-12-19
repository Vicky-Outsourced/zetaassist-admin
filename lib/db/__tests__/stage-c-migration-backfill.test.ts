import { describe, expect, it } from 'vitest';
import {
  mapPrismaProductOfferingToRecord,
  mapPrismaServiceOfferingToRecord,
} from '@/lib/db/mappers';

describe('Stage C Prisma offering mappers', () => {
  it('maps StoreProductOffering Prisma row to canonical StoreProductOfferingRecord', () => {
    const rec = mapPrismaProductOfferingToRecord({
      id: 'spo-1',
      storeId: 'str-1',
      productId: 'prd-1',
      basePrice: '125.50',
      isAvailable: true,
      isActive: true,
      availabilityStatus: 'AVAILABLE',
      storeAttributes: { aisle: 'A1' },
      createdAt: new Date('2026-12-15T00:00:00.000Z'),
      updatedAt: new Date('2026-12-15T00:00:00.000Z'),
    });

    expect(rec.storeSellingPrice).toBe(125.5);
    expect(rec.storeSellingPricePaise).toBe(12550);
    expect(rec.availabilityStatus).toBe('AVAILABLE');
    expect(rec.storeAttributes).toEqual({ aisle: 'A1' });
  });

  it('maps StoreServiceOffering Prisma row to canonical StoreServiceOfferingRecord', () => {
    const rec = mapPrismaServiceOfferingToRecord({
      id: 'sso-1',
      storeId: 'str-1',
      serviceId: 'srv-1',
      storePrice: '499.00',
      isAvailable: true,
      isActive: true,
      availabilityStatus: 'AVAILABLE',
      offeringNotes: 'Same-day slot',
      serviceConfig: { crewSize: 2 },
      createdAt: new Date('2026-12-15T00:00:00.000Z'),
      updatedAt: new Date('2026-12-15T00:00:00.000Z'),
    });

    expect(rec.storePrice).toBe(499);
    expect(rec.storePricePaise).toBe(49900);
    expect(rec.offeringNotes).toBe('Same-day slot');
  });
});
