'use client';

import React, { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, ImageIcon, Plus, Star, Trash2, Upload } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { ErrorBanner, FormField, Modal, SecondaryButton } from '@/components/ui/Primitives';
import type { MediaAssetRecord, PaginatedResponse } from '@/types';

export function MultiImagePickerField({
  value,
  onChange,
  label = 'Catalog Images',
  hint = 'First image serves as the primary display thumbnail. Reorder or upload additional assets.',
  folder = 'admin',
}: {
  value: string[];
  onChange: (urls: string[]) => void;
  label?: string;
  hint?: string;
  folder?: 'products' | 'services' | 'banners' | 'categories' | 'offers' | 'admin';
}) {
  const [open, setOpen] = useState(false);
  const [assets, setAssets] = useState<MediaAssetRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');

  const loadAssets = async () => {
    setLoading(true);
    setError('');
    try {
      const data = await apiFetch<PaginatedResponse<MediaAssetRecord>>(
        '/api/v1/admin/media?pageSize=50'
      );
      setAssets(data.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load media library');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      void loadAssets();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [open]);

  const addUrl = (url: string) => {
    const clean = url.trim();
    if (!clean) return;
    if (value.includes(clean)) return;
    onChange([...value, clean]);
  };

  const removeAt = (index: number) => {
    onChange(value.filter((_, idx) => idx !== index));
  };

  const moveItem = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= value.length) return;
    const copy = [...value];
    const [moved] = copy.splice(index, 1);
    copy.splice(target, 0, moved);
    onChange(copy);
  };

  const makePrimary = (index: number) => {
    if (index === 0 || index < 0 || index >= value.length) return;
    const copy = [...value];
    const [chosen] = copy.splice(index, 1);
    copy.unshift(chosen);
    onChange(copy);
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setError('');
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('folder', folder);
      const res = await apiFetch<{ asset: MediaAssetRecord }>('/api/v1/admin/media', {
        method: 'POST',
        body: formData,
      });
      addUrl(res.asset.url);
      await loadAssets();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  return (
    <FormField label={label} hint={hint}>
      <div className="space-y-3">
        {value.length > 0 ? (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {value.map((url, idx) => (
              <div
                key={url}
                className={`border rounded-md overflow-hidden bg-white ${
                  idx === 0 ? 'border-[#1D4ED8] ring-1 ring-[#1D4ED8]' : 'border-slate-200'
                }`}
              >
                <div className="aspect-[16/10] bg-slate-100 relative overflow-hidden">
                  <img
                    src={url}
                    alt={`Asset ${idx + 1}`}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                  {idx === 0 && (
                    <span className="absolute top-1 left-1 bg-[#1D4ED8] text-white text-[10px] font-semibold px-1.5 py-0.5 rounded">
                      Primary
                    </span>
                  )}
                </div>
                <div className="px-2 py-1.5 flex items-center justify-between gap-1 bg-slate-50 border-t border-slate-200">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => moveItem(idx, -1)}
                      disabled={idx === 0}
                      title="Move earlier"
                      className="p-1 text-slate-600 hover:text-slate-900 disabled:opacity-30"
                      aria-label="Move image left"
                    >
                      <ArrowLeft className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => moveItem(idx, 1)}
                      disabled={idx === value.length - 1}
                      title="Move later"
                      className="p-1 text-slate-600 hover:text-slate-900 disabled:opacity-30"
                      aria-label="Move image right"
                    >
                      <ArrowRight className="w-3 h-3" />
                    </button>
                    {idx > 0 && (
                      <button
                        type="button"
                        onClick={() => makePrimary(idx)}
                        title="Set as primary image"
                        className="p-1 text-slate-600 hover:text-[#1D4ED8]"
                        aria-label="Set as primary image"
                      >
                        <Star className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => removeAt(idx)}
                    title="Remove image"
                    className="p-1 text-slate-500 hover:text-red-700"
                    aria-label="Remove image"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="flex items-center gap-3 p-3 border border-dashed border-slate-300 rounded-md bg-slate-50/70 text-xs text-slate-500">
            <ImageIcon className="w-4 h-4 text-slate-400 shrink-0" />
            <span>No images added yet. Add one or more assets from the Media Library.</span>
          </div>
        )}

        <div className="flex items-center gap-2">
          <SecondaryButton onClick={() => setOpen(true)}>
            <Plus className="w-3.5 h-3.5" />
            Add / Manage Images ({value.length})
          </SecondaryButton>
          {value.length > 0 && (
            <button
              type="button"
              onClick={() => onChange([])}
              className="text-xs text-slate-500 hover:text-red-700 underline"
            >
              Clear All
            </button>
          )}
        </div>
      </div>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Media Library · Multi-Image Selector"
        description="Click assets to add them in order or upload a new PNG, JPEG, WEBP, or GIF (max 3 MB)."
        maxWidth="max-w-2xl"
      >
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <label className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium text-white bg-[#1D4ED8] hover:bg-blue-800 rounded-md cursor-pointer transition-colors">
              <Upload className="w-4 h-4" />
              {uploading ? 'Uploading...' : 'Upload New Image'}
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                onChange={handleUpload}
                disabled={uploading}
                className="hidden"
              />
            </label>
            <span className="text-xs text-slate-500 font-mono">
              {value.length} image{value.length === 1 ? '' : 's'} attached
            </span>
          </div>
          {error && <ErrorBanner message={error} />}
          {loading ? (
            <div className="py-10 text-center text-sm text-slate-500">Loading media assets...</div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 max-h-[52vh] overflow-y-auto pr-1">
              {assets.map((asset) => {
                const selectedIdx = value.indexOf(asset.url);
                const selected = selectedIdx >= 0;
                return (
                  <button
                    key={asset.id}
                    type="button"
                    onClick={() => {
                      if (selected) {
                        removeAt(selectedIdx);
                      } else {
                        addUrl(asset.url);
                      }
                    }}
                    className={`text-left border rounded-md overflow-hidden hover:border-[#1D4ED8] transition-colors ${
                      selected ? 'border-[#1D4ED8] ring-1 ring-[#1D4ED8]' : 'border-slate-200'
                    }`}
                  >
                    <div className="aspect-[16/10] bg-slate-100 overflow-hidden relative">
                      <img
                        src={asset.url}
                        alt={asset.fileName}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                      {selected && (
                        <span className="absolute top-1.5 right-1.5 bg-[#1D4ED8] text-white text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded">
                          #{selectedIdx + 1}
                        </span>
                      )}
                    </div>
                    <div className="p-2">
                      <p className="text-xs font-medium text-slate-800 truncate">{asset.fileName}</p>
                      <p className="text-[11px] font-mono text-slate-500">
                        {(asset.sizeBytes / 1024).toFixed(1)} KB
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
          <div className="flex justify-end pt-2 border-t border-slate-200">
            <SecondaryButton onClick={() => setOpen(false)}>Done</SecondaryButton>
          </div>
        </div>
      </Modal>
    </FormField>
  );
}
