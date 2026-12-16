import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { DrizzleQueryError, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";
import { createConnection, createPool, type Connection, type Pool } from "mysql2/promise";
import { beforeEach, beforeAll, afterAll, describe, expect, it, vi } from "vitest";
import { canonicalPeople, feedbackScreenshotUploads, userFeedback, users } from "../drizzle/schema";
import { GIVE_FEEDBACK_ENABLED, type FeedbackSubmission } from "../shared/feedback";
import { createFeedbackStore } from "./feedbackStore";
import { FeedbackStoreError, type FeedbackActor, type FeedbackDatabase, type FeedbackRow } from "./feedbackStoreTypes";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";

const mocks = vi.hoisted(() => ({ drizzle: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
const fixture = createInMemoryDrizzle();
const now = new Date("2026-12-07T10:00:00.000Z"), later = new Date(now.getTime() + 1000);
const request = "abcdef00-0000-4000-8000-000000000001", uploadId = "abcdef00-0000-4000-8000-000000000002";
const actor: FeedbackActor = { actorDigest: "a".repeat(64), account: { userId: 7, canonicalPersonId: 17, verifiedEmail: "member@example.test" } };
const visitor: FeedbackActor = { actorDigest: "b".repeat(64), account: null };
const body = (patch: Partial<FeedbackSubmission> = {}): FeedbackSubmission => ({ clientRequestId: request, feedbackType: "bug_report", description: "検索が動かない 🙂", sendAsUser: false, diagnostics: null, ...patch });
const upload = (patch: Partial<Row> = {}): Row => ({ uploadId, clientRequestId: request, actorDigest: actor.actorDigest,
  userId: 7, canonicalPersonId: 17, intendedKey: `feedback-screenshots/2026-12/${uploadId}.png`,
  actualKey: `feedback-screenshots/2026-12/${uploadId}_deadbeef.png`, mimeType: "image/png", byteSize: 8,
  state: "stored", consumedFeedbackId: null, consumedAt: null, storedAt: now, deletePendingAt: null, deletedAt: null,
  createdAt: now, updatedAt: now, expiresAt: new Date(now.getTime() + 60_000), ...patch });
const feedback = (patch: Partial<Omit<FeedbackRow, "diagnosticsJson">> = {}): Row => ({ id: 1, publicRef: "FB-99", clientRequestId: randomUUID(),
  actorDigest: actor.actorDigest, payloadHash: "c".repeat(64), feedbackType: "general_feedback", description: "保存された意見",
  stepsToReproduce: null, userId: 7, canonicalPersonId: 17, contactEmail: "member@example.test", contactEmailVerified: true,
  screenshotKey: null, screenshotMime: null, screenshotBytes: null, diagnosticsJson: null, status: "new", adminNote: null,
  reviewedByUserId: null, reviewedAt: null, createdAt: now, updatedAt: now, ...patch });
function reset(rows: Row[] = [], uploads: Row[] = [], suspended = false) {
  fixture.reset([[users, [{ id: 7, canonicalPersonId: 17, suspended }]], [canonicalPeople, [{ id: 17, suspended: false }]],
    [userFeedback, rows], [feedbackScreenshotUploads, uploads]]);
}
const store = () => createFeedbackStore(drizzle({ connection: {} }));
beforeEach(() => { reset(); mocks.drizzle.mockImplementation(() => fixture.db); });

describe("feedback persistence admission and immutable retries (SQL fixture, no lock simulation)", () => {
  it("preserves multilingual text and genuine signed-in identity/diagnostics opt-out", async () => {
    expect(GIVE_FEEDBACK_ENABLED).toBe(false);
    const result = await store().submit(body(), actor, now);
    expect(result).toEqual({ ok: true, publicRef: expect.stringMatching(/^FB-[1-9]\d{0,20}$/) });
    expect(fixture.rows(userFeedback)).toEqual([expect.objectContaining({ description: "検索が動かない 🙂", userId: null,
      canonicalPersonId: null, contactEmail: null, contactEmailVerified: false, diagnosticsJson: null })]);
  });
  it("labels signed-out typed email unverified and refuses signed-in visitor spoofing", async () => {
    await store().submit(body({ contactEmail: "visitor@example.test" }), visitor, now);
    expect(fixture.rows(userFeedback)[0]).toMatchObject({ userId: null, canonicalPersonId: null, contactEmail: "visitor@example.test", contactEmailVerified: false });
    await expect(store().submit(body({ clientRequestId: randomUUID(), contactEmail: "spoof@example.test" }), actor, now)).rejects.toMatchObject({ code: "invalid_submission" });
  });
  it.each([visitor, { ...actor, account: { ...actor.account, userId: 7, canonicalPersonId: 17, verifiedEmail: null } }])("requires authenticated verified identity for sendAsUser", async candidate => {
    await expect(store().submit(body({ sendAsUser: true }), candidate, now)).rejects.toMatchObject({ code: "identity_required" });
    expect(fixture.rows(userFeedback)).toEqual([]);
  });
  it("uses only server-verified email on consented submissions", async () => {
    await store().submit(body({ sendAsUser: true }), actor, now);
    expect(fixture.rows(userFeedback)[0]).toMatchObject({ userId: 7, canonicalPersonId: 17, contactEmail: "member@example.test", contactEmailVerified: true });
  });
  it("normalizes UUID case, empty steps and absent nullable choices for replay", async () => {
    const first = await store().submit(body({ clientRequestId: request.toUpperCase(), stepsToReproduce: "  " }), actor, now);
    expect(await store().submit(body({ contactEmail: null, screenshotUploadId: null }), actor, later)).toEqual(first);
    expect(fixture.rows(userFeedback)).toHaveLength(1);
    expect(fixture.rows(userFeedback)[0]).toMatchObject({ clientRequestId: request, stepsToReproduce: null });
  });
  it("authorizes the opaque actor before returning a stored reference and refuses changed bodies", async () => {
    await store().submit(body(), actor, now);
    await expect(store().submit(body(), { ...actor, actorDigest: "d".repeat(64) }, later)).rejects.toMatchObject({ code: "conflict" });
    for (const patch of [{ description: "Changed" }, { sendAsUser: true }, { screenshotUploadId: uploadId },
      { diagnostics: { pathname: "/ask", viewport: { width: 390, height: 800 }, online: true, releaseSha: null, errors: [] } }] satisfies Partial<FeedbackSubmission>[]) {
      await expect(store().submit(body(patch), actor, later)).rejects.toMatchObject({ code: "conflict" });
    }
    expect(fixture.rows(userFeedback)).toHaveLength(1);
  });
  it("replays the initial result after triage, email change and later suspension", async () => {
    const first = await store().submit(body({ sendAsUser: true }), actor, now);
    await fixture.db.update(userFeedback).set({ status: "resolved", adminNote: "Fixed", reviewedAt: later, updatedAt: later }).where(eq(userFeedback.clientRequestId, request));
    await fixture.db.update(users).set({ suspended: true }).where(eq(users.id, 7));
    const changedActor = { ...actor, account: { userId: 7, canonicalPersonId: 17, verifiedEmail: null } };
    expect(await store().submit(body({ sendAsUser: true }), changedActor, later)).toEqual(first);
    expect(fixture.rows(userFeedback)[0]).toMatchObject({ status: "resolved", contactEmail: "member@example.test" });
  });
  it.each(["suspended", "deleted", "person_suspended", "person_deleted", "identity_changed"])("blocks new writes when account is %s", async state => {
    if (state === "suspended") reset([], [], true);
    if (state === "deleted") fixture.reset([]);
    if (state === "person_suspended") await fixture.db.update(canonicalPeople).set({ suspended: true }).where(eq(canonicalPeople.id, 17));
    if (state === "person_deleted") fixture.reset([[users, [{ id: 7, canonicalPersonId: 17, suspended: false }]]]);
    if (state === "identity_changed") await fixture.db.update(users).set({ canonicalPersonId: null }).where(eq(users.id, 7));
    await expect(store().submit(body(), actor, now)).rejects.toMatchObject({ code: "account_unavailable" });
    expect(fixture.rows(userFeedback)).toEqual([]);
  });
  it("caps consented identity at twenty in a rolling day, excluding the exact old boundary", async () => {
    reset(Array.from({ length: 20 }, (_, index) => feedback({ id: index + 1, publicRef: `FB-${index + 1}` })));
    await expect(store().submit(body({ sendAsUser: true }), actor, now)).rejects.toMatchObject({ code: "rate_limited" });
    await store().submit(body(), actor, now);
    reset([feedback({ createdAt: new Date(now.getTime() - 86_400_000) })]);
    await expect(store().submit(body({ sendAsUser: true }), actor, now)).resolves.toMatchObject({ ok: true });
  });
  it("counts consented aliases of the canonical person", async () => {
    reset(Array.from({ length: 20 }, (_, index) => feedback({ id: index + 1, publicRef: `FB-${index + 1}`, userId: 8 })));
    await expect(store().submit(body({ sendAsUser: true }), actor, now)).rejects.toMatchObject({ code: "rate_limited" });
  });
  it("denies identified replay after switching accounts even with the same browser nonce", async () => {
    await store().submit(body({ sendAsUser: true }), actor, now);
    for (const account of [null, { userId: 8, canonicalPersonId: 17, verifiedEmail: "alias@example.test" },
      { userId: 7, canonicalPersonId: 18, verifiedEmail: "member@example.test" }]) {
      await expect(store().submit(body({ sendAsUser: true }), { ...actor, account }, later)).rejects.toMatchObject({ code: "conflict" });
    }
  });
  it("re-reads the committed winner on a wrapped duplicate-key collision", async () => {
    const first = await store().submit(body(), actor, now);
    const transaction = vi.spyOn(fixture.db, "transaction").mockRejectedValueOnce(new DrizzleQueryError("private SQL", [], Object.assign(new Error("private"), { code: "ER_DUP_ENTRY", errno: 1062 })));
    try { expect(await store().submit(body(), actor, later)).toEqual(first); } finally { transaction.mockRestore(); }
    expect(fixture.rows(userFeedback)).toHaveLength(1);
  });
  it("bounds retries for database deadlocks and never exposes their details", async () => {
    const transaction = vi.spyOn(fixture.db, "transaction").mockRejectedValue(new DrizzleQueryError("private SQL", [], Object.assign(new Error("private"), { code: "ER_LOCK_DEADLOCK" })));
    try {
      await expect(store().submit(body(), actor, now)).rejects.toMatchObject({ code: "storage_unavailable", message: "storage_unavailable" });
      expect(transaction).toHaveBeenCalledTimes(3);
    } finally { transaction.mockRestore(); }
    expect(fixture.rows(userFeedback)).toEqual([]);
  });
  it("scrubs diagnostics and sanitizes invalid inputs and database failures", async () => {
    await store().submit(body({ diagnostics: { pathname: "/conversation/private-token?email=private", viewport: { width: 390, height: 800 }, online: false, releaseSha: null, errors: ["TypeError"] } }), visitor, now);
    expect(fixture.rows(userFeedback)[0]?.diagnosticsJson).toMatchObject({ pathname: "/conversation/:redacted" });
    await expect(store().submit(body({ description: "<script>private</script>" }), visitor, now)).rejects.toMatchObject({ code: "invalid_submission", message: "invalid_submission" });
    fixture.failReads(userFeedback);
    await expect(store().submit(body(), visitor, now)).rejects.toMatchObject({ code: "storage_unavailable", message: "storage_unavailable" });
    expect(new FeedbackStoreError("conflict").message).toBe("conflict");
  });
});

describe("one-use screenshot receipt transactions", () => {
  it("consumes the checked actual key and reconciles opted-out receipt ownership atomically", async () => {
    reset([], [upload()]);
    const first = await store().submit(body({ screenshotUploadId: uploadId.toUpperCase() }), actor, now);
    expect(fixture.rows(userFeedback)[0]).toMatchObject({ screenshotKey: upload().actualKey, screenshotMime: "image/png", screenshotBytes: 8, userId: null });
    expect(fixture.rows(feedbackScreenshotUploads)[0]).toMatchObject({ state: "consumed", consumedFeedbackId: 1, consumedAt: now, userId: null, canonicalPersonId: null });
    expect(await store().submit(body({ screenshotUploadId: uploadId }), actor, later)).toEqual(first);
  });
  it("retains consented ownership on the consumed receipt", async () => {
    reset([], [upload({ userId: null, canonicalPersonId: null })]);
    await store().submit(body({ sendAsUser: true, screenshotUploadId: uploadId }), actor, now);
    expect(fixture.rows(feedbackScreenshotUploads)[0]).toMatchObject({ userId: 7, canonicalPersonId: 17, consumedAt: now });
  });
  it.each([null, { userId: 8, canonicalPersonId: 18, verifiedEmail: "other@example.test" },
    { userId: 7, canonicalPersonId: 18, verifiedEmail: "member@example.test" }])("preserves prior cleanup ownership after logout or an account/person change (%j)", async account => {
    reset([], [upload()]);
    if (account) fixture.reset([[users, [{ id: account.userId, canonicalPersonId: account.canonicalPersonId, suspended: false }]],
      [canonicalPeople, [{ id: account.canonicalPersonId, suspended: false }]], [feedbackScreenshotUploads, [upload()]]]);
    const before = fixture.rows(feedbackScreenshotUploads);
    await expect(store().submit(body({ screenshotUploadId: uploadId }), { ...actor, account }, now)).rejects.toMatchObject({ code: "invalid_screenshot" });
    expect(fixture.rows(feedbackScreenshotUploads)).toEqual(before); expect(fixture.rows(userFeedback)).toEqual([]);
  });
  it("allows a linked account proven to share the receipt's canonical person", async () => {
    fixture.reset([[users, [{ id: 8, canonicalPersonId: 17, suspended: false }]], [canonicalPeople, [{ id: 17, suspended: false }]], [feedbackScreenshotUploads, [upload()]]]);
    await store().submit(body({ sendAsUser: true, screenshotUploadId: uploadId }), { ...actor,
      account: { userId: 8, canonicalPersonId: 17, verifiedEmail: "alias@example.test" } }, now);
    expect(fixture.rows(feedbackScreenshotUploads)[0]).toMatchObject({ userId: 8, canonicalPersonId: 17, state: "consumed" });
  });
  it.each([
    { state: "pending" }, { expiresAt: now }, { actorDigest: "f".repeat(64) }, { clientRequestId: randomUUID() },
    { actualKey: null }, { intendedKey: "feedback-screenshots/2026-12/wrong.png" }, { actualKey: `feedback-screenshots/2026-12/${uploadId}_deadbeef.webp` },
    { mimeType: "image/gif" }, { byteSize: 5_242_881 }, { consumedAt: now, consumedFeedbackId: null }, { state: "delete_pending" },
  ])("rolls back invalid, expired or erased-consumed screenshot admission (%j)", async patch => {
    reset([], [upload(patch)]);
    const before = fixture.rows(feedbackScreenshotUploads);
    await expect(store().submit(body({ screenshotUploadId: uploadId }), actor, now)).rejects.toMatchObject({ code: "invalid_screenshot" });
    expect(fixture.rows(userFeedback)).toEqual([]);
    expect(fixture.rows(feedbackScreenshotUploads)).toEqual(before);
  });
  it("rolls back the feedback insert if receipt consumption fails", async () => {
    reset([], [upload()]);
    const transaction = fixture.db.transaction, failure = vi.fn(() => { throw new Error("private SQL and token"); });
    const intercepted = vi.spyOn(fixture.db, "transaction").mockImplementation(run => transaction(async tx => {
      const update = vi.spyOn(tx, "update").mockImplementation(failure);
      try { return await run(tx); } finally { update.mockRestore(); }
    }));
    try { await expect(store().submit(body({ screenshotUploadId: uploadId }), actor, now)).rejects.toMatchObject({ code: "storage_unavailable" }); }
    finally { intercepted.mockRestore(); }
    expect(failure).toHaveBeenCalledTimes(1);
    expect(fixture.rows(userFeedback)).toEqual([]);
    expect(fixture.rows(feedbackScreenshotUploads)[0]).toMatchObject({ state: "stored", consumedAt: null });
  });
});

describe("private admin projection", () => {
  it("filters and pages with a strict projection, scrubbing diagnostics again on read", async () => {
    // This fixture ignores ORDER BY; seed descending. MySQL suite proves actual ordering.
    reset([feedback({ id: 3, publicRef: "FB-3" }), feedback({ id: 2, publicRef: "FB-2" }), feedback({ id: 1, publicRef: "FB-1", status: "archived" })]);
    const first = await store().list({ limit: 1, status: "new" });
    expect(first).toMatchObject({ nextCursor: 3, items: [{ id: 3, contact: { kind: "verified_account", email: "member@example.test" } }] });
    expect(first.items[0]).not.toHaveProperty("userId"); expect(first.items[0]).not.toHaveProperty("screenshotKey");
    expect(await store().list({ limit: 2, cursor: 3, status: "new" })).toMatchObject({ nextCursor: null, items: [{ id: 2 }] });
    expect(await store().list({ limit: 10, feedbackType: "bug_report" })).toEqual({ items: [], nextCursor: null });
  });
});

// The generic fixture does not serialize transactions or enforce FK/CHECK semantics.
// Only an explicitly supplied local disposable MySQL can prove these cases.
describe.skipIf(!process.env.E2E_DATABASE_URL)("feedback real MySQL transactions", () => {
  const databaseName = `feedback_store_${randomUUID().replaceAll("-", "")}`;
  let connection: Connection | null = null, pool: Pool | null = null, database: FeedbackDatabase | null = null;
  const db = () => { if (!database) throw new Error("Local feedback database unavailable"); return database; };
  beforeAll(async () => {
    const url = new URL(process.env.E2E_DATABASE_URL ?? "mysql://invalid");
    if (url.protocol !== "mysql:" || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) throw new Error("Requires explicitly supplied local disposable MySQL");
    const config = { host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), charset: "utf8mb4", timezone: "+00:00" };
    connection = await createConnection({ ...config, multipleStatements: true });
    await connection.query(`CREATE DATABASE \`${databaseName}\``);
    await connection.query(`USE \`${databaseName}\``);
    await connection.query("CREATE TABLE canonicalPeople (id INT PRIMARY KEY, suspended BOOLEAN NOT NULL DEFAULT FALSE); CREATE TABLE users (id INT PRIMARY KEY,canonicalPersonId INT NULL,suspended BOOLEAN NOT NULL DEFAULT FALSE)");
    await connection.query(readFileSync(new URL("../drizzle/deploy/0140_user_feedback.sql", import.meta.url), "utf8"));
    pool = createPool({ ...config, database: databaseName, connectionLimit: 4 });
    database = (await vi.importActual<typeof import("drizzle-orm/mysql2")>("drizzle-orm/mysql2")).drizzle(pool);
  }, 90_000);
  beforeEach(async () => {
    if (!connection) throw new Error("Local feedback connection unavailable");
    await connection.query("DELETE FROM feedbackScreenshotUploads; DELETE FROM userFeedback; DELETE FROM users; DELETE FROM canonicalPeople; INSERT INTO canonicalPeople VALUES (17,FALSE); INSERT INTO users VALUES (7,17,FALSE),(8,17,FALSE)");
  });
  afterAll(async () => {
    await pool?.end();
    if (connection) { try { await connection.query(`DROP DATABASE IF EXISTS \`${databaseName}\``); } finally { await connection.end(); } }
  });
  it("returns one committed reference for concurrent duplicates across connections", async () => {
    const results = await Promise.all(Array.from({ length: 8 }, () => createFeedbackStore(db()).submit(body(), visitor, now)));
    expect(new Set(results.map(result => result.publicRef)).size).toBe(1);
    expect(await db().select().from(userFeedback)).toHaveLength(1);
  });
  it("serializes the twenty-per-day cap across two accounts of one person", async () => {
    const alias: FeedbackActor = { actorDigest: "d".repeat(64), account: { userId: 8, canonicalPersonId: 17, verifiedEmail: "alias@example.test" } };
    const results = await Promise.allSettled(Array.from({ length: 22 }, (_, index) => createFeedbackStore(db()).submit(body({ clientRequestId: randomUUID(), sendAsUser: true }), index % 2 ? actor : alias, now)));
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(20);
    expect(results.filter(result => result.status === "rejected").every(result => result.status === "rejected" && result.reason instanceof FeedbackStoreError && result.reason.code === "rate_limited")).toBe(true);
    expect(await db().select().from(userFeedback)).toHaveLength(20);
  });
  it("uses descending keysets and scrubs legacy diagnostics at the read boundary", async () => {
    await db().insert(userFeedback).values([1, 2, 3].map(index => ({ publicRef: `FB-${index}`, clientRequestId: randomUUID(), actorDigest: actor.actorDigest,
      payloadHash: "f".repeat(64), feedbackType: "general_feedback" as const, description: "記録", diagnosticsJson: {
        pathname: "/conversation/private-token?email=private", viewport: { width: 390, height: 800 }, online: true, releaseSha: null, errors: [] },
      createdAt: now, updatedAt: now })));
    const first = await createFeedbackStore(db()).list({ limit: 2 });
    expect(first.items.map(item => item.publicRef)).toEqual(["FB-3", "FB-2"]);
    expect(first.items[0]?.diagnostics?.pathname).toBe("/conversation/:redacted");
    expect(first.items[0]).not.toHaveProperty("actorDigest");
    expect(first.items[0]).not.toHaveProperty("screenshotKey");
    expect((await createFeedbackStore(db()).list({ limit: 2, cursor: first.nextCursor ?? 0 })).items.map(item => item.publicRef)).toEqual(["FB-1"]);
  });
  it("rolls back rejected screenshot admission without changing its stored receipt", async () => {
    await db().insert(feedbackScreenshotUploads).values({ uploadId, clientRequestId: request, actorDigest: actor.actorDigest,
      intendedKey: `feedback-screenshots/2026-12/${uploadId}.png`, actualKey: `feedback-screenshots/2026-12/${uploadId}_deadbeef.png`,
      mimeType: "image/png", byteSize: 8, state: "stored", storedAt: now, expiresAt: later, createdAt: now, updatedAt: now });
    const before = await db().select().from(feedbackScreenshotUploads);
    await expect(createFeedbackStore(db()).submit(body({ screenshotUploadId: uploadId }), actor, later)).rejects.toMatchObject({ code: "invalid_screenshot" });
    expect(await db().select().from(userFeedback)).toEqual([]);
    expect(await db().select().from(feedbackScreenshotUploads)).toEqual(before);
  });
  it("retains A's screenshot cleanup ownership when the same browser logs out or changes person", async () => {
    if (!connection) throw new Error("Local feedback connection unavailable");
    await connection.query("INSERT INTO canonicalPeople VALUES (18,FALSE); UPDATE users SET canonicalPersonId=18 WHERE id=8");
    await db().insert(feedbackScreenshotUploads).values({ uploadId, clientRequestId: request, actorDigest: actor.actorDigest,
      userId: 7, canonicalPersonId: 17, intendedKey: `feedback-screenshots/2026-12/${uploadId}.png`, actualKey: `feedback-screenshots/2026-12/${uploadId}_deadbeef.png`,
      mimeType: "image/png", byteSize: 8, state: "stored", storedAt: now, expiresAt: later, createdAt: now, updatedAt: now });
    const before = await db().select().from(feedbackScreenshotUploads);
    for (const account of [null, { userId: 8, canonicalPersonId: 18, verifiedEmail: "other@example.test" }]) {
      await expect(createFeedbackStore(db()).submit(body({ screenshotUploadId: uploadId }), { ...actor, account }, now)).rejects.toMatchObject({ code: "invalid_screenshot" });
      expect(await db().select().from(feedbackScreenshotUploads)).toEqual(before); expect(await db().select().from(userFeedback)).toEqual([]);
    }
  });
  it("observes erasure suspension under the authentication row lock", async () => {
    if (!pool) throw new Error("Local feedback pool unavailable");
    const erasure = await pool.getConnection();
    try {
      await erasure.beginTransaction();
      await erasure.query("UPDATE users SET suspended=TRUE WHERE id=7");
      const pending = createFeedbackStore(db()).submit(body({ sendAsUser: true }), actor, now);
      const result = expect(pending).rejects.toMatchObject({ code: "account_unavailable" });
      await erasure.commit();
      await result;
      expect(await db().select().from(userFeedback)).toEqual([]);
    } finally { await erasure.rollback(); erasure.release(); }
  });
  it("consumes once, preserves erasure markers and never resurrects an erased screenshot", async () => {
    await db().insert(feedbackScreenshotUploads).values({ uploadId, clientRequestId: request, actorDigest: actor.actorDigest, intendedKey: `feedback-screenshots/2026-12/${uploadId}.png`, actualKey: `feedback-screenshots/2026-12/${uploadId}_deadbeef.png`, mimeType: "image/png", byteSize: 8, state: "stored", storedAt: now, expiresAt: later, createdAt: now, updatedAt: now });
    const results = await Promise.all([1, 2].map(() => createFeedbackStore(db()).submit(body({ screenshotUploadId: uploadId }), actor, now)));
    expect(results[0]).toEqual(results[1]);
    await db().delete(userFeedback);
    const [receipt] = await db().select().from(feedbackScreenshotUploads);
    expect(receipt).toMatchObject({ state: "consumed", consumedFeedbackId: null, consumedAt: now });
    await expect(createFeedbackStore(db()).submit(body({ screenshotUploadId: uploadId }), actor, now)).rejects.toMatchObject({ code: "invalid_screenshot" });
    expect(await db().select().from(userFeedback)).toEqual([]);
  });
});
