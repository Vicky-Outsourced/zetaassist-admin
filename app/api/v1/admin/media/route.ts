import { NextRequest, NextResponse } from 'next/server';
import { computeChecksum } from '@/lib/auth/crypto';
import { requireAdmin } from '@/lib/auth/session';
import { generateId, getStore, paginateList, persistStore } from '@/lib/db/store';
import { recordAuditLog } from '@/lib/services/audit';

const ALLOWED_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);

const MAX_FILE_SIZE_BYTES = 3 * 1024 * 1024; // 3 MB

export async function GET(req: NextRequest) {
  const auth = await requireAdmin(req);
  if (!auth.ok) return auth.response;

  const db = getStore();
  const { searchParams } = new URL(req.url);
  const search = (searchParams.get('search') || '').trim().toLowerCase();

  const filtered = db.mediaAssets.filter((m) => {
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
    const db = getStore();

    // PRD 23.3: Avoid duplicate uploads when an existing asset can be reused
    const existing = db.mediaAssets.find((m) => m.checksum === checksum);
    if (existing) {
      return NextResponse.json({
        asset: existing,
        reused: true,
        message: 'Matching media asset already exists and has been reused.',
      });
    }

    const safeFileName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120);
    const dataUrl = `data:${file.type};base64,${buffer.toString('base64')}`;

    const created = {
      id: generateId('med'),
      fileName: safeFileName,
      mimeType: file.type,
      sizeBytes: file.size,
      url: dataUrl,
      checksum,
      uploadedById: auth.admin.id,
      uploadedByName: auth.admin.name,
      createdAt: new Date().toISOString(),
    };

    db.mediaAssets.unshift(created);
    await persistStore();

    await recordAuditLog({
      actorAdminId: auth.admin.id,
      actorName: auth.admin.name,
      actorRole: auth.admin.role,
      action: 'MEDIA_UPLOADED',
      module: 'Media',
      recordId: created.id,
      updatedValue: { fileName: created.fileName, mimeType: created.mimeType, sizeBytes: created.sizeBytes },
    });

    return NextResponse.json({ asset: created, reused: false }, { status: 201 });
  } catch {
    return NextResponse.json({ error: 'Failed to process uploaded image.' }, { status: 400 });
  }
}
