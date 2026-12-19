'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { History, PackagePlus, Plus, SearchCheck, Wrench } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { useToast } from '@/components/ui/ToastProvider';
import {
  ProductDuplicateWarningPanel,
  ServiceDuplicateWarningPanel,
} from '@/components/catalog/DuplicateWarningPanel';
import {
  ErrorBanner,
  FormField,
  INPUT_CLASS,
  Modal,
  PrimaryButton,
  SecondaryButton,
  SlideOver,
  StatusText,
  TableSkeleton,
  formatCurrency,
  formatDateTime,
} from '@/components/ui/Primitives';
import type {
  OfferingAuditHistoryRecord,
  OfferingAvailabilityStatus,
  PaginatedResponse,
  ProductDuplicateMatch,
  ProductRecord,
  ProductUnitType,
  ServiceConfirmationMode,
  ServiceDuplicateMatch,
  ServiceRecord,
  StoreProductOfferingView,
  StoreRecord,
  StoreServiceOfferingView,
} from '@/types';

interface StoreOfferingsResponse {
  store: StoreRecord;
  productOfferings: StoreProductOfferingView[];
  serviceOfferings: StoreServiceOfferingView[];
  catalogOptions: {
    products: Array<{
      id: string;
      name: string;
      categoryId: string;
      price: number;
      unitLabel: string;
      brand: string;
      variant: string;
      packSize: string;
      mrpApplicable: boolean;
      mrpValue: number | null;
      isActive: boolean;
    }>;
    services: Array<{
      id: string;
      name: string;
      categoryId: string;
      price: number;
      durationMinutes: number;
      confirmationMode: ServiceConfirmationMode;
      scope: string;
      isActive: boolean;
    }>;
    productCategories: Array<{ id: string; name: string; isActive: boolean }>;
    serviceCategories: Array<{ id: string; name: string; isActive: boolean }>;
  };
}

export function StoreOfferingsManager({
  storeId,
  mode = 'ALL',
  onChanged,
}: {
  storeId: string;
  mode?: 'ALL' | 'PRODUCTS' | 'SERVICES';
  onChanged?: () => void;
}) {
  const { notify } = useToast();
  const [data, setData] = useState<StoreOfferingsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [activeTab, setActiveTab] = useState<'PRODUCTS' | 'SERVICES'>(
    mode === 'SERVICES' ? 'SERVICES' : 'PRODUCTS'
  );

  // Add Product Offering form state
  const [selectedProductId, setSelectedProductId] = useState('');
  const [productPrice, setProductPrice] = useState('');
  const [productAvailability, setProductAvailability] =
    useState<OfferingAvailabilityStatus>('AVAILABLE');
  const [productReason, setProductReason] = useState('');
  const [addingProduct, setAddingProduct] = useState(false);
  const [productFormError, setProductFormError] = useState('');

  // Add Service Offering form state
  const [selectedServiceId, setSelectedServiceId] = useState('');
  const [servicePrice, setServicePrice] = useState('');
  const [serviceAvailability, setServiceAvailability] =
    useState<OfferingAvailabilityStatus>('AVAILABLE');
  const [serviceNotes, setServiceNotes] = useState('');
  const [serviceReason, setServiceReason] = useState('');
  const [addingService, setAddingService] = useState(false);
  const [serviceFormError, setServiceFormError] = useState('');

  // Edit modals
  const [editingProd, setEditingProd] = useState<StoreProductOfferingView | null>(null);
  const [editProdPrice, setEditProdPrice] = useState('');
  const [editProdAvail, setEditProdAvail] = useState<OfferingAvailabilityStatus>('AVAILABLE');
  const [editProdReason, setEditProdReason] = useState('');
  const [savingProdEdit, setSavingProdEdit] = useState(false);
  const [editProdError, setEditProdError] = useState('');

  const [editingSvc, setEditingSvc] = useState<StoreServiceOfferingView | null>(null);
  const [editSvcPrice, setEditSvcPrice] = useState('');
  const [editSvcAvail, setEditSvcAvail] = useState<OfferingAvailabilityStatus>('AVAILABLE');
  const [editSvcNotes, setEditSvcNotes] = useState('');
  const [editSvcReason, setEditSvcReason] = useState('');
  const [savingSvcEdit, setSavingSvcEdit] = useState(false);
  const [editSvcError, setEditSvcError] = useState('');

  // Quick-Create Master Product Modal
  const [quickProdOpen, setQuickProdOpen] = useState(false);
  const [qpName, setQpName] = useState('');
  const [qpCategoryId, setQpCategoryId] = useState('');
  const [qpBrand, setQpBrand] = useState('');
  const [qpVariant, setQpVariant] = useState('');
  const [qpUnitType, setQpUnitType] = useState<ProductUnitType>('FIXED_UNIT');
  const [qpUnitLabel, setQpUnitLabel] = useState('1 Pack');
  const [qpPrice, setQpPrice] = useState('');
  const [qpMrpApplicable, setQpMrpApplicable] = useState(false);
  const [qpMrpValue, setQpMrpValue] = useState('');
  const [qpDescription, setQpDescription] = useState('');
  const [qpSaving, setQpSaving] = useState(false);
  const [qpMatches, setQpMatches] = useState<ProductDuplicateMatch[]>([]);
  const [qpChecking, setQpChecking] = useState(false);

  // Quick-Create Master Service Modal
  const [quickSvcOpen, setQuickSvcOpen] = useState(false);
  const [qsName, setQsName] = useState('');
  const [qsCategoryId, setQsCategoryId] = useState('');
  const [qsScope, setQsScope] = useState('');
  const [qsDuration, setQsDuration] = useState('60');
  const [qsPrice, setQsPrice] = useState('');
  const [qsConfirmationMode, setQsConfirmationMode] =
    useState<ServiceConfirmationMode>('MANUAL_REVIEW');
  const [qsDescription, setQsDescription] = useState('');
  const [qsSaving, setQsSaving] = useState(false);
  const [qsMatches, setQsMatches] = useState<ServiceDuplicateMatch[]>([]);
  const [qsChecking, setQsChecking] = useState(false);

  // History SlideOver
  const [historyTitle, setHistoryTitle] = useState('');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyRows, setHistoryRows] = useState<OfferingAuditHistoryRecord[]>([]);

  const loadOfferings = useCallback(async () => {
    if (!storeId) return;
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<StoreOfferingsResponse>(
        `/api/v1/admin/stores/${storeId}/offerings`
      );
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load store offerings.');
    } finally {
      setLoading(false);
    }
  }, [storeId]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadOfferings();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadOfferings]);

  useEffect(() => {
    if (mode === 'PRODUCTS' || mode === 'SERVICES') {
      const timer = window.setTimeout(() => {
        setActiveTab(mode);
      }, 0);
      return () => window.clearTimeout(timer);
    }
  }, [mode]);

  const checkQuickProdDuplicates = useCallback(async () => {
    if (qpName.trim().length < 2) {
      setQpMatches([]);
      return;
    }
    setQpChecking(true);
    try {
      const res = await apiFetch<{ matches: ProductDuplicateMatch[] }>(
        '/api/v1/admin/products/check-duplicates',
        {
          method: 'POST',
          body: JSON.stringify({
            name: qpName.trim(),
            categoryId: qpCategoryId || undefined,
            brand: qpBrand.trim(),
            variant: qpVariant.trim(),
            unitLabel: qpUnitLabel.trim(),
            mrpValue: qpMrpApplicable && qpMrpValue ? Number(qpMrpValue) : null,
          }),
        }
      );
      setQpMatches(res.matches);
    } catch {
      // Advisory only
    } finally {
      setQpChecking(false);
    }
  }, [qpName, qpCategoryId, qpBrand, qpVariant, qpUnitLabel, qpMrpApplicable, qpMrpValue]);

  useEffect(() => {
    if (!quickProdOpen || qpName.trim().length < 2) return;
    const timer = window.setTimeout(() => {
      void checkQuickProdDuplicates();
    }, 450);
    return () => window.clearTimeout(timer);
  }, [quickProdOpen, qpName, qpCategoryId, qpBrand, qpVariant, qpUnitLabel, qpMrpApplicable, qpMrpValue, checkQuickProdDuplicates]);

  const checkQuickSvcDuplicates = useCallback(async () => {
    if (qsName.trim().length < 2 && qsScope.trim().length < 4) {
      setQsMatches([]);
      return;
    }
    setQsChecking(true);
    try {
      const res = await apiFetch<{ matches: ServiceDuplicateMatch[] }>(
        '/api/v1/admin/services/check-duplicates',
        {
          method: 'POST',
          body: JSON.stringify({
            name: qsName.trim(),
            categoryId: qsCategoryId || undefined,
            scope: qsScope.trim(),
            durationMinutes: Number(qsDuration) || undefined,
          }),
        }
      );
      setQsMatches(res.matches);
    } catch {
      // Advisory only
    } finally {
      setQsChecking(false);
    }
  }, [qsName, qsCategoryId, qsScope, qsDuration]);

  useEffect(() => {
    if (!quickSvcOpen || (qsName.trim().length < 2 && qsScope.trim().length < 4)) return;
    const timer = window.setTimeout(() => {
      void checkQuickSvcDuplicates();
    }, 450);
    return () => window.clearTimeout(timer);
  }, [quickSvcOpen, qsName, qsCategoryId, qsScope, qsDuration, checkQuickSvcDuplicates]);

  const mappedProductIds = new Set((data?.productOfferings || []).map((o) => o.productId));
  const unmappedProducts = (data?.catalogOptions.products || []).filter(
    (p) => !mappedProductIds.has(p.id)
  );
  const selectedMasterProduct = unmappedProducts.find((p) => p.id === selectedProductId) || null;

  const mappedServiceIds = new Set((data?.serviceOfferings || []).map((o) => o.serviceId));
  const unmappedServices = (data?.catalogOptions.services || []).filter(
    (s) => !mappedServiceIds.has(s.id)
  );
  const selectedMasterService = unmappedServices.find((s) => s.id === selectedServiceId) || null;

  const handleSelectProductToMap = (prodId: string) => {
    setSelectedProductId(prodId);
    setProductFormError('');
    const found = unmappedProducts.find((p) => p.id === prodId);
    if (found) {
      setProductPrice(String(found.price));
    } else {
      setProductPrice('');
    }
  };

  const handleSelectServiceToMap = (svcId: string) => {
    setSelectedServiceId(svcId);
    setServiceFormError('');
    const found = unmappedServices.find((s) => s.id === svcId);
    if (found) {
      setServicePrice(String(found.price));
    } else {
      setServicePrice('');
    }
  };

  const clientMrpViolationMessage = (() => {
    if (!selectedMasterProduct || !selectedMasterProduct.mrpApplicable) return '';
    const mrp = selectedMasterProduct.mrpValue;
    const selling = Number(productPrice);
    if (!productPrice || !Number.isFinite(selling) || selling <= 0) return '';
    if (mrp !== null && selling > mrp) {
      return `Entered selling price (${formatCurrency(selling)}) exceeds Master MRP (${formatCurrency(mrp)}).`;
    }
    return '';
  })();

  const handleAddProductOffering = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProductId) return;
    if (clientMrpViolationMessage) {
      setProductFormError(clientMrpViolationMessage);
      return;
    }
    setAddingProduct(true);
    setProductFormError('');
    try {
      await apiFetch(`/api/v1/admin/stores/${storeId}/product-offerings`, {
        method: 'POST',
        body: JSON.stringify({
          productId: selectedProductId,
          storeSellingPrice: Number(productPrice),
          availabilityStatus: productAvailability,
          reason: productReason.trim() || null,
        }),
      });
      notify('Product mapped to store.');
      setSelectedProductId('');
      setProductPrice('');
      setProductReason('');
      setProductAvailability('AVAILABLE');
      await loadOfferings();
      onChanged?.();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to create product offering.';
      setProductFormError(msg);
      notify(msg, 'error');
    } finally {
      setAddingProduct(false);
    }
  };

  const handleAddServiceOffering = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedServiceId) return;
    setAddingService(true);
    setServiceFormError('');
    try {
      await apiFetch(`/api/v1/admin/stores/${storeId}/service-offerings`, {
        method: 'POST',
        body: JSON.stringify({
          serviceId: selectedServiceId,
          storePrice: Number(servicePrice),
          availabilityStatus: serviceAvailability,
          offeringNotes: serviceNotes.trim(),
          reason: serviceReason.trim() || null,
        }),
      });
      notify('Service mapped to store.');
      setSelectedServiceId('');
      setServicePrice('');
      setServiceNotes('');
      setServiceReason('');
      setServiceAvailability('AVAILABLE');
      await loadOfferings();
      onChanged?.();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to create service offering.';
      setServiceFormError(msg);
      notify(msg, 'error');
    } finally {
      setAddingService(false);
    }
  };

  const openEditProductOffering = (o: StoreProductOfferingView) => {
    setEditingProd(o);
    setEditProdPrice(String(o.storeSellingPrice));
    setEditProdAvail(o.availabilityStatus);
    setEditProdReason('');
    setEditProdError('');
  };

  const handleSaveProductOffering = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProd) return;
    setSavingProdEdit(true);
    setEditProdError('');
    try {
      await apiFetch(
        `/api/v1/admin/stores/${storeId}/product-offerings/${editingProd.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            storeSellingPrice: Number(editProdPrice),
            availabilityStatus: editProdAvail,
            reason: editProdReason.trim() || null,
          }),
        }
      );
      notify('Store product offering updated.');
      setEditingProd(null);
      await loadOfferings();
      onChanged?.();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to update product offering.';
      setEditProdError(msg);
      notify(msg, 'error');
    } finally {
      setSavingProdEdit(false);
    }
  };

  const openEditServiceOffering = (o: StoreServiceOfferingView) => {
    setEditingSvc(o);
    setEditSvcPrice(String(o.storePrice));
    setEditSvcAvail(o.availabilityStatus);
    setEditSvcNotes(o.offeringNotes || '');
    setEditSvcReason('');
    setEditSvcError('');
  };

  const handleSaveServiceOffering = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSvc) return;
    setSavingSvcEdit(true);
    setEditSvcError('');
    try {
      await apiFetch(
        `/api/v1/admin/stores/${storeId}/service-offerings/${editingSvc.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            storePrice: Number(editSvcPrice),
            availabilityStatus: editSvcAvail,
            offeringNotes: editSvcNotes.trim(),
            reason: editSvcReason.trim() || null,
          }),
        }
      );
      notify('Store service offering updated.');
      setEditingSvc(null);
      await loadOfferings();
      onChanged?.();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to update service offering.';
      setEditSvcError(msg);
      notify(msg, 'error');
    } finally {
      setSavingSvcEdit(false);
    }
  };

  const openQuickCreateProduct = () => {
    setQpName('');
    setQpCategoryId(data?.catalogOptions.productCategories[0]?.id || '');
    setQpBrand('');
    setQpVariant('');
    setQpUnitType('FIXED_UNIT');
    setQpUnitLabel('1 Pack');
    setQpPrice('');
    setQpMrpApplicable(false);
    setQpMrpValue('');
    setQpDescription('');
    setQpMatches([]);
    setQuickProdOpen(true);
  };

  const handleQuickCreateProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setQpSaving(true);
    try {
      const res = await apiFetch<{ product: ProductRecord }>('/api/v1/admin/products', {
        method: 'POST',
        body: JSON.stringify({
          name: qpName.trim(),
          description: qpDescription.trim() || `${qpName.trim()} master catalog entry`,
          categoryId: qpCategoryId,
          price: Number(qpPrice),
          unitType: qpUnitType,
          unitLabel: qpUnitLabel.trim(),
          quantityStep: 1,
          brand: qpBrand.trim(),
          variant: qpVariant.trim(),
          packSize: qpUnitLabel.trim(),
          mrpApplicable: qpMrpApplicable,
          mrpValue: qpMrpApplicable && qpMrpValue ? Number(qpMrpValue) : null,
          isAvailable: true,
          isActive: true,
          isPerishable: false,
          trackInventory: false,
          stockQuantity: 0,
          lowStockThreshold: 10,
        }),
      });
      notify(`Master product "${res.product.name}" created and selected for mapping.`);
      setQuickProdOpen(false);
      await loadOfferings();
      setSelectedProductId(res.product.id);
      setProductPrice(String(res.product.price));
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to quick-create master product.', 'error');
    } finally {
      setQpSaving(false);
    }
  };

  const openQuickCreateService = () => {
    setQsName('');
    setQsCategoryId(data?.catalogOptions.serviceCategories[0]?.id || '');
    setQsScope('');
    setQsDuration('60');
    setQsPrice('');
    setQsConfirmationMode('MANUAL_REVIEW');
    setQsDescription('');
    setQsMatches([]);
    setQuickSvcOpen(true);
  };

  const handleQuickCreateService = async (e: React.FormEvent) => {
    e.preventDefault();
    setQsSaving(true);
    try {
      const res = await apiFetch<{ service: ServiceRecord }>('/api/v1/admin/services', {
        method: 'POST',
        body: JSON.stringify({
          name: qsName.trim(),
          description: qsDescription.trim() || `${qsName.trim()} master catalog service`,
          categoryId: qsCategoryId,
          price: Number(qsPrice),
          durationMinutes: Number(qsDuration) || 60,
          confirmationMode: qsConfirmationMode,
          scope: qsScope.trim(),
          inclusions: [],
          exclusions: [],
          conditions: null,
          isAvailable: true,
          isActive: true,
        }),
      });
      notify(`Master service "${res.service.name}" created and selected for mapping.`);
      setQuickSvcOpen(false);
      await loadOfferings();
      setSelectedServiceId(res.service.id);
      setServicePrice(String(res.service.price));
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to quick-create master service.', 'error');
    } finally {
      setQsSaving(false);
    }
  };

  const openOfferingHistory = async (offeringId: string, label: string) => {
    setHistoryTitle(label);
    setHistoryOpen(true);
    setHistoryLoading(true);
    try {
      const res = await apiFetch<PaginatedResponse<OfferingAuditHistoryRecord>>(
        `/api/v1/admin/offering-history?offeringId=${encodeURIComponent(offeringId)}&pageSize=50`
      );
      setHistoryRows(res.items);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to load offering history.', 'error');
    } finally {
      setHistoryLoading(false);
    }
  };

  if (loading && !data) {
    return <TableSkeleton rows={4} cols={5} />;
  }

  if (error || !data) {
    return (
      <ErrorBanner
        message={error || 'Unable to load store offerings.'}
        onRetry={() => void loadOfferings()}
      />
    );
  }

  const showProductSection = mode === 'PRODUCTS' || (mode === 'ALL' && activeTab === 'PRODUCTS');
  const showServiceSection = mode === 'SERVICES' || (mode === 'ALL' && activeTab === 'SERVICES');

  return (
    <div className="space-y-5">
      {mode === 'ALL' && (
        <div className="flex items-center justify-between gap-4 border-b border-slate-200 pb-3 flex-wrap">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveTab('PRODUCTS')}
              className={`px-3.5 py-2 text-xs font-semibold rounded-md border transition-colors ${
                activeTab === 'PRODUCTS'
                  ? 'bg-[#0F172A] text-white border-[#0F172A]'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
            >
              Product Offerings ({data.productOfferings.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('SERVICES')}
              className={`px-3.5 py-2 text-xs font-semibold rounded-md border transition-colors ${
                activeTab === 'SERVICES'
                  ? 'bg-[#0F172A] text-white border-[#0F172A]'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
            >
              Service Offerings ({data.serviceOfferings.length})
            </button>
          </div>
          <span className="text-xs text-slate-500">
            Store pricing is normalized per offering; legacy store arrays mirror automatically.
          </span>
        </div>
      )}

      {showProductSection && (
        <div className="space-y-4">
          <form
            onSubmit={handleAddProductOffering}
            className="bg-slate-50 border border-slate-200 rounded-md p-4 space-y-3"
          >
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div>
                <h3 className="text-xs font-semibold text-slate-800">
                  Map Master Product to {data.store.code}
                </h3>
                <p className="text-[11px] text-slate-500">
                  Set the store&apos;s base selling price. Applicable Master MRP caps cannot be
                  exceeded.
                </p>
              </div>
              <SecondaryButton onClick={openQuickCreateProduct}>
                <PackagePlus className="w-3.5 h-3.5" />
                Quick-Create Master Product
              </SecondaryButton>
            </div>

            {productFormError && <ErrorBanner message={productFormError} />}
            {!productFormError && clientMrpViolationMessage && (
              <ErrorBanner message={clientMrpViolationMessage} />
            )}

            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
              <div className="md:col-span-5">
                <FormField label="Master Product" required>
                  <select
                    required
                    value={selectedProductId}
                    onChange={(e) => handleSelectProductToMap(e.target.value)}
                    className={INPUT_CLASS}
                  >
                    <option value="">
                      {unmappedProducts.length > 0
                        ? 'Select unmapped master product...'
                        : 'All master products are mapped'}
                    </option>
                    {unmappedProducts.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                        {p.brand ? ` · ${p.brand}` : ''} ({p.packSize || p.unitLabel})
                        {p.mrpApplicable && p.mrpValue !== null
                          ? ` [MRP ₹${p.mrpValue}]`
                          : ''}
                      </option>
                    ))}
                  </select>
                </FormField>
              </div>
              <div className="md:col-span-2">
                <FormField label="Store Price (₹)" required>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={productPrice}
                    onChange={(e) => setProductPrice(e.target.value)}
                    className={INPUT_CLASS}
                  />
                </FormField>
              </div>
              <div className="md:col-span-3">
                <FormField label="Availability">
                  <select
                    value={productAvailability}
                    onChange={(e) =>
                      setProductAvailability(e.target.value as OfferingAvailabilityStatus)
                    }
                    className={INPUT_CLASS}
                  >
                    <option value="AVAILABLE">Available</option>
                    <option value="UNAVAILABLE">Unavailable</option>
                    <option value="TEMPORARILY_DISABLED">Temporarily Disabled</option>
                  </select>
                </FormField>
              </div>
              <div className="md:col-span-2">
                <PrimaryButton
                  type="submit"
                  disabled={addingProduct || !selectedProductId || Boolean(clientMrpViolationMessage)}
                  className="w-full"
                >
                  <Plus className="w-4 h-4" />
                  {addingProduct ? 'Mapping...' : 'Map Product'}
                </PrimaryButton>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
              <div className="md:col-span-6">
                <input
                  type="text"
                  value={productReason}
                  onChange={(e) => setProductReason(e.target.value)}
                  placeholder="Optional mapping note / reason for history trail"
                  className={INPUT_CLASS}
                />
              </div>
              <div className="md:col-span-6 text-xs text-slate-600">
                {selectedMasterProduct ? (
                  <span>
                    Master Reference: <strong className="font-mono">{formatCurrency(selectedMasterProduct.price)}</strong>
                    {' · '}
                    {selectedMasterProduct.mrpApplicable && selectedMasterProduct.mrpValue !== null
                      ? `Applicable MRP Ceiling: ${formatCurrency(selectedMasterProduct.mrpValue)}`
                      : 'No MRP ceiling enforced'}
                  </span>
                ) : (
                  <span>Select a product or create a new master SKU above.</span>
                )}
              </div>
            </div>
          </form>

          {data.productOfferings.length === 0 ? (
            <div className="p-6 border border-dashed border-slate-300 rounded-md text-center text-xs text-slate-500">
              No product offerings mapped to {data.store.code} yet. Map existing master products above.
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-md overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                    <th className="py-2.5 px-3.5">Master Product</th>
                    <th className="py-2.5 px-3.5 text-right">Store Price</th>
                    <th className="py-2.5 px-3.5 text-right">Master MRP</th>
                    <th className="py-2.5 px-3.5">MRP Compliance</th>
                    <th className="py-2.5 px-3.5">Availability</th>
                    <th className="py-2.5 px-3.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.productOfferings.map((o) => (
                    <tr key={o.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3.5">
                        <div className="font-medium text-slate-900">{o.productName}</div>
                        <div className="text-[11px] text-slate-500">
                          {[o.productBrand, o.productVariant, o.unitLabel]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      </td>
                      <td className="py-2.5 px-3.5 text-right font-mono tabular-nums font-medium text-slate-900">
                        {formatCurrency(o.storeSellingPrice)}
                      </td>
                      <td className="py-2.5 px-3.5 text-right font-mono tabular-nums text-xs text-slate-600">
                        {o.mrpApplicable && o.mrpValue !== null
                          ? formatCurrency(o.mrpValue)
                          : 'No MRP'}
                      </td>
                      <td className="py-2.5 px-3.5">
                        <div>
                          <StatusText value={o.mrpCompliance.status} />
                        </div>
                        {o.blockedReason && (
                          <div className="text-[11px] text-red-700 max-w-xs">{o.blockedReason}</div>
                        )}
                      </td>
                      <td className="py-2.5 px-3.5">
                        <StatusText value={o.availabilityStatus} />
                      </td>
                      <td className="py-2.5 px-3.5 text-right whitespace-nowrap space-x-2">
                        <button
                          type="button"
                          onClick={() => openEditProductOffering(o)}
                          className="text-xs font-medium text-[#1D4ED8] hover:underline"
                        >
                          Edit
                        </button>
                        <span className="text-slate-300">·</span>
                        <button
                          type="button"
                          onClick={() =>
                            void openOfferingHistory(o.id, `${o.productName} · ${o.storeCode}`)
                          }
                          className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-slate-900 hover:underline"
                        >
                          <History className="w-3 h-3" />
                          History
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {showServiceSection && (
        <div className="space-y-4">
          <form
            onSubmit={handleAddServiceOffering}
            className="bg-slate-50 border border-slate-200 rounded-md p-4 space-y-3"
          >
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div>
                <h3 className="text-xs font-semibold text-slate-800">
                  Map Master Service to {data.store.code}
                </h3>
                <p className="text-[11px] text-slate-500">
                  Direct Store Service Offering pricing — no platform markup or MRP cap applies.
                </p>
              </div>
              <SecondaryButton onClick={openQuickCreateService}>
                <Wrench className="w-3.5 h-3.5" />
                Quick-Create Master Service
              </SecondaryButton>
            </div>

            {serviceFormError && <ErrorBanner message={serviceFormError} />}

            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
              <div className="md:col-span-5">
                <FormField label="Master Service" required>
                  <select
                    required
                    value={selectedServiceId}
                    onChange={(e) => handleSelectServiceToMap(e.target.value)}
                    className={INPUT_CLASS}
                  >
                    <option value="">
                      {unmappedServices.length > 0
                        ? 'Select unmapped master service...'
                        : 'All master services are mapped'}
                    </option>
                    {unmappedServices.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.durationMinutes} min · Base ₹{s.price})
                      </option>
                    ))}
                  </select>
                </FormField>
              </div>
              <div className="md:col-span-2">
                <FormField label="Store Price (₹)" required>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={servicePrice}
                    onChange={(e) => setServicePrice(e.target.value)}
                    className={INPUT_CLASS}
                  />
                </FormField>
              </div>
              <div className="md:col-span-3">
                <FormField label="Availability">
                  <select
                    value={serviceAvailability}
                    onChange={(e) =>
                      setServiceAvailability(e.target.value as OfferingAvailabilityStatus)
                    }
                    className={INPUT_CLASS}
                  >
                    <option value="AVAILABLE">Available</option>
                    <option value="UNAVAILABLE">Unavailable</option>
                    <option value="TEMPORARILY_DISABLED">Temporarily Disabled</option>
                  </select>
                </FormField>
              </div>
              <div className="md:col-span-2">
                <PrimaryButton
                  type="submit"
                  disabled={addingService || !selectedServiceId}
                  className="w-full"
                >
                  <Plus className="w-4 h-4" />
                  {addingService ? 'Mapping...' : 'Map Service'}
                </PrimaryButton>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <input
                type="text"
                value={serviceNotes}
                onChange={(e) => setServiceNotes(e.target.value)}
                placeholder="Store-specific service notes (optional)"
                className={INPUT_CLASS}
              />
              <input
                type="text"
                value={serviceReason}
                onChange={(e) => setServiceReason(e.target.value)}
                placeholder="Reason for offering history trail (optional)"
                className={INPUT_CLASS}
              />
            </div>

            {selectedMasterService && (
              <p className="text-xs text-slate-600">
                Reference price: <strong className="font-mono">{formatCurrency(selectedMasterService.price)}</strong>
                {selectedMasterService.scope ? ` · Scope: ${selectedMasterService.scope}` : ''}
              </p>
            )}
          </form>

          {data.serviceOfferings.length === 0 ? (
            <div className="p-6 border border-dashed border-slate-300 rounded-md text-center text-xs text-slate-500">
              No service offerings mapped to {data.store.code} yet. Map existing master services above.
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-md overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-600">
                    <th className="py-2.5 px-3.5">Master Service & Scope</th>
                    <th className="py-2.5 px-3.5 text-right">Direct Store Price</th>
                    <th className="py-2.5 px-3.5">Confirmation & Duration</th>
                    <th className="py-2.5 px-3.5">Availability</th>
                    <th className="py-2.5 px-3.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.serviceOfferings.map((o) => (
                    <tr key={o.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3.5">
                        <div className="font-medium text-slate-900">{o.serviceName}</div>
                        <div className="text-[11px] text-slate-500 max-w-sm truncate">
                          {o.offeringNotes || o.serviceScope || o.categoryName}
                        </div>
                      </td>
                      <td className="py-2.5 px-3.5 text-right font-mono tabular-nums font-medium text-slate-900">
                        {formatCurrency(o.storePrice)}
                      </td>
                      <td className="py-2.5 px-3.5 text-xs">
                        <div>
                          <StatusText value={o.confirmationMode} />
                        </div>
                        <div className="font-mono text-[11px] text-slate-500">
                          {o.durationMinutes} min
                        </div>
                      </td>
                      <td className="py-2.5 px-3.5">
                        <div>
                          <StatusText value={o.availabilityStatus} />
                        </div>
                        {o.blockedReason && (
                          <div className="text-[11px] text-amber-800 max-w-xs">{o.blockedReason}</div>
                        )}
                      </td>
                      <td className="py-2.5 px-3.5 text-right whitespace-nowrap space-x-2">
                        <button
                          type="button"
                          onClick={() => openEditServiceOffering(o)}
                          className="text-xs font-medium text-[#1D4ED8] hover:underline"
                        >
                          Edit
                        </button>
                        <span className="text-slate-300">·</span>
                        <button
                          type="button"
                          onClick={() =>
                            void openOfferingHistory(o.id, `${o.serviceName} · ${o.storeCode}`)
                          }
                          className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-slate-900 hover:underline"
                        >
                          <History className="w-3 h-3" />
                          History
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Edit Product Offering Modal */}
      <Modal
        open={Boolean(editingProd)}
        onClose={() => setEditingProd(null)}
        title={editingProd ? `Edit Product Offering · ${editingProd.productName}` : 'Edit Offering'}
        maxWidth="max-w-md"
      >
        {editingProd && (
          <form onSubmit={handleSaveProductOffering} className="space-y-4">
            {editProdError && <ErrorBanner message={editProdError} />}
            <div className="p-3 bg-slate-50 border border-slate-200 rounded text-xs text-slate-700 space-y-1">
              <div>
                Store: <strong className="font-mono">{editingProd.storeCode}</strong> ({editingProd.storeName})
              </div>
              <div>
                Master MRP:{' '}
                <strong>
                  {editingProd.mrpApplicable && editingProd.mrpValue !== null
                    ? formatCurrency(editingProd.mrpValue)
                    : 'Not enforced'}
                </strong>
              </div>
            </div>
            <FormField label="Store Selling Price (₹)" required>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={editProdPrice}
                onChange={(e) => setEditProdPrice(e.target.value)}
                className={INPUT_CLASS}
              />
            </FormField>
            <FormField label="Availability Status" required>
              <select
                value={editProdAvail}
                onChange={(e) =>
                  setEditProdAvail(e.target.value as OfferingAvailabilityStatus)
                }
                className={INPUT_CLASS}
              >
                <option value="AVAILABLE">Available</option>
                <option value="UNAVAILABLE">Unavailable</option>
                <option value="TEMPORARILY_DISABLED">Temporarily Disabled</option>
              </select>
            </FormField>
            <FormField label="Change Reason (Logged to History)">
              <input
                type="text"
                value={editProdReason}
                onChange={(e) => setEditProdReason(e.target.value)}
                placeholder="e.g. Price revised to comply with MRP"
                className={INPUT_CLASS}
              />
            </FormField>
            <div className="pt-2 flex justify-end gap-2.5">
              <SecondaryButton onClick={() => setEditingProd(null)} disabled={savingProdEdit}>
                Cancel
              </SecondaryButton>
              <PrimaryButton type="submit" disabled={savingProdEdit}>
                {savingProdEdit ? 'Saving...' : 'Save Offering'}
              </PrimaryButton>
            </div>
          </form>
        )}
      </Modal>

      {/* Edit Service Offering Modal */}
      <Modal
        open={Boolean(editingSvc)}
        onClose={() => setEditingSvc(null)}
        title={editingSvc ? `Edit Service Offering · ${editingSvc.serviceName}` : 'Edit Offering'}
        maxWidth="max-w-md"
      >
        {editingSvc && (
          <form onSubmit={handleSaveServiceOffering} className="space-y-4">
            {editSvcError && <ErrorBanner message={editSvcError} />}
            <div className="p-3 bg-slate-50 border border-slate-200 rounded text-xs text-slate-700">
              Store: <strong className="font-mono">{editingSvc.storeCode}</strong> · Direct service
              pricing (no markup)
            </div>
            <FormField label="Direct Store Price (₹)" required>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={editSvcPrice}
                onChange={(e) => setEditSvcPrice(e.target.value)}
                className={INPUT_CLASS}
              />
            </FormField>
            <FormField label="Availability Status" required>
              <select
                value={editSvcAvail}
                onChange={(e) =>
                  setEditSvcAvail(e.target.value as OfferingAvailabilityStatus)
                }
                className={INPUT_CLASS}
              >
                <option value="AVAILABLE">Available</option>
                <option value="UNAVAILABLE">Unavailable</option>
                <option value="TEMPORARILY_DISABLED">Temporarily Disabled</option>
              </select>
            </FormField>
            <FormField label="Offering Notes">
              <textarea
                rows={2}
                value={editSvcNotes}
                onChange={(e) => setEditSvcNotes(e.target.value)}
                className={INPUT_CLASS}
              />
            </FormField>
            <FormField label="Change Reason (Logged to History)">
              <input
                type="text"
                value={editSvcReason}
                onChange={(e) => setEditSvcReason(e.target.value)}
                placeholder="Reason for update"
                className={INPUT_CLASS}
              />
            </FormField>
            <div className="pt-2 flex justify-end gap-2.5">
              <SecondaryButton onClick={() => setEditingSvc(null)} disabled={savingSvcEdit}>
                Cancel
              </SecondaryButton>
              <PrimaryButton type="submit" disabled={savingSvcEdit}>
                {savingSvcEdit ? 'Saving...' : 'Save Offering'}
              </PrimaryButton>
            </div>
          </form>
        )}
      </Modal>

      {/* Quick-Create Master Product Modal */}
      <Modal
        open={quickProdOpen}
        onClose={() => setQuickProdOpen(false)}
        title="Quick-Create Master Product"
        description="Adds a canonical product to the Master Catalogue and selects it for this store."
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleQuickCreateProduct} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FormField label="Product Name" required>
              <div className="flex gap-2">
                <input
                  type="text"
                  required
                  value={qpName}
                  onChange={(e) => setQpName(e.target.value)}
                  className={INPUT_CLASS}
                />
                <SecondaryButton
                  onClick={() => void checkQuickProdDuplicates()}
                  disabled={qpChecking || qpName.trim().length < 2}
                >
                  <SearchCheck className="w-3.5 h-3.5" />
                  Check
                </SecondaryButton>
              </div>
            </FormField>
            <FormField label="Category" required>
              <select
                required
                value={qpCategoryId}
                onChange={(e) => setQpCategoryId(e.target.value)}
                className={INPUT_CLASS}
              >
                <option value="">Select category...</option>
                {data.catalogOptions.productCategories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </FormField>
          </div>

          <ProductDuplicateWarningPanel
            matches={qpMatches}
            checking={qpChecking}
            onSelectExisting={(m) => {
              setQuickProdOpen(false);
              if (unmappedProducts.some((u) => u.id === m.productId)) {
                handleSelectProductToMap(m.productId);
                notify(`Selected existing master product "${m.name}".`, 'info');
              } else {
                notify(`"${m.name}" is already mapped to this store.`, 'info');
              }
            }}
          />

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <FormField label="Brand">
              <input
                type="text"
                value={qpBrand}
                onChange={(e) => setQpBrand(e.target.value)}
                className={INPUT_CLASS}
              />
            </FormField>
            <FormField label="Variant">
              <input
                type="text"
                value={qpVariant}
                onChange={(e) => setQpVariant(e.target.value)}
                className={INPUT_CLASS}
              />
            </FormField>
            <FormField label="Pack Size / Unit Label" required>
              <input
                type="text"
                required
                value={qpUnitLabel}
                onChange={(e) => setQpUnitLabel(e.target.value)}
                className={INPUT_CLASS}
              />
            </FormField>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <FormField label="Base Reference Price (₹)" required>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={qpPrice}
                onChange={(e) => setQpPrice(e.target.value)}
                className={INPUT_CLASS}
              />
            </FormField>
            <FormField label="Unit Type" required>
              <select
                value={qpUnitType}
                onChange={(e) => setQpUnitType(e.target.value as ProductUnitType)}
                className={INPUT_CLASS}
              >
                <option value="FIXED_UNIT">Fixed Unit</option>
                <option value="QUANTITY_BASED">Quantity Based</option>
              </select>
            </FormField>
            <div className="space-y-1.5">
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 pt-1">
                <input
                  type="checkbox"
                  checked={qpMrpApplicable}
                  onChange={(e) => {
                    setQpMrpApplicable(e.target.checked);
                    if (!e.target.checked) setQpMrpValue('');
                  }}
                  className="rounded border-slate-300"
                />
                Enforce MRP
              </label>
              {qpMrpApplicable && (
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={qpMrpValue}
                  onChange={(e) => setQpMrpValue(e.target.value)}
                  placeholder="MRP ₹"
                  className={INPUT_CLASS}
                />
              )}
            </div>
          </div>

          <FormField label="Short Description">
            <input
              type="text"
              value={qpDescription}
              onChange={(e) => setQpDescription(e.target.value)}
              placeholder="Optional description"
              className={INPUT_CLASS}
            />
          </FormField>

          <div className="pt-2 flex justify-end gap-2.5">
            <SecondaryButton onClick={() => setQuickProdOpen(false)} disabled={qpSaving}>
              Cancel
            </SecondaryButton>
            <PrimaryButton type="submit" disabled={qpSaving}>
              {qpSaving ? 'Creating...' : 'Create & Select Product'}
            </PrimaryButton>
          </div>
        </form>
      </Modal>

      {/* Quick-Create Master Service Modal */}
      <Modal
        open={quickSvcOpen}
        onClose={() => setQuickSvcOpen(false)}
        title="Quick-Create Master Service"
        description="Adds a canonical service to the Master Catalogue and selects it for this store."
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleQuickCreateService} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FormField label="Service Name" required>
              <div className="flex gap-2">
                <input
                  type="text"
                  required
                  value={qsName}
                  onChange={(e) => setQsName(e.target.value)}
                  className={INPUT_CLASS}
                />
                <SecondaryButton
                  onClick={() => void checkQuickSvcDuplicates()}
                  disabled={qsChecking || (qsName.trim().length < 2 && qsScope.trim().length < 4)}
                >
                  <SearchCheck className="w-3.5 h-3.5" />
                  Check
                </SecondaryButton>
              </div>
            </FormField>
            <FormField label="Category" required>
              <select
                required
                value={qsCategoryId}
                onChange={(e) => setQsCategoryId(e.target.value)}
                className={INPUT_CLASS}
              >
                <option value="">Select category...</option>
                {data.catalogOptions.serviceCategories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </FormField>
          </div>

          <ServiceDuplicateWarningPanel
            matches={qsMatches}
            checking={qsChecking}
            onSelectExisting={(m) => {
              setQuickSvcOpen(false);
              if (unmappedServices.some((u) => u.id === m.serviceId)) {
                handleSelectServiceToMap(m.serviceId);
                notify(`Selected existing master service "${m.name}".`, 'info');
              } else {
                notify(`"${m.name}" is already mapped to this store.`, 'info');
              }
            }}
          />

          <FormField label="Service Scope">
            <textarea
              rows={2}
              value={qsScope}
              onChange={(e) => setQsScope(e.target.value)}
              placeholder="Summarize included work and deliverables"
              className={INPUT_CLASS}
            />
          </FormField>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <FormField label="Reference Price (₹)" required>
              <input
                type="number"
                step="0.01"
                min="1"
                required
                value={qsPrice}
                onChange={(e) => setQsPrice(e.target.value)}
                className={INPUT_CLASS}
              />
            </FormField>
            <FormField label="Duration (Minutes)" required>
              <input
                type="number"
                min="5"
                required
                value={qsDuration}
                onChange={(e) => setQsDuration(e.target.value)}
                className={INPUT_CLASS}
              />
            </FormField>
            <FormField label="Confirmation Mode" required>
              <select
                value={qsConfirmationMode}
                onChange={(e) => setQsConfirmationMode(e.target.value as ServiceConfirmationMode)}
                className={INPUT_CLASS}
              >
                <option value="MANUAL_REVIEW">Manual Review</option>
                <option value="INSTANT">Instant</option>
              </select>
            </FormField>
          </div>

          <FormField label="Short Description">
            <input
              type="text"
              value={qsDescription}
              onChange={(e) => setQsDescription(e.target.value)}
              placeholder="Optional description"
              className={INPUT_CLASS}
            />
          </FormField>

          <div className="pt-2 flex justify-end gap-2.5">
            <SecondaryButton onClick={() => setQuickSvcOpen(false)} disabled={qsSaving}>
              Cancel
            </SecondaryButton>
            <PrimaryButton type="submit" disabled={qsSaving}>
              {qsSaving ? 'Creating...' : 'Create & Select Service'}
            </PrimaryButton>
          </div>
        </form>
      </Modal>

      {/* Offering History SlideOver */}
      <SlideOver
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        title={`Offering History · ${historyTitle}`}
        subtitle="Immutable offering price & availability audit trail."
      >
        {historyLoading ? (
          <div className="text-sm text-slate-500 py-8 text-center">Loading history entries...</div>
        ) : historyRows.length === 0 ? (
          <div className="text-sm text-slate-500 py-8 text-center">
            No offering history recorded yet for this offering.
          </div>
        ) : (
          <div className="space-y-3">
            {historyRows.map((entry) => (
              <div
                key={entry.id}
                className="border border-slate-200 rounded-md p-3.5 bg-white space-y-1.5 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <StatusText value={entry.eventType} />
                  <span className="font-mono tabular-nums text-slate-500">
                    {formatDateTime(entry.createdAt)}
                  </span>
                </div>
                <div className="text-slate-700 space-y-0.5">
                  {(entry.previousPricePaise !== null || entry.newPricePaise !== null) && (
                    <div>
                      Price:{' '}
                      <span className="font-mono">
                        {entry.previousPricePaise !== null
                          ? formatCurrency(entry.previousPricePaise / 100)
                          : '—'}{' '}
                        →{' '}
                        {entry.newPricePaise !== null
                          ? formatCurrency(entry.newPricePaise / 100)
                          : '—'}
                      </span>
                    </div>
                  )}
                  {(entry.previousAvailability !== null || entry.newAvailability !== null) && (
                    <div>
                      Availability:{' '}
                      <span className="font-mono">
                        {entry.previousAvailability ?? '—'} → {entry.newAvailability ?? '—'}
                      </span>
                    </div>
                  )}
                  {entry.reason && (
                    <div className="text-slate-600">Reason: {entry.reason}</div>
                  )}
                </div>
                <div className="text-[11px] text-slate-500">Actor: {entry.actorName}</div>
              </div>
            ))}
          </div>
        )}
      </SlideOver>
    </div>
  );
}
