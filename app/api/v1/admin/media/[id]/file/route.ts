import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/session';
import { isValidUuid } from '@/lib/services/image-validation';
import { computeMediaSha256, getMediaAssetBinary } from '@/lib/services/media-storage';

/**
 * Legacy compatibility endpoint — delegates directly to PostgreSQL BYTEA storage.
 * Canonical public endpoint is `GET /api/media/{assetId}`.
 */
export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  if (!isValidUuid(id)) {
    return NextResponse.json({ error: 'Invalid media asset identifier.' }, { status: 400 });
  }

  try {
    const asset = await getMediaAssetBinary(id);
    if (!asset) {
      return NextResponse.json({ error: 'Media asset not found.' }, { status: 404 });
    }

    if (asset.visibility !== 'PUBLIC') {
      const auth = await requireAdmin(req);
      if (!auth.ok) return auth.response;
    }

    const etag = `"${asset.checksumSha256 || computeMediaSha256(asset.data)}"`;
    const ifNoneMatch = req.headers.get('if-none-match');
    if (ifNoneMatch && ifNoneMatch === etag) {
      return new NextResponse(null, {
        status: 304,
        headers: {
          ETag: etag,
          'Cache-Control':
            asset.visibility === 'PUBLIC'
              ? 'public, max-age=31536000, immutable'
              : 'private, no-store',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }

    return new NextResponse(new Uint8Array(asset.data), {
      status: 200,
      headers: {
        'Content-Type': asset.mimeType || 'application/octet-stream',
        'Content-Length': String(asset.data.length),
        ETag: etag,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control':
          asset.visibility === 'PUBLIC'
            ? 'public, max-age=31536000, immutable'
            : 'private, no-store',
      },
    });
  } catch {
    return NextResponse.json({ error: 'Unable to read media asset.' }, { status: 500 });
  }
}
