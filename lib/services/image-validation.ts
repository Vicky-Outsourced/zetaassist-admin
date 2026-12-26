export interface ValidatedImageInfo {
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';
  width: number;
  height: number;
}

export const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);

export const MAX_IMAGE_DIMENSION = 8192;
export const MAX_UPLOAD_SIZE_BYTES = Number(process.env.MEDIA_MAX_UPLOAD_BYTES) || 3 * 1024 * 1024;

function parsePngDimensions(buf: Buffer): { width: number; height: number } | null {
  // PNG signature (8 bytes) + length (4 bytes) + "IHDR" (4 bytes) + width (4 bytes) + height (4 bytes)
  if (buf.length < 24) return null;
  if (buf.toString('ascii', 12, 16) !== 'IHDR') return null;
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (width <= 0 || height <= 0) return null;
  return { width, height };
}

function parseGifDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 10) return null;
  const header = buf.toString('ascii', 0, 6);
  if (header !== 'GIF87a' && header !== 'GIF89a') return null;
  const width = buf.readUInt16LE(6);
  const height = buf.readUInt16LE(8);
  if (width <= 0 || height <= 0) return null;
  return { width, height };
}

function parseJpegDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 3 < buf.length) {
    if (buf[offset] !== 0xff) return null;
    while (offset < buf.length && buf[offset] === 0xff) offset += 1;
    if (offset >= buf.length) return null;
    const marker = buf[offset];
    offset += 1;

    // Standalone markers without length
    if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      continue;
    }

    if (offset + 2 > buf.length) return null;
    const segmentLength = buf.readUInt16BE(offset);
    if (segmentLength < 2 || offset + segmentLength > buf.length) return null;

    // SOF0..SOF3, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15
    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);
    if (isSof) {
      if (segmentLength < 7 || offset + 7 > buf.length) return null;
      const height = buf.readUInt16BE(offset + 3);
      const width = buf.readUInt16BE(offset + 5);
      if (width <= 0 || height <= 0) return null;
      return { width, height };
    }

    offset += segmentLength;
  }
  return null;
}

function parseWebpDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 16) return null;
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') {
    return null;
  }
  const chunkType = buf.toString('ascii', 12, 16);
  if (chunkType === 'VP8X') {
    if (buf.length < 30) return null;
    const width = 1 + buf.readUIntLE(24, 3);
    const height = 1 + buf.readUIntLE(27, 3);
    return width > 0 && height > 0 ? { width, height } : null;
  }
  if (chunkType === 'VP8L') {
    if (buf.length < 25 || buf[20] !== 0x2f) return null;
    const b0 = buf[21];
    const b1 = buf[22];
    const b2 = buf[23];
    const b3 = buf[24];
    const width = 1 + (((b1 & 0x3f) << 8) | b0);
    const height = 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6));
    return width > 0 && height > 0 ? { width, height } : null;
  }
  if (chunkType === 'VP8 ') {
    if (buf.length < 30) return null;
    if (buf[23] !== 0x9d || buf[24] !== 0x01 || buf[25] !== 0x2a) return null;
    const width = buf.readUInt16LE(26) & 0x3fff;
    const height = buf.readUInt16LE(28) & 0x3fff;
    return width > 0 && height > 0 ? { width, height } : null;
  }
  return null;
}

export function detectAndValidateImage(
  buffer: Buffer,
  declaredMimeType?: string
): { ok: true; info: ValidatedImageInfo } | { ok: false; error: string } {
  if (!buffer || buffer.length === 0) {
    return { ok: false, error: 'Image file is empty.' };
  }

  let detectedMime: ValidatedImageInfo['mimeType'] | null = null;
  let dims: { width: number; height: number } | null = null;

  // PNG magic bytes: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    detectedMime = 'image/png';
    dims = parsePngDimensions(buffer);
  } else if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    detectedMime = 'image/jpeg';
    dims = parseJpegDimensions(buffer);
  } else if (
    buffer.length >= 12 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    detectedMime = 'image/webp';
    dims = parseWebpDimensions(buffer);
  } else if (
    buffer.length >= 6 &&
    (buffer.toString('ascii', 0, 6) === 'GIF87a' || buffer.toString('ascii', 0, 6) === 'GIF89a')
  ) {
    detectedMime = 'image/gif';
    dims = parseGifDimensions(buffer);
  }

  if (!detectedMime) {
    return {
      ok: false,
      error: 'Unsupported or corrupted image content. Upload a valid PNG, JPEG, WEBP, or GIF image.',
    };
  }

  if (declaredMimeType && ALLOWED_IMAGE_MIME_TYPES.has(declaredMimeType) && declaredMimeType !== detectedMime) {
    return {
      ok: false,
      error: `Image content type (${detectedMime}) does not match declared MIME type (${declaredMimeType}).`,
    };
  }

  if (!dims) {
    return {
      ok: false,
      error: 'Unable to decode image dimensions. The file appears malformed or truncated.',
    };
  }

  if (dims.width > MAX_IMAGE_DIMENSION || dims.height > MAX_IMAGE_DIMENSION) {
    return {
      ok: false,
      error: `Image dimensions (${dims.width}x${dims.height}) exceed the maximum allowed size (${MAX_IMAGE_DIMENSION}x${MAX_IMAGE_DIMENSION}).`,
    };
  }

  return {
    ok: true,
    info: {
      mimeType: detectedMime,
      width: dims.width,
      height: dims.height,
    },
  };
}

export function isValidUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

/**
 * Extracts a canonical asset UUID from either a raw UUID or a `/api/media/<uuid>` URL.
 * Rejects arbitrary/imgproxy URLs unless the caller explicitly resolves them via migration.
 */
export function extractAssetIdFromUrlOrId(value: string | null | undefined): string | null {
  if (!value || typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (isValidUuid(trimmed)) return trimmed.toLowerCase();

  const match = trimmed.match(/\/api\/media\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:[/?#]|$)/i);
  if (match && match[1]) return match[1].toLowerCase();

  const legacyAdminMatch = trimmed.match(/\/api\/v1\/admin\/media\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/file(?:[/?#]|$)/i);
  if (legacyAdminMatch && legacyAdminMatch[1]) return legacyAdminMatch[1].toLowerCase();

  return null;
}
