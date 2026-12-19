import type {
  CheapestProductOfferingSelectionResult,
  EvaluatedProductOfferingCandidate,
  ProductOfferingCandidateInput,
  ProductOfferingMrpValidationResult,
  ResolvedProductPriceResult,
  ServicePriceResolutionResult,
} from '@/types';

/**
 * Fixed, non-configurable markup applied to non-connected Store product offerings:
 * 5% = 500 basis points (500 / 10000).
 */
export const NON_CONNECTED_PRODUCT_MARKUP_BPS = 500;

const BPS_DENOMINATOR = BigInt(10000);
const MARKUP_MULTIPLIER_BPS = BigInt(10000 + NON_CONNECTED_PRODUCT_MARKUP_BPS);
const HALF_UP_ROUND_OFFSET = BigInt(5000);
const HUNDRED_BIGINT = BigInt(100);
const MAX_SAFE_INTEGER_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);
const CANONICAL_RUPEE_PATTERN = /^\d+(?:\.\d{1,2})?$/;

export class PricingValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PricingValidationError';
  }
}

export interface ParseRupeesOptions {
  allowZero?: boolean;
}

/**
 * Deterministically parses a rupee string or finite non-negative number
 * with up to 2 decimal places into an integer paise value without floating-point arithmetic.
 */
export function parseRupeesToPaise(
  input: string | number,
  options: ParseRupeesOptions = {}
): number {
  const { allowZero = true } = options;

  let normalized: string;
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) {
      throw new PricingValidationError('Monetary amount must be a finite number.');
    }
    if (input < 0 || Object.is(input, -0)) {
      throw new PricingValidationError('Monetary amount cannot be negative.');
    }
    normalized = String(input);
  } else if (typeof input === 'string') {
    normalized = input.trim();
  } else {
    throw new PricingValidationError('Monetary amount must be a string or number.');
  }

  if (!CANONICAL_RUPEE_PATTERN.test(normalized)) {
    throw new PricingValidationError(
      'Monetary amount must be a non-negative decimal with at most 2 decimal places.'
    );
  }

  const [wholePart, fracPart = ''] = normalized.split('.');
  const paddedFrac = fracPart.padEnd(2, '0');
  const paiseBigInt = BigInt(wholePart) * HUNDRED_BIGINT + BigInt(paddedFrac);

  if (paiseBigInt > MAX_SAFE_INTEGER_BIGINT) {
    throw new PricingValidationError('Monetary amount exceeds maximum safe precision.');
  }

  const paise = Number(paiseBigInt);
  if (!Number.isSafeInteger(paise) || paise < 0) {
    throw new PricingValidationError('Monetary amount could not be represented safely.');
  }

  if (!allowZero && paise === 0) {
    throw new PricingValidationError('Monetary amount must be greater than zero.');
  }

  return paise;
}

/**
 * Converts a non-negative safe integer paise amount into a rupee string
 * formatted to exactly two decimal places without floating-point division.
 */
export function paiseToRupees(paise: number): string {
  if (typeof paise !== 'number' || !Number.isSafeInteger(paise) || paise < 0) {
    throw new PricingValidationError('Paise value must be a non-negative safe integer.');
  }

  const value = BigInt(paise);
  const whole = value / HUNDRED_BIGINT;
  const fraction = (value % HUNDRED_BIGINT).toString().padStart(2, '0');
  return `${whole.toString()}.${fraction}`;
}

export function paiseToRupeesNumber(paise: number): number {
  return Number(paiseToRupees(paise));
}

export interface ParsePgBigIntOptions {
  allowNull?: boolean;
  allowZero?: boolean;
}

/**
 * Safely converts a PostgreSQL BIGINT value (typically returned as string by pg driver)
 * into a validated JavaScript safe integer paise value using BigInt range checks.
 */
export function parsePgBigIntToSafePaise(
  value: unknown,
  fieldName?: string,
  options?: { allowNull?: false; allowZero?: boolean }
): number;
export function parsePgBigIntToSafePaise(
  value: unknown,
  fieldName: string,
  options: { allowNull: true; allowZero?: boolean }
): number | null;
export function parsePgBigIntToSafePaise(
  value: unknown,
  fieldName = 'amount_paise',
  options: ParsePgBigIntOptions = {}
): number | null {
  const { allowNull = false, allowZero = true } = options;

  if (value === null || value === undefined) {
    if (allowNull) return null;
    throw new PricingValidationError(`${fieldName} cannot be null.`);
  }

  let parsedBigInt: bigint;
  if (typeof value === 'bigint') {
    parsedBigInt = value;
  } else if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) {
      throw new PricingValidationError(`${fieldName} must be a safe integer.`);
    }
    parsedBigInt = BigInt(value);
  } else if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!/^-?\d+$/.test(trimmed)) {
      throw new PricingValidationError(`${fieldName} contains an invalid integer representation.`);
    }
    parsedBigInt = BigInt(trimmed);
  } else {
    throw new PricingValidationError(`${fieldName} has unsupported BIGINT type.`);
  }

  if (parsedBigInt < BigInt(0)) {
    throw new PricingValidationError(`${fieldName} cannot be negative.`);
  }
  if (!allowZero && parsedBigInt === BigInt(0)) {
    throw new PricingValidationError(`${fieldName} must be greater than zero.`);
  }
  if (parsedBigInt > MAX_SAFE_INTEGER_BIGINT) {
    throw new PricingValidationError(`${fieldName} exceeds Number.MAX_SAFE_INTEGER.`);
  }

  const num = Number(parsedBigInt);
  if (!Number.isSafeInteger(num)) {
    throw new PricingValidationError(`${fieldName} could not be converted safely.`);
  }
  return num;
}

/**
 * Applies the fixed 5% (500 bps) non-connected product markup using BigInt
 * round-half-up arithmetic: floor((base * 10500 + 5000) / 10000).
 */
export function calculateNonConnectedMarkedUpPaise(basePricePaise: number): number {
  if (
    typeof basePricePaise !== 'number' ||
    !Number.isSafeInteger(basePricePaise) ||
    basePricePaise < 0
  ) {
    throw new PricingValidationError('Base price paise must be a non-negative safe integer.');
  }

  const markedUpBigInt =
    (BigInt(basePricePaise) * MARKUP_MULTIPLIER_BPS + HALF_UP_ROUND_OFFSET) / BPS_DENOMINATOR;

  if (markedUpBigInt > MAX_SAFE_INTEGER_BIGINT) {
    throw new PricingValidationError('Marked-up amount exceeds maximum safe precision.');
  }

  const markedUpPaise = Number(markedUpBigInt);
  if (!Number.isSafeInteger(markedUpPaise)) {
    throw new PricingValidationError('Marked-up amount could not be represented safely.');
  }

  return markedUpPaise;
}

export interface ValidateMrpComplianceParams {
  storeBaseUnitRupees: string | number;
  mrpApplicable: boolean;
  mrpRupees: string | number | null | undefined;
}

/**
 * Dynamically derives product offering MRP compliance from master product MRP
 * configuration and store selling price without persisting redundant status flags.
 */
export function validateProductOfferingMrp(
  params: ValidateMrpComplianceParams
): ProductOfferingMrpValidationResult {
  const storeBaseUnitPaise = parseRupeesToPaise(params.storeBaseUnitRupees, {
    allowZero: true,
  });

  if (!params.mrpApplicable) {
    return {
      valid: true,
      status: 'NOT_APPLICABLE',
      mrpApplicable: false,
      storeBaseUnitPaise,
      mrpPaise: null,
      reason: null,
    };
  }

  if (
    params.mrpRupees === null ||
    params.mrpRupees === undefined ||
    (typeof params.mrpRupees === 'string' && params.mrpRupees.trim() === '')
  ) {
    return {
      valid: false,
      status: 'INVALID_MRP',
      mrpApplicable: true,
      storeBaseUnitPaise,
      mrpPaise: null,
      reason: 'MRP is marked applicable, so MRP value must be provided and greater than zero.',
    };
  }

  const mrpPaise = parseRupeesToPaise(params.mrpRupees, { allowZero: true });
  if (mrpPaise <= 0) {
    return {
      valid: false,
      status: 'INVALID_MRP',
      mrpApplicable: true,
      storeBaseUnitPaise,
      mrpPaise,
      reason: 'Applicable MRP must be greater than zero.',
    };
  }

  if (storeBaseUnitPaise > mrpPaise) {
    return {
      valid: false,
      status: 'EXCEEDS_MRP',
      mrpApplicable: true,
      storeBaseUnitPaise,
      mrpPaise,
      reason: 'Store selling price exceeds the applicable product MRP.',
    };
  }

  return {
    valid: true,
    status: 'VALID',
    mrpApplicable: true,
    storeBaseUnitPaise,
    mrpPaise,
    reason: null,
  };
}

export interface ResolveProductOfferingPriceParams {
  storeBaseUnitRupees: string | number;
  mrpApplicable: boolean;
  mrpRupees: string | number | null | undefined;
  isConnectedStore: boolean;
}

/**
 * Resolves the authoritative customer-facing product unit price in integer paise
 * using an explicit connected-store indicator (no database membership lookup).
 */
export function resolveProductOfferingPrice(
  params: ResolveProductOfferingPriceParams
): ResolvedProductPriceResult {
  const mrpCompliance = validateProductOfferingMrp({
    storeBaseUnitRupees: params.storeBaseUnitRupees,
    mrpApplicable: params.mrpApplicable,
    mrpRupees: params.mrpRupees,
  });

  const { storeBaseUnitPaise, mrpPaise, mrpApplicable } = mrpCompliance;
  const markedUpUnitPaise = calculateNonConnectedMarkedUpPaise(storeBaseUnitPaise);
  const markupBps = params.isConnectedStore ? 0 : NON_CONNECTED_PRODUCT_MARKUP_BPS;

  if (!mrpCompliance.valid) {
    return {
      eligible: false,
      isConnectedStore: params.isConnectedStore,
      storeBaseUnitPaise,
      markedUpUnitPaise,
      customerFacingUnitPaise: null,
      markupBps,
      mrpApplicable,
      mrpPaise,
      wasCappedAtMrp: false,
      mrpCompliance,
      ineligibleReason: mrpCompliance.reason,
    };
  }

  if (params.isConnectedStore) {
    return {
      eligible: true,
      isConnectedStore: true,
      storeBaseUnitPaise,
      markedUpUnitPaise,
      customerFacingUnitPaise: storeBaseUnitPaise,
      markupBps: 0,
      mrpApplicable,
      mrpPaise,
      wasCappedAtMrp: false,
      mrpCompliance,
      ineligibleReason: null,
    };
  }

  if (!mrpApplicable || mrpPaise === null) {
    return {
      eligible: true,
      isConnectedStore: false,
      storeBaseUnitPaise,
      markedUpUnitPaise,
      customerFacingUnitPaise: markedUpUnitPaise,
      markupBps: NON_CONNECTED_PRODUCT_MARKUP_BPS,
      mrpApplicable: false,
      mrpPaise: null,
      wasCappedAtMrp: false,
      mrpCompliance,
      ineligibleReason: null,
    };
  }

  if (storeBaseUnitPaise === mrpPaise) {
    return {
      eligible: true,
      isConnectedStore: false,
      storeBaseUnitPaise,
      markedUpUnitPaise,
      customerFacingUnitPaise: mrpPaise,
      markupBps: NON_CONNECTED_PRODUCT_MARKUP_BPS,
      mrpApplicable: true,
      mrpPaise,
      wasCappedAtMrp: markedUpUnitPaise > mrpPaise,
      mrpCompliance,
      ineligibleReason: null,
    };
  }

  const wasCappedAtMrp = markedUpUnitPaise > mrpPaise;
  const customerFacingUnitPaise = wasCappedAtMrp ? mrpPaise : markedUpUnitPaise;

  return {
    eligible: true,
    isConnectedStore: false,
    storeBaseUnitPaise,
    markedUpUnitPaise,
    customerFacingUnitPaise,
    markupBps: NON_CONNECTED_PRODUCT_MARKUP_BPS,
    mrpApplicable: true,
    mrpPaise,
    wasCappedAtMrp,
    mrpCompliance,
    ineligibleReason: null,
  };
}

export type ConnectedStoreInput =
  | { isConnectedStore: boolean; connectedStoreIds?: never }
  | { connectedStoreIds: ReadonlySet<string> | readonly string[]; isConnectedStore?: never };

function resolveCandidateConnectedFlag(storeId: string, input: ConnectedStoreInput): boolean {
  if ('isConnectedStore' in input && typeof input.isConnectedStore === 'boolean') {
    return input.isConnectedStore;
  }
  const connected = input.connectedStoreIds;
  if (connected instanceof Set) {
    return connected.has(storeId);
  }
  if (Array.isArray(connected)) {
    return connected.includes(storeId);
  }
  return false;
}

function compareTieBreakCandidates(
  a: EvaluatedProductOfferingCandidate,
  b: EvaluatedProductOfferingCandidate
): number {
  const aConnected = a.pricing?.isConnectedStore ? 1 : 0;
  const bConnected = b.pricing?.isConnectedStore ? 1 : 0;
  if (aConnected !== bConnected) {
    return bConnected - aConnected;
  }

  const aBase = a.pricing?.storeBaseUnitPaise ?? Number.MAX_SAFE_INTEGER;
  const bBase = b.pricing?.storeBaseUnitPaise ?? Number.MAX_SAFE_INTEGER;
  if (aBase !== bBase) {
    return aBase - bBase;
  }

  const aCode = a.storeCode || '';
  const bCode = b.storeCode || '';
  if (aCode !== bCode) {
    return aCode < bCode ? -1 : 1;
  }

  if (a.storeId !== b.storeId) {
    return a.storeId < b.storeId ? -1 : 1;
  }

  return a.offeringId < b.offeringId ? -1 : a.offeringId > b.offeringId ? 1 : 0;
}

/**
 * Evaluates all product offering candidates independently of database access and returns
 * the lowest eligible customer-facing price along with the D3 deterministic tie-breaker winner.
 */
export function selectCheapestEligibleProductOffering(
  candidates: readonly ProductOfferingCandidateInput[],
  connectedStoreInput: ConnectedStoreInput
): CheapestProductOfferingSelectionResult {
  const eligibleCandidates: EvaluatedProductOfferingCandidate[] = [];
  const rejectedCandidates: EvaluatedProductOfferingCandidate[] = [];

  for (const candidate of candidates) {
    const reasons: string[] = [];

    if (candidate.storeStatus !== 'ACTIVE') {
      reasons.push(`Store status is ${candidate.storeStatus} (must be ACTIVE).`);
    }
    if (candidate.availabilityStatus !== 'AVAILABLE') {
      reasons.push(
        `Offering availability is ${candidate.availabilityStatus} (must be AVAILABLE).`
      );
    }
    if (!candidate.isMasterProductActive) {
      reasons.push('Master product is inactive.');
    }
    if (!candidate.isProductCategoryActive) {
      reasons.push('Product category is inactive.');
    }

    const isConnectedStore = resolveCandidateConnectedFlag(
      candidate.storeId,
      connectedStoreInput
    );

    let pricing: ResolvedProductPriceResult | null = null;
    try {
      pricing = resolveProductOfferingPrice({
        storeBaseUnitRupees: candidate.storeBaseUnitRupees,
        mrpApplicable: candidate.mrpApplicable,
        mrpRupees: candidate.mrpRupees,
        isConnectedStore,
      });
      if (!pricing.eligible && pricing.ineligibleReason) {
        reasons.push(pricing.ineligibleReason);
      }
    } catch (error) {
      reasons.push(
        error instanceof PricingValidationError
          ? error.message
          : 'Invalid offering pricing input.'
      );
    }

    const isEligible =
      reasons.length === 0 && pricing !== null && pricing.eligible && pricing.customerFacingUnitPaise !== null;

    const evaluated: EvaluatedProductOfferingCandidate = {
      offeringId: candidate.offeringId,
      storeId: candidate.storeId,
      storeCode: candidate.storeCode,
      productId: candidate.productId,
      eligible: isEligible,
      ineligibleReasons: reasons,
      pricing,
      customerFacingUnitPaise: isEligible ? pricing!.customerFacingUnitPaise : null,
    };

    if (isEligible) {
      eligibleCandidates.push(evaluated);
    } else {
      rejectedCandidates.push(evaluated);
    }
  }

  if (eligibleCandidates.length === 0) {
    return {
      hasEligibleOffering: false,
      lowestPricePaise: null,
      lowestPriceRupees: null,
      hasTie: false,
      winner: null,
      lowestPriceCandidates: [],
      eligibleCandidates: [],
      rejectedCandidates,
    };
  }

  let lowestPricePaise = eligibleCandidates[0].customerFacingUnitPaise!;
  for (let i = 1; i < eligibleCandidates.length; i += 1) {
    const candidatePaise = eligibleCandidates[i].customerFacingUnitPaise!;
    if (candidatePaise < lowestPricePaise) {
      lowestPricePaise = candidatePaise;
    }
  }

  const lowestPriceCandidates = eligibleCandidates.filter(
    (c) => c.customerFacingUnitPaise === lowestPricePaise
  );

  const sortedTies = [...lowestPriceCandidates].sort(compareTieBreakCandidates);
  const winner = sortedTies[0] ?? null;

  return {
    hasEligibleOffering: true,
    lowestPricePaise,
    lowestPriceRupees: paiseToRupees(lowestPricePaise),
    hasTie: lowestPriceCandidates.length > 1,
    winner,
    lowestPriceCandidates,
    eligibleCandidates,
    rejectedCandidates,
  };
}

/**
 * Resolves direct Store Service Offering pricing without any markup (0 bps).
 * Explicitly isolated from product MRP rules and product non-connected markup.
 */
export function resolveServiceOfferingPrice(params: {
  storePriceRupees: string | number;
}): ServicePriceResolutionResult {
  const storePricePaise = parseRupeesToPaise(params.storePriceRupees, {
    allowZero: false,
  });

  return {
    eligible: true,
    storePricePaise,
    customerFacingUnitPaise: storePricePaise,
    markupBps: 0,
  };
}
