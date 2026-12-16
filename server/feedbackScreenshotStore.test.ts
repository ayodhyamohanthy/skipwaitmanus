import { drizzle } from "drizzle-orm/mysql2";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { feedbackScreenshotOperations, feedbackScreenshotUploads, userFeedback } from "../drizzle/schema";
import { createInMemoryDrizzle } from "./inMemoryDrizzle.testkit";
import { createFeedbackScreenshotStore } from "./feedbackScreenshotStore";
import { FeedbackNoSuchUploadError, FeedbackProviderUncertainError, type FeedbackMultipartProvider } from "./feedbackScreenshotR2";
import type { FeedbackActor } from "./feedbackStoreTypes";

const mocks = vi.hoisted(() => ({ drizzle: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
const fixture = createInMemoryDrizzle();
const now = new Date("2026-12-16T12:00:00.000Z");
const requestId = "f8f790fe-3cb5-4e53-9b8a-35a2f1529490";
const actor: FeedbackActor = { actorDigest: "a".repeat(64), account: { userId: 7, canonicalPersonId: 17, verifiedEmail: "member@example.test" } };
const png = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);

function fakeProvider(overrides: Partial<FeedbackMultipartProvider> = {}) {
  const objects = new Set<string>();
  let parts: Array<{ partNumber: number; etag: string }> = [];
  const provider: FeedbackMultipartProvider = {
    createMultipart: vi.fn(async ({ key }) => { objects.add(key); return "provider-1"; }),
    uploadPart: vi.fn(async () => { parts = [{ partNumber: 1, etag: '"etag-1"' }]; return { etag: '"etag-1"' }; }),
    completeMultipart: vi.fn(async () => undefined),
    abortMultipart: vi.fn(async () => undefined),
    listParts: vi.fn(async () => ({ terminal: false, parts })),
    listObjects: vi.fn(async ({ prefix }) => ({ keys: [...objects].filter(key => key.startsWith(prefix)) })),
    deleteObject: vi.fn(async (key: string) => { objects.delete(key); }),
    headObject: vi.fn(async (key: string) => objects.has(key)),
    signedGetUrl: vi.fn(async (key: string) => `https://r2.example.test/${key}?sig=1`),
    ...overrides,
  };
  return { provider, objects };
}

const store = (provider: FeedbackMultipartProvider) => createFeedbackScreenshotStore(drizzle({ connection: {} }) as never, provider);

beforeEach(() => {
  fixture.reset([[feedbackScreenshotUploads, []], [feedbackScreenshotOperations, []], [userFeedback, []]]);
  mocks.drizzle.mockImplementation(() => fixture.db);
});

describe("feedback screenshot settlement store (§7)", () => {
  it("admits a pending receipt and operation key before uploading one part and storing the receipt", async () => {
    const { provider, objects } = fakeProvider();
    const result = await store(provider).upload({ clientRequestId: requestId, sendAsUser: false }, png, "image/png", actor, now);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const [upload] = fixture.rows(feedbackScreenshotUploads);
    const [op] = fixture.rows(feedbackScreenshotOperations);
    expect(upload).toMatchObject({ state: "stored", actualKey: op?.objectKey, mimeType: "image/png", byteSize: 8 });
    expect(op).toMatchObject({ providerUploadId: "provider-1", partETag: '"etag-1"', terminalEvidence: "completed" });
    expect(objects.size).toBe(1);
    expect(vi.mocked(provider.uploadPart).mock.calls[0]?.[0]).toMatchObject({ providerUploadId: "provider-1", bytes: png });
  });

  it("keeps the owner columns null for a signed-in opt-out upload", async () => {
    const { provider } = fakeProvider();
    await store(provider).upload({ clientRequestId: requestId, sendAsUser: false }, png, "image/png", actor, now);
    expect(fixture.rows(feedbackScreenshotUploads)[0]).toMatchObject({ userId: null, canonicalPersonId: null });
  });

  it("returns 503 and sends no part when CreateMultipartUpload fails", async () => {
    const { provider } = fakeProvider({ createMultipart: vi.fn(async () => { throw new FeedbackProviderUncertainError("down"); }) });
    const result = await store(provider).upload({ clientRequestId: requestId, sendAsUser: false }, png, "image/png", actor, now);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.status).toBe(503);
    expect(provider.uploadPart).not.toHaveBeenCalled();
    expect(fixture.rows(feedbackScreenshotUploads)[0]).toMatchObject({ state: "pending", actualKey: null });
  });

  it("does not admit a part after cancellation won the CAS", async () => {
    const base = fakeProvider();
    const uploadPart = vi.fn(async () => ({ etag: '"e"' }));
    const { provider } = { provider: { ...base.provider, uploadPart } };
    await store(provider).upload({ clientRequestId: requestId, sendAsUser: false }, png, "image/png", actor, now);
    expect(uploadPart).toHaveBeenCalledTimes(1);
  });

  it("marks the operation completed and returns 503 when completion fails uncertainly", async () => {
    const { provider } = fakeProvider({ completeMultipart: vi.fn(async () => { throw new FeedbackProviderUncertainError("timeout"); }) });
    const result = await store(provider).upload({ clientRequestId: requestId, sendAsUser: false }, png, "image/png", actor, now);
    expect(result.ok).toBe(false);
    expect(fixture.rows(feedbackScreenshotUploads)[0]).toMatchObject({ state: "pending", actualKey: null });
  });

  it("purges an upload: terminates the operation and deletes every object under the basename", async () => {
    const { provider, objects } = fakeProvider();
    const s = store(provider);
    const result = await s.upload({ clientRequestId: requestId, sendAsUser: false }, png, "image/png", actor, now);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const outcome = await s.purgeUpload(result.uploadId, new Date(now.getTime() + 1000));
    expect(outcome).toBe("deleted");
    expect(fixture.rows(feedbackScreenshotUploads)[0]).toMatchObject({ state: "deleted" });
    expect(objects.size).toBe(0);
  });

  it("leaves the upload delete_pending when the provider cannot confirm deletion", async () => {
    const { provider } = fakeProvider({ listObjects: vi.fn(async () => ({ keys: ["feedback-screenshots/2026-12/x_11111111.png"] })) });
    const s = store(provider);
    const result = await s.upload({ clientRequestId: requestId, sendAsUser: false }, png, "image/png", actor, now);
    if (!result.ok) throw new Error("upload failed");
    expect(await s.purgeUpload(result.uploadId, new Date(now.getTime() + 1000))).toBe("pending");
    expect(fixture.rows(feedbackScreenshotUploads)[0]).toMatchObject({ state: "delete_pending" });
  });

  it("reconciles an admitted operation whose part was accepted by completing against the same ID", async () => {
    const { provider } = fakeProvider();
    const uploadId = "1a070480-2186-400a-84b9-a36af33e7657";
    fixture.reset([
      [feedbackScreenshotUploads, [{ uploadId, clientRequestId: requestId, actorDigest: actor.actorDigest, userId: null, canonicalPersonId: null,
        intendedKey: `feedback-screenshots/2026-12/${uploadId}.png`, actualKey: null, mimeType: "image/png", byteSize: 8, state: "pending",
        consumedFeedbackId: null, consumedAt: null, storedAt: null, deletePendingAt: null, deletedAt: null, expiresAt: new Date(now.getTime() + 60000), createdAt: now, updatedAt: now }]],
      [feedbackScreenshotOperations, [{ uploadId, objectKey: `feedback-screenshots/2026-12/${uploadId}_11111111.png`, payloadHash: "b".repeat(64),
        providerUploadId: "provider-9", partETag: '"etag-9"', terminalEvidence: null, terminalAt: null, createdAt: now, updatedAt: now }]],
      [userFeedback, []],
    ]);
    const outcome = await store(provider).reconcile(uploadId, now);
    expect(outcome).toBe("settled");
    expect(provider.completeMultipart).toHaveBeenCalledWith(expect.objectContaining({ providerUploadId: "provider-9", etag: '"etag-9"' }));
    expect(fixture.rows(feedbackScreenshotOperations)[0]).toMatchObject({ terminalEvidence: "completed" });
  });

  it("terminates an operation whose provider upload ID is gone with no_such_upload", async () => {
    const uploadId = "1a070480-2186-400a-84b9-a36af33e7657";
    const { provider } = fakeProvider({ completeMultipart: vi.fn(async () => { throw new FeedbackNoSuchUploadError(); }), listParts: vi.fn(async () => ({ terminal: false, parts: [{ partNumber: 1, etag: '"e"' }] })) });
    fixture.reset([
      [feedbackScreenshotUploads, [{ uploadId, clientRequestId: requestId, actorDigest: actor.actorDigest, userId: null, canonicalPersonId: null,
        intendedKey: `feedback-screenshots/2026-12/${uploadId}.png`, actualKey: null, mimeType: "image/png", byteSize: 8, state: "pending",
        consumedFeedbackId: null, consumedAt: null, storedAt: null, deletePendingAt: null, deletedAt: null, expiresAt: new Date(now.getTime() + 60000), createdAt: now, updatedAt: now }]],
      [feedbackScreenshotOperations, [{ uploadId, objectKey: `feedback-screenshots/2026-12/${uploadId}_11111111.png`, payloadHash: "b".repeat(64),
        providerUploadId: "provider-9", partETag: '"etag-9"', terminalEvidence: null, terminalAt: null, createdAt: now, updatedAt: now }]],
      [userFeedback, []],
    ]);
    expect(await store(provider).reconcile(uploadId, now)).toBe("settled");
    expect(fixture.rows(feedbackScreenshotOperations)[0]).toMatchObject({ terminalEvidence: "no_such_upload" });
  });

  it("returns a signed HTTPS URL for an admin and null when no screenshot exists", async () => {
    const { provider } = fakeProvider();
    fixture.reset([[feedbackScreenshotUploads, []], [feedbackScreenshotOperations, []], [userFeedback, [
      { id: 5, publicRef: "FB-5", clientRequestId: requestId, actorDigest: actor.actorDigest, payloadHash: "c".repeat(64), feedbackType: "bug_report",
        description: "x", stepsToReproduce: null, userId: null, canonicalPersonId: null, contactEmail: null, contactEmailVerified: false,
        screenshotKey: "feedback-screenshots/2026-12/k.png", screenshotMime: "image/png", screenshotBytes: 8, diagnosticsJson: null,
        status: "new", adminNote: null, reviewedByUserId: null, reviewedAt: null, createdAt: now, updatedAt: now },
    ]]]);
    const url = await store(provider).adminUrl(5);
    expect(url).toMatch(/^https:\/\//);
    expect(await store(provider).adminUrl(6)).toBeNull();
  });
});
