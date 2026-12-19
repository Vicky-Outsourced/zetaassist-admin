import { describe, expect, it } from 'vitest';
import {
  currencyAmountSchema,
  offeringAvailabilityStatusSchema,
  positiveCurrencyAmountSchema,
  qrTokenInputSchema,
  storeLifecycleStatusSchema,
} from '@/lib/validations/schemas';

describe('Stage A Zod validation primitives', () => {
  it('validates Store lifecycle status enum values', () => {
    for (const valid of ['DRAFT', 'ACTIVE', 'TEMPORARILY_DISABLED', 'INACTIVE']) {
      expect(storeLifecycleStatusSchema.safeParse(valid).success).toBe(true);
    }
    expect(storeLifecycleStatusSchema.safeParse('DELETED').success).toBe(false);
    expect(storeLifecycleStatusSchema.safeParse('active').success).toBe(false);
  });

  it('validates Store offering availability status enum values', () => {
    for (const valid of ['AVAILABLE', 'UNAVAILABLE', 'TEMPORARILY_DISABLED']) {
      expect(offeringAvailabilityStatusSchema.safeParse(valid).success).toBe(true);
    }
    expect(offeringAvailabilityStatusSchema.safeParse('OUT_OF_STOCK').success).toBe(false);
  });

  it('validates non-negative currencyAmountSchema and positiveCurrencyAmountSchema', () => {
    expect(currencyAmountSchema.safeParse('0').success).toBe(true);
    expect(currencyAmountSchema.safeParse('0.00').success).toBe(true);
    expect(currencyAmountSchema.safeParse('100.10').success).toBe(true);
    expect(currencyAmountSchema.safeParse(100.1).success).toBe(true);
    expect(currencyAmountSchema.safeParse('99999999.99').success).toBe(true);

    expect(positiveCurrencyAmountSchema.safeParse('0.00').success).toBe(false);
    expect(positiveCurrencyAmountSchema.safeParse(0).success).toBe(false);
    expect(positiveCurrencyAmountSchema.safeParse('0.01').success).toBe(true);
    expect(positiveCurrencyAmountSchema.safeParse(99.95).success).toBe(true);

    const invalidCases = ['', '-1', '-0.50', '10.123', 10.123, Number.NaN, Number.POSITIVE_INFINITY, '99999999999999.99'];
    for (const invalid of invalidCases) {
      expect(currencyAmountSchema.safeParse(invalid).success).toBe(false);
      expect(positiveCurrencyAmountSchema.safeParse(invalid).success).toBe(false);
    }
  });

  it('validates qrTokenInputSchema cleanly without leaking token values in error messages', () => {
    expect(qrTokenInputSchema.safeParse('  qr-tok-9f8e7d6c5b4a  ').data).toBe('qr-tok-9f8e7d6c5b4a');
    expect(qrTokenInputSchema.safeParse('a'.repeat(256)).success).toBe(true);

    const badTokens = ['', '   ', 'tok with spaces', 'tok\nline', 'tok\u0000null', 'secret_' + 'x'.repeat(260)];
    for (const bad of badTokens) {
      const result = qrTokenInputSchema.safeParse(bad);
      expect(result.success).toBe(false);
      if (!result.success) {
        const message = result.error.issues.map((i) => i.message).join(' ');
        expect(message).not.toContain('tok with spaces');
        expect(message).not.toContain('secret_');
      }
    }
  });
});
