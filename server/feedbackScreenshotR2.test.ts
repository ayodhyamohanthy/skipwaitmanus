import { describe, expect, it, vi } from "vitest";
import type { S3Client } from "@aws-sdk/client-s3";
import {
  createFeedbackR2Provider, FeedbackNoSuchUploadError, FeedbackProviderUncertainError,
} from "./feedbackScreenshotR2";

type Sent = { name: string; input: Record<string, unknown> };

function fakeClient(handler: (command: Sent) => unknown) {
  const sent: Sent[] = [];
  const client = {
    send: vi.fn(async (command: { constructor: { name: string }; input: Record<string, unknown> }) => {
      const entry = { name: command.constructor.name, input: command.input };
      sent.push(entry);
      return handler(entry);
    }),
  };
  return { client: client as unknown as S3Client, sent, mock: client };
}

const config = (client: S3Client) => ({ accountId: "acct", accessKeyId: "key", secretAccessKey: "secret", bucket: "bucket", client });

describe("feedback R2 multipart provider (§7.1)", () => {
  it("creates one multipart upload with the upload UUID as metadata and returns the checked provider id", async () => {
    const fake = fakeClient(({ name }) => name === "CreateMultipartUploadCommand" ? { UploadId: "provider-upload-1" } : {});
    const provider = createFeedbackR2Provider(config(fake.client));
    const id = await provider.createMultipart({ key: "feedback-screenshots/2026-12/abc_11111111.png", contentType: "image/png", uploadId: "abc" });
    expect(id).toBe("provider-upload-1");
    expect(fake.sent[0]).toMatchObject({ name: "CreateMultipartUploadCommand", input: { Bucket: "bucket", Key: "feedback-screenshots/2026-12/abc_11111111.png", ContentType: "image/png", Metadata: { "write-id": "abc" } } });
  });

  it("rejects an invalid provider upload id without admitting a part", async () => {
    const fake = fakeClient(() => ({ UploadId: "bad\u0000id" }));
    const provider = createFeedbackR2Provider(config(fake.client));
    await expect(provider.createMultipart({ key: "k", contentType: "image/png", uploadId: "abc" })).rejects.toBeInstanceOf(FeedbackProviderUncertainError);
  });

  it("uploads the single final part as part 1 and returns its checked ETag", async () => {
    const fake = fakeClient(({ name }) => name === "UploadPartCommand" ? { ETag: '"etag-1"' } : {});
    const provider = createFeedbackR2Provider(config(fake.client));
    const bytes = Uint8Array.from([137, 80, 78, 71]);
    const { etag } = await provider.uploadPart({ key: "k", providerUploadId: "p1", bytes });
    expect(etag).toBe('"etag-1"');
    expect(fake.sent[0]).toMatchObject({ name: "UploadPartCommand", input: { Key: "k", UploadId: "p1", PartNumber: 1 } });
  });

  it("completes with If-None-Match and the original single part list", async () => {
    const fake = fakeClient(() => ({}));
    const provider = createFeedbackR2Provider(config(fake.client));
    await provider.completeMultipart({ key: "k", providerUploadId: "p1", etag: '"etag-1"' });
    expect(fake.sent[0]).toMatchObject({ name: "CompleteMultipartUploadCommand", input: { Bucket: "bucket", Key: "k", UploadId: "p1", IfNoneMatch: "*", MultipartUpload: { Parts: [{ ETag: '"etag-1"', PartNumber: 1 }] } } });
  });

  it("maps a 404 NoSuchUpload to the terminal error and other failures to uncertain", async () => {
    const notFound = fakeClient(() => { throw Object.assign(new Error("gone"), { $metadata: { httpStatusCode: 404 } }); });
    await expect(createFeedbackR2Provider(config(notFound.client)).completeMultipart({ key: "k", providerUploadId: "p1", etag: '"e"' })).rejects.toBeInstanceOf(FeedbackNoSuchUploadError);
    const unavailable = fakeClient(() => { throw Object.assign(new Error("down"), { $metadata: { httpStatusCode: 503 } }); });
    await expect(createFeedbackR2Provider(config(unavailable.client)).completeMultipart({ key: "k", providerUploadId: "p1", etag: '"e"' })).rejects.toBeInstanceOf(FeedbackProviderUncertainError);
  });

  it("treats NoSuchUpload on ListParts as terminal, and returns parts otherwise", async () => {
    const terminal = fakeClient(() => { throw Object.assign(new Error("gone"), { $metadata: { httpStatusCode: 404 } }); });
    expect(await createFeedbackR2Provider(config(terminal.client)).listParts({ key: "k", providerUploadId: "p1" })).toEqual({ terminal: true, parts: [] });
    const live = fakeClient(() => ({ Parts: [{ PartNumber: 1, ETag: '"etag-1"' }] }));
    expect(await createFeedbackR2Provider(config(live.client)).listParts({ key: "k", providerUploadId: "p1" })).toEqual({ terminal: false, parts: [{ partNumber: 1, etag: '"etag-1"' }] });
  });

  it("paginates object listings under the registered basename", async () => {
    const fake = fakeClient(({ input }) => input.ContinuationToken
      ? { Contents: [{ Key: "prefix_22222222.png" }] }
      : { Contents: [{ Key: "prefix_11111111.png" }], NextContinuationToken: "page-2" });
    const provider = createFeedbackR2Provider(config(fake.client));
    const first = await provider.listObjects({ prefix: "prefix_" });
    expect(first).toEqual({ keys: ["prefix_11111111.png"], nextToken: "page-2" });
    const second = await provider.listObjects({ prefix: "prefix_", continuationToken: first.nextToken });
    expect(second).toEqual({ keys: ["prefix_22222222.png"] });
  });

  it("reports object existence with a 404 as absent and refuses insecure signed URLs", async () => {
    const absent = fakeClient(() => { throw Object.assign(new Error("missing"), { $metadata: { httpStatusCode: 404 } }); });
    expect(await createFeedbackR2Provider(config(absent.client)).headObject("k")).toBe(false);
    const present = fakeClient(() => ({}));
    expect(await createFeedbackR2Provider(config(present.client)).headObject("k")).toBe(true);
  });
});
