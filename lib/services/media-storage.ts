import crypto from 'node:crypto';
import { getPgPool } from '@/lib/db/pg-pool';
import { extractAssetIdFromUrlOrId, isValidUuid } from '@/lib/services/image-validation';

export interface MediaAssetMetadataRow {
  id: string;
  storageKey: string;
  originalFilename: string;
  mimeType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  checksumSha256: string | null;
  createdByAdminId: string | null;
  visibility: 'PUBLIC' | 'PRIVATE';
  hasBinary: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface MediaAssetBinaryRow {
  id: string;
  originalFilename: string;
  mimeType: string;
  sizeBytes: number;
  checksumSha256: string | null;
  visibility: 'PUBLIC' | 'PRIVATE';
  data: Buffer;
}

/**
 * Builds the canonical, immutable database-backed image delivery URL for a FileAsset.
 * Zero dependency on imgproxy or local filesystem paths.
 */
export function buildPublicMediaUrl(asset: { id: string }): string {
  return `/api/media/${encodeURIComponent(asset.id)}`;
}

/**
 * Resolves a raw asset UUID or `/api/media/<uuid>` URL to a canonical lowercase UUID.
 */
export function resolveAssetId(input: string | null | undefined): string | null {
  return extractAssetIdFromUrlOrId(input);
}

/**
 * Computes the SHA-256 hex digest of binary image bytes.
 */
export function computeMediaSha256(buffer: Buffer): string {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

/**
 * Inserts a validated image binary directly into PostgreSQL `file_assets.data` (BYTEA)
 * using a parameterized query. Each upload receives a fresh, immutable UUID.
 */
export async function insertMediaAssetBinary(params: {
  id?: string;
  buffer: Buffer;
  originalFilename: string;
  mimeType: string;
  width: number;
  height: number;
  visibility?: 'PUBLIC' | 'PRIVATE';
  createdByAdminId?: string | null;
  folder?: string;
}): Promise<MediaAssetMetadataRow> {
  const id = params.id && isValidUuid(params.id) ? params.id : crypto.randomUUID();
  const checksum = computeMediaSha256(params.buffer);
  const visibility = params.visibility ?? 'PUBLIC';
  const folder = (params.folder || 'admin').replace(/[^a-z0-9_-]/gi, '').toLowerCase() || 'admin';
  const safeName =
    params.originalFilename.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'image';
  // Unique storage_key preserves uniqueness constraint even for duplicate filenames or duplicate content.
  const storageKey = `db/${folder}/${id}/${safeName}`;

  const pool = getPgPool();
  const result = await pool.query(
    `
    INSERT INTO file_assets (
      id,
      storage_key,
      original_filename,
      mime_type,
      size_bytes,
      width,
      height,
      visibility,
      data,
      checksum_sha256,
      created_by_admin_id,
      migration_status,
      migration_note,
      created_at,
      updated_at
    ) VALUES (
      $1::uuid, $2, $3, $4, $5, $6, $7, $8::"FileVisibility", $9, $10, $11, 'NATIVE_UPLOAD', NULL, NOW(), NOW()
    )
    RETURNING
      id,
      storage_key,
      original_filename,
      mime_type,
      size_bytes,
      width,
      height,
      checksum_sha256,
      created_by_admin_id,
      visibility,
      (data IS NOT NULL) AS has_binary,
      created_at,
      updated_at
    `,
    [
      id,
      storageKey,
      safeName,
      params.mimeType,
      params.buffer.length,
      params.width,
      params.height,
      visibility,
      params.buffer,
      checksum,
      params.createdByAdminId ?? null,
    ]
  );

  const row = result.rows[0];
  return {
    id: row.id,
    storageKey: row.storage_key,
    originalFilename: row.original_filename,
    mimeType: row.mime_type,
    sizeBytes: Number(row.size_bytes),
    width: row.width !== null ? Number(row.width) : null,
    height: row.height !== null ? Number(row.height) : null,
    checksumSha256: row.checksum_sha256 ?? null,
    createdByAdminId: row.created_by_admin_id ?? null,
    visibility: row.visibility,
    hasBinary: Boolean(row.has_binary),
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
  };
}

/**
 * Retrieves ONLY the exact requested asset's binary data from PostgreSQL `file_assets`.
 * Never holds a transaction open and never loads unrelated binaries.
 */
export async function getMediaAssetBinary(assetId: string): Promise<MediaAssetBinaryRow | null> {
  if (!isValidUuid(assetId)) return null;

  const pool = getPgPool();
  const result = await pool.query(
    `
    SELECT
      id,
      original_filename,
      mime_type,
      size_bytes,
      checksum_sha256,
      visibility,
      data
    FROM file_assets
    WHERE id = $1::uuid
    LIMIT 1
    `,
    [assetId]
  );

  if (result.rows.length === 0) return null;
  const row = result.rows[0];
  if (!row.data || !Buffer.isBuffer(row.data) || row.data.length === 0) {
    return null;
  }

  return {
    id: row.id,
    originalFilename: row.original_filename,
    mimeType: row.mime_type,
    sizeBytes: row.data.length,
    checksumSha256: row.checksum_sha256 ?? null,
    visibility: row.visibility,
    data: row.data,
  };
}

/**
 * Lists public media metadata WITHOUT selecting the BYTEA `data` column.
 */
export async function listPublicMediaMetadata(): Promise<MediaAssetMetadataRow[]> {
  const pool = getPgPool();
  const result = await pool.query(
    `
    SELECT
      id,
      storage_key,
      original_filename,
      mime_type,
      size_bytes,
      width,
      height,
      checksum_sha256,
      created_by_admin_id,
      visibility,
      (data IS NOT NULL) AS has_binary,
      created_at,
      updated_at
    FROM file_assets
    WHERE visibility = 'PUBLIC'
      AND data IS NOT NULL
    ORDER BY created_at DESC
    `
  );

  return result.rows.map((row) => ({
    id: row.id,
    storageKey: row.storage_key,
    originalFilename: row.original_filename,
    mimeType: row.mime_type,
    sizeBytes: Number(row.size_bytes),
    width: row.width !== null ? Number(row.width) : null,
    height: row.height !== null ? Number(row.height) : null,
    checksumSha256: row.checksum_sha256 ?? null,
    createdByAdminId: row.created_by_admin_id ?? null,
    visibility: row.visibility,
    hasBinary: Boolean(row.has_binary),
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
  }));
}

/**
 * Verifies that the given IDs exist as PUBLIC FileAsset records (without selecting BYTEA).
 */
export async function findExistingPublicAssetIds(ids: string[]): Promise<Set<string>> {
  const cleanIds = Array.from(new Set(ids.filter((id) => isValidUuid(id))));
  if (cleanIds.length === 0) return new Set();

  const pool = getPgPool();
  const result = await pool.query(
    `SELECT id FROM file_assets WHERE id = ANY($1::uuid[]) AND visibility = 'PUBLIC'`,
    [cleanIds]
  );
  return new Set(result.rows.map((r) => String(r.id).toLowerCase()));
}
