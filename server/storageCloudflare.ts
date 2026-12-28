import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl as s3GetSignedUrl } from "@aws-sdk/s3-request-presigner";

/**
 * Cloudflare R2 document storage — drop-in replacement for the Forge/S3 proxy.
 *
 * R2 exposes an S3-compatible API, so the existing @aws-sdk client works
 * unchanged: storagePut uploads directly with the SDK (no presign round-trip
 * needed server-side), and storageGetSignedUrl issues time-limited presigned
 * GET URLs that redirect consumers already handle (307 pattern preserved).
 *
 * Credentials come from an R2 API token (Account > R2 > Manage API tokens):
 *   R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET
 */

let _client: S3Client | null = null;

function client(): S3Client {
  if (_client) return _client;
  const accountId = process.env.R2_ACCOUNT_ID;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  const bucket = process.env.R2_BUCKET;
  if (!accountId || !accessKeyId || !secretAccessKey || !bucket) {
    throw new Error("R2 storage is not configured: set R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET");
  }
  _client = new S3Client({
    region: "auto",
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId, secretAccessKey },
  });
  return _client;
}

export function r2Configured(): boolean {
  return Boolean(process.env.R2_ACCOUNT_ID && process.env.R2_ACCESS_KEY_ID && process.env.R2_SECRET_ACCESS_KEY && process.env.R2_BUCKET);
}

function normalizeKey(relKey: string): string {
  return relKey.replace(/^\/+/, "");
}

function appendHashSuffix(relKey: string): string {
  const hash = crypto.randomUUID().replace(/-/g, "").slice(0, 8);
  const lastDot = relKey.lastIndexOf(".");
  if (lastDot === -1) return `${relKey}_${hash}`;
  return `${relKey.slice(0, lastDot)}_${hash}${relKey.slice(lastDot)}`;
}

export async function storagePut(
  relKey: string,
  data: Buffer | Uint8Array | string,
  contentType = "application/octet-stream",
): Promise<{ key: string; url: string }> {
  const key = appendHashSuffix(normalizeKey(relKey));
  await client().send(new PutObjectCommand({ Bucket: process.env.R2_BUCKET, Key: key, Body: data, ContentType: contentType }));
  return { key, url: `/api/documents/by-key/${encodeURIComponent(key)}` };
}

export async function storageGetSignedUrl(relKey: string): Promise<string> {
  const key = normalizeKey(relKey);
  return s3GetSignedUrl(client(), new GetObjectCommand({ Bucket: process.env.R2_BUCKET!, Key: key }), { expiresIn: 900 });
}

/**
 * Direct server-side byte read for the upload-complete reassembly path.
 * Signed URLs work for browser redirects, but the DB fallback resolves to a
 * relative /api/documents/by-key route that server-side fetch cannot parse —
 * reading bytes here keeps completion independent of HTTP and URL shape.
 */
export async function storageGetBytes(relKey: string): Promise<Buffer> {
  const key = normalizeKey(relKey);
  const result = await client().send(new GetObjectCommand({ Bucket: process.env.R2_BUCKET, Key: key }));
  const bytes = await result.Body?.transformToByteArray();
  if (!bytes) throw new Error("Storage object was not found");
  return Buffer.from(bytes);
}

export async function storageGet(relKey: string): Promise<{ key: string; url: string }> {
  return { key: normalizeKey(relKey), url: await storageGetSignedUrl(relKey) };
}

/**
 * ASK-resume-remove (D-1263): delete one stored object. A missing object is already gone, so a
 * 404/NotFound answer counts as success; any other failure is thrown for the caller to log.
 */
export async function storageDelete(relKey: string): Promise<void> {
  const key = normalizeKey(relKey);
  try {
    await client().send(new DeleteObjectCommand({ Bucket: process.env.R2_BUCKET, Key: key }));
  } catch (error) {
    if (isMissingObject(error)) return;
    throw error;
  }
}

function isMissingObject(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const named = error as { name?: unknown; $metadata?: { httpStatusCode?: unknown } };
  if (named.name === "NotFound" || named.name === "NoSuchKey") return true;
  return Number(named.$metadata?.httpStatusCode) === 404;
}
