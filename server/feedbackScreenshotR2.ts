// FEEDBACK-api (§7.1): private R2 multipart provider protocol for feedback screenshots only.
// One final part per validated image; the provider upload ID is the only write identity.
import {
  AbortMultipartUploadCommand, CompleteMultipartUploadCommand, CreateMultipartUploadCommand,
  DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, ListObjectsV2Command, ListPartsCommand,
  PutObjectCommand, S3Client, UploadPartCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

export type FeedbackR2Config = { readonly accountId: string; readonly accessKeyId: string; readonly secretAccessKey: string; readonly bucket: string; readonly client?: S3Client };

/** Provider refusal: the multipart upload ID no longer exists (terminal, not retried). */
export class FeedbackNoSuchUploadError extends Error {
  constructor() { super("no_such_upload"); this.name = "FeedbackNoSuchUploadError"; }
}
/** The provider answered, but the outcome is unknown or retryable. Recovery stays open. */
export class FeedbackProviderUncertainError extends Error {
  constructor(message = "provider_uncertain") { super(message); this.name = "FeedbackProviderUncertainError"; }
}

export interface FeedbackMultipartProvider {
  createMultipart(input: { key: string; contentType: string; uploadId: string }): Promise<string>;
  uploadPart(input: { key: string; providerUploadId: string; bytes: Uint8Array }): Promise<{ etag: string }>;
  completeMultipart(input: { key: string; providerUploadId: string; etag: string }): Promise<void>;
  abortMultipart(input: { key: string; providerUploadId: string }): Promise<void>;
  /** Same-ID state: terminal true means NoSuchUpload (nothing can commit under this ID). */
  listParts(input: { key: string; providerUploadId: string }): Promise<{ terminal: boolean; parts: Array<{ partNumber: number; etag: string }> }>;
  /** Prefix listing of committed objects, paginated by continuation token. */
  listObjects(input: { prefix: string; continuationToken?: string }): Promise<{ keys: string[]; nextToken?: string }>;
  deleteObject(key: string): Promise<void>;
  headObject(key: string): Promise<boolean>;
  signedGetUrl(key: string): Promise<string>;
  /** Test-only historic Put; production paths never call it after §7. */
  putObject?(input: { key: string; bytes: Uint8Array; contentType: string }): Promise<{ key: string }>;
}

const statusOf = (error: unknown): number => {
  if (!error || typeof error !== "object") return 0;
  const shaped = error as { $metadata?: { httpStatusCode?: number }; name?: string };
  if (shaped.$metadata?.httpStatusCode) return shaped.$metadata.httpStatusCode;
  if (shaped.name === "NoSuchUpload") return 404;
  return 0;
};
const isNoSuchKey = (error: unknown): boolean => {
  const shaped = error as { name?: string } | null;
  return statusOf(error) === 404 || shaped?.name === "NotFound" || shaped?.name === "NoSuchKey";
};

export function createFeedbackR2Provider(config: FeedbackR2Config): FeedbackMultipartProvider {
  const bucket = config.bucket;
  const client = config.client ?? new S3Client({
    region: "auto",
    endpoint: `https://${config.accountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
  });

  async function send<T>(label: string, run: () => Promise<T>): Promise<T> {
    try { return await run(); }
    catch (error) {
      if (statusOf(error) === 404) throw new FeedbackNoSuchUploadError();
      throw new FeedbackProviderUncertainError(`${label}_failed`);
    }
  }

  return {
    async createMultipart({ key, contentType, uploadId }) {
      const result = await send("create_multipart", () => client.send(new CreateMultipartUploadCommand({
        Bucket: bucket, Key: key, ContentType: contentType, Metadata: { "write-id": uploadId },
      })));
      const providerUploadId = result.UploadId;
      if (!providerUploadId || providerUploadId.length > 2048 || /[^\x20-\x7e]/.test(providerUploadId)) {
        throw new FeedbackProviderUncertainError("create_multipart_id_invalid");
      }
      return providerUploadId;
    },
    async uploadPart({ key, providerUploadId, bytes }) {
      const result = await send("upload_part", () => client.send(new UploadPartCommand({
        Bucket: bucket, Key: key, UploadId: providerUploadId, PartNumber: 1, Body: bytes,
      })));
      const etag = result.ETag;
      if (!etag || etag.length > 256 || /[^\x20-\x7e]/.test(etag)) throw new FeedbackProviderUncertainError("upload_part_etag_invalid");
      return { etag };
    },
    async completeMultipart({ key, providerUploadId, etag }) {
      await send("complete_multipart", () => client.send(new CompleteMultipartUploadCommand({
        Bucket: bucket, Key: key, UploadId: providerUploadId, IfNoneMatch: "*",
        MultipartUpload: { Parts: [{ ETag: etag, PartNumber: 1 }] },
      })));
    },
    async abortMultipart({ key, providerUploadId }) {
      try { await client.send(new AbortMultipartUploadCommand({ Bucket: bucket, Key: key, UploadId: providerUploadId })); }
      catch (error) { if (!isNoSuchKey(error) && statusOf(error) !== 404) throw new FeedbackProviderUncertainError("abort_failed"); }
    },
    async listParts({ key, providerUploadId }) {
      try {
        const result = await client.send(new ListPartsCommand({ Bucket: bucket, Key: key, UploadId: providerUploadId }));
        return { terminal: false, parts: (result.Parts ?? []).flatMap(part => part.PartNumber && part.ETag ? [{ partNumber: part.PartNumber, etag: part.ETag }] : []) };
      } catch (error) {
        if (statusOf(error) === 404) return { terminal: true, parts: [] };
        throw new FeedbackProviderUncertainError("list_parts_failed");
      }
    },
    async listObjects({ prefix, continuationToken }) {
      const result = await send("list_objects", () => client.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ContinuationToken: continuationToken })));
      return { keys: (result.Contents ?? []).flatMap(row => row.Key ? [row.Key] : []), ...(result.NextContinuationToken ? { nextToken: result.NextContinuationToken } : {}) };
    },
    async deleteObject(key) {
      try { await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key })); }
      catch (error) { if (statusOf(error) !== 404) throw new FeedbackProviderUncertainError("delete_failed"); }
    },
    async headObject(key) {
      try { await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key })); return true; }
      catch (error) { if (isNoSuchKey(error)) return false; throw new FeedbackProviderUncertainError("head_failed"); }
    },
    async signedGetUrl(key) {
      const url = await getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: 900 });
      if (!url.startsWith("https://")) throw new FeedbackProviderUncertainError("signed_url_insecure");
      return url;
    },
    async putObject({ key, bytes, contentType }) {
      await send("put_object", () => client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: bytes, ContentType: contentType })));
      return { key };
    },
  };
}

/** The configured private R2 provider, or null when any required binding is absent. */
export function configuredFeedbackR2Provider(): FeedbackMultipartProvider | null {
  const accountId = process.env.R2_ACCOUNT_ID, accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY, bucket = process.env.R2_BUCKET;
  if (!accountId || !accessKeyId || !secretAccessKey || !bucket) return null;
  return createFeedbackR2Provider({ accountId, accessKeyId, secretAccessKey, bucket });
}
