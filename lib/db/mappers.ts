import { paiseToRupeesNumber, parseRupeesToPaise } from '@/lib/services/pricing';
import type {
  BookingRecord,
  BookingStatus,
  CancellationRequestStatus,
  CommunicationEntry,
  CustomerRecord,
  CustomRequestRecord,
  CustomRequestStatus,
  FaqEntryRecord,
  FulfilmentStatus,
  NotificationRecord,
  OfferRecord,
  OfferingAuditEventType,
  OfferingAuditHistoryRecord,
  OfferingAvailabilityStatus,
  OfferingType,
  OfflinePaymentMethod,
  OrderPriceApprovalRecord,
  OrderPriceApprovalStatus,
  OrderSourcingHistoryEventType,
  OrderSourcingHistoryRecord,
  OrderSourcingStatus,
  PaymentStatus,
  ProductCategoryRecord,
  ProductRecord,
  PurchaseItem,
  PurchaseItemSourceRecord,
  PurchasePaymentReconciliation,
  PurchaseReconciliationHistoryEntry,
  PurchaseReconciliationStatus,
  PurchaseRecord,
  RecurringDeliveryEntry,
  RecurringOrderRecord,
  RecurringRequestType,
  RecurringSchedule,
  RecurringStatus,
  ServiceCategoryRecord,
  ServiceRecord,
  SourcingEntityType,
  SourcingPricingContextStatus,
  StatusHistoryEntry,
  StoreLifecycleStatus,
  StoreProductOfferingRecord,
  StoreRecord,
  StoreServiceOfferingRecord,
  StoreTermsAcceptanceRecord,
  StoreTermsVersionRecord,
} from '@/types';

export function decimalToPaise(val: unknown): number {
  if (val === null || val === undefined) return 0;
  return parseRupeesToPaise(String(val), { allowZero: true });
}

export function decimalToPaiseOrNull(val: unknown): number | null {
  if (val === null || val === undefined) return null;
  return parseRupeesToPaise(String(val), { allowZero: true });
}

export function bigIntToPaise(val: bigint | number | null | undefined): number {
  if (val === null || val === undefined) return 0;
  return Number(val);
}

export function bigIntToPaiseOrNull(val: bigint | number | null | undefined): number | null {
  if (val === null || val === undefined) return null;
  return Number(val);
}

export function decimalToRupees(val: unknown): number {
  if (val === null || val === undefined) return 0;
  return Number(val);
}

export function paiseToDecimalString(paise: number): string {
  const safe = Math.max(0, Math.round(paise));
  const whole = Math.floor(safe / 100);
  const frac = String(safe % 100).padStart(2, '0');
  return `${whole}.${frac}`;
}

export function mapPrismaStoreToRecord(
  s: {
    id: string;
    code: string;
    name: string;
    branchArea: string;
    qrIdentifier: string | null;
    status: string;
    ownerContactName?: string | null;
    phone?: string | null;
    email?: string | null;
    address?: string | null;
    latitude?: unknown;
    longitude?: unknown;
    storeType?: string | null;
    registrationType?: string | null;
    registrationNumber?: string | null;
    description?: string | null;
    statusReason?: string | null;
    statusUpdatedAt?: Date | null;
    statusUpdatedBy?: string | null;
    activatedAt?: Date | null;
    activatedBy?: string | null;
    onboardedByAdminId?: string | null;
    createdAt: Date;
    updatedAt: Date;
  },
  productIds: string[] = [],
  serviceIds: string[] = [],
  metaPayload?: Record<string, unknown> | null
): StoreRecord {
  const status = s.status as StoreLifecycleStatus;
  const meta = metaPayload ?? {};
  const str = (key: string, fallback?: string | null) =>
    typeof meta[key] === 'string' ? (meta[key] as string) : fallback ?? '';
  const nullableStr = (key: string, fallback?: string | null) =>
    typeof meta[key] === 'string'
      ? (meta[key] as string)
      : meta[key] === null
        ? null
        : fallback ?? null;
  const num = (key: string, fallback?: unknown) => {
    if (typeof meta[key] === 'number' && Number.isFinite(meta[key] as number)) {
      return meta[key] as number;
    }
    if (fallback !== null && fallback !== undefined) return Number(fallback);
    return 0;
  };
  const iso = (key: string, fallback?: Date | null) =>
    typeof meta[key] === 'string'
      ? (meta[key] as string)
      : fallback
        ? fallback.toISOString()
        : null;

  return {
    id: s.id,
    name: s.name,
    code: s.code,
    branchIdentifier: s.branchArea,
    ownerContactName: str('ownerContactName', s.ownerContactName),
    phone: str('phone', s.phone),
    email: str('email', s.email),
    address: str('address', s.address),
    latitude: num('latitude', s.latitude),
    longitude: num('longitude', s.longitude),
    storeType: str('storeType', s.storeType),
    registrationType: nullableStr('registrationType', s.registrationType),
    registrationNumber: nullableStr('registrationNumber', s.registrationNumber),
    description: str('description', s.description),
    status,
    statusReason: nullableStr('statusReason', s.statusReason),
    statusUpdatedAt: iso('statusUpdatedAt', s.statusUpdatedAt),
    statusUpdatedBy: nullableStr('statusUpdatedBy', s.statusUpdatedBy),
    activatedAt: iso('activatedAt', s.activatedAt),
    activatedBy: nullableStr('activatedBy', s.activatedBy),
    onboardedByAdminId: nullableStr('onboardedByAdminId', s.onboardedByAdminId),
    qrIdentifier: s.qrIdentifier ?? null,
    isActive: status === 'ACTIVE',
    productIds,
    serviceIds,
    createdAt: s.createdAt.toISOString(),
    updatedAt: s.updatedAt.toISOString(),
  };
}

export function mapPrismaProductOfferingToRecord(
  o: {
    id: string;
    storeId: string;
    productId: string;
    basePrice: unknown;
    isAvailable: boolean;
    isActive: boolean;
    availabilityStatus?: string | null;
    storeAttributes?: unknown;
    createdAt: Date;
    updatedAt: Date;
  },
  metaPayload?: Record<string, unknown> | null
): StoreProductOfferingRecord {
  const meta = metaPayload ?? {};
  const avail: OfferingAvailabilityStatus =
    (typeof meta.availabilityStatus === 'string'
      ? (meta.availabilityStatus as OfferingAvailabilityStatus)
      : null) ??
    (o.availabilityStatus as OfferingAvailabilityStatus | null | undefined) ??
    (o.isAvailable && o.isActive ? 'AVAILABLE' : 'UNAVAILABLE');
  const paise = decimalToPaise(o.basePrice);
  const storeAttrs =
    meta.storeAttributes && typeof meta.storeAttributes === 'object'
      ? (meta.storeAttributes as Record<string, string>)
      : ((o.storeAttributes ?? {}) as Record<string, string>) || {};
  return {
    id: o.id,
    storeId: o.storeId,
    productId: o.productId,
    storeSellingPrice: paiseToRupeesNumber(paise),
    storeSellingPricePaise: paise,
    availabilityStatus: avail,
    storeAttributes: storeAttrs,
    createdAt: o.createdAt.toISOString(),
    updatedAt: o.updatedAt.toISOString(),
  };
}

export function mapPrismaServiceOfferingToRecord(
  o: {
    id: string;
    storeId: string;
    serviceId: string;
    storePrice: unknown;
    isAvailable: boolean;
    isActive: boolean;
    availabilityStatus?: string | null;
    offeringNotes?: string;
    serviceConfig?: unknown;
    createdAt: Date;
    updatedAt: Date;
  },
  metaPayload?: Record<string, unknown> | null
): StoreServiceOfferingRecord {
  const meta = metaPayload ?? {};
  const avail: OfferingAvailabilityStatus =
    (typeof meta.availabilityStatus === 'string'
      ? (meta.availabilityStatus as OfferingAvailabilityStatus)
      : null) ??
    (o.availabilityStatus as OfferingAvailabilityStatus | null | undefined) ??
    (o.isAvailable && o.isActive ? 'AVAILABLE' : 'UNAVAILABLE');
  const paise = decimalToPaise(o.storePrice);
  const offeringNotes =
    typeof meta.offeringNotes === 'string' ? meta.offeringNotes : o.offeringNotes ?? '';
  const serviceConfig =
    meta.serviceConfig && typeof meta.serviceConfig === 'object'
      ? (meta.serviceConfig as Record<string, unknown>)
      : ((o.serviceConfig ?? {}) as Record<string, unknown>) || {};
  return {
    id: o.id,
    storeId: o.storeId,
    serviceId: o.serviceId,
    storePrice: paiseToRupeesNumber(paise),
    storePricePaise: paise,
    availabilityStatus: avail,
    offeringNotes,
    serviceConfig,
    createdAt: o.createdAt.toISOString(),
    updatedAt: o.updatedAt.toISOString(),
  };
}

export function mapPrismaProductToRecord(
  p: {
    id: string;
    categoryId: string;
    name: string;
    description: string;
    price: unknown;
    mrp: unknown;
    unit: string;
    quantityModel: string;
    quantityIncrement: unknown;
    minimumQuantity: unknown;
    maximumQuantity: unknown;
    isPerishable: boolean;
    recurringEnabled: boolean;
    recurrenceOptions: string[];
    isAvailable: boolean;
    isActive: boolean;
    createdAt: Date;
    updatedAt: Date;
    images?: { fileAssetId: string; displayOrder?: number }[];
  },
  ext?: {
    brand: string;
    variant: string;
    packSize: string;
    mrpApplicable: boolean;
    attributes: unknown;
  } | null,
  meta?: Record<string, unknown> | null
): ProductRecord {
  const mrpPaise = decimalToPaiseOrNull(p.mrp);
  const mrpApplicable = ext?.mrpApplicable ?? mrpPaise !== null;
  const priceRupees = decimalToRupees(p.price);
  const orderedImages = Array.isArray(p.images)
    ? [...p.images].sort((a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0))
    : [];
  const relationalAssetIds = orderedImages.map((img) => img.fileAssetId);
  const relationalUrls = relationalAssetIds.map((id) => `/api/media/${encodeURIComponent(id)}`);
  return {
    id: p.id,
    name: p.name,
    categoryId: p.categoryId,
    description: p.description,
    price: priceRupees,
    unitType: p.quantityModel === 'FIXED' ? 'FIXED_UNIT' : 'QUANTITY_BASED',
    unitLabel: p.unit,
    quantityStep: Number(p.quantityIncrement),
    isAvailable: p.isAvailable,
    isActive: p.isActive,
    isPerishable: p.isPerishable,
    trackInventory: Boolean(meta?.trackInventory),
    stockQuantity: typeof meta?.stockQuantity === 'number' ? meta.stockQuantity : 0,
    lowStockThreshold: typeof meta?.lowStockThreshold === 'number' ? meta.lowStockThreshold : 5,
    imageAssetId: relationalAssetIds[0] ?? null,
    imageAssetIds: relationalAssetIds,
    imageUrl: relationalUrls[0] ?? '',
    imageUrls: relationalUrls,
    brand: ext?.brand ?? '',
    variant: ext?.variant ?? '',
    packSize: ext?.packSize ?? '',
    mrpApplicable,
    mrpValue: mrpPaise !== null ? paiseToRupeesNumber(mrpPaise) : null,
    attributes: ((ext?.attributes ?? {}) as Record<string, string>) || {},
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  };
}

export function mapPrismaServiceToRecord(
  s: {
    id: string;
    categoryId: string;
    name: string;
    description: string;
    serviceCharge: unknown;
    estimatedDuration: string | null;
    inclusions: string[];
    requirements: string | null;
    isFeatured: boolean;
    isActive: boolean;
    createdAt: Date;
    updatedAt: Date;
    images?: { fileAssetId: string; displayOrder?: number }[];
  },
  ext?: {
    scope: string;
    inclusions: unknown;
    exclusions: unknown;
    conditions: string | null;
    attributes: unknown;
  } | null,
  meta?: Record<string, unknown> | null
): ServiceRecord {
  const durationStr = s.estimatedDuration ?? '60 mins';
  const parsedDuration = Number.parseInt(durationStr, 10) || 60;
  const orderedImages = Array.isArray(s.images)
    ? [...s.images].sort((a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0))
    : [];
  const relationalAssetIds = orderedImages.map((img) => img.fileAssetId);
  const relationalUrls = relationalAssetIds.map((id) => `/api/media/${encodeURIComponent(id)}`);
  return {
    id: s.id,
    name: s.name,
    categoryId: s.categoryId,
    description: s.description,
    price: decimalToRupees(s.serviceCharge),
    durationMinutes: parsedDuration,
    confirmationMode:
      meta?.confirmationMode === 'INSTANT' ? 'INSTANT' : 'MANUAL_REVIEW',
    imageAssetId: relationalAssetIds[0] ?? null,
    imageAssetIds: relationalAssetIds,
    imageUrl: relationalUrls[0] ?? '',
    imageUrls: relationalUrls,
    isAvailable: s.isActive,
    isActive: s.isActive,
    scope: ext?.scope ?? '',
    inclusions: Array.isArray(ext?.inclusions) ? (ext.inclusions as string[]) : s.inclusions,
    exclusions: Array.isArray(ext?.exclusions) ? (ext.exclusions as string[]) : [],
    conditions: ext?.conditions ?? s.requirements ?? null,
    attributes: ((ext?.attributes ?? {}) as Record<string, string>) || {},
    createdAt: s.createdAt.toISOString(),
    updatedAt: s.updatedAt.toISOString(),
  };
}

export function mapPrismaTermsVersionToRecord(v: {
  id: string;
  versionCode: string;
  title: string;
  contentMarkdown: string;
  contentChecksum: string;
  effectiveDate: Date;
  isActive: boolean;
  createdByAdminId: string;
  createdByAdminName: string;
  createdAt: Date;
  updatedAt: Date;
}): StoreTermsVersionRecord {
  return {
    id: v.id,
    versionCode: v.versionCode,
    title: v.title,
    contentMarkdown: v.contentMarkdown,
    contentChecksum: v.contentChecksum,
    effectiveDate: v.effectiveDate.toISOString().slice(0, 10),
    isActive: v.isActive,
    createdByAdminId: v.createdByAdminId,
    createdByAdminName: v.createdByAdminName,
    createdAt: v.createdAt.toISOString(),
    updatedAt: v.updatedAt.toISOString(),
  };
}

export function mapPrismaTermsAcceptanceToRecord(a: {
  id: string;
  storeId: string;
  termsVersionId: string;
  termsVersionCodeSnapshot: string;
  termsChecksumSnapshot: string;
  authorizedPersonName: string;
  authorizedPersonRole: string | null;
  acceptedManually: boolean;
  acceptanceMethod: string;
  acceptedAt: Date;
  recordedByAdminId: string;
  recordedByAdminName: string;
  remarks: string | null;
}): StoreTermsAcceptanceRecord {
  return {
    id: a.id,
    storeId: a.storeId,
    termsVersionId: a.termsVersionId,
    termsVersionCodeSnapshot: a.termsVersionCodeSnapshot,
    termsChecksumSnapshot: a.termsChecksumSnapshot,
    authorizedPersonName: a.authorizedPersonName,
    authorizedPersonRole: a.authorizedPersonRole,
    acceptedManually: a.acceptedManually,
    acceptanceMethod: 'MANUAL_ADMIN_ASSISTED',
    acceptedAt: a.acceptedAt.toISOString(),
    recordedByAdminId: a.recordedByAdminId,
    recordedByAdminName: a.recordedByAdminName,
    remarks: a.remarks,
  };
}

export function mapPrismaOfferingAuditToRecord(h: {
  id: string;
  offeringType: string;
  offeringId: string;
  storeId: string;
  storeCode: string;
  itemId: string;
  itemName: string;
  eventType: string;
  previousPricePaise?: bigint | number | null;
  newPricePaise?: bigint | number | null;
  previousPrice?: unknown;
  newPrice?: unknown;
  previousAvailability: string | null;
  newAvailability: string | null;
  reason: string | null;
  actorAdminId: string;
  actorName: string;
  createdAt: Date;
}): OfferingAuditHistoryRecord {
  return {
    id: h.id,
    offeringType: h.offeringType as OfferingType,
    offeringId: h.offeringId,
    storeId: h.storeId,
    storeCode: h.storeCode,
    itemId: h.itemId,
    itemName: h.itemName,
    eventType: h.eventType as OfferingAuditEventType,
    previousPricePaise:
      h.previousPricePaise !== undefined
        ? bigIntToPaiseOrNull(h.previousPricePaise)
        : decimalToPaiseOrNull(h.previousPrice),
    newPricePaise:
      h.newPricePaise !== undefined
        ? bigIntToPaiseOrNull(h.newPricePaise)
        : decimalToPaiseOrNull(h.newPrice),
    previousAvailability: (h.previousAvailability as OfferingAvailabilityStatus | null) ?? null,
    newAvailability: (h.newAvailability as OfferingAvailabilityStatus | null) ?? null,
    reason: h.reason,
    actorAdminId: h.actorAdminId,
    actorName: h.actorName,
    createdAt: h.createdAt.toISOString(),
  };
}

export function mapPrismaPriceApprovalToRecord(
  a: {
    id: string;
    scope: string;
    purchaseId: string | null;
    purchaseItemRef?: string | null;
    bookingId: string | null;
    orderReference?: string | null;
    proposedStoreProductOfferingId: string | null;
    proposedStoreServiceOfferingId: string | null;
    originalStoreId: string | null;
    originalStoreCode?: string | null;
    originalStoreNameSnapshot: string | null;
    originalOfferingId?: string | null;
    proposedStoreId: string;
    proposedStoreCode?: string | null;
    proposedStoreNameSnapshot: string;
    originalPrice: unknown;
    proposedPrice: unknown;
    priceDifference: unknown;
    quantity: unknown;
    orderTotalBefore?: unknown;
    orderTotalAfter?: unknown;
    isConnectedStore?: boolean | null;
    pricingContextStatus?: string | null;
    reason: string;
    status: string;
    customerApprovalMethod?: string | null;
    customerApprovalReference?: string | null;
    decisionNotes?: string | null;
    customerNote: string | null;
    requestedByAdminId?: string | null;
    requestedByAdminName?: string | null;
    requestedAt?: Date | null;
    decidedByAdminId?: string | null;
    decidedByAdminName?: string | null;
    decidedAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
  },
  metaPayload?: Record<string, unknown> | null
): OrderPriceApprovalRecord {
  const meta = metaPayload ?? {};
  const entityType: SourcingEntityType = a.scope === 'BOOKING' ? 'BOOKING' : 'PURCHASE_ITEM';
  const statusMap: Record<string, OrderPriceApprovalStatus> = {
    PENDING: 'PENDING_APPROVAL',
    APPROVED: 'APPROVED',
    REJECTED: 'REJECTED',
    SUPERSEDED: 'CANCELLED',
  };
  const s = (k: string, f?: string | null) => (typeof meta[k] === 'string' ? (meta[k] as string) : f ?? null);
  const n = (k: string, f?: unknown) =>
    typeof meta[k] === 'number' && Number.isFinite(meta[k] as number)
      ? (meta[k] as number)
      : decimalToPaise(f);
  return {
    id: a.id,
    entityType,
    purchaseId: a.purchaseId,
    purchaseItemRef: s('purchaseItemRef', a.purchaseItemRef),
    bookingId: a.bookingId,
    orderReference: s('orderReference', a.orderReference) ?? a.purchaseId ?? a.bookingId ?? '',
    productId: s('productId', null),
    serviceId: s('serviceId', null),
    itemName: s('itemName', a.proposedStoreNameSnapshot) ?? a.proposedStoreNameSnapshot,
    quantity: a.quantity !== null && a.quantity !== undefined ? Number(a.quantity) : 1,
    status: statusMap[a.status] ?? 'PENDING_APPROVAL',
    previousStoreId: a.originalStoreId,
    previousStoreCode: s('originalStoreCode', a.originalStoreCode),
    previousStoreName: a.originalStoreNameSnapshot,
    previousOfferingId: s('originalOfferingId', a.originalOfferingId),
    targetStoreId: a.proposedStoreId,
    targetStoreCode: s('proposedStoreCode', a.proposedStoreCode) ?? '',
    targetStoreName: a.proposedStoreNameSnapshot,
    targetOfferingId:
      a.proposedStoreProductOfferingId ?? a.proposedStoreServiceOfferingId ?? '',
    acceptedUnitPricePaise: decimalToPaise(a.originalPrice),
    proposedUnitPricePaise: decimalToPaise(a.proposedPrice),
    acceptedTotalPaise: n('acceptedTotalPaise', a.originalPrice),
    proposedTotalPaise: n('proposedTotalPaise', a.proposedPrice),
    deltaPaise: decimalToPaise(a.priceDifference),
    orderTotalBeforePaise: n('orderTotalBeforePaise', a.orderTotalBefore),
    orderTotalAfterPaise: n('orderTotalAfterPaise', a.orderTotalAfter),
    isConnectedStore:
      typeof meta.isConnectedStore === 'boolean'
        ? meta.isConnectedStore
        : a.isConnectedStore ?? false,
    pricingContextStatus:
      ((s('pricingContextStatus', a.pricingContextStatus) as SourcingPricingContextStatus | null) ??
        'UNKNOWN_DEFERRED'),
    reason: a.reason,
    customerApprovalMethod:
      (s('customerApprovalMethod', a.customerApprovalMethod) as OrderPriceApprovalRecord['customerApprovalMethod']) ??
      null,
    customerApprovalReference: s('customerApprovalReference', a.customerApprovalReference),
    decisionNotes: s('decisionNotes', a.decisionNotes) ?? a.customerNote,
    requestedByAdminId: s('requestedByAdminId', a.requestedByAdminId) ?? '',
    requestedByAdminName: s('requestedByAdminName', a.requestedByAdminName) ?? 'System',
    requestedAt: s('requestedAt', null) ?? (a.requestedAt ?? a.createdAt).toISOString(),
    decidedByAdminId: s('decidedByAdminId', a.decidedByAdminId),
    decidedByAdminName: s('decidedByAdminName', a.decidedByAdminName),
    decidedAt: a.decidedAt ? a.decidedAt.toISOString() : null,
    createdAt: a.createdAt.toISOString(),
    updatedAt: a.updatedAt.toISOString(),
  };
}

export function mapPrismaSourceChangeToHistoryRecord(
  h: {
    id: string;
    purchaseId: string | null;
    purchaseItemRef?: string | null;
    bookingId: string | null;
    orderReference?: string | null;
    eventType?: string | null;
    changeType: string | null;
    previousStoreId: string | null;
    previousStoreCode?: string | null;
    newStoreId: string;
    newStoreCode?: string | null;
    previousStoreProductOfferingId: string | null;
    newStoreProductOfferingId: string | null;
    previousStoreServiceOfferingId: string | null;
    newStoreServiceOfferingId: string | null;
    previousPrice: unknown;
    newPrice: unknown;
    quantity?: unknown;
    orderTotalBefore?: unknown;
    orderTotalAfter?: unknown;
    isConnectedStore?: boolean | null;
    pricingContextStatus?: string | null;
    approvalId?: string | null;
    reason: string | null;
    actorAdminId?: string | null;
    actorName?: string | null;
    createdAt: Date;
  },
  metaPayload?: Record<string, unknown> | null
): OrderSourcingHistoryRecord {
  const meta = metaPayload ?? {};
  const s = (k: string, f?: string | null) => (typeof meta[k] === 'string' ? (meta[k] as string) : f ?? null);
  const n = (k: string, f?: unknown) =>
    typeof meta[k] === 'number' && Number.isFinite(meta[k] as number)
      ? (meta[k] as number)
      : decimalToPaise(f);
  const isBooking = Boolean(h.bookingId && !h.purchaseId);
  const qty =
    typeof meta.quantity === 'number' && Number.isFinite(meta.quantity)
      ? meta.quantity
      : h.quantity !== null && h.quantity !== undefined
        ? Number(h.quantity)
        : 1;
  const prevPaise = decimalToPaise(h.previousPrice);
  const newPaise = decimalToPaise(h.newPrice);
  return {
    id: h.id,
    entityType: isBooking ? 'BOOKING' : 'PURCHASE_ITEM',
    purchaseId: h.purchaseId,
    purchaseItemRef: s('purchaseItemRef', h.purchaseItemRef),
    bookingId: h.bookingId,
    orderReference: s('orderReference', h.orderReference) ?? h.purchaseId ?? h.bookingId ?? '',
    eventType:
      ((s('eventType', h.eventType) as OrderSourcingHistoryEventType | null) ?? 'SOURCE_SWITCHED'),
    previousStoreId: h.previousStoreId,
    previousStoreCode: s('previousStoreCode', h.previousStoreCode),
    newStoreId: h.newStoreId,
    newStoreCode: s('newStoreCode', h.newStoreCode),
    previousOfferingId: h.previousStoreProductOfferingId ?? h.previousStoreServiceOfferingId,
    newOfferingId: h.newStoreProductOfferingId ?? h.newStoreServiceOfferingId,
    acceptedUnitPricePaise: prevPaise,
    acceptedLineTotalPaise: prevPaise * qty,
    currentUnitPricePaise: newPaise,
    currentLineTotalPaise: newPaise * qty,
    quantity: qty,
    orderTotalBeforePaise: n('orderTotalBeforePaise', h.orderTotalBefore),
    orderTotalAfterPaise: n('orderTotalAfterPaise', h.orderTotalAfter),
    isConnectedStore:
      typeof meta.isConnectedStore === 'boolean'
        ? meta.isConnectedStore
        : h.isConnectedStore ?? false,
    pricingContextStatus:
      ((s('pricingContextStatus', h.pricingContextStatus) as SourcingPricingContextStatus | null) ??
        'UNKNOWN_DEFERRED'),
    approvalId: s('approvalId', h.approvalId),
    reason: h.reason,
    actorAdminId: s('actorAdminId', h.actorAdminId) ?? 'system',
    actorName: s('actorName', h.actorName) ?? 'System',
    createdAt: h.createdAt.toISOString(),
  };
}

export function formatAddressSnapshotText(addr: unknown): string {
  if (typeof addr === 'string') return addr;
  if (!addr || typeof addr !== 'object') return '';
  const obj = addr as Record<string, unknown>;
  if (typeof obj.formattedAddress === 'string' && obj.formattedAddress) return obj.formattedAddress;
  const parts = [obj.line1, obj.line2, obj.city, obj.postalCode].filter(
    (v): v is string => typeof v === 'string' && v.trim().length > 0
  );
  return parts.length > 0 ? parts.join(', ') : JSON.stringify(obj);
}

export function mapPrismaBookingToRecord(
  b: {
    id: string;
    reference: string;
    customerId: string;
    serviceId: string;
    storeId: string | null;
    storeServiceOfferingId: string | null;
    serviceChargeSnapshot: unknown;
    preferredDate: Date;
    preferredTime: string | null;
    addressSnapshot: unknown;
    status: string;
    createdAt: Date;
    updatedAt: Date;
    cancellationRequests?: { status: string; reason: string | null }[];
    storePriceApprovals?: { id: string; status: string; proposedPrice: unknown; originalPrice: unknown }[];
  },
  metaPayload?: Record<string, unknown> | null
): BookingRecord {
  const meta = metaPayload ?? {};
  const latestCancel = b.cancellationRequests?.[0];
  const pendingApproval = b.storePriceApprovals?.find((a) => a.status === 'PENDING');
  const acceptedPaise = decimalToPaise(b.serviceChargeSnapshot);
  return {
    id: b.id,
    reference: b.reference,
    customerId: b.customerId,
    serviceId: b.serviceId,
    storeId: b.storeId,
    originalStoreId: typeof meta.originalStoreId === 'string' ? meta.originalStoreId : b.storeId,
    currentOfferingId: b.storeServiceOfferingId,
    acceptedPricePaise:
      typeof meta.acceptedPricePaise === 'number' ? meta.acceptedPricePaise : acceptedPaise,
    originalAcceptedPricePaise:
      typeof meta.originalAcceptedPricePaise === 'number'
        ? meta.originalAcceptedPricePaise
        : acceptedPaise,
    currentPricePaise: pendingApproval
      ? decimalToPaise(pendingApproval.proposedPrice)
      : typeof meta.currentPricePaise === 'number'
      ? meta.currentPricePaise
      : acceptedPaise,
    sourcingStatus: (meta.sourcingStatus as OrderSourcingStatus | undefined) ?? 'ASSIGNED',
    pendingApprovalId: pendingApproval?.id ?? null,
    bookingDate: b.preferredDate.toISOString().slice(0, 10),
    preferredTime: b.preferredTime ?? '',
    previousPreferredTime:
      typeof meta.previousPreferredTime === 'string' ? meta.previousPreferredTime : null,
    addressSnapshot: formatAddressSnapshotText(b.addressSnapshot),
    status: b.status as BookingStatus,
    cancellationRequest:
      (latestCancel?.status as CancellationRequestStatus | undefined) ??
      (meta.cancellationRequest as CancellationRequestStatus | undefined) ??
      'NONE',
    cancellationReason:
      latestCancel?.reason ??
      (typeof meta.cancellationReason === 'string' ? meta.cancellationReason : null),
    rejectionReason: typeof meta.rejectionReason === 'string' ? meta.rejectionReason : null,
    customerNotes: typeof meta.customerNotes === 'string' ? meta.customerNotes : '',
    internalNotes: typeof meta.internalNotes === 'string' ? meta.internalNotes : '',
    statusHistory: Array.isArray(meta.statusHistory)
      ? (meta.statusHistory as StatusHistoryEntry[])
      : [],
    createdAt: b.createdAt.toISOString(),
    updatedAt: b.updatedAt.toISOString(),
  };
}

export function mapPrismaPurchaseItemSourceToRecord(s: {
  id: string;
  purchaseId: string;
  purchaseReference: string;
  purchaseItemRef: string;
  productId: string;
  productName: string;
  quantity: number;
  unitLabel: string;
  sourcingStatus: string;
  originalStoreId: string | null;
  originalStoreCode: string | null;
  originalStoreName: string | null;
  originalOfferingId: string | null;
  currentStoreId: string | null;
  currentStoreCode: string | null;
  currentStoreName: string | null;
  currentOfferingId: string | null;
  acceptedUnitPricePaise?: bigint | number;
  acceptedLineTotalPaise?: bigint | number;
  currentUnitPricePaise?: bigint | number;
  currentLineTotalPaise?: bigint | number;
  acceptedUnitPrice?: unknown;
  acceptedLineTotal?: unknown;
  currentUnitPrice?: unknown;
  currentLineTotal?: unknown;
  pendingApprovalId: string | null;
  lastPricingContextStatus: string;
  isConnectedStoreContext: boolean;
  unavailabilityReason: string | null;
  lastSwitchedAt: Date | null;
  lastSwitchedByAdminId: string | null;
  lastSwitchedByAdminName: string | null;
  createdAt: Date;
  updatedAt: Date;
}): PurchaseItemSourceRecord {
  return {
    id: s.id,
    purchaseId: s.purchaseId,
    purchaseReference: s.purchaseReference,
    purchaseItemRef: s.purchaseItemRef,
    productId: s.productId,
    productName: s.productName,
    quantity: s.quantity,
    unitLabel: s.unitLabel,
    sourcingStatus: s.sourcingStatus as OrderSourcingStatus,
    originalStoreId: s.originalStoreId,
    originalStoreCode: s.originalStoreCode,
    originalStoreName: s.originalStoreName,
    originalOfferingId: s.originalOfferingId,
    currentStoreId: s.currentStoreId,
    currentStoreCode: s.currentStoreCode,
    currentStoreName: s.currentStoreName,
    currentOfferingId: s.currentOfferingId,
    acceptedUnitPricePaise:
      s.acceptedUnitPricePaise !== undefined
        ? bigIntToPaise(s.acceptedUnitPricePaise)
        : decimalToPaise(s.acceptedUnitPrice),
    acceptedLineTotalPaise:
      s.acceptedLineTotalPaise !== undefined
        ? bigIntToPaise(s.acceptedLineTotalPaise)
        : decimalToPaise(s.acceptedLineTotal),
    currentUnitPricePaise:
      s.currentUnitPricePaise !== undefined
        ? bigIntToPaise(s.currentUnitPricePaise)
        : decimalToPaise(s.currentUnitPrice),
    currentLineTotalPaise:
      s.currentLineTotalPaise !== undefined
        ? bigIntToPaise(s.currentLineTotalPaise)
        : decimalToPaise(s.currentLineTotal),
    pendingApprovalId: s.pendingApprovalId,
    lastPricingContextStatus: s.lastPricingContextStatus as SourcingPricingContextStatus,
    isConnectedStoreContext: s.isConnectedStoreContext,
    unavailabilityReason: s.unavailabilityReason,
    lastSwitchedAt: s.lastSwitchedAt ? s.lastSwitchedAt.toISOString() : null,
    lastSwitchedByAdminId: s.lastSwitchedByAdminId,
    lastSwitchedByAdminName: s.lastSwitchedByAdminName,
    createdAt: s.createdAt.toISOString(),
    updatedAt: s.updatedAt.toISOString(),
  };
}

export function mapPrismaPaymentReconciliationToRecord(r: {
  status: string;
  originalTotalPaise?: bigint | number;
  revisedAcceptedTotalPaise?: bigint | number;
  collectedAmountPaise?: bigint | number;
  overpaymentDeltaPaise?: bigint | number;
  settledOverpaymentPaise?: bigint | number;
  reconciledOverpaymentPaise?: bigint | number;
  remainingUnreconciledPaise?: bigint | number;
  effectiveNetCollectedPaise?: bigint | number;
  additionalAmountDuePaise?: bigint | number;
  originalTotal?: unknown;
  revisedAcceptedTotal?: unknown;
  collectedAmount?: unknown;
  overpaymentDelta?: unknown;
  settledOverpayment?: unknown;
  reconciledOverpayment?: unknown;
  remainingUnreconciled?: unknown;
  effectiveNetCollected?: unknown;
  additionalAmountDue?: unknown;
  reconciledVia: string | null;
  reconciliationReference: string | null;
  reconciliationNotes: string | null;
  flaggedAt: Date | null;
  flaggedByAdminId: string | null;
  flaggedByAdminName: string | null;
  reconciledAt: Date | null;
  reconciledByAdminId: string | null;
  reconciledByAdminName: string | null;
  history: unknown;
}): PurchasePaymentReconciliation {
  const money = (b: bigint | number | undefined, d: unknown) =>
    b !== undefined ? bigIntToPaise(b) : decimalToPaise(d);
  return {
    status: r.status as PurchaseReconciliationStatus,
    originalTotalPaise: money(r.originalTotalPaise, r.originalTotal),
    revisedAcceptedTotalPaise: money(r.revisedAcceptedTotalPaise, r.revisedAcceptedTotal),
    collectedAmountPaise: money(r.collectedAmountPaise, r.collectedAmount),
    overpaymentDeltaPaise: money(r.overpaymentDeltaPaise, r.overpaymentDelta),
    settledOverpaymentPaise: money(r.settledOverpaymentPaise, r.settledOverpayment),
    reconciledOverpaymentPaise: money(r.reconciledOverpaymentPaise, r.reconciledOverpayment),
    remainingUnreconciledPaise: money(r.remainingUnreconciledPaise, r.remainingUnreconciled),
    effectiveNetCollectedPaise: money(r.effectiveNetCollectedPaise, r.effectiveNetCollected),
    additionalAmountDuePaise: money(r.additionalAmountDuePaise, r.additionalAmountDue),
    reconciledVia: (r.reconciledVia as 'MANUAL_SETTLEMENT' | 'RECORD_REFUND' | null) ?? null,
    reconciliationReference: r.reconciliationReference,
    reconciliationNotes: r.reconciliationNotes,
    flaggedAt: r.flaggedAt ? r.flaggedAt.toISOString() : null,
    flaggedByAdminId: r.flaggedByAdminId,
    flaggedByAdminName: r.flaggedByAdminName,
    reconciledAt: r.reconciledAt ? r.reconciledAt.toISOString() : null,
    reconciledByAdminId: r.reconciledByAdminId,
    reconciledByAdminName: r.reconciledByAdminName,
    history: Array.isArray(r.history) ? (r.history as PurchaseReconciliationHistoryEntry[]) : [],
  };
}

export function mapPrismaPurchaseToRecord(
  p: {
    id: string;
    reference: string;
    customerId: string;
    productId: string;
    recurringOrderId: string | null;
    storeId: string | null;
    storeProductOfferingId: string | null;
    storeNameSnapshot: string | null;
    productNameSnapshot: string;
    unitSnapshot: string;
    quantity: unknown;
    unitPriceSnapshot: unknown;
    totalPriceSnapshot: unknown;
    addressSnapshot: unknown;
    deliverySlot: string | null;
    status: string;
    createdAt: Date;
    updatedAt: Date;
    store?: { code: string; name: string } | null;
    cancellationRequests?: { status: string; reason: string | null }[];
  },
  metaPayload?: Record<string, unknown> | null,
  reconciliation?: Parameters<typeof mapPrismaPaymentReconciliationToRecord>[0] | null
): PurchaseRecord {
  const meta = metaPayload ?? {};
  const qty = Number(p.quantity);
  const unitPrice = decimalToRupees(p.unitPriceSnapshot);
  const totalAmount = decimalToRupees(p.totalPriceSnapshot);
  const latestCancel = p.cancellationRequests?.[0];

  const items: PurchaseItem[] = Array.isArray(meta.items)
    ? (meta.items as PurchaseItem[])
    : [
        {
          itemRef: 'item-1',
          productId: p.productId,
          productName: p.productNameSnapshot,
          quantity: qty,
          unitPrice,
          unitLabel: p.unitSnapshot,
          subtotal: totalAmount,
          currentStoreId: p.storeId,
          currentStoreCode: p.store?.code ?? null,
          currentStoreName: p.store?.name ?? p.storeNameSnapshot,
          currentOfferingId: p.storeProductOfferingId,
        },
      ];

  const paymentRec: PurchasePaymentReconciliation | undefined = reconciliation
    ? mapPrismaPaymentReconciliationToRecord(reconciliation)
    : undefined;

  return {
    id: p.id,
    reference: p.reference,
    customerId: p.customerId,
    recurringOrderId: p.recurringOrderId,
    items,
    totalAmount,
    originalTotalAmount:
      typeof meta.originalTotalAmount === 'number' ? meta.originalTotalAmount : totalAmount,
    revisedAcceptedTotalAmount:
      typeof meta.revisedAcceptedTotalAmount === 'number'
        ? meta.revisedAcceptedTotalAmount
        : paymentRec
        ? Math.round(paymentRec.revisedAcceptedTotalPaise / 100)
        : totalAmount,
    paymentReconciliation: paymentRec,
    deliveryAddress: formatAddressSnapshotText(p.addressSnapshot),
    preferredSlot: p.deliverySlot ?? '',
    paymentStatus: (meta.paymentStatus as PaymentStatus | undefined) ?? 'PENDING',
    paymentMethod: (meta.paymentMethod as OfflinePaymentMethod | null | undefined) ?? null,
    paymentAmount: typeof meta.paymentAmount === 'number' ? meta.paymentAmount : null,
    paymentReference: typeof meta.paymentReference === 'string' ? meta.paymentReference : null,
    paymentDate: typeof meta.paymentDate === 'string' ? meta.paymentDate : null,
    paymentUpdatedBy: typeof meta.paymentUpdatedBy === 'string' ? meta.paymentUpdatedBy : null,
    refundStatus: typeof meta.refundStatus === 'string' ? meta.refundStatus : null,
    refundNotes: typeof meta.refundNotes === 'string' ? meta.refundNotes : null,
    fulfilmentStatus:
      (meta.fulfilmentStatus as FulfilmentStatus | undefined) ?? (p.status as FulfilmentStatus),
    deliveryNotes: typeof meta.deliveryNotes === 'string' ? meta.deliveryNotes : '',
    failedReason: typeof meta.failedReason === 'string' ? meta.failedReason : null,
    cancellationRequest:
      (latestCancel?.status as CancellationRequestStatus | undefined) ??
      (meta.cancellationRequest as CancellationRequestStatus | undefined) ??
      'NONE',
    cancellationReason:
      latestCancel?.reason ??
      (typeof meta.cancellationReason === 'string' ? meta.cancellationReason : null),
    stockRestored: Boolean(meta.stockRestored),
    internalNotes: typeof meta.internalNotes === 'string' ? meta.internalNotes : '',
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  };
}

export function mapPrismaRecurringOrderToRecord(
  r: {
    id: string;
    reference: string;
    customerId: string;
    productId: string;
    unitSnapshot: string;
    quantity: unknown;
    frequency: string;
    startDate: Date;
    endDate: Date;
    status: string;
    createdAt: Date;
    updatedAt: Date;
    product?: { name: string; price: unknown } | null;
    deliveries?: {
      id: string;
      reference: string;
      deliveryDate: Date;
      status: string;
      createdAt: Date;
    }[];
    cancellationRequests?: { status: string; reason: string | null }[];
  },
  metaPayload?: Record<string, unknown> | null
): RecurringOrderRecord {
  const meta = metaPayload ?? {};
  const qty = Number(r.quantity);
  const unitPrice = r.product ? decimalToRupees(r.product.price) : 0;
  const items: PurchaseItem[] = Array.isArray(meta.items)
    ? (meta.items as PurchaseItem[])
    : [
        {
          productId: r.productId,
          productName: r.product?.name ?? 'Product',
          quantity: qty,
          unitPrice,
          unitLabel: r.unitSnapshot,
          subtotal: Math.round(unitPrice * qty * 100) / 100,
        },
      ];
  const deliveryHistory: RecurringDeliveryEntry[] = Array.isArray(meta.deliveryHistory)
    ? (meta.deliveryHistory as RecurringDeliveryEntry[])
    : (r.deliveries ?? []).map((d) => ({
        id: d.id,
        scheduledDate: d.deliveryDate.toISOString().slice(0, 10),
        purchaseId: d.id,
        purchaseReference: d.reference,
        status: d.status,
        createdAt: d.createdAt.toISOString(),
      }));
  const latestCancel = r.cancellationRequests?.[0];

  return {
    id: r.id,
    reference: r.reference,
    customerId: r.customerId,
    items,
    schedule: r.frequency as RecurringSchedule,
    startDate: r.startDate.toISOString().slice(0, 10),
    endDate: r.endDate ? r.endDate.toISOString().slice(0, 10) : null,
    nextDeliveryDate: typeof meta.nextDeliveryDate === 'string' ? meta.nextDeliveryDate : null,
    status: r.status as RecurringStatus,
    pendingRequest:
      (meta.pendingRequest as RecurringRequestType | undefined) ??
      (latestCancel?.status === 'PENDING' ? 'CANCEL_REQUESTED' : 'NONE'),
    requestReason:
      typeof meta.requestReason === 'string'
        ? meta.requestReason
        : latestCancel?.reason ?? null,
    deliveryHistory,
    internalNotes: typeof meta.internalNotes === 'string' ? meta.internalNotes : '',
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

export function mapPrismaCustomRequestToRecord(
  cr: {
    id: string;
    reference: string;
    customerId: string;
    description: string;
    status: string;
    createdAt: Date;
    updatedAt: Date;
  },
  metaPayload?: Record<string, unknown> | null
): CustomRequestRecord {
  const meta = metaPayload ?? {};
  return {
    id: cr.id,
    reference: cr.reference,
    customerId: cr.customerId,
    description: cr.description,
    status: cr.status as CustomRequestStatus,
    proposedPrice: typeof meta.proposedPrice === 'number' ? meta.proposedPrice : null,
    rejectionReason: typeof meta.rejectionReason === 'string' ? meta.rejectionReason : null,
    internalNotes: typeof meta.internalNotes === 'string' ? meta.internalNotes : '',
    communications: Array.isArray(meta.communications)
      ? (meta.communications as CommunicationEntry[])
      : [],
    createdAt: cr.createdAt.toISOString(),
    updatedAt: cr.updatedAt.toISOString(),
  };
}

export { paiseToRupeesNumber };
