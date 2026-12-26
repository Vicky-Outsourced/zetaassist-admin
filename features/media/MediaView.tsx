'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Upload } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { useToast } from '@/components/ui/ToastProvider';
import {
  EmptyState,
  ErrorBanner,
  formatDateTime,
  PageHeader,
  Pagination,
  SearchInput,
} from '@/components/ui/Primitives';
import type { MediaAssetRecord, PaginatedResponse } from '@/types';

export function MediaView() {
  const { notify } = useToast();
  const [data, setData] = useState<PaginatedResponse<MediaAssetRecord> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [uploading, setUploading] = useState(false);

  const loadMedia = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({
        page: String(page),
        pageSize: '24',
        search,
      });
      const res = await apiFetch<PaginatedResponse<MediaAssetRecord>>(
        `/api/v1/admin/media?${qs.toString()}`
      );
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load media library.');
    } finally {
      setLoading(false);
    }
  }, [page, search]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadMedia();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadMedia]);

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await apiFetch<{ asset: MediaAssetRecord; reused?: boolean; message?: string }>(
        '/api/v1/admin/media',
        {
          method: 'POST',
          body: formData,
        }
      );
      notify(
        res.reused
          ? 'Duplicate file detected — existing media asset reused.'
          : `Uploaded ${res.asset.fileName}.`,
        res.reused ? 'info' : 'success'
      );
      await loadMedia();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Upload failed.', 'error');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Media Management"
        description="Upload and reuse validated image assets (PNG, JPEG, WEBP, GIF up to 3 MB) stored directly in PostgreSQL across products, services, categories, banners, and offers."
        actions={
          <label className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#1D4ED8] hover:bg-blue-800 rounded-md cursor-pointer transition-colors whitespace-nowrap">
            <Upload className="w-4 h-4" />
            {uploading ? 'Uploading...' : 'Upload Image'}
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              onChange={handleUpload}
              disabled={uploading}
              className="hidden"
            />
          </label>
        }
      />

      <div className="flex items-center gap-3">
        <SearchInput
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          placeholder="Search asset file name or MIME type"
        />
      </div>

      {error && <ErrorBanner message={error} onRetry={() => void loadMedia()} />}

      {loading && !data ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-44 bg-slate-200 animate-pulse rounded-lg" />
          ))}
        </div>
      ) : data && data.items.length === 0 ? (
        <EmptyState
          title="No media assets found"
          description="Upload an image to make it reusable across catalogues and promotional banners."
        />
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {(data?.items || []).map((asset) => (
              <div
                key={asset.id}
                className="bg-white border border-slate-200 rounded-lg overflow-hidden flex flex-col"
              >
                <div className="aspect-[16/10] bg-slate-100 border-b border-slate-100 overflow-hidden">
                  <img
                    src={asset.url}
                    alt={asset.fileName}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="p-3.5 space-y-1 flex-1 flex flex-col justify-between">
                  <div>
                    <div className="text-xs font-semibold text-slate-900 truncate" title={asset.fileName}>
                      {asset.fileName}
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                      {asset.mimeType} · {(asset.sizeBytes / 1024).toFixed(1)} KB
                      {asset.width && asset.height ? ` · ${asset.width}×${asset.height}` : ''}
                    </div>
                  </div>
                  <div className="pt-2 text-[11px] text-slate-400 font-mono">
                    {asset.uploadedByName} · {formatDateTime(asset.createdAt)}
                  </div>
                </div>
              </div>
            ))}
          </div>
          {data && (
            <Pagination
              page={data.page}
              totalPages={data.totalPages}
              total={data.total}
              pageSize={data.pageSize}
              onPageChange={setPage}
            />
          )}
        </>
      )}
    </div>
  );
}
