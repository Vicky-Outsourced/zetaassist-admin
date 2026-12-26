import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { paginateList } from '@/lib/db/store';
import { recordAuditLog } from '@/lib/services/audit';
import {
  ALLOWED_IMAGE_MIME_TYPES,
  detectAndValidateImage,
  MAX_UPLOAD_SIZE_BYTES,
} from '@/lib/services/image-validation';
import {
  buildPublicMediaUrl,
  insertMediaAssetBinary,
  listPublicMediaMetadata,
} from '@/lib/services/media-storage';
import type { MediaAssetRecord } from '@/types';

const ALLOWED_FOLDERS = new Set(['products', 'services', 'banners', 'categories', 'offers', 'admin']);

function normalizeFolder(raw: FormDataEntryValue | null): string {
  const value = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return ALLOWED_FOLDERS.has(value) ? value : 'admin';
}

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(req.url);
  const search = (searchParams.get('search') || '').trim().toLowerCase();

  const assets = await listPublicMediaMetadata();

  const mapped: MediaAssetRecord[] = assets.map((a) => ({
    id: a.id,
    fileName: a.originalFilename,
    mimeType: a.mimeType,
    sizeBytes: a.sizeBytes,
    checksum: a.checksumSha256 ?? '',
    width: a.width ?? undefined,
    height: a.height ?? undefined,
    url: buildPublicMediaUrl(a),
    uploadedById: a.createdByAdminId ?? 'system',
    uploadedByName: 'Admin',
    createdAt: a.createdAt.toISOString(),
  }));

  const filtered = mapped.filter((m) => {
    if (!search) return true;
    return (
      m.fileName.toLowerCase().includes(search) ||
      m.mimeType.toLowerCase().includes(search) ||
      m.id.toLowerCase().includes(search)
    );
  });

  return NextResponse.json(
    paginateList(filtered, searchParams.get('page'), searchParams.get('pageSize') || '24')
  );
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  try {
    const formData = await req.formData();
    const file = formData.get('file');
    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'Select an image file to upload.' }, { status: 400 });
    }

    if (file.type && !ALLOWED_IMAGE_MIME_TYPES.has(file.type)) {
      return NextResponse.json(
        { error: 'Unsupported file type. Upload PNG, JPEG, WEBP, or GIF images only.' },
        { status: 400 }
      );
    }

    if (file.size <= 0 || file.size > MAX_UPLOAD_SIZE_BYTES) {
      const maxMb = (MAX_UPLOAD_SIZE_BYTES / (1024 * 1024)).toFixed(1).replace(/\.0$/, '');
      return NextResponse.json(
        { error: `File size must be between 1 byte and ${maxMb} MB.` },
        { status: 400 }
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const validation = detectAndValidateImage(buffer, file.type || undefined);
    if (!validation.ok) {
      return NextResponse.json({ error: validation.error }, { status: 400 });
    }

    const folder = normalizeFolder(formData.get('folder'));
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'image';

    // Always create a new, immutable asset ID so replacing an image or reusing a filename
    // can never collide with or mutate another record's image.
    const stored = await insertMediaAssetBinary({
      buffer,
      originalFilename: safeName,
      mimeType: validation.info.mimeType,
      width: validation.info.width,
      height: validation.info.height,
      visibility: 'PUBLIC',
      createdByAdminId: auth.admin.id,
      folder,
    });

    const asset: MediaAssetRecord = {
      id: stored.id,
      fileName: stored.originalFilename,
      mimeType: stored.mimeType,
      sizeBytes: stored.sizeBytes,
      checksum: stored.checksumSha256 ?? '',
      width: stored.width ?? undefined,
      height: stored.height ?? undefined,
      url: buildPublicMediaUrl(stored),
      uploadedById: auth.admin.id,
      uploadedByName: auth.admin.name,
      createdAt: stored.createdAt.toISOString(),
    };

    await recordAuditLog({
      actorAdminId: auth.admin.id,
      actorName: auth.admin.name,
      actorRole: auth.admin.role,
      action: 'MEDIA_UPLOADED',
      module: 'Media',
      recordId: asset.id,
      updatedValue: {
        fileName: asset.fileName,
        mimeType: asset.mimeType,
        sizeBytes: asset.sizeBytes,
        width: asset.width,
        height: asset.height,
        checksumSha256: asset.checksum,
        storage: 'POSTGRES_BYTEA',
      },
    });

    return NextResponse.json({ asset, assetId: asset.id, deduplicated: false }, { status: 201 });
  } catch (err) {
    console.error('[POST /api/v1/admin/media] Upload failed:', err);
    return NextResponse.json({ error: 'Unable to process uploaded image.' }, { status: 500 });
  }
}
