import { describe, expect, it } from 'vitest';
import {
  detectAndValidateImage,
  extractAssetIdFromUrlOrId,
  isValidUuid,
} from '@/lib/services/image-validation';

// Minimal valid 1x1 PNG
const VALID_PNG_1X1 = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex'
);

// Minimal valid 1x1 GIF89a
const VALID_GIF_1X1 = Buffer.from(
  '47494638396101000100800000000000ffffff21f90401000000002c00000000010001000002024401003b',
  'hex'
);

describe('image-validation', () => {
  it('validates real PNG bytes and extracts exact dimensions', () => {
    const res = detectAndValidateImage(VALID_PNG_1X1, 'image/png');
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.info).toEqual({ mimeType: 'image/png', width: 1, height: 1 });
    }
  });

  it('validates real GIF bytes and extracts exact dimensions', () => {
    const res = detectAndValidateImage(VALID_GIF_1X1, 'image/gif');
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.info).toEqual({ mimeType: 'image/gif', width: 1, height: 1 });
    }
  });

  it('rejects spoofed MIME type when actual bytes differ', () => {
    const res = detectAndValidateImage(VALID_PNG_1X1, 'image/jpeg');
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toMatch(/does not match/i);
    }
  });

  it('rejects empty, non-image, and truncated corrupt buffers', () => {
    expect(detectAndValidateImage(Buffer.alloc(0)).ok).toBe(false);
    expect(detectAndValidateImage(Buffer.from('not an image at all')).ok).toBe(false);
    expect(detectAndValidateImage(VALID_PNG_1X1.subarray(0, 12)).ok).toBe(false);
  });

  it('extracts canonical asset UUIDs from raw IDs and /api/media/{id} URLs', () => {
    const id = '08DD6D72-EE31-46C5-8D60-8CC8AAB26E8E';
    expect(extractAssetIdFromUrlOrId(id)).toBe(id.toLowerCase());
    expect(extractAssetIdFromUrlOrId(`/api/media/${id}`)).toBe(id.toLowerCase());
    expect(extractAssetIdFromUrlOrId(`http://localhost:3000/api/media/${id}`)).toBe(id.toLowerCase());
    expect(extractAssetIdFromUrlOrId(`/api/v1/admin/media/${id}/file`)).toBe(id.toLowerCase());
    expect(extractAssetIdFromUrlOrId('http://localhost:8080/insecure/rs:fit:0:0:0/q:82/abc')).toBeNull();
    expect(extractAssetIdFromUrlOrId('../../etc/passwd')).toBeNull();
  });

  it('validates strict UUID format to block path traversal', () => {
    expect(isValidUuid('08dd6d72-ee31-46c5-8d60-8cc8aab26e8e')).toBe(true);
    expect(isValidUuid('../secrets')).toBe(false);
    expect(isValidUuid('not-a-uuid')).toBe(false);
  });
});
