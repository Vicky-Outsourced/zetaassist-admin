'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Lock } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { useToast } from '@/components/ui/ToastProvider';
import {
  ErrorBanner,
  FormField,
  formatDateTime,
  INPUT_CLASS,
  PageHeader,
  PrimaryButton,
} from '@/components/ui/Primitives';
import type { SystemSettingsRecord } from '@/types';

interface SettingsResponse {
  settings: SystemSettingsRecord;
  canEditCritical: boolean;
}

export function SettingsView() {
  const { notify } = useToast();
  const [settings, setSettings] = useState<SystemSettingsRecord | null>(null);
  const [canEditCritical, setCanEditCritical] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const [deliveryWindowStart, setDeliveryWindowStart] = useState('06:00');
  const [deliveryWindowEnd, setDeliveryWindowEnd] = useState('20:00');
  const [perishableCutoffTime, setPerishableCutoffTime] = useState('20:30');
  const [defaultLowStockThreshold, setDefaultLowStockThreshold] = useState('10');

  const [sessionExpiryHours, setSessionExpiryHours] = useState('12');
  const [maxLoginAttempts, setMaxLoginAttempts] = useState('5');
  const [rateLimitWindowMinutes, setRateLimitWindowMinutes] = useState('15');
  const [maintenanceBannerEnabled, setMaintenanceBannerEnabled] = useState(false);
  const [maintenanceBannerText, setMaintenanceBannerText] = useState('');

  const loadSettings = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<SettingsResponse>('/api/v1/admin/settings');
      setSettings(res.settings);
      setCanEditCritical(res.canEditCritical);
      setDeliveryWindowStart(res.settings.deliveryWindowStart);
      setDeliveryWindowEnd(res.settings.deliveryWindowEnd);
      setPerishableCutoffTime(res.settings.perishableCutoffTime);
      setDefaultLowStockThreshold(String(res.settings.defaultLowStockThreshold));
      setSessionExpiryHours(String(res.settings.sessionExpiryHours));
      setMaxLoginAttempts(String(res.settings.maxLoginAttempts));
      setRateLimitWindowMinutes(String(res.settings.rateLimitWindowMinutes));
      setMaintenanceBannerEnabled(res.settings.maintenanceBannerEnabled);
      setMaintenanceBannerText(res.settings.maintenanceBannerText);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load settings.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadSettings();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadSettings]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        deliveryWindowStart,
        deliveryWindowEnd,
        perishableCutoffTime,
        defaultLowStockThreshold: Number(defaultLowStockThreshold),
      };
      if (canEditCritical) {
        payload.sessionExpiryHours = Number(sessionExpiryHours);
        payload.maxLoginAttempts = Number(maxLoginAttempts);
        payload.rateLimitWindowMinutes = Number(rateLimitWindowMinutes);
        payload.maintenanceBannerEnabled = maintenanceBannerEnabled;
        payload.maintenanceBannerText = maintenanceBannerText;
      }
      const res = await apiFetch<SettingsResponse>('/api/v1/admin/settings', {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      setSettings(res.settings);
      notify('System settings updated and audited.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update settings.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Basic System Settings"
        description="Configure V1 operational delivery parameters and security policies. Critical security and platform settings are restricted to Super Admin."
      />

      {error && <ErrorBanner message={error} onRetry={() => void loadSettings()} />}

      {loading ? (
        <div className="py-12 text-sm text-slate-500">Loading system settings...</div>
      ) : (
        <form onSubmit={handleSave} className="space-y-6 max-w-3xl">
          {/* Operational Settings */}
          <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                Delivery & Inventory Defaults
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Preserves standard 6:00 AM–8:00 PM delivery window and 8:30 PM perishable cutoff defaults.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField label="Delivery Window Start (24h)">
                <input
                  type="time"
                  required
                  value={deliveryWindowStart}
                  onChange={(e) => setDeliveryWindowStart(e.target.value)}
                  className={INPUT_CLASS}
                />
              </FormField>
              <FormField label="Delivery Window End (24h)">
                <input
                  type="time"
                  required
                  value={deliveryWindowEnd}
                  onChange={(e) => setDeliveryWindowEnd(e.target.value)}
                  className={INPUT_CLASS}
                />
              </FormField>
              <FormField label="Perishable Order Cutoff (24h)">
                <input
                  type="time"
                  required
                  value={perishableCutoffTime}
                  onChange={(e) => setPerishableCutoffTime(e.target.value)}
                  className={INPUT_CLASS}
                />
              </FormField>
              <FormField label="Default Low-Stock Threshold">
                <input
                  type="number"
                  min="1"
                  max="1000"
                  required
                  value={defaultLowStockThreshold}
                  onChange={(e) => setDefaultLowStockThreshold(e.target.value)}
                  className={INPUT_CLASS}
                />
              </FormField>
            </div>
          </section>

          {/* Critical Security & Platform Settings (Super Admin Only) */}
          <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900">
                  Critical Security & Platform Configuration
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Session expiration, login rate-limiting thresholds, and customer maintenance notice.
                </p>
              </div>
              {!canEditCritical && (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 whitespace-nowrap">
                  <Lock className="w-3.5 h-3.5" />
                  Super Admin Only
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <FormField label="Session Expiry (Hours)">
                <input
                  type="number"
                  min="1"
                  max="168"
                  disabled={!canEditCritical}
                  value={sessionExpiryHours}
                  onChange={(e) => setSessionExpiryHours(e.target.value)}
                  className={INPUT_CLASS}
                />
              </FormField>
              <FormField label="Max Login Attempts">
                <input
                  type="number"
                  min="3"
                  max="20"
                  disabled={!canEditCritical}
                  value={maxLoginAttempts}
                  onChange={(e) => setMaxLoginAttempts(e.target.value)}
                  className={INPUT_CLASS}
                />
              </FormField>
              <FormField label="Rate Limit Window (Min)">
                <input
                  type="number"
                  min="1"
                  max="120"
                  disabled={!canEditCritical}
                  value={rateLimitWindowMinutes}
                  onChange={(e) => setRateLimitWindowMinutes(e.target.value)}
                  className={INPUT_CLASS}
                />
              </FormField>
            </div>

            <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                disabled={!canEditCritical}
                checked={maintenanceBannerEnabled}
                onChange={(e) => setMaintenanceBannerEnabled(e.target.checked)}
                className="rounded border-slate-300"
              />
              Enable Customer App Operational Notice Banner
            </label>

            {maintenanceBannerEnabled && (
              <FormField label="Notice Banner Text">
                <input
                  type="text"
                  disabled={!canEditCritical}
                  value={maintenanceBannerText}
                  onChange={(e) => setMaintenanceBannerText(e.target.value)}
                  placeholder="Scheduled maintenance notice..."
                  className={INPUT_CLASS}
                />
              </FormField>
            )}
          </section>

          <div className="flex items-center justify-between gap-4">
            {settings && (
              <span className="text-xs text-slate-500 font-mono">
                Last updated by {settings.updatedBy} · {formatDateTime(settings.updatedAt)}
              </span>
            )}
            <PrimaryButton type="submit" disabled={saving}>
              {saving ? 'Saving Settings...' : 'Save Settings'}
            </PrimaryButton>
          </div>
        </form>
      )}
    </div>
  );
}
