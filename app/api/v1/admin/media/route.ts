import { NextRequest, NextResponse } from 'next/server';
import { computeChecksum } from '@/lib/auth/crypto';
import { requireAdmin } from '@/lib/auth/session';
import { prisma } from '@/lib/db/prisma';
import { paginateList } from '@/lib/db/store';
import { recordAuditLog } from '@/lib/services/audit';
import type { MediaAssetRecord } from '@/types';

const ALLOWED_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const MAX_FILE_SIZE_BYTES = 3 * 1024 * 1024;

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(req.url);
  const search = (searchParams.get('search') || '').trim().toLowerCase();

  const [assets, blobs] = await Promise.all([
    prisma.fileAsset.findMany({ orderBy: { createdAt: 'desc' } }),
    prisma.adminMediaBlob.findMany(),
  ]);
  const blobMap = new Map(blobs.map((b) => [b.fileAssetId, b]));

  const mapped: MediaAssetRecord[] = assets.map((a) => {
    const blob = blobMap.get(a.id);
    return {
      id: a.id,
      fileName: a.originalFilename,
      mimeType: a.mimeType,
      sizeBytes: a.sizeBytes,
      checksum: blob?.checksum ?? a.storageKey,
      url: blob?.dataUrl ?? '',
      uploadedById: blob?.uploadedById ?? 'system',
      uploadedByName: blob?.uploadedByName ?? 'System',
      createdAt: a.createdAt.toISOString(),
    };
  });

  const filtered = mapped.filter((m) => {
    if (!search) return true;
    return (
      m.fileName.toLowerCase().includes(search) ||
      m.mimeType.toLowerCase().includes(search)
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

    if (!ALLOWED_MIME_TYPES.has(file.type)) {
      return NextResponse.json(
        { error: 'Unsupported file type. Upload PNG, JPEG, WEBP, or GIF images only.' },
        { status: 400 }
      );
    }

    if (file.size <= 0 || file.size > MAX_FILE_SIZE_BYTES) {
      return NextResponse.json(
        { error: 'File size must be between 1 byte and 3 MB.' },
        { status: 400 }
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const checksum = computeChecksum(buffer);
    const existingBlob = await prisma.adminMediaBlob.findUnique({ where: { checksum } });
    if (existingBlob) {
      const existingAsset = await prisma.fileAsset.findUnique({
        where: { id: existingBlob.fileAssetId },
      });
      if (existingAsset) {
        return NextResponse.json({
          asset: {
            id: existingAsset.id,
            fileName: existingAsset.originalFilename,
            mimeType: existingAsset.mimeType,
            sizeBytes: existingAsset.sizeBytes,
            checksum: existingBlob.checksum,
            dataUrl: existingBlob.dataUrl,
            uploadedBy: existingBlob.uploadedByName,
            createdAt: existingAsset.createdAt.toISOString(),
          },
          deduplicated: true,
        });
      }
    }

    const dataUrl = `data:${file.type};base64,${buffer.toString('base64')}`;
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'image';

    const asset = await prisma.$transaction(async (tx) => {
      const fa = await tx.fileAsset.create({
        data: {
          storageKey: `admin/${checksum}/${safeName}`,
          originalFilename: safeName,
          mimeType: file.type,
          sizeBytes: file.size,
          visibility: 'PUBLIC',
        },
      });
      const blob = await tx.adminMediaBlob.create({
        data: {
          fileAssetId: fa.id,
          checksum,
          dataUrl,
          uploadedById: auth.admin.id,
          uploadedByName: auth.admin.name,
        },
      });

      const rec: MediaAssetRecord = {
        id: fa.id,
        fileName: fa.originalFilename,
        mimeType: fa.mimeType,
        sizeBytes: fa.sizeBytes,
        checksum: blob.checksum,
        url: blob.dataUrl,
        uploadedById: blob.uploadedById,
        uploadedByName: blob.uploadedByName,
        createdAt: fa.createdAt.toISOString(),
      };

      await recordAuditLog(
        {
          actorAdminId: auth.admin.id,
          actorName: auth.admin.name,
          actorRole: auth.admin.role,
          action: 'MEDIA_UPLOADED',
          module: 'Media',
          recordId: rec.id,
          updatedValue: { fileName: rec.fileName, mimeType: rec.mimeType, sizeBytes: rec.sizeBytes },
        },
        tx
      );
      return rec;
    });

    return NextResponse.json({ asset, deduplicated: false }, { status: 201 });
  } catch {
    return NextResponse.json({ error: 'Unable to process uploaded image.' }, { status: 500 });
  }
}
