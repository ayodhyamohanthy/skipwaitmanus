import { eq, getTableColumns } from "drizzle-orm";
import type { MySqlTable } from "drizzle-orm/mysql-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { directMessageNotificationOutbox, directMessageQuotaWindows, messages, notifications, profiles, referralRequests, referralTransitionEvents, userBlocks, userFollows, users } from "../drizzle/schema";
import { createInMemoryDrizzle, type Row } from "./inMemoryDrizzle.testkit";
import { DirectMessageUnavailableError, listDmThread, listDmThreads, sendDirectMessage } from "./db";
import { blockedDmDigestSenders } from "./dmNotificationDigest";

/*
 * DM-block-enforcement (D-600000000000): a block (userBlocks, either direction)
 * hides both people everywhere, including direct messages. The DM store must
 * refuse a blocked pair's send before any write, hide the thread for both
 * sides, mark nothing read while blocked, unblock again when the block lifts,
 * and fail open (logged and reported with the area) when the block lookup
 * itself fails. Real server/db.ts calls over the in-memory database, as
 * server/db.blockDelivery.test.ts does.
 */

const mocks = vi.hoisted(() => ({ drizzle: vi.fn(), createPool: vi.fn(), capture: vi.fn() }));
vi.mock("drizzle-orm/mysql2", () => ({ drizzle: mocks.drizzle }));
vi.mock("mysql2/promise", () => ({ createPool: mocks.createPool }));
vi.mock("./sentry", async importOriginal => ({ ...(await importOriginal<typeof import("./sentry")>()), captureServerError: mocks.capture }));
vi.mock("./referralTitle", async importOriginal => ({ ...(await importOriginal<typeof import("./referralTitle")>()), resolveReferralRoleTitle: vi.fn(async () => null) }));

const SENDER = 7;
const BLOCKED = 22;
const FRIEND = 33;
const HOUR_MS = 60 * 60 * 1000;

const store = createInMemoryDrizzle();
const full = (table: MySqlTable, values: Row): Row => ({ ...Object.fromEntries(Object.keys(getTableColumns(table)).map(key => [key, null])), ...values });
const person = (id: number, name: string, email: string): Row => full(users, { id, openId: `user-${id}`, name, email, suspended: false, canonicalPersonId: null });
const follow = (id: number, followerUserId: number, followingUserId: number): Row => full(userFollows, { id, followerUserId, followingUserId, createdAt: new Date(Date.now() - HOUR_MS) });
const dm = (id: number, senderId: number, recipientId: number, over: Row = {}): Row => full(messages, { id, senderId, recipientId, body: `message ${id}`, referralRequestId: null, idempotencyKey: null, requestFingerprint: null, readAt: null, createdAt: new Date(Date.now() - HOUR_MS), ...over });

function seed(options: { messages?: readonly Row[]; follows?: readonly Row[] } = {}) {
  store.reset([
    [users, [person(SENDER, "Avery Example", "avery@example.com"), person(BLOCKED, "Riya Referrer", "riya@example.com"), person(FRIEND, "Colin Colleague", "colin@example.com")]],
    [profiles, []],
    [referralRequests, []],
    [referralTransitionEvents, []],
    [messages, [...(options.messages ?? [])]],
    [notifications, []],
    [directMessageQuotaWindows, []],
    [directMessageNotificationOutbox, []],
    [userBlocks, []],
    [userFollows, [...(options.follows ?? [follow(1, SENDER, BLOCKED), follow(2, BLOCKED, SENDER), follow(3, SENDER, FRIEND), follow(4, FRIEND, SENDER)])]],
  ]);
}

/** `blocker` blocks `blocked`; either direction must stop direct messages. */
const blockPair = async (blocker: number, blocked: number) => {
  await store.db.insert(userBlocks).values({ blockerUserId: blocker, blockedUserId: blocked, reason: null, createdAt: new Date() });
};

const send = (from: number, to: number, key = "dm-block-key-00000001", body = "Hello there") => sendDirectMessage(from, to, body, key);

const expectNothingWritten = () => {
  expect(store.rows(messages)).toEqual([]);
  expect(store.rows(notifications)).toEqual([]);
  expect(store.rows(directMessageNotificationOutbox)).toEqual([]);
  expect(store.rows(directMessageQuotaWindows)).toEqual([]);
};

/** A failed lookup is fail-open, never silent: logged and reported to Sentry with the path that skipped it. */
const expectReportedLookupFailure = (area: string) => {
  expect(mocks.capture).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringMatching(/userBlocks/) }), expect.objectContaining({ area }));
};

beforeEach(() => {
  vi.stubEnv("DATABASE_URL", "mysql://fixture:fixture@localhost/fixture");
  mocks.createPool.mockResolvedValue({});
  mocks.drizzle.mockReturnValue(store.db);
  mocks.capture.mockClear();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

const DIRECTIONS = [
  ["the recipient blocked the sender", BLOCKED, SENDER],
  ["the sender blocked the recipient", SENDER, BLOCKED],
] as const;

describe("sendDirectMessage enforces the block rule", () => {
  it.each(DIRECTIONS)("refuses when %s with the neutral member sentence and writes nothing", async (_label, blocker, blocked) => {
    seed();
    await blockPair(blocker, blocked);
    await expect(send(SENDER, BLOCKED)).rejects.toBeInstanceOf(DirectMessageUnavailableError);
    await expect(send(SENDER, BLOCKED)).rejects.toThrow("This member is not available");
    expectNothingWritten();
  });

  it("still sends for an unblocked pair (control)", async () => {
    seed();
    const result = await send(SENDER, FRIEND, "dm-block-key-00000002");
    expect(result.replayed).toBe(false);
    expect(store.rows(messages)).toHaveLength(1);
    expect(store.rows(notifications)).toHaveLength(1);
    expect(store.rows(notifications)[0]).toMatchObject({ userId: FRIEND, kind: "message_new" });
    expect(store.rows(directMessageNotificationOutbox)).toHaveLength(1);
  });

  it("keeps an idempotent replay of a message sent before the block as a replay", async () => {
    seed();
    const first = await send(SENDER, BLOCKED, "dm-block-key-00000003", "Sent before the block");
    await blockPair(BLOCKED, SENDER);
    const replay = await send(SENDER, BLOCKED, "dm-block-key-00000003", "Sent before the block");
    expect(replay).toEqual({ id: first.id, replayed: true });
    expect(store.rows(messages)).toHaveLength(1);
  });

  it("fails open and reports the dm_send area when the block lookup fails", async () => {
    seed();
    await blockPair(BLOCKED, SENDER);
    store.failReads(userBlocks);
    const result = await send(SENDER, BLOCKED, "dm-block-key-00000004");
    expect(result.replayed).toBe(false);
    expect(store.rows(messages)).toHaveLength(1);
    expectReportedLookupFailure("dm_send");
  });
});

describe("listDmThreads hides blocked counterparts from both sides", () => {
  it("omits the blocked counterpart for the sender and the blocked person, and keeps other threads", async () => {
    seed({ messages: [dm(1, SENDER, BLOCKED), dm(2, BLOCKED, SENDER), dm(3, SENDER, FRIEND), dm(4, BLOCKED, FRIEND)] });
    await blockPair(BLOCKED, SENDER);
    expect((await listDmThreads(SENDER)).map(thread => thread.counterpartUserId)).toEqual([FRIEND]);
    expect((await listDmThreads(BLOCKED)).map(thread => thread.counterpartUserId)).toEqual([FRIEND]);
    expect((await listDmThreads(FRIEND)).map(thread => thread.counterpartUserId).sort()).toEqual([SENDER, BLOCKED].sort());
  });

  it("shows the thread again once the block is removed", async () => {
    seed({ messages: [dm(1, SENDER, BLOCKED)] });
    await blockPair(BLOCKED, SENDER);
    expect(await listDmThreads(SENDER)).toEqual([]);
    await store.db.delete(userBlocks).where(eq(userBlocks.blockerUserId, BLOCKED));
    expect((await listDmThreads(SENDER)).map(thread => thread.counterpartUserId)).toEqual([BLOCKED]);
  });

  it("fails open and reports the dm_threads area when the block lookup fails", async () => {
    seed({ messages: [dm(1, SENDER, BLOCKED), dm(3, SENDER, FRIEND)] });
    await blockPair(BLOCKED, SENDER);
    store.failReads(userBlocks);
    expect((await listDmThreads(SENDER)).map(thread => thread.counterpartUserId).sort()).toEqual([BLOCKED, FRIEND].sort());
    expectReportedLookupFailure("dm_threads");
  });
});

describe("listDmThread hides a blocked pair's thread and marks nothing read", () => {
  it.each(DIRECTIONS)("returns undefined and leaves messages unread when %s", async (_label, blocker, blocked) => {
    seed({ messages: [dm(1, BLOCKED, SENDER), dm(2, SENDER, BLOCKED)] });
    await blockPair(blocker, blocked);
    expect(await listDmThread(SENDER, BLOCKED)).toBeUndefined();
    expect(store.rows(messages).every(row => row.readAt === null)).toBe(true);
  });

  it("serves an unblocked thread and marks its incoming messages read (control)", async () => {
    seed({ messages: [dm(1, FRIEND, SENDER), dm(2, SENDER, FRIEND)] });
    const thread = await listDmThread(SENDER, FRIEND);
    expect(thread?.counterpartUserId).toBe(FRIEND);
    expect(thread?.messages).toHaveLength(2);
    expect(store.rows(messages).find(row => row.id === 1)?.readAt).not.toBeNull();
  });

  it("fails open and reports the dm_thread area when the block lookup fails", async () => {
    seed({ messages: [dm(1, BLOCKED, SENDER)] });
    await blockPair(BLOCKED, SENDER);
    store.failReads(userBlocks);
    expect(await listDmThread(SENDER, BLOCKED)).toMatchObject({ counterpartUserId: BLOCKED });
    expectReportedLookupFailure("dm_thread");
  });
});

describe("blockedDmDigestSenders (the digest default lookup)", () => {
  it("returns the blocked senders, and fails open with the dm_digest area when the lookup fails", async () => {
    seed();
    await blockPair(BLOCKED, SENDER);
    expect(Array.from(await blockedDmDigestSenders(SENDER, [BLOCKED, FRIEND]))).toEqual([BLOCKED]);
    store.failReads(userBlocks);
    expect(Array.from(await blockedDmDigestSenders(SENDER, [BLOCKED]))).toEqual([]);
    expectReportedLookupFailure("dm_digest");
  });
});
