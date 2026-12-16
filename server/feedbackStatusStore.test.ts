import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { DrizzleQueryError, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";
import { createConnection, createPool, type Connection, type Pool } from "mysql2/promise";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { canonicalPeople, feedbackStatusWrites, userFeedback, users } from "../drizzle/schema";
import { type FeedbackAdminStatus } from "../shared/feedback";
import { createFeedbackStatusStore } from "./feedbackStatusStore";
import { type FeedbackActor, type FeedbackDatabase } from "./feedbackStoreTypes";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";

const mocks = vi.hoisted(() => ({ drizzle: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
const fixture = createInMemoryDrizzle();
const created = new Date("2026-12-07T09:00:00.000Z"), now = new Date("2026-12-07T10:00:00.123Z");
const later = new Date("2026-12-07T11:00:00.456Z"), request = "abcdef00-0000-4000-8000-000000000001";
const actor: FeedbackActor = { actorDigest: "a".repeat(64), account: { userId: 7, canonicalPersonId: 17, verifiedEmail: "admin@example.test" } };
const input = (patch: Partial<FeedbackAdminStatus> = {}): FeedbackAdminStatus => ({ clientRequestId: request, status: "triaged", adminNote: "  確認しました 🙂  ", ...patch });
const target = (id = 1): Row => ({ id, status: "new", adminNote: null, reviewedByUserId: null, reviewedAt: null, createdAt: created, updatedAt: created });
const store = () => createFeedbackStatusStore(drizzle({ connection: {} }));
beforeEach(() => {
  fixture.reset([[users, [{ id: 7, canonicalPersonId: 17, suspended: false }, { id: 8, canonicalPersonId: 17, suspended: false }]],
    [canonicalPeople, [{ id: 17, suspended: false }]], [userFeedback, [target(1), target(2)]], [feedbackStatusWrites, []]]);
  mocks.drizzle.mockImplementation(() => fixture.db);
});

describe("feedback status receipts (SQL fixture; locks and cascades require MySQL)", () => {
  it("commits the normalized triage and immutable private reviewer without returning identity", async () => {
    const result = await store().write(1, input({ clientRequestId: request.toUpperCase() }), actor, now);
    expect(result).toEqual({ ok: true, status: "triaged", adminNote: "確認しました 🙂", reviewedAt: now.toISOString() });
    expect(fixture.rows(userFeedback)[0]).toMatchObject({ status: "triaged", adminNote: "確認しました 🙂", reviewedByUserId: 7, reviewedAt: now, updatedAt: now });
    expect(fixture.rows(feedbackStatusWrites)).toEqual([expect.objectContaining({ clientRequestId: request, actorDigest: actor.actorDigest,
      payloadHash: expect.stringMatching(/^[0-9a-f]{64}$/), feedbackId: 1, reviewedByUserId: 7, reviewedAt: now })]);
    expect(result).not.toHaveProperty("reviewedByUserId");
  });
  it("returns the exact older result after newer triage and leaves the latest state alone", async () => {
    const first = await store().write(1, input(), actor, now);
    await store().write(1, input({ clientRequestId: randomUUID(), status: "resolved", adminNote: "Fixed" }), actor, later);
    expect(await store().write(1, input(), actor, later)).toEqual(first);
    expect(fixture.rows(feedbackStatusWrites)).toHaveLength(2);
    expect(fixture.rows(userFeedback)[0]).toMatchObject({ status: "resolved", adminNote: "Fixed", reviewedAt: later });
  });
  it.each([undefined, null, "", "   "])("normalizes absent, null and empty notes to the same receipt (%j)", async adminNote => {
    const first = await store().write(1, input({ adminNote }), actor, now);
    expect(first).toMatchObject({ adminNote: null });
    expect(await store().write(1, input({ adminNote: null }), actor, later)).toEqual(first);
  });
  it("refuses changed body, target, actor nonce and account before revealing a historical result", async () => {
    await store().write(1, input(), actor, now);
    for (const candidate of [input({ status: "planned" }), input({ adminNote: "Changed" })]) {
      await expect(store().write(1, candidate, actor, later)).rejects.toMatchObject({ code: "conflict" });
    }
    await expect(store().write(2, input(), actor, later)).rejects.toMatchObject({ code: "conflict" });
    await expect(store().write(1, input(), { ...actor, actorDigest: "b".repeat(64) }, later)).rejects.toMatchObject({ code: "conflict" });
    await expect(store().write(1, input(), { ...actor, account: { userId: 8, canonicalPersonId: 17, verifiedEmail: null } }, later)).rejects.toMatchObject({ code: "conflict" });
    expect(fixture.rows(userFeedback)[1]).toMatchObject({ status: "new" });
    expect(fixture.rows(feedbackStatusWrites)).toHaveLength(1);
  });
  it("returns null for a missing target without recreating a row or receipt", async () => {
    expect(await store().write(99, input(), actor, now)).toBeNull();
    expect(fixture.rows(feedbackStatusWrites)).toEqual([]);
  });
  it.each([
    { clientRequestId: "bad" }, { status: "not_a_status" }, { adminNote: "界".repeat(1001) }, { adminNote: "<script>private</script>" },
    { adminNote: "bad\u0000" }, { reviewedByUserId: 42 },
  ])("rejects malformed or identity-bearing status input (%j)", async patch => {
    await expect(store().write(1, Object.assign(input(), patch), actor, now)).rejects.toMatchObject({ code: "invalid_submission" });
    expect(fixture.rows(feedbackStatusWrites)).toEqual([]);
  });
  it.each(["", "a".repeat(63), "G".repeat(64), "A".repeat(64)])("rejects malformed server nonce digest %s", async actorDigest => {
    await expect(store().write(1, input(), { ...actor, actorDigest }, now)).rejects.toMatchObject({ code: "invalid_submission" });
  });
  it.each([0, -1, 1.5, 2_147_483_648, Number.NaN])("rejects invalid target id %s", async id => {
    await expect(store().write(id, input(), actor, now)).rejects.toMatchObject({ code: "invalid_submission" });
  });
  it("requires a positive authenticated account and a valid application-clock date", async () => {
    await expect(store().write(1, input(), { ...actor, account: null }, now)).rejects.toMatchObject({ code: "identity_required" });
    await expect(store().write(1, input(), { ...actor, account: { userId: 0, canonicalPersonId: null, verifiedEmail: null } }, now)).rejects.toMatchObject({ code: "invalid_submission" });
    for (const date of [new Date(Number.NaN), new Date(created.getTime() - 1)]) {
      await expect(store().write(1, input(), actor, date)).rejects.toMatchObject({ code: "invalid_submission" });
    }
    expect(fixture.rows(feedbackStatusWrites)).toEqual([]);
  });
  it.each(["user_suspended", "user_deleted", "person_suspended", "person_deleted", "person_changed"])("checks %s under the account locks, even for an old retry", async state => {
    await store().write(1, input(), actor, now);
    if (state === "user_suspended") await fixture.db.update(users).set({ suspended: true }).where(eq(users.id, 7));
    if (state === "user_deleted") await fixture.db.delete(users).where(eq(users.id, 7));
    if (state === "person_suspended") await fixture.db.update(canonicalPeople).set({ suspended: true }).where(eq(canonicalPeople.id, 17));
    if (state === "person_deleted") await fixture.db.delete(canonicalPeople).where(eq(canonicalPeople.id, 17));
    if (state === "person_changed") await fixture.db.update(users).set({ canonicalPersonId: null }).where(eq(users.id, 7));
    await expect(store().write(1, input(), actor, later)).rejects.toMatchObject({ code: "account_unavailable" });
    expect(fixture.rows(feedbackStatusWrites)).toHaveLength(1);
  });
  it("rolls back triage on receipt-insert failure and hides raw SQL values", async () => {
    const transaction = fixture.db.transaction;
    const intercepted = vi.spyOn(fixture.db, "transaction").mockImplementation(run => transaction(async tx => {
      const insert = vi.spyOn(tx, "insert").mockImplementation(() => { throw new Error("private SQL, note and nonce"); });
      try { return await run(tx); } finally { insert.mockRestore(); }
    }));
    try { await expect(store().write(1, input(), actor, now)).rejects.toMatchObject({ code: "storage_unavailable", message: "storage_unavailable" }); }
    finally { intercepted.mockRestore(); }
    expect(fixture.rows(userFeedback)[0]).toEqual(target());
    expect(fixture.rows(feedbackStatusWrites)).toEqual([]);
  });
  it.each(["ER_LOCK_DEADLOCK", "ER_DUP_ENTRY"])("retries wrapped %s at most three times", async code => {
    const transaction = vi.spyOn(fixture.db, "transaction").mockRejectedValue(new DrizzleQueryError("private SQL", [], Object.assign(new Error("private"), { code })));
    try {
      await expect(store().write(1, input(), actor, now)).rejects.toMatchObject({ code: "storage_unavailable", message: "storage_unavailable" });
      expect(transaction).toHaveBeenCalledTimes(3);
    } finally { transaction.mockRestore(); }
  });
  it.each(["ER_LOCK_WAIT_TIMEOUT", "ER_NO_SUCH_TABLE", "private ER_LOCK_DEADLOCK text"])("does not retry other failures (%s)", async code => {
    const transaction = vi.spyOn(fixture.db, "transaction").mockRejectedValue(Object.assign(new Error("private"), { code }));
    try {
      await expect(store().write(1, input(), actor, now)).rejects.toMatchObject({ code: "storage_unavailable" });
      expect(transaction).toHaveBeenCalledTimes(1);
    } finally { transaction.mockRestore(); }
  });
});

// Explicitly local, unique disposable schema. The fixture above does not simulate InnoDB locking/FKs.
describe.skipIf(!process.env.E2E_DATABASE_URL)("feedback status real MySQL transactions", () => {
  const databaseName = `feedback_status_${randomUUID().replaceAll("-", "")}`;
  let connection: Connection | null = null, pool: Pool | null = null, database: FeedbackDatabase | null = null;
  const db = () => { if (!database) throw new Error("Local feedback status database unavailable"); return database; };
  const sqlConnection = () => { if (!connection) throw new Error("Local feedback status connection unavailable"); return connection; };
  const sqlTarget = (id: number): typeof userFeedback.$inferInsert => ({ id, publicRef: `FB-${id}`, clientRequestId: randomUUID(),
    actorDigest: "c".repeat(64), payloadHash: "d".repeat(64), feedbackType: "general_feedback", description: "保存された意見", createdAt: created, updatedAt: created });
  beforeAll(async () => {
    const url = new URL(process.env.E2E_DATABASE_URL ?? "mysql://invalid");
    if (url.protocol !== "mysql:" || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) throw new Error("Requires explicit local disposable MySQL");
    const config = { host: url.hostname, port: Number(url.port || 3306), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password), charset: "utf8mb4", timezone: "+00:00" };
    connection = await createConnection({ ...config, multipleStatements: true });
    await connection.query(`CREATE DATABASE \`${databaseName}\``);
    await connection.query(`USE \`${databaseName}\``);
    await connection.query("CREATE TABLE canonicalPeople (id INT PRIMARY KEY,suspended BOOLEAN NOT NULL DEFAULT FALSE); CREATE TABLE users (id INT PRIMARY KEY,canonicalPersonId INT NULL,suspended BOOLEAN NOT NULL DEFAULT FALSE)");
    await connection.query(readFileSync(new URL("../drizzle/deploy/0140_user_feedback.sql", import.meta.url), "utf8"));
    pool = createPool({ ...config, database: databaseName, connectionLimit: 8 });
    database = (await vi.importActual<typeof import("drizzle-orm/mysql2")>("drizzle-orm/mysql2")).drizzle(pool);
  }, 90_000);
  beforeEach(async () => {
    await sqlConnection().query("DELETE FROM userFeedback; DELETE FROM users; DELETE FROM canonicalPeople; INSERT INTO canonicalPeople VALUES (17,FALSE); INSERT INTO users VALUES (7,17,FALSE),(8,17,FALSE)");
    await db().insert(userFeedback).values([sqlTarget(1), sqlTarget(2)]);
  });
  afterAll(async () => {
    await pool?.end();
    if (connection) { try { await connection.query(`DROP DATABASE IF EXISTS \`${databaseName}\``); } finally { await connection.end(); } }
  });
  it("stores exactly one receipt/time for concurrent identical writes across connections", async () => {
    const results = await Promise.all(Array.from({ length: 8 }, (_, index) => createFeedbackStatusStore(db()).write(1, input(), actor, new Date(now.getTime() + index))));
    expect(results.every(result => JSON.stringify(result) === JSON.stringify(results[0]))).toBe(true);
    const receipts = await db().select().from(feedbackStatusWrites);
    expect(receipts).toHaveLength(1);
    expect(receipts[0]?.reviewedAt.toISOString()).toBe(results[0]?.reviewedAt);
    const [row] = await db().select().from(userFeedback).where(eq(userFeedback.id, 1));
    expect(row?.reviewedAt?.toISOString()).toBe(results[0]?.reviewedAt);
  });
  it("keeps historical results exact after later writes and rejects cross-target/account reuse", async () => {
    const status = createFeedbackStatusStore(db()), first = await status.write(1, input(), actor, now);
    await status.write(1, input({ clientRequestId: randomUUID(), status: "resolved", adminNote: "Fixed" }), actor, later);
    expect(await status.write(1, input(), actor, later)).toEqual(first);
    await expect(status.write(2, input(), actor, later)).rejects.toMatchObject({ code: "conflict" });
    await expect(status.write(1, input(), { ...actor, actorDigest: "b".repeat(64) }, later)).rejects.toMatchObject({ code: "conflict" });
    expect(await db().select().from(feedbackStatusWrites)).toHaveLength(2);
  });
  it("serializes a globally reused UUID across distinct targets and authenticated accounts", async () => {
    const alias: FeedbackActor = { actorDigest: "b".repeat(64), account: { userId: 8, canonicalPersonId: null, verifiedEmail: null } };
    await sqlConnection().query("UPDATE users SET canonicalPersonId=NULL WHERE id=8");
    const results = await Promise.allSettled([createFeedbackStatusStore(db()).write(1, input(), actor, now), createFeedbackStatusStore(db()).write(2, input(), alias, later)]);
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter(result => result.status === "rejected")).toEqual([expect.objectContaining({ reason: expect.objectContaining({ code: "conflict" }) })]);
    expect(await db().select().from(feedbackStatusWrites)).toHaveLength(1);
    expect((await db().select().from(userFeedback)).filter(row => row.status === "triaged")).toHaveLength(1);
  });
  it("rolls back the target if MySQL refuses the receipt insert", async () => {
    await sqlConnection().query("CREATE TRIGGER refuse_status BEFORE INSERT ON feedbackStatusWrites FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='private insert refusal'");
    try {
      await expect(createFeedbackStatusStore(db()).write(1, input(), actor, now)).rejects.toMatchObject({ code: "storage_unavailable", message: "storage_unavailable" });
      expect(await db().select().from(feedbackStatusWrites)).toEqual([]);
      const [row] = await db().select().from(userFeedback).where(eq(userFeedback.id, 1));
      expect(row).toMatchObject({ status: "new", adminNote: null, reviewedByUserId: null, reviewedAt: null, updatedAt: created });
    } finally { await sqlConnection().query("DROP TRIGGER refuse_status"); }
  });
  it("cascades private receipts on erasure and never recreates an erased target/result", async () => {
    await createFeedbackStatusStore(db()).write(1, input(), actor, now);
    await db().delete(userFeedback).where(eq(userFeedback.id, 1));
    expect(await db().select().from(feedbackStatusWrites)).toEqual([]);
    expect(await createFeedbackStatusStore(db()).write(1, input(), actor, later)).toBeNull();
    expect(await db().select().from(feedbackStatusWrites)).toEqual([]);
    expect(await db().select().from(userFeedback).where(eq(userFeedback.id, 1))).toEqual([]);
  });
  it.each(["users", "canonicalPeople"])("observes committed access suspension while waiting for the %s row lock", async table => {
    if (!pool) throw new Error("Local feedback status pool unavailable");
    const erasure = await pool.getConnection();
    try {
      await erasure.beginTransaction();
      await erasure.query(table === "users" ? "UPDATE users SET suspended=TRUE WHERE id=7" : "UPDATE canonicalPeople SET suspended=TRUE WHERE id=17");
      const pending = expect(createFeedbackStatusStore(db()).write(1, input(), actor, now)).rejects.toMatchObject({ code: "account_unavailable" });
      await erasure.commit();
      await pending;
      expect(await db().select().from(feedbackStatusWrites)).toEqual([]);
    } finally { await erasure.rollback(); erasure.release(); }
  });
});
