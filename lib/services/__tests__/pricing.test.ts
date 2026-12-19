import { describe, expect, it } from 'vitest';
import {
  NON_CONNECTED_PRODUCT_MARKUP_BPS,
  PricingValidationError,
  calculateNonConnectedMarkedUpPaise,
  paiseToRupees,
  parsePgBigIntToSafePaise,
  parseRupeesToPaise,
  resolveProductOfferingPrice,
  resolveServiceOfferingPrice,
  selectCheapestEligibleProductOffering,
  validateProductOfferingMrp,
} from '@/lib/services/pricing';
import type { ProductOfferingCandidateInput } from '@/types';

describe('pricing service — currency conversion', () => {
  it('parses valid rupee strings into exact integer paise', () => {
    expect(parseRupeesToPaise('0')).toBe(0);
    expect(parseRupeesToPaise('0.00')).toBe(0);
    expect(parseRupeesToPaise('0.05')).toBe(5);
    expect(parseRupeesToPaise('100')).toBe(10000);
    expect(parseRupeesToPaise('100.1')).toBe(10010);
    expect(parseRupeesToPaise('100.10')).toBe(10010);
    expect(parseRupeesToPaise(' 42.50 ')).toBe(4250);
    expect(parseRupeesToPaise('99999999.99')).toBe(9999999999);
  });

  it('parses valid numeric inputs into exact integer paise', () => {
    expect(parseRupeesToPaise(0)).toBe(0);
    expect(parseRupeesToPaise(1)).toBe(100);
    expect(parseRupeesToPaise(100.1)).toBe(10010);
    expect(parseRupeesToPaise(100.10)).toBe(10010);
    expect(parseRupeesToPaise(99999999.99)).toBe(9999999999);
  });

  it('supports zero when allowZero is true and rejects zero when allowZero is false', () => {
    expect(parseRupeesToPaise('0.00', { allowZero: true })).toBe(0);
    expect(parseRupeesToPaise(0, { allowZero: true })).toBe(0);
    expect(() => parseRupeesToPaise('0.00', { allowZero: false })).toThrow(PricingValidationError);
    expect(() => parseRupeesToPaise(0, { allowZero: false })).toThrow(PricingValidationError);
  });

  it('rejects malformed currency formats and negative values', () => {
    const malformedInputs: Array<string | number> = [
      '',
      '   ',
      'abc',
      '₹100.00',
      '1,000.00',
      '.50',
      '100.',
      '10..50',
      '+10.00',
      '-1',
      '-0.01',
      -1,
      -0,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      '1e2',
    ];

    for (const input of malformedInputs) {
      expect(() => parseRupeesToPaise(input)).toThrow(PricingValidationError);
    }
  });

  it('rejects more than two decimal places without silently rounding', () => {
    expect(() => parseRupeesToPaise('10.123')).toThrow(PricingValidationError);
    expect(() => parseRupeesToPaise('10.999')).toThrow(PricingValidationError);
    expect(() => parseRupeesToPaise(10.125)).toThrow(PricingValidationError);
    expect(() => parseRupeesToPaise('0.001')).toThrow(PricingValidationError);
    // Floating-point sum 0.1 + 0.2 evaluates to 0.30000000000000004 (exceeds 2 decimals)
    expect(() => parseRupeesToPaise(0.1 + 0.2)).toThrow(PricingValidationError);
  });

  it('rejects unsafe monetary values exceeding Number.MAX_SAFE_INTEGER paise', () => {
    expect(() => parseRupeesToPaise('90071992547410.00')).toThrow(PricingValidationError);
    expect(() => parseRupeesToPaise('99999999999999.99')).toThrow(PricingValidationError);
    expect(() => parseRupeesToPaise(Number.MAX_SAFE_INTEGER)).toThrow(PricingValidationError);
    expect(() => parseRupeesToPaise(Number.MAX_VALUE)).toThrow(PricingValidationError);
  });

  it('converts integer paise to canonical 2-decimal rupee strings and rejects invalid paise', () => {
    expect(paiseToRupees(0)).toBe('0.00');
    expect(paiseToRupees(5)).toBe('0.05');
    expect(paiseToRupees(10)).toBe('0.10');
    expect(paiseToRupees(10511)).toBe('105.11');
    expect(paiseToRupees(9999999999)).toBe('99999999.99');

    expect(() => paiseToRupees(-1)).toThrow(PricingValidationError);
    expect(() => paiseToRupees(10.5)).toThrow(PricingValidationError);
    expect(() => paiseToRupees(Number.NaN)).toThrow(PricingValidationError);
    expect(() => paiseToRupees(Number.MAX_SAFE_INTEGER + 1)).toThrow(PricingValidationError);
  });
});

describe('pricing service — fixed 500 bps markup & rounding', () => {
  it('fixes the non-connected markup at exactly 500 bps (5%)', () => {
    expect(NON_CONNECTED_PRODUCT_MARKUP_BPS).toBe(500);
    expect(calculateNonConnectedMarkedUpPaise(10000)).toBe(10500);
    expect(paiseToRupees(calculateNonConnectedMarkedUpPaise(10000))).toBe('105.00');
  });

  it('matches the mandatory ₹100.10 × 1.05 = ₹105.11 example using BigInt half-up rounding', () => {
    const basePaise = parseRupeesToPaise('100.10');
    expect(basePaise).toBe(10010);

    const markedUpPaise = calculateNonConnectedMarkedUpPaise(basePaise);
    expect(markedUpPaise).toBe(10511);
    expect(paiseToRupees(markedUpPaise)).toBe('105.11');
  });

  it('handles half-up rounding boundaries accurately for small paise amounts', () => {
    // 1 * 1.05 = 1.05 -> 1
    expect(calculateNonConnectedMarkedUpPaise(1)).toBe(1);
    // 9 * 1.05 = 9.45 -> 9
    expect(calculateNonConnectedMarkedUpPaise(9)).toBe(9);
    // 10 * 1.05 = 10.50 -> 11 (exact half rounds up)
    expect(calculateNonConnectedMarkedUpPaise(10)).toBe(11);
    // 30 * 1.05 = 31.50 -> 32 (exact half rounds up)
    expect(calculateNonConnectedMarkedUpPaise(30)).toBe(32);
    // 50 * 1.05 = 52.50 -> 53 (exact half rounds up)
    expect(calculateNonConnectedMarkedUpPaise(50)).toBe(53);
  });

  it('computes large monetary values safely without floating-point precision loss', () => {
    const largeBasePaise = parseRupeesToPaise('99999999.99');
    expect(largeBasePaise).toBe(9999999999);

    const markedUpPaise = calculateNonConnectedMarkedUpPaise(largeBasePaise);
    expect(markedUpPaise).toBe(10499999999);
    expect(paiseToRupees(markedUpPaise)).toBe('104999999.99');
  });
});

describe('pricing service — MRP validation and customer price resolution', () => {
  it('validates MRP applicability states without mutating base selling price', () => {
    const notApplicable = validateProductOfferingMrp({
      storeBaseUnitRupees: '125.00',
      mrpApplicable: false,
      mrpRupees: null,
    });
    expect(notApplicable).toEqual({
      valid: true,
      status: 'NOT_APPLICABLE',
      mrpApplicable: false,
      storeBaseUnitPaise: 12500,
      mrpPaise: null,
      reason: null,
    });

    const invalidZeroMrp = validateProductOfferingMrp({
      storeBaseUnitRupees: '100.00',
      mrpApplicable: true,
      mrpRupees: '0.00',
    });
    expect(invalidZeroMrp.valid).toBe(false);
    expect(invalidZeroMrp.status).toBe('INVALID_MRP');

    const exceedsMrp = validateProductOfferingMrp({
      storeBaseUnitRupees: '105.00',
      mrpApplicable: true,
      mrpRupees: '100.00',
    });
    expect(exceedsMrp.valid).toBe(false);
    expect(exceedsMrp.status).toBe('EXCEEDS_MRP');
    expect(exceedsMrp.storeBaseUnitPaise).toBe(10500);
    expect(exceedsMrp.mrpPaise).toBe(10000);
  });

  it('charges exact base price for connected stores regardless of MRP cap headroom', () => {
    const resolved = resolveProductOfferingPrice({
      storeBaseUnitRupees: '100.10',
      mrpApplicable: true,
      mrpRupees: '120.00',
      isConnectedStore: true,
    });

    expect(resolved.eligible).toBe(true);
    expect(resolved.markupBps).toBe(0);
    expect(resolved.storeBaseUnitPaise).toBe(10010);
    expect(resolved.customerFacingUnitPaise).toBe(10010);
    expect(resolved.wasCappedAtMrp).toBe(false);
  });

  it('applies uncapped 5% markup for non-connected stores when MRP is not applicable', () => {
    const resolved = resolveProductOfferingPrice({
      storeBaseUnitRupees: '100.10',
      mrpApplicable: false,
      mrpRupees: null,
      isConnectedStore: false,
    });

    expect(resolved.eligible).toBe(true);
    expect(resolved.markupBps).toBe(500);
    expect(resolved.markedUpUnitPaise).toBe(10511);
    expect(resolved.customerFacingUnitPaise).toBe(10511);
    expect(resolved.wasCappedAtMrp).toBe(false);
  });

  it('keeps customer price at MRP when base price equals MRP for non-connected stores', () => {
    const resolved = resolveProductOfferingPrice({
      storeBaseUnitRupees: '100.00',
      mrpApplicable: true,
      mrpRupees: '100.00',
      isConnectedStore: false,
    });

    expect(resolved.eligible).toBe(true);
    expect(resolved.markedUpUnitPaise).toBe(10500);
    expect(resolved.customerFacingUnitPaise).toBe(10000);
    expect(resolved.wasCappedAtMrp).toBe(true);
  });

  it('caps non-connected 5% marked-up price at MRP when markup exceeds MRP', () => {
    const resolved = resolveProductOfferingPrice({
      storeBaseUnitRupees: '98.00',
      mrpApplicable: true,
      mrpRupees: '100.00',
      isConnectedStore: false,
    });

    expect(resolved.eligible).toBe(true);
    expect(resolved.storeBaseUnitPaise).toBe(9800);
    expect(resolved.markedUpUnitPaise).toBe(10290);
    expect(resolved.customerFacingUnitPaise).toBe(10000);
    expect(resolved.wasCappedAtMrp).toBe(true);
  });

  it('marks offering ineligible without clamping when base price exceeds MRP', () => {
    const connected = resolveProductOfferingPrice({
      storeBaseUnitRupees: '101.00',
      mrpApplicable: true,
      mrpRupees: '100.00',
      isConnectedStore: true,
    });
    const nonConnected = resolveProductOfferingPrice({
      storeBaseUnitRupees: '101.00',
      mrpApplicable: true,
      mrpRupees: '100.00',
      isConnectedStore: false,
    });

    expect(connected.eligible).toBe(false);
    expect(connected.customerFacingUnitPaise).toBeNull();
    expect(connected.storeBaseUnitPaise).toBe(10100);
    expect(connected.mrpCompliance.status).toBe('EXCEEDS_MRP');

    expect(nonConnected.eligible).toBe(false);
    expect(nonConnected.customerFacingUnitPaise).toBeNull();
    expect(nonConnected.storeBaseUnitPaise).toBe(10100);
    expect(nonConnected.mrpCompliance.status).toBe('EXCEEDS_MRP');
  });
});

describe('pricing service — cheapest eligible product offering selection', () => {
  function makeCandidate(
    overrides: Partial<ProductOfferingCandidateInput> = {}
  ): ProductOfferingCandidateInput {
    return {
      offeringId: 'off_1',
      storeId: 'str_1',
      productId: 'prod_1',
      storeStatus: 'ACTIVE',
      availabilityStatus: 'AVAILABLE',
      isMasterProductActive: true,
      isProductCategoryActive: true,
      storeBaseUnitRupees: '100.00',
      mrpApplicable: true,
      mrpRupees: '120.00',
      ...overrides,
    };
  }

  it('excludes inactive stores, unavailable offerings, inactive products/categories, and MRP violations', () => {
    const candidates: ProductOfferingCandidateInput[] = [
      makeCandidate({
        offeringId: 'off_draft_store',
        storeId: 'str_draft',
        storeStatus: 'DRAFT',
        storeBaseUnitRupees: '50.00',
      }),
      makeCandidate({
        offeringId: 'off_temp_disabled_store',
        storeId: 'str_temp',
        storeStatus: 'TEMPORARILY_DISABLED',
        storeBaseUnitRupees: '55.00',
      }),
      makeCandidate({
        offeringId: 'off_inactive_store',
        storeId: 'str_inactive',
        storeStatus: 'INACTIVE',
        storeBaseUnitRupees: '60.00',
      }),
      makeCandidate({
        offeringId: 'off_unavail',
        storeId: 'str_2',
        availabilityStatus: 'UNAVAILABLE',
        storeBaseUnitRupees: '65.00',
      }),
      makeCandidate({
        offeringId: 'off_temp_disabled_off',
        storeId: 'str_3',
        availabilityStatus: 'TEMPORARILY_DISABLED',
        storeBaseUnitRupees: '70.00',
      }),
      makeCandidate({
        offeringId: 'off_inactive_prod',
        storeId: 'str_4',
        isMasterProductActive: false,
        storeBaseUnitRupees: '75.00',
      }),
      makeCandidate({
        offeringId: 'off_inactive_cat',
        storeId: 'str_5',
        isProductCategoryActive: false,
        storeBaseUnitRupees: '80.00',
      }),
      makeCandidate({
        offeringId: 'off_over_mrp',
        storeId: 'str_6',
        storeBaseUnitRupees: '125.00',
        mrpRupees: '120.00',
      }),
      makeCandidate({
        offeringId: 'off_valid_higher',
        storeId: 'str_valid_high',
        storeBaseUnitRupees: '100.10',
      }),
      makeCandidate({
        offeringId: 'off_valid_cheapest',
        storeId: 'str_valid_low',
        storeBaseUnitRupees: '95.00',
      }),
    ];

    const result = selectCheapestEligibleProductOffering(candidates, {
      isConnectedStore: false,
    });

    expect(result.hasEligibleOffering).toBe(true);
    expect(result.rejectedCandidates).toHaveLength(8);
    expect(result.eligibleCandidates).toHaveLength(2);
    expect(result.hasTie).toBe(false);
    expect(result.lowestPricePaise).toBe(9975);
    expect(result.lowestPriceRupees).toBe('99.75');
    expect(result.lowestPriceCandidates.map((c) => c.offeringId)).toEqual(['off_valid_cheapest']);
  });

  it('respects explicit per-store connected inputs when selecting the cheapest eligible price', () => {
    const candidates: ProductOfferingCandidateInput[] = [
      makeCandidate({
        offeringId: 'off_connected',
        storeId: 'str_connected',
        storeBaseUnitRupees: '100.00',
      }),
      makeCandidate({
        offeringId: 'off_non_connected',
        storeId: 'str_other',
        storeBaseUnitRupees: '96.00', // +5% => 100.80 (10080 paise)
      }),
    ];

    const result = selectCheapestEligibleProductOffering(candidates, {
      connectedStoreIds: ['str_connected'],
    });

    expect(result.lowestPricePaise).toBe(10000);
    expect(result.lowestPriceCandidates.map((c) => c.offeringId)).toEqual(['off_connected']);
  });

  it('returns all tied lowest-price candidates without inventing a tie-breaker rule', () => {
    const candidates: ProductOfferingCandidateInput[] = [
      makeCandidate({
        offeringId: 'off_a',
        storeId: 'str_a',
        storeBaseUnitRupees: '100.00', // connected -> 10000
      }),
      makeCandidate({
        offeringId: 'off_b',
        storeId: 'str_b',
        storeBaseUnitRupees: '98.00', // non-connected, MRP 100.00 -> capped at 10000
        mrpRupees: '100.00',
      }),
      makeCandidate({
        offeringId: 'off_c',
        storeId: 'str_c',
        storeBaseUnitRupees: '110.00',
      }),
    ];

    const result = selectCheapestEligibleProductOffering(candidates, {
      connectedStoreIds: new Set(['str_a']),
    });

    expect(result.hasEligibleOffering).toBe(true);
    expect(result.lowestPricePaise).toBe(10000);
    expect(result.hasTie).toBe(true);
    expect(result.lowestPriceCandidates.map((c) => c.offeringId)).toEqual(['off_a', 'off_b']);
  });

  it('returns empty selection metadata when no eligible candidates exist', () => {
    const result = selectCheapestEligibleProductOffering(
      [
        makeCandidate({
          storeStatus: 'DRAFT',
        }),
      ],
      { isConnectedStore: false }
    );

    expect(result.hasEligibleOffering).toBe(false);
    expect(result.lowestPricePaise).toBeNull();
    expect(result.lowestPriceRupees).toBeNull();
    expect(result.hasTie).toBe(false);
    expect(result.winner).toBeNull();
    expect(result.lowestPriceCandidates).toEqual([]);
    expect(result.rejectedCandidates).toHaveLength(1);
  });

  it('determines D3 tie-breaker winner deterministically (connected -> lowest base price -> storeCode -> storeId)', () => {
    const candidates: ProductOfferingCandidateInput[] = [
      makeCandidate({
        offeringId: 'off_b',
        storeId: 'str_b',
        storeCode: 'BLR-02',
        storeBaseUnitRupees: '98.00', // non-connected +5% -> 10290, MRP 100 -> capped 10000
        mrpRupees: '100.00',
      }),
      makeCandidate({
        offeringId: 'off_a',
        storeId: 'str_a',
        storeCode: 'BLR-01',
        storeBaseUnitRupees: '100.00', // connected -> 10000
        mrpRupees: '100.00',
      }),
    ];

    const connectedTie = selectCheapestEligibleProductOffering(candidates, {
      connectedStoreIds: ['str_a'],
    });
    expect(connectedTie.hasTie).toBe(true);
    expect(connectedTie.winner?.offeringId).toBe('off_a');

    // Equal base & non-connected tie falls back to storeCode ascending, then storeId ascending
    const nonConnectedTie = selectCheapestEligibleProductOffering(
      [
        makeCandidate({
          offeringId: 'off_z',
          storeId: 'str_z',
          storeCode: 'BLR-09',
          storeBaseUnitRupees: '100.00',
        }),
        makeCandidate({
          offeringId: 'off_m',
          storeId: 'str_m',
          storeCode: 'BLR-02',
          storeBaseUnitRupees: '100.00',
        }),
      ],
      { isConnectedStore: false }
    );
    expect(nonConnectedTie.hasTie).toBe(true);
    expect(nonConnectedTie.winner?.offeringId).toBe('off_m');
  });
});

describe('pricing service — BIGINT paise parsing and direct service offering pricing', () => {
  it('parses PostgreSQL BIGINT strings including amounts above 32-bit INT safely', () => {
    expect(parsePgBigIntToSafePaise('9999999999')).toBe(9999999999);
    expect(parsePgBigIntToSafePaise(4250)).toBe(4250);
    expect(parsePgBigIntToSafePaise('0', 'price_paise', { allowZero: true })).toBe(0);

    expect(() =>
      parsePgBigIntToSafePaise('0', 'price_paise', { allowZero: false })
    ).toThrow(PricingValidationError);
    expect(() => parsePgBigIntToSafePaise('-100')).toThrow(PricingValidationError);
    expect(() => parsePgBigIntToSafePaise('12.50')).toThrow(PricingValidationError);
    expect(() => parsePgBigIntToSafePaise('9007199254740992')).toThrow(
      PricingValidationError
    );
  });

  it('resolves Store Service Offering prices directly with zero markup and no MRP cap leakage', () => {
    const res = resolveServiceOfferingPrice({
      storePriceRupees: '799.50',
    });
    expect(res).toEqual({
      eligible: true,
      storePricePaise: 79950,
      customerFacingUnitPaise: 79950,
      markupBps: 0,
    });

    expect(() =>
      resolveServiceOfferingPrice({
        storePriceRupees: '0',
      })
    ).toThrow(PricingValidationError);
  });
});

