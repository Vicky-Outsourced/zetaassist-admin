'use client';

import React from 'react';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { formatCurrency } from '@/components/ui/Primitives';
import type { ProductDuplicateMatch, ServiceDuplicateMatch } from '@/types';

export function ProductDuplicateWarningPanel({
  matches,
  checking,
  onSelectExisting,
}: {
  matches: ProductDuplicateMatch[];
  checking?: boolean;
  onSelectExisting?: (match: ProductDuplicateMatch) => void;
}) {
  if (!checking && matches.length === 0) return null;

  return (
    <div className="border border-amber-300 bg-amber-50/70 rounded-md p-3.5 space-y-2.5 text-xs">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold text-amber-950">
              {checking
                ? 'Checking Master Catalogue for similar products...'
                : `${matches.length} similar master product${matches.length === 1 ? '' : 's'} found (Advisory — non-blocking)`}
            </p>
            <p className="text-amber-900 mt-0.5">
              Review matching and differing brand, variant, pack size, unit, or MRP details before creating a duplicate entry. You may still save if this is a distinct SKU.
            </p>
          </div>
        </div>
      </div>

      {matches.length > 0 && (
        <div className="space-y-2 max-h-48 overflow-y-auto">
          {matches.map((m) => (
            <div
              key={m.productId}
              className="bg-white border border-amber-200 rounded p-2.5 space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="font-semibold text-slate-900">
                  {m.name}
                  {m.brand ? ` · ${m.brand}` : ''}
                  {m.variant ? ` · ${m.variant}` : ''}
                </div>
                <div className="flex items-center gap-2 font-mono text-[11px] text-slate-600">
                  <span>{m.categoryName}</span>
                  <span>·</span>
                  <span>{m.packSize || m.unitLabel}</span>
                  <span>·</span>
                  <span>
                    {m.mrpApplicable && m.mrpValue !== null
                      ? `MRP ${formatCurrency(m.mrpValue)}`
                      : `Base ${formatCurrency(m.price)}`}
                  </span>
                  {onSelectExisting && (
                    <button
                      type="button"
                      onClick={() => onSelectExisting(m)}
                      className="text-[#1D4ED8] font-sans font-semibold hover:underline ml-1"
                    >
                      Use Existing
                    </button>
                  )}
                </div>
              </div>

              {m.matchingAttributes.length > 0 && (
                <p className="text-[11px] text-slate-600">
                  <span className="font-semibold text-slate-700">Matching:</span>{' '}
                  {m.matchingAttributes.join(' · ')}
                </p>
              )}
              {m.differingAttributes.length > 0 ? (
                <p className="text-[11px] text-amber-900">
                  <span className="font-semibold">Differing attributes:</span>{' '}
                  {m.differingAttributes.join(' · ')}
                </p>
              ) : (
                <p className="text-[11px] text-red-700 flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3" />
                  All checked attributes appear identical.
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function ServiceDuplicateWarningPanel({
  matches,
  checking,
  onSelectExisting,
}: {
  matches: ServiceDuplicateMatch[];
  checking?: boolean;
  onSelectExisting?: (match: ServiceDuplicateMatch) => void;
}) {
  if (!checking && matches.length === 0) return null;

  return (
    <div className="border border-amber-300 bg-amber-50/70 rounded-md p-3.5 space-y-2.5 text-xs">
      <div className="flex items-start gap-2">
        <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
        <div>
          <p className="font-semibold text-amber-950">
            {checking
              ? 'Checking Master Services for similar scope definitions...'
              : `${matches.length} similar master service${matches.length === 1 ? '' : 's'} found (Advisory — non-blocking)`}
          </p>
          <p className="text-amber-900 mt-0.5">
            Compare service scope, inclusions, exclusions, duration, and conditions before proceeding. Saving remains enabled if your service definition differs intentionally.
          </p>
        </div>
      </div>

      {matches.length > 0 && (
        <div className="space-y-2 max-h-52 overflow-y-auto">
          {matches.map((m) => (
            <div
              key={m.serviceId}
              className="bg-white border border-amber-200 rounded p-2.5 space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="font-semibold text-slate-900">
                  {m.name}{' '}
                  <span className="font-mono text-[11px] font-medium text-amber-800">
                    ({m.similarityLevel} similarity)
                  </span>
                </div>
                <div className="flex items-center gap-2 font-mono text-[11px] text-slate-600">
                  <span>{m.categoryName}</span>
                  <span>·</span>
                  <span>{m.durationMinutes} min</span>
                  <span>·</span>
                  <span>{formatCurrency(m.price)}</span>
                  {onSelectExisting && (
                    <button
                      type="button"
                      onClick={() => onSelectExisting(m)}
                      className="text-[#1D4ED8] font-sans font-semibold hover:underline ml-1"
                    >
                      Use Existing
                    </button>
                  )}
                </div>
              </div>

              {m.scope && (
                <p className="text-[11px] text-slate-600 truncate">
                  <span className="font-semibold text-slate-700">Scope:</span> {m.scope}
                </p>
              )}

              {m.matchingDimensions.length > 0 && (
                <p className="text-[11px] text-slate-600">
                  <span className="font-semibold text-slate-700">Matching dimensions:</span>{' '}
                  {m.matchingDimensions.join(' · ')}
                </p>
              )}

              {m.differingDimensions.length > 0 ? (
                <p className="text-[11px] text-amber-900">
                  <span className="font-semibold">Differing dimensions:</span>{' '}
                  {m.differingDimensions.join(' · ')}
                </p>
              ) : (
                <p className="text-[11px] text-red-700">
                  Scope, duration, and inclusions appear virtually identical.
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
