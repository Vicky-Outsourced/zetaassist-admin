import { describe, expect, it } from 'vitest';
import { createInitialSeedState } from '@/lib/db/seed-data';
import {
  findPotentialDuplicateProducts,
  findPotentialDuplicateServices,
} from '@/lib/services/catalog-duplicates';

describe('Stage C non-blocking duplicate detection', () => {
  it('flags similar master products and surfaces differing brand, variant, pack size, and MRP', () => {
    const db = createInitialSeedState();
    const existingMilk = db.products.find((p) => p.name.includes('Milk'))!;

    const matches = findPotentialDuplicateProducts(db, {
      name: existingMilk.name,
      categoryId: existingMilk.categoryId,
      brand: 'Amul',
      variant: 'Full Cream',
      packSize: '1 Litre',
      mrpValue: 72,
    });

    expect(matches.length).toBeGreaterThanOrEqual(1);
    const hit = matches.find((m) => m.productId === existingMilk.id)!;
    expect(hit).toBeDefined();
    expect(hit.matchingAttributes.length).toBeGreaterThan(0);
    expect(hit.differingAttributes.some((d) => d.includes('Brand'))).toBe(true);
    expect(hit.differingAttributes.some((d) => d.includes('MRP'))).toBe(true);
  });

  it('excludes self when editing an existing product or service', () => {
    const db = createInitialSeedState();
    const prod = db.products[0];
    const prodMatches = findPotentialDuplicateProducts(db, {
      name: prod.name,
      categoryId: prod.categoryId,
      brand: prod.brand,
      variant: prod.variant,
      packSize: prod.packSize,
      mrpValue: prod.mrpValue ?? null,
      excludeProductId: prod.id,
    });
    expect(prodMatches.some((m) => m.productId === prod.id)).toBe(false);

    const srv = db.services[0];
    const srvMatches = findPotentialDuplicateServices(db, {
      name: srv.name,
      categoryId: srv.categoryId,
      scope: srv.scope,
      inclusions: srv.inclusions,
      exclusions: srv.exclusions,
      durationMinutes: srv.durationMinutes,
      conditions: srv.conditions,
      excludeServiceId: srv.id,
    });
    expect(srvMatches.some((m) => m.serviceId === srv.id)).toBe(false);
  });

  it('flags similar services and highlights differing scope, inclusions, exclusions, and duration', () => {
    const db = createInitialSeedState();
    const acService = db.services.find((s) => s.name.includes('AC'))!;

    const matches = findPotentialDuplicateServices(db, {
      name: acService.name,
      categoryId: acService.categoryId,
      scope: 'Outdoor compressor high-pressure wash only',
      inclusions: ['Outdoor condenser coil flush'],
      exclusions: ['Indoor blower dismantling'],
      durationMinutes: 90,
      conditions: 'Balcony safety access needed',
    });

    expect(matches.length).toBeGreaterThanOrEqual(1);
    const hit = matches.find((m) => m.serviceId === acService.id)!;
    expect(hit).toBeDefined();
    expect(['HIGH', 'MODERATE', 'LOW']).toContain(hit.similarityLevel);
    expect(hit.differingDimensions.some((d) => d.includes('Duration'))).toBe(true);
    expect(hit.differingDimensions.some((d) => d.toLowerCase().includes('scope'))).toBe(true);
  });
});
