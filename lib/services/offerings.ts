import type { ZetaDatabaseState } from '@/lib/db/seed-data';
import {
  mapPrismaProductOfferingToRecord,
  mapPrismaProductToRecord,
  mapPrismaServiceOfferingToRecord,
  mapPrismaServiceToRecord,
  mapPrismaStoreToRecord,
  paiseToDecimalString,
} from '@/lib/db/mappers';
import type { Prisma } from '@/lib/generated/prisma';
import { loadEntityMeta, loadEntityMetaMap, mergeEntityMeta } from '@/lib/db/entity-meta';
import type { PrismaTransactionClient } from '@/lib/db/prisma';
import { generateId } from '@/lib/db/store';
import {
  paiseToRupees,
  paiseToRupeesNumber,
  parseRupeesToPaise,
  validateProductOfferingMrp,
} from '@/lib/services/pricing';
import type {
  OfferingAuditEventType,
  OfferingAuditHistoryRecord,
  OfferingAvailabilityStatus,
  OfferingType,
  ProductOfferingMrpValidationResult,
  ProductRecord,
  ServiceRecord,
  StoreProductOfferingRecord,
  StoreProductOfferingView,
  StoreRecord,
  StoreServiceOfferingRecord,
  StoreServiceOfferingView,
} from '@/types';

export const OFFERING_HISTORY_SNAPSHOT_LIMIT = 1000;
export const SYSTEM_MIGRATION_ACTOR_ID = 'SYSTEM_MIGRATION';
export const SYSTEM_MIGRATION_ACTOR_NAME = 'System Backfill';
export const STAGE_C_BACKFILL_MARKER_KEY = 'stage_c_legacy_offering_backfill_v1';
export const OFFERING_TX_OPTIONS = { maxWait: 10_000, timeout: 30_000 } as const;

export class OfferingDomainError extends Error {
  httpStatus: number;
  constructor(message: string, httpStatus: number) {
    super(message);
    this.name = 'OfferingDomainError';
    this.httpStatus = httpStatus;
  }
}

export function getMasterProductMrpPaise(product: ProductRecord): number | null {
  if (!product.mrpApplicable || product.mrpValue === null || product.mrpValue === undefined) {
    return null;
  }
  try {
    return parseRupeesToPaise(product.mrpValue, { allowZero: false });
  } catch {
    return null;
  }
}

export function evaluateProductOfferingMrpCompliance(
  product: ProductRecord,
  storeSellingPricePaise: number
): ProductOfferingMrpValidationResult {
  return validateProductOfferingMrp({
    storeBaseUnitRupees: paiseToRupees(storeSellingPricePaise),
    mrpApplicable: Boolean(product.mrpApplicable),
    mrpRupees: product.mrpApplicable ? product.mrpValue ?? null : null,
  });
}

export function buildProductOfferingView(
  db: ZetaDatabaseState,
  offering: StoreProductOfferingRecord
): StoreProductOfferingView | null {
  const product = db.products.find((p) => p.id === offering.productId);
  const store = db.stores.find((s) => s.id === offering.storeId);
  if (!product || !store) return null;

  const category = db.productCategories.find((c) => c.id === product.categoryId);
  const isProductCategoryActive = Boolean(category?.isActive);
  const mrpCompliance = evaluateProductOfferingMrpCompliance(
    product,
    offering.storeSellingPricePaise
  );

  const blockedReasons: string[] = [];
  if (store.status !== 'ACTIVE') {
    blockedReasons.push(`Store status is ${store.status}`);
  }
  if (offering.availabilityStatus !== 'AVAILABLE') {
    blockedReasons.push(`Offering availability is ${offering.availabilityStatus}`);
  }
  if (!product.isActive) {
    blockedReasons.push('Master product is inactive');
  }
  if (!isProductCategoryActive) {
    blockedReasons.push('Product category is inactive');
  }
  if (!mrpCompliance.valid && mrpCompliance.reason) {
    blockedReasons.push(mrpCompliance.reason);
  }

  return {
    ...offering,
    productName: product.name,
    productBrand: product.brand || '',
    productVariant: product.variant || '',
    unitLabel: product.unitLabel,
    categoryId: product.categoryId,
    categoryName: category?.name || 'Uncategorized',
    isMasterProductActive: product.isActive,
    isProductCategoryActive,
    mrpApplicable: Boolean(product.mrpApplicable),
    mrpPaise: mrpCompliance.mrpPaise,
    mrpValue: mrpCompliance.mrpPaise !== null ? paiseToRupeesNumber(mrpCompliance.mrpPaise) : null,
    mrpCompliance,
    mrpCompliant: mrpCompliance.valid,
    isEligibleForPublication: blockedReasons.length === 0,
    blockedReason: blockedReasons.length > 0 ? blockedReasons.join('; ') : null,
    storeName: store.name,
    storeCode: store.code,
    storeStatus: store.status,
  };
}

export function buildServiceOfferingView(
  db: ZetaDatabaseState,
  offering: StoreServiceOfferingRecord
): StoreServiceOfferingView | null {
  const service = db.services.find((s) => s.id === offering.serviceId);
  const store = db.stores.find((s) => s.id === offering.storeId);
  if (!service || !store) return null;

  const category = db.serviceCategories.find((c) => c.id === service.categoryId);
  const isServiceCategoryActive = Boolean(category?.isActive);

  const blockedReasons: string[] = [];
  if (store.status !== 'ACTIVE') {
    blockedReasons.push(`Store status is ${store.status}`);
  }
  if (offering.availabilityStatus !== 'AVAILABLE') {
    blockedReasons.push(`Offering availability is ${offering.availabilityStatus}`);
  }
  if (!service.isActive) {
    blockedReasons.push('Master service is inactive');
  }
  if (!isServiceCategoryActive) {
    blockedReasons.push('Service category is inactive');
  }

  return {
    ...offering,
    serviceName: service.name,
    serviceScope: service.scope || '',
    durationMinutes: service.durationMinutes,
    categoryId: service.categoryId,
    categoryName: category?.name || 'Uncategorized',
    isMasterServiceActive: service.isActive,
    isServiceCategoryActive,
    confirmationMode: service.confirmationMode,
    isEligibleForPublication: blockedReasons.length === 0,
    blockedReason: blockedReasons.length > 0 ? blockedReasons.join('; ') : null,
    storeName: store.name,
    storeCode: store.code,
    storeStatus: store.status,
  };
}

export function countMrpBlockedOfferingsForProduct(
  db: ZetaDatabaseState,
  product: ProductRecord
): number {
  let count = 0;
  for (const offering of db.storeProductOfferings) {
    if (offering.productId !== product.id) continue;
    const compliance = evaluateProductOfferingMrpCompliance(
      product,
      offering.storeSellingPricePaise
    );
    if (!compliance.valid) {
      count += 1;
    }
  }
  return count;
}

export function syncStoreAssignmentMirrors(db: ZetaDatabaseState, storeId: string): void {
  const store = db.stores.find((s) => s.id === storeId);
  if (!store) return;

  store.productIds = Array.from(
    new Set(
      db.storeProductOfferings
        .filter((o) => o.storeId === storeId)
        .map((o) => o.productId)
    )
  );
  store.serviceIds = Array.from(
    new Set(
      db.storeServiceOfferings
        .filter((o) => o.storeId === storeId)
        .map((o) => o.serviceId)
    )
  );
}

export interface OfferingHistoryInput {
  offeringType: OfferingType;
  offeringId: string;
  storeId: string;
  storeCode: string;
  itemId: string;
  itemName: string;
  eventType: OfferingAuditEventType;
  previousPricePaise: number | null;
  newPricePaise: number | null;
  previousAvailability: OfferingAvailabilityStatus | null;
  newAvailability: OfferingAvailabilityStatus | null;
  reason?: string | null;
  actorAdminId: string;
  actorName: string;
  createdAt?: string;
}

export function appendOfferingAuditHistory(
  db: ZetaDatabaseState,
  input: OfferingHistoryInput
): OfferingAuditHistoryRecord {
  const entry: OfferingAuditHistoryRecord = {
    id: generateId('ohst'),
    offeringType: input.offeringType,
    offeringId: input.offeringId,
    storeId: input.storeId,
    storeCode: input.storeCode,
    itemId: input.itemId,
    itemName: input.itemName,
    eventType: input.eventType,
    previousPricePaise: input.previousPricePaise,
    newPricePaise: input.newPricePaise,
    previousAvailability: input.previousAvailability,
    newAvailability: input.newAvailability,
    reason: input.reason ?? null,
    actorAdminId: input.actorAdminId,
    actorName: input.actorName,
    createdAt: input.createdAt ?? new Date().toISOString(),
  };

  db.offeringAuditHistory.unshift(entry);
  return entry;
}

export function trimOfferingHistorySnapshot(
  state: ZetaDatabaseState,
  limit = OFFERING_HISTORY_SNAPSHOT_LIMIT
): void {
  if (state.offeringAuditHistory.length <= limit) return;
  state.offeringAuditHistory.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  state.offeringAuditHistory.length = limit;
}

export function createStoreProductOffering(
  db: ZetaDatabaseState,
  params: {
    store: StoreRecord;
    productId: string;
    storeSellingPrice: string | number;
    availabilityStatus: OfferingAvailabilityStatus;
    storeAttributes?: Record<string, string>;
    reason?: string | null;
    actorAdminId: string;
    actorName: string;
  }
): { offering: StoreProductOfferingRecord; view: StoreProductOfferingView; history: OfferingAuditHistoryRecord } {
  const product = db.products.find((p) => p.id === params.productId);
  if (!product) {
    throw new OfferingDomainError('Master product not found.', 404);
  }

  const existing = db.storeProductOfferings.find(
    (o) => o.storeId === params.store.id && o.productId === product.id
  );
  if (existing) {
    throw new OfferingDomainError(
      `Product "${product.name}" is already mapped to store ${params.store.code}.`,
      409
    );
  }

  const sellingPricePaise = parseRupeesToPaise(params.storeSellingPrice, { allowZero: false });
  const mrpCheck = evaluateProductOfferingMrpCompliance(product, sellingPricePaise);
  if (!mrpCheck.valid) {
    const mrpDesc =
      mrpCheck.mrpPaise !== null ? `₹${paiseToRupees(mrpCheck.mrpPaise)}` : 'applicable MRP';
    throw new OfferingDomainError(
      mrpCheck.status === 'EXCEEDS_MRP'
        ? `Store selling price (₹${paiseToRupees(sellingPricePaise)}) exceeds Master Product MRP (${mrpDesc}).`
        : mrpCheck.reason || 'Product offering violates MRP rules.',
      422
    );
  }

  const now = new Date().toISOString();
  const offering: StoreProductOfferingRecord = {
    id: generateId('spoff'),
    storeId: params.store.id,
    productId: product.id,
    storeSellingPricePaise: sellingPricePaise,
    storeSellingPrice: paiseToRupeesNumber(sellingPricePaise),
    availabilityStatus: params.availabilityStatus,
    storeAttributes: params.storeAttributes ?? {},
    createdAt: now,
    updatedAt: now,
  };

  db.storeProductOfferings.unshift(offering);
  syncStoreAssignmentMirrors(db, params.store.id);

  const history = appendOfferingAuditHistory(db, {
    offeringType: 'PRODUCT',
    offeringId: offering.id,
    storeId: params.store.id,
    storeCode: params.store.code,
    itemId: product.id,
    itemName: product.name,
    eventType: 'CREATED',
    previousPricePaise: null,
    newPricePaise: sellingPricePaise,
    previousAvailability: null,
    newAvailability: offering.availabilityStatus,
    reason: params.reason ?? 'Mapped product to store',
    actorAdminId: params.actorAdminId,
    actorName: params.actorName,
    createdAt: now,
  });

  const view = buildProductOfferingView(db, offering)!;
  return { offering, view, history };
}

export function updateStoreProductOffering(
  db: ZetaDatabaseState,
  params: {
    store: StoreRecord;
    offeringId: string;
    storeSellingPrice?: string | number;
    availabilityStatus?: OfferingAvailabilityStatus;
    storeAttributes?: Record<string, string>;
    reason?: string | null;
    actorAdminId: string;
    actorName: string;
  }
): {
  offering: StoreProductOfferingRecord;
  view: StoreProductOfferingView;
  history: OfferingAuditHistoryRecord | null;
  previous: { storeSellingPricePaise: number; availabilityStatus: OfferingAvailabilityStatus };
} {
  const offering = db.storeProductOfferings.find(
    (o) => o.id === params.offeringId && o.storeId === params.store.id
  );
  if (!offering) {
    throw new OfferingDomainError('Store product offering not found for this store.', 404);
  }

  const product = db.products.find((p) => p.id === offering.productId);
  if (!product) {
    throw new OfferingDomainError('Linked master product not found.', 404);
  }

  const nextPricePaise =
    params.storeSellingPrice !== undefined
      ? parseRupeesToPaise(params.storeSellingPrice, { allowZero: false })
      : offering.storeSellingPricePaise;
  const nextAvailability = params.availabilityStatus ?? offering.availabilityStatus;

  const mrpCheck = evaluateProductOfferingMrpCompliance(product, nextPricePaise);
  if (!mrpCheck.valid && (params.storeSellingPrice !== undefined || nextAvailability === 'AVAILABLE')) {
    const mrpDesc =
      mrpCheck.mrpPaise !== null ? `₹${paiseToRupees(mrpCheck.mrpPaise)}` : 'applicable MRP';
    throw new OfferingDomainError(
      mrpCheck.status === 'EXCEEDS_MRP'
        ? `Store selling price (₹${paiseToRupees(nextPricePaise)}) exceeds Master Product MRP (${mrpDesc}).`
        : mrpCheck.reason || 'Product offering violates MRP rules.',
      422
    );
  }

  const previous = {
    storeSellingPricePaise: offering.storeSellingPricePaise,
    availabilityStatus: offering.availabilityStatus,
  };
  const priceChanged = previous.storeSellingPricePaise !== nextPricePaise;
  const availabilityChanged = previous.availabilityStatus !== nextAvailability;
  const attrsChanged =
    params.storeAttributes !== undefined &&
    JSON.stringify(offering.storeAttributes) !== JSON.stringify(params.storeAttributes);

  const now = new Date().toISOString();
  offering.storeSellingPricePaise = nextPricePaise;
  offering.storeSellingPrice = paiseToRupeesNumber(nextPricePaise);
  offering.availabilityStatus = nextAvailability;
  if (params.storeAttributes !== undefined) {
    offering.storeAttributes = params.storeAttributes;
  }
  offering.updatedAt = now;

  syncStoreAssignmentMirrors(db, params.store.id);

  let history: OfferingAuditHistoryRecord | null = null;
  if (priceChanged || availabilityChanged || attrsChanged) {
    const eventType =
      priceChanged && !availabilityChanged
        ? 'PRICE_UPDATED'
        : availabilityChanged && !priceChanged
          ? 'AVAILABILITY_UPDATED'
          : 'UPDATED';
    history = appendOfferingAuditHistory(db, {
      offeringType: 'PRODUCT',
      offeringId: offering.id,
      storeId: params.store.id,
      storeCode: params.store.code,
      itemId: product.id,
      itemName: product.name,
      eventType,
      previousPricePaise: previous.storeSellingPricePaise,
      newPricePaise: nextPricePaise,
      previousAvailability: previous.availabilityStatus,
      newAvailability: nextAvailability,
      reason: params.reason ?? null,
      actorAdminId: params.actorAdminId,
      actorName: params.actorName,
      createdAt: now,
    });
  }

  const view = buildProductOfferingView(db, offering)!;
  return { offering, view, history, previous };
}

export function createStoreServiceOffering(
  db: ZetaDatabaseState,
  params: {
    store: StoreRecord;
    serviceId: string;
    storePrice: string | number;
    availabilityStatus: OfferingAvailabilityStatus;
    offeringNotes?: string;
    serviceConfig?: Record<string, unknown>;
    reason?: string | null;
    actorAdminId: string;
    actorName: string;
  }
): { offering: StoreServiceOfferingRecord; view: StoreServiceOfferingView; history: OfferingAuditHistoryRecord } {
  const service = db.services.find((s) => s.id === params.serviceId);
  if (!service) {
    throw new OfferingDomainError('Master service not found.', 404);
  }

  const existing = db.storeServiceOfferings.find(
    (o) => o.storeId === params.store.id && o.serviceId === service.id
  );
  if (existing) {
    throw new OfferingDomainError(
      `Service "${service.name}" is already mapped to store ${params.store.code}.`,
      409
    );
  }

  const pricePaise = parseRupeesToPaise(params.storePrice, { allowZero: false });
  const now = new Date().toISOString();

  const offering: StoreServiceOfferingRecord = {
    id: generateId('ssoff'),
    storeId: params.store.id,
    serviceId: service.id,
    storePricePaise: pricePaise,
    storePrice: paiseToRupeesNumber(pricePaise),
    availabilityStatus: params.availabilityStatus,
    offeringNotes: params.offeringNotes ?? '',
    serviceConfig: params.serviceConfig ?? {},
    createdAt: now,
    updatedAt: now,
  };

  db.storeServiceOfferings.unshift(offering);
  syncStoreAssignmentMirrors(db, params.store.id);

  const history = appendOfferingAuditHistory(db, {
    offeringType: 'SERVICE',
    offeringId: offering.id,
    storeId: params.store.id,
    storeCode: params.store.code,
    itemId: service.id,
    itemName: service.name,
    eventType: 'CREATED',
    previousPricePaise: null,
    newPricePaise: pricePaise,
    previousAvailability: null,
    newAvailability: offering.availabilityStatus,
    reason: params.reason ?? 'Mapped service to store',
    actorAdminId: params.actorAdminId,
    actorName: params.actorName,
    createdAt: now,
  });

  const view = buildServiceOfferingView(db, offering)!;
  return { offering, view, history };
}

export function updateStoreServiceOffering(
  db: ZetaDatabaseState,
  params: {
    store: StoreRecord;
    offeringId: string;
    storePrice?: string | number;
    availabilityStatus?: OfferingAvailabilityStatus;
    offeringNotes?: string;
    serviceConfig?: Record<string, unknown>;
    reason?: string | null;
    actorAdminId: string;
    actorName: string;
  }
): {
  offering: StoreServiceOfferingRecord;
  view: StoreServiceOfferingView;
  history: OfferingAuditHistoryRecord | null;
  previous: { storePricePaise: number; availabilityStatus: OfferingAvailabilityStatus };
} {
  const offering = db.storeServiceOfferings.find(
    (o) => o.id === params.offeringId && o.storeId === params.store.id
  );
  if (!offering) {
    throw new OfferingDomainError('Store service offering not found for this store.', 404);
  }

  const service = db.services.find((s) => s.id === offering.serviceId);
  if (!service) {
    throw new OfferingDomainError('Linked master service not found.', 404);
  }

  const nextPricePaise =
    params.storePrice !== undefined
      ? parseRupeesToPaise(params.storePrice, { allowZero: false })
      : offering.storePricePaise;
  const nextAvailability = params.availabilityStatus ?? offering.availabilityStatus;

  const previous = {
    storePricePaise: offering.storePricePaise,
    availabilityStatus: offering.availabilityStatus,
  };
  const priceChanged = previous.storePricePaise !== nextPricePaise;
  const availabilityChanged = previous.availabilityStatus !== nextAvailability;
  const notesChanged =
    params.offeringNotes !== undefined && offering.offeringNotes !== params.offeringNotes;
  const configChanged =
    params.serviceConfig !== undefined &&
    JSON.stringify(offering.serviceConfig) !== JSON.stringify(params.serviceConfig);

  const now = new Date().toISOString();
  offering.storePricePaise = nextPricePaise;
  offering.storePrice = paiseToRupeesNumber(nextPricePaise);
  offering.availabilityStatus = nextAvailability;
  if (params.offeringNotes !== undefined) {
    offering.offeringNotes = params.offeringNotes;
  }
  if (params.serviceConfig !== undefined) {
    offering.serviceConfig = params.serviceConfig;
  }
  offering.updatedAt = now;

  syncStoreAssignmentMirrors(db, params.store.id);

  let history: OfferingAuditHistoryRecord | null = null;
  if (priceChanged || availabilityChanged || notesChanged || configChanged) {
    const eventType =
      priceChanged && !availabilityChanged
        ? 'PRICE_UPDATED'
        : availabilityChanged && !priceChanged
          ? 'AVAILABILITY_UPDATED'
          : 'UPDATED';
    history = appendOfferingAuditHistory(db, {
      offeringType: 'SERVICE',
      offeringId: offering.id,
      storeId: params.store.id,
      storeCode: params.store.code,
      itemId: service.id,
      itemName: service.name,
      eventType,
      previousPricePaise: previous.storePricePaise,
      newPricePaise: nextPricePaise,
      previousAvailability: previous.availabilityStatus,
      newAvailability: nextAvailability,
      reason: params.reason ?? null,
      actorAdminId: params.actorAdminId,
      actorName: params.actorName,
      createdAt: now,
    });
  }

  const view = buildServiceOfferingView(db, offering)!;
  return { offering, view, history, previous };
}

/**
 * Synchronizes V1 Store assignment mutations (`store.productIds` / `store.serviceIds`,
 * or `product.storeIds` / `service.storeIds`) with normalized Store Offering records
 * without overwriting custom offering prices or resurrecting removed assignments.
 */
export function syncV1StoreAssignmentsToOfferings(
  db: ZetaDatabaseState,
  store: StoreRecord,
  options: {
    nextProductIds?: string[];
    nextServiceIds?: string[];
    actorAdminId: string;
    actorName: string;
  }
): void {
  const now = new Date().toISOString();

  if (options.nextProductIds !== undefined) {
    const targetProductSet = new Set(options.nextProductIds);
    const productById = new Map<string, ProductRecord>(db.products.map((p) => [p.id, p]));

    // Remove offerings for products explicitly unselected via V1 assignment control
    db.storeProductOfferings = db.storeProductOfferings.filter(
      (o) => o.storeId !== store.id || targetProductSet.has(o.productId)
    );

    const existingForStore = new Set(
      db.storeProductOfferings.filter((o) => o.storeId === store.id).map((o) => o.productId)
    );

    for (const productId of targetProductSet) {
      if (existingForStore.has(productId)) continue;
      const product = productById.get(productId);
      if (!product) continue;

      let pricePaise = 100;
      try {
        pricePaise = parseRupeesToPaise(product.price, { allowZero: false });
      } catch {
        pricePaise = 100;
      }

      const offering: StoreProductOfferingRecord = {
        id: generateId('spoff'),
        storeId: store.id,
        productId,
        storeSellingPricePaise: pricePaise,
        storeSellingPrice: paiseToRupeesNumber(pricePaise),
        availabilityStatus: 'AVAILABLE',
        storeAttributes: {},
        createdAt: now,
        updatedAt: now,
      };
      db.storeProductOfferings.unshift(offering);
      appendOfferingAuditHistory(db, {
        offeringType: 'PRODUCT',
        offeringId: offering.id,
        storeId: store.id,
        storeCode: store.code,
        itemId: product.id,
        itemName: product.name,
        eventType: 'CREATED',
        previousPricePaise: null,
        newPricePaise: pricePaise,
        previousAvailability: null,
        newAvailability: 'AVAILABLE',
        reason: 'Assigned via store catalogue assignment',
        actorAdminId: options.actorAdminId,
        actorName: options.actorName,
        createdAt: now,
      });
    }
  }

  if (options.nextServiceIds !== undefined) {
    const targetServiceSet = new Set(options.nextServiceIds);
    const serviceById = new Map<string, ServiceRecord>(db.services.map((s) => [s.id, s]));

    db.storeServiceOfferings = db.storeServiceOfferings.filter(
      (o) => o.storeId !== store.id || targetServiceSet.has(o.serviceId)
    );

    const existingForStore = new Set(
      db.storeServiceOfferings.filter((o) => o.storeId === store.id).map((o) => o.serviceId)
    );

    for (const serviceId of targetServiceSet) {
      if (existingForStore.has(serviceId)) continue;
      const service = serviceById.get(serviceId);
      if (!service) continue;

      let pricePaise = 100;
      try {
        pricePaise = parseRupeesToPaise(service.price, { allowZero: false });
      } catch {
        pricePaise = 100;
      }

      const offering: StoreServiceOfferingRecord = {
        id: generateId('ssoff'),
        storeId: store.id,
        serviceId,
        storePricePaise: pricePaise,
        storePrice: paiseToRupeesNumber(pricePaise),
        availabilityStatus: 'AVAILABLE',
        offeringNotes: '',
        serviceConfig: {},
        createdAt: now,
        updatedAt: now,
      };
      db.storeServiceOfferings.unshift(offering);
      appendOfferingAuditHistory(db, {
        offeringType: 'SERVICE',
        offeringId: offering.id,
        storeId: store.id,
        storeCode: store.code,
        itemId: service.id,
        itemName: service.name,
        eventType: 'CREATED',
        previousPricePaise: null,
        newPricePaise: pricePaise,
        previousAvailability: null,
        newAvailability: 'AVAILABLE',
        reason: 'Assigned via store catalogue assignment',
        actorAdminId: options.actorAdminId,
        actorName: options.actorName,
        createdAt: now,
      });
    }
  }

  syncStoreAssignmentMirrors(db, store.id);
}

/**
 * Local fallback equivalent of the one-time PostgreSQL Stage C legacy backfill.
 * Converts existing store.productIds / store.serviceIds into normalized offerings
 * strictly once without overwriting any existing offering records.
 */
export function ensureLocalStageCOfferingsBackfilled(state: ZetaDatabaseState): void {
  if (!Array.isArray(state.storeProductOfferings)) {
    state.storeProductOfferings = [];
  }
  if (!Array.isArray(state.storeServiceOfferings)) {
    state.storeServiceOfferings = [];
  }
  if (!Array.isArray(state.offeringAuditHistory)) {
    state.offeringAuditHistory = [];
  }

  if (state.meta.stageCOfferingsBackfilled) {
    return;
  }

  const now = new Date().toISOString();
  const productById = new Map(state.products.map((p) => [p.id, p]));
  const serviceById = new Map(state.services.map((s) => [s.id, s]));

  const existingProdPairs = new Set(
    state.storeProductOfferings.map((o) => `${o.storeId}:${o.productId}`)
  );
  const existingSvcPairs = new Set(
    state.storeServiceOfferings.map((o) => `${o.storeId}:${o.serviceId}`)
  );

  for (const store of state.stores) {
    for (const productId of store.productIds) {
      const pairKey = `${store.id}:${productId}`;
      if (existingProdPairs.has(pairKey)) continue;
      const product = productById.get(productId);
      if (!product) continue;

      let pricePaise = 100;
      try {
        pricePaise = parseRupeesToPaise(product.price, { allowZero: false });
      } catch {
        pricePaise = 100;
      }

      const offering: StoreProductOfferingRecord = {
        id: generateId('spoff'),
        storeId: store.id,
        productId,
        storeSellingPricePaise: pricePaise,
        storeSellingPrice: paiseToRupeesNumber(pricePaise),
        availabilityStatus: 'AVAILABLE',
        storeAttributes: {},
        createdAt: now,
        updatedAt: now,
      };
      state.storeProductOfferings.push(offering);
      existingProdPairs.add(pairKey);

      appendOfferingAuditHistory(state, {
        offeringType: 'PRODUCT',
        offeringId: offering.id,
        storeId: store.id,
        storeCode: store.code,
        itemId: product.id,
        itemName: product.name,
        eventType: 'LEGACY_BACKFILLED',
        previousPricePaise: null,
        newPricePaise: pricePaise,
        previousAvailability: null,
        newAvailability: 'AVAILABLE',
        reason: 'One-time legacy store product assignment backfill',
        actorAdminId: SYSTEM_MIGRATION_ACTOR_ID,
        actorName: SYSTEM_MIGRATION_ACTOR_NAME,
        createdAt: now,
      });
    }

    for (const serviceId of store.serviceIds) {
      const pairKey = `${store.id}:${serviceId}`;
      if (existingSvcPairs.has(pairKey)) continue;
      const service = serviceById.get(serviceId);
      if (!service) continue;

      let pricePaise = 100;
      try {
        pricePaise = parseRupeesToPaise(service.price, { allowZero: false });
      } catch {
        pricePaise = 100;
      }

      const offering: StoreServiceOfferingRecord = {
        id: generateId('ssoff'),
        storeId: store.id,
        serviceId,
        storePricePaise: pricePaise,
        storePrice: paiseToRupeesNumber(pricePaise),
        availabilityStatus: 'AVAILABLE',
        offeringNotes: '',
        serviceConfig: {},
        createdAt: now,
        updatedAt: now,
      };
      state.storeServiceOfferings.push(offering);
      existingSvcPairs.add(pairKey);

      appendOfferingAuditHistory(state, {
        offeringType: 'SERVICE',
        offeringId: offering.id,
        storeId: store.id,
        storeCode: store.code,
        itemId: service.id,
        itemName: service.name,
        eventType: 'LEGACY_BACKFILLED',
        previousPricePaise: null,
        newPricePaise: pricePaise,
        previousAvailability: null,
        newAvailability: 'AVAILABLE',
        reason: 'One-time legacy store service assignment backfill',
        actorAdminId: SYSTEM_MIGRATION_ACTOR_ID,
        actorName: SYSTEM_MIGRATION_ACTOR_NAME,
        createdAt: now,
      });
    }

    syncStoreAssignmentMirrors(state, store.id);
  }

  trimOfferingHistorySnapshot(state);
  state.meta.stageCOfferingsBackfilled = true;
}

export async function loadOfferingsContextFromPrisma(
  tx: PrismaTransactionClient,
  storeId?: string,
  options?: { scope?: 'ALL' | 'PRODUCTS' | 'SERVICES' }
): Promise<ZetaDatabaseState> {
  const scope = options?.scope ?? 'ALL';
  const loadProducts = scope === 'ALL' || scope === 'PRODUCTS';
  const loadServices = scope === 'ALL' || scope === 'SERVICES';

  const [
    stores,
    spo,
    sso,
    products,
    prodExts,
    prodCats,
    services,
    srvExts,
    srvCats,
  ] = await Promise.all([
    storeId ? tx.store.findMany({ where: { id: storeId } }) : tx.store.findMany(),
    loadProducts
      ? storeId
        ? tx.storeProductOffering.findMany({ where: { storeId } })
        : tx.storeProductOffering.findMany()
      : Promise.resolve([]),
    loadServices
      ? storeId
        ? tx.storeServiceOffering.findMany({ where: { storeId } })
        : tx.storeServiceOffering.findMany()
      : Promise.resolve([]),
    loadProducts ? tx.product.findMany() : Promise.resolve([]),
    loadProducts ? tx.adminProductCatalogExt.findMany() : Promise.resolve([]),
    loadProducts
      ? tx.productCategory.findMany({ orderBy: { displayOrder: 'asc' } })
      : Promise.resolve([]),
    loadServices ? tx.service.findMany() : Promise.resolve([]),
    loadServices ? tx.adminServiceCatalogExt.findMany() : Promise.resolve([]),
    loadServices
      ? tx.serviceCategory.findMany({ orderBy: { displayOrder: 'asc' } })
      : Promise.resolve([]),
  ]);

  const [storeMetas, prodOfferingMetas, srvOfferingMetas] = await Promise.all([
    loadEntityMetaMap(
      tx,
      'STORE',
      stores.map((s) => s.id)
    ),
    loadProducts
      ? loadEntityMetaMap(
          tx,
          'STORE_PRODUCT_OFFERING',
          spo.map((o) => o.id)
        )
      : Promise.resolve(new Map<string, Record<string, unknown>>()),
    loadServices
      ? loadEntityMetaMap(
          tx,
          'STORE_SERVICE_OFFERING',
          sso.map((o) => o.id)
        )
      : Promise.resolve(new Map<string, Record<string, unknown>>()),
  ]);

  const prodExtMap = new Map(prodExts.map((e) => [e.productId, e]));
  const srvExtMap = new Map(srvExts.map((e) => [e.serviceId, e]));

  return {
    stores: stores.map((s) => mapPrismaStoreToRecord(s, [], [], storeMetas.get(s.id))),
    storeProductOfferings: spo.map((o) =>
      mapPrismaProductOfferingToRecord(o, prodOfferingMetas.get(o.id))
    ),
    storeServiceOfferings: sso.map((o) =>
      mapPrismaServiceOfferingToRecord(o, srvOfferingMetas.get(o.id))
    ),
    products: products.map((p) => mapPrismaProductToRecord(p, prodExtMap.get(p.id))),
    productCategories: prodCats.map((c) => ({
      id: c.id,
      name: c.name,
      description: c.description ?? '',
      imageUrl: '',
      displayOrder: c.displayOrder,
      isActive: c.isActive,
      createdAt: c.createdAt.toISOString(),
      updatedAt: c.updatedAt.toISOString(),
    })),
    services: services.map((s) => mapPrismaServiceToRecord(s, srvExtMap.get(s.id))),
    serviceCategories: srvCats.map((c) => ({
      id: c.id,
      name: c.name,
      description: c.description ?? '',
      imageUrl: '',
      displayOrder: c.displayOrder,
      isActive: c.isActive,
      createdAt: c.createdAt.toISOString(),
      updatedAt: c.updatedAt.toISOString(),
    })),
    offeringAuditHistory: [],
  } as unknown as ZetaDatabaseState;
}

export async function loadSingleProductOfferingContextFromPrisma(
  tx: PrismaTransactionClient,
  storeId: string,
  target: { productId?: string; offeringId?: string }
): Promise<ZetaDatabaseState> {
  const storeRow = await tx.store.findUnique({ where: { id: storeId } });
  const store = storeRow ? mapPrismaStoreToRecord(storeRow, [], [], null) : null;
  if (!store) {
    return {
      stores: [],
      storeProductOfferings: [],
      storeServiceOfferings: [],
      products: [],
      productCategories: [],
      services: [],
      serviceCategories: [],
      offeringAuditHistory: [],
    } as unknown as ZetaDatabaseState;
  }

  let offeringRow = null;
  if (target.offeringId) {
    offeringRow = await tx.storeProductOffering.findUnique({
      where: { id: target.offeringId },
    });
  } else if (target.productId) {
    offeringRow = await tx.storeProductOffering.findUnique({
      where: { storeId_productId: { storeId, productId: target.productId } },
    });
  }

  const productId = offeringRow?.productId ?? target.productId;
  const productRow = productId
    ? await tx.product.findUnique({ where: { id: productId } })
    : null;
  const [extRow, catRow, offeringMeta] = productRow
    ? await Promise.all([
        tx.adminProductCatalogExt.findUnique({ where: { productId: productRow.id } }),
        tx.productCategory.findUnique({ where: { id: productRow.categoryId } }),
        offeringRow
          ? loadEntityMeta(tx, 'STORE_PRODUCT_OFFERING', offeringRow.id)
          : Promise.resolve(null),
      ])
    : [null, null, null];

  return {
    stores: [store],
    storeProductOfferings: offeringRow
      ? [mapPrismaProductOfferingToRecord(offeringRow, offeringMeta)]
      : [],
    storeServiceOfferings: [],
    products: productRow ? [mapPrismaProductToRecord(productRow, extRow)] : [],
    productCategories: catRow
      ? [
          {
            id: catRow.id,
            name: catRow.name,
            description: catRow.description ?? '',
            imageUrl: '',
            displayOrder: catRow.displayOrder,
            isActive: catRow.isActive,
            createdAt: catRow.createdAt.toISOString(),
            updatedAt: catRow.updatedAt.toISOString(),
          },
        ]
      : [],
    services: [],
    serviceCategories: [],
    offeringAuditHistory: [],
  } as unknown as ZetaDatabaseState;
}

export async function loadSingleServiceOfferingContextFromPrisma(
  tx: PrismaTransactionClient,
  storeId: string,
  target: { serviceId?: string; offeringId?: string }
): Promise<ZetaDatabaseState> {
  const storeRow = await tx.store.findUnique({ where: { id: storeId } });
  const store = storeRow ? mapPrismaStoreToRecord(storeRow, [], [], null) : null;
  if (!store) {
    return {
      stores: [],
      storeProductOfferings: [],
      storeServiceOfferings: [],
      products: [],
      productCategories: [],
      services: [],
      serviceCategories: [],
      offeringAuditHistory: [],
    } as unknown as ZetaDatabaseState;
  }

  let offeringRow = null;
  if (target.offeringId) {
    offeringRow = await tx.storeServiceOffering.findUnique({
      where: { id: target.offeringId },
    });
  } else if (target.serviceId) {
    offeringRow = await tx.storeServiceOffering.findUnique({
      where: { storeId_serviceId: { storeId, serviceId: target.serviceId } },
    });
  }

  const serviceId = offeringRow?.serviceId ?? target.serviceId;
  const serviceRow = serviceId
    ? await tx.service.findUnique({ where: { id: serviceId } })
    : null;
  const [extRow, catRow, offeringMeta] = serviceRow
    ? await Promise.all([
        tx.adminServiceCatalogExt.findUnique({ where: { serviceId: serviceRow.id } }),
        tx.serviceCategory.findUnique({ where: { id: serviceRow.categoryId } }),
        offeringRow
          ? loadEntityMeta(tx, 'STORE_SERVICE_OFFERING', offeringRow.id)
          : Promise.resolve(null),
      ])
    : [null, null, null];

  return {
    stores: [store],
    storeProductOfferings: [],
    storeServiceOfferings: offeringRow
      ? [mapPrismaServiceOfferingToRecord(offeringRow, offeringMeta)]
      : [],
    products: [],
    productCategories: [],
    services: serviceRow ? [mapPrismaServiceToRecord(serviceRow, extRow)] : [],
    serviceCategories: catRow
      ? [
          {
            id: catRow.id,
            name: catRow.name,
            description: catRow.description ?? '',
            imageUrl: '',
            displayOrder: catRow.displayOrder,
            isActive: catRow.isActive,
            createdAt: catRow.createdAt.toISOString(),
            updatedAt: catRow.updatedAt.toISOString(),
          },
        ]
      : [],
    offeringAuditHistory: [],
  } as unknown as ZetaDatabaseState;
}

export async function createStoreProductOfferingInPrisma(
  tx: PrismaTransactionClient,
  params: {
    store: StoreRecord;
    productId: string;
    storeSellingPrice: string | number;
    availabilityStatus: OfferingAvailabilityStatus;
    storeAttributes?: Record<string, string>;
    reason?: string | null;
    actorAdminId: string;
    actorName: string;
    existingCtx?: ZetaDatabaseState;
  }
) {
  const ctx =
    params.existingCtx ??
    (await loadSingleProductOfferingContextFromPrisma(tx, params.store.id, {
      productId: params.productId,
    }));
  const created = createStoreProductOffering(ctx, params);

  const row = await tx.storeProductOffering.create({
    data: {
      id: created.offering.id,
      storeId: params.store.id,
      productId: params.productId,
      basePrice: paiseToDecimalString(created.offering.storeSellingPricePaise),
      isAvailable: created.offering.availabilityStatus === 'AVAILABLE',
      isActive: true,
    },
  });
  const metaPayload = {
    availabilityStatus: created.offering.availabilityStatus,
    storeAttributes: created.offering.storeAttributes,
  };
  await tx.adminEntityMeta.upsert({
    where: {
      entityType_entityId: { entityType: 'STORE_PRODUCT_OFFERING', entityId: row.id },
    },
    create: {
      entityType: 'STORE_PRODUCT_OFFERING',
      entityId: row.id,
      payload: metaPayload as Prisma.InputJsonValue,
    },
    update: {
      payload: metaPayload as Prisma.InputJsonValue,
    },
  });

  await tx.adminOfferingAuditHistory.create({
    data: {
      offeringType: 'PRODUCT',
      offeringId: row.id,
      storeId: params.store.id,
      storeCode: params.store.code,
      itemId: params.productId,
      itemName: created.view.productName,
      eventType: 'OFFERING_CREATED',
      previousPricePaise: null,
      newPricePaise: BigInt(Math.round(created.offering.storeSellingPricePaise)),
      previousAvailability: null,
      newAvailability: created.offering.availabilityStatus,
      reason: params.reason ?? null,
      actorAdminId: params.actorAdminId,
      actorName: params.actorName,
    },
  });

  return created;
}

export async function updateStoreProductOfferingInPrisma(
  tx: PrismaTransactionClient,
  params: {
    store: StoreRecord;
    offeringId: string;
    storeSellingPrice?: string | number;
    availabilityStatus?: OfferingAvailabilityStatus;
    storeAttributes?: Record<string, string>;
    reason?: string | null;
    actorAdminId: string;
    actorName: string;
    existingCtx?: ZetaDatabaseState;
  }
) {
  const ctx =
    params.existingCtx ??
    (await loadSingleProductOfferingContextFromPrisma(tx, params.store.id, {
      offeringId: params.offeringId,
    }));
  const updated = updateStoreProductOffering(ctx, params);

  await tx.storeProductOffering.update({
    where: { id: updated.offering.id },
    data: {
      basePrice: paiseToDecimalString(updated.offering.storeSellingPricePaise),
      isAvailable: updated.offering.availabilityStatus === 'AVAILABLE',
    },
  });
  await mergeEntityMeta(tx, 'STORE_PRODUCT_OFFERING', updated.offering.id, {
    availabilityStatus: updated.offering.availabilityStatus,
    storeAttributes: updated.offering.storeAttributes,
  });

  for (const h of ctx.offeringAuditHistory) {
    await tx.adminOfferingAuditHistory.create({
      data: {
        offeringType: h.offeringType,
        offeringId: h.offeringId,
        storeId: h.storeId,
        storeCode: h.storeCode,
        itemId: h.itemId,
        itemName: h.itemName,
        eventType: h.eventType,
        previousPricePaise: h.previousPricePaise !== null ? BigInt(Math.round(h.previousPricePaise)) : null,
        newPricePaise: h.newPricePaise !== null ? BigInt(Math.round(h.newPricePaise)) : null,
        previousAvailability: h.previousAvailability,
        newAvailability: h.newAvailability,
        reason: h.reason,
        actorAdminId: h.actorAdminId,
        actorName: h.actorName,
      },
    });
  }

  return updated;
}

export async function createStoreServiceOfferingInPrisma(
  tx: PrismaTransactionClient,
  params: {
    store: StoreRecord;
    serviceId: string;
    storePrice: string | number;
    availabilityStatus: OfferingAvailabilityStatus;
    offeringNotes?: string;
    serviceConfig?: Record<string, unknown>;
    reason?: string | null;
    actorAdminId: string;
    actorName: string;
    existingCtx?: ZetaDatabaseState;
  }
) {
  const ctx =
    params.existingCtx ??
    (await loadSingleServiceOfferingContextFromPrisma(tx, params.store.id, {
      serviceId: params.serviceId,
    }));
  const created = createStoreServiceOffering(ctx, params);

  const row = await tx.storeServiceOffering.create({
    data: {
      id: created.offering.id,
      storeId: params.store.id,
      serviceId: params.serviceId,
      storePrice: paiseToDecimalString(created.offering.storePricePaise),
      isAvailable: created.offering.availabilityStatus === 'AVAILABLE',
      isActive: true,
    },
  });
  const metaPayload = {
    availabilityStatus: created.offering.availabilityStatus,
    offeringNotes: created.offering.offeringNotes,
    serviceConfig: created.offering.serviceConfig,
  };
  await tx.adminEntityMeta.upsert({
    where: {
      entityType_entityId: { entityType: 'STORE_SERVICE_OFFERING', entityId: row.id },
    },
    create: {
      entityType: 'STORE_SERVICE_OFFERING',
      entityId: row.id,
      payload: metaPayload as Prisma.InputJsonValue,
    },
    update: {
      payload: metaPayload as Prisma.InputJsonValue,
    },
  });

  await tx.adminOfferingAuditHistory.create({
    data: {
      offeringType: 'SERVICE',
      offeringId: row.id,
      storeId: params.store.id,
      storeCode: params.store.code,
      itemId: params.serviceId,
      itemName: created.view.serviceName,
      eventType: 'OFFERING_CREATED',
      previousPricePaise: null,
      newPricePaise: BigInt(Math.round(created.offering.storePricePaise)),
      previousAvailability: null,
      newAvailability: created.offering.availabilityStatus,
      reason: params.reason ?? null,
      actorAdminId: params.actorAdminId,
      actorName: params.actorName,
    },
  });

  return created;
}

export async function updateStoreServiceOfferingInPrisma(
  tx: PrismaTransactionClient,
  params: {
    store: StoreRecord;
    offeringId: string;
    storePrice?: string | number;
    availabilityStatus?: OfferingAvailabilityStatus;
    offeringNotes?: string;
    serviceConfig?: Record<string, unknown>;
    reason?: string | null;
    actorAdminId: string;
    actorName: string;
    existingCtx?: ZetaDatabaseState;
  }
) {
  const ctx =
    params.existingCtx ??
    (await loadSingleServiceOfferingContextFromPrisma(tx, params.store.id, {
      offeringId: params.offeringId,
    }));
  const updated = updateStoreServiceOffering(ctx, params);

  await tx.storeServiceOffering.update({
    where: { id: updated.offering.id },
    data: {
      storePrice: paiseToDecimalString(updated.offering.storePricePaise),
      isAvailable: updated.offering.availabilityStatus === 'AVAILABLE',
    },
  });
  await mergeEntityMeta(tx, 'STORE_SERVICE_OFFERING', updated.offering.id, {
    availabilityStatus: updated.offering.availabilityStatus,
    offeringNotes: updated.offering.offeringNotes,
    serviceConfig: updated.offering.serviceConfig,
  });

  for (const h of ctx.offeringAuditHistory) {
    await tx.adminOfferingAuditHistory.create({
      data: {
        offeringType: h.offeringType,
        offeringId: h.offeringId,
        storeId: h.storeId,
        storeCode: h.storeCode,
        itemId: h.itemId,
        itemName: h.itemName,
        eventType: h.eventType,
        previousPricePaise: h.previousPricePaise !== null ? BigInt(Math.round(h.previousPricePaise)) : null,
        newPricePaise: h.newPricePaise !== null ? BigInt(Math.round(h.newPricePaise)) : null,
        previousAvailability: h.previousAvailability,
        newAvailability: h.newAvailability,
        reason: h.reason,
        actorAdminId: h.actorAdminId,
        actorName: h.actorName,
      },
    });
  }

  return updated;
}
