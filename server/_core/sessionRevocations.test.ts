import { beforeEach, describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/mysql-proxy";

const mocks = vi.hoisted(() => ({ getDb: vi.fn<() => Promise<ReturnType<typeof drizzle> | null>>() }));
vi.mock("../db", () => mocks);
const push = vi.hoisted(() => ({ revokePushBindingsTx: vi.fn<(input: unknown) => Promise<number>>() }));
vi.mock("../pushNotificationStore", () => ({ revokePushBindingsTx: push.revokePushBindingsTx }));
import { isSessionChainRevoked, revokeSessionChain } from "./sessionRevocations";
import { isPoolQueueFull } from "../poolQueueFull";

type Receipt = { sessionChainId: string; userId: number; revokedAt: string; reason: string };
const CHAIN = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const AT = new Date("2026-12-07T12:00:00.123Z");
const input = () => ({ sessionChainId: CHAIN, userId: 7, revokedAt: new Date(AT) });
const rows = new Map<string, Receipt>();
const queries: Array<{ query: string; params: Array<string | number | Date | null> }> = [];
let failRead = false;
let poolFull = false;
let failWrite = false;
let loseWriteResponse = false;
const providerError = () => new Error("database secret-token person@example.test query details");

// The real Drizzle MySQL builder executes against a SQL transport fixture.
// Receipts live at that transport boundary, never in the implementation under test.
const rootDatabase = drizzle(async (query: string, params: Array<string | number | Date | null>) => {
  queries.push({ query, params });
  if (query.startsWith("select `canonicalPersonId` from `users`")) {
    const userId = params[0];
    return { rows: [[userId === 7 ? 70 : 80]] };
  }
  if (query.startsWith("insert into `sessionRevocations`")) {
    if (failWrite) throw providerError();
    const [sessionChainId, userId, revokedAt, reason] = params;
    if (typeof sessionChainId !== "string" || typeof userId !== "number" || typeof revokedAt !== "string" || typeof reason !== "string") throw new Error("INVALID_SQL_FIXTURE_INPUT");
    if (!rows.has(sessionChainId)) rows.set(sessionChainId, { sessionChainId, userId, revokedAt, reason });
    if (loseWriteResponse) throw providerError();
    return { rows: [{ insertId: 0, affectedRows: 1 }] };
  }
  if (query.startsWith("select `userId` from `sessionRevocations`")) {
    if (poolFull) throw new Error("Queue limit reached.");
    if (failRead) throw providerError();
    const chain = params[0];
    const row = typeof chain === "string" ? rows.get(chain) : undefined;
    return { rows: row ? [[row.userId]] : [] };
  }
  throw new Error("UNEXPECTED_SQL_FIXTURE_QUERY");
});
// mysql-proxy has no transaction(); this fixture supplies one that runs the work
// on the same real SQL builder so the logout receipt and push revocation share a tx.
const database = {
  select: rootDatabase.select.bind(rootDatabase),
  insert: rootDatabase.insert.bind(rootDatabase),
  update: rootDatabase.update.bind(rootDatabase),
  delete: rootDatabase.delete.bind(rootDatabase),
  transaction: async <T>(work: (tx: typeof rootDatabase) => Promise<T>): Promise<T> => work(rootDatabase),
} as unknown as ReturnType<typeof drizzle>;

beforeEach(() => {
  rows.clear(); queries.length = 0;
  failRead = false; poolFull = false; failWrite = false; loseWriteResponse = false;
  push.revokePushBindingsTx.mockReset().mockResolvedValue(0);
  mocks.getDb.mockReset(); mocks.getDb.mockResolvedValue(database);
});

describe("durable session-chain revocations", () => {
  it("writes only the frozen receipt fields through parameterized SQL, then verifies ownership", async () => {
    await revokeSessionChain(input());
    expect(rows.get(CHAIN)).toEqual({ sessionChainId: CHAIN, userId: 7, revokedAt: "2026-12-07 12:00:00.123", reason: "logout" });
    const receiptQueries = queries.filter(({ query }) => !query.startsWith("select `canonicalPersonId` from `users`"));
    expect(receiptQueries).toHaveLength(2);
    expect(receiptQueries[0]?.query).toContain("on duplicate key update `sessionChainId` = `sessionRevocations`.`sessionChainId`");
    expect(receiptQueries[0]?.params).toEqual([CHAIN, 7, "2026-12-07 12:00:00.123", "logout"]);
    expect(receiptQueries[0]?.query).not.toContain(CHAIN);
    expect(receiptQueries[1]?.params).toEqual([CHAIN, 1]);
    expect(push.revokePushBindingsTx).toHaveBeenCalledWith(expect.anything(), {
      canonicalPersonId: 70, sessionChainId: CHAIN, recipientUserId: 7, now: AT,
    });
  });

  it("cancels this device's push binding before committing the logout receipt, and writes no receipt if cancellation fails", async () => {
    push.revokePushBindingsTx.mockRejectedValueOnce(new Error("database secret-token person@example.test"));
    await expect(revokeSessionChain(input())).rejects.toThrow(/^SESSION_REVOCATION_WRITE_FAILED$/);
    expect(rows.size).toBe(0);
    expect(queries.some(({ query }) => query.startsWith("insert into `sessionRevocations`"))).toBe(false);
    expect(push.revokePushBindingsTx).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ sessionChainId: CHAIN, recipientUserId: 7 }));
  });

  it("reads the durable table every time instead of caching an absent or present receipt", async () => {
    expect(await isSessionChainRevoked(CHAIN)).toBe(false);
    await revokeSessionChain(input());
    expect(await isSessionChainRevoked(CHAIN)).toBe(true);
    rows.delete(CHAIN);
    expect(await isSessionChainRevoked(CHAIN)).toBe(false);
    expect(queries.filter(({ query }) => query.includes("`sessionRevocations`")).length).toBe(5);
  });

  it("repeats the same owner's write without changing its original timestamp or reason", async () => {
    await revokeSessionChain(input());
    const original = { ...rows.get(CHAIN) };
    await revokeSessionChain({ ...input(), revokedAt: new Date(AT.getTime() + 1000) });
    expect(rows.get(CHAIN)).toEqual(original);
  });

  it("never overwrites or reports success for another owner's chain", async () => {
    await revokeSessionChain(input());
    const original = { ...rows.get(CHAIN) };
    await expect(revokeSessionChain({ ...input(), userId: 8 })).rejects.toThrow(/^SESSION_REVOCATION_OWNER_CONFLICT$/);
    expect(rows.get(CHAIN)).toEqual(original);
  });

  it("recovers an uncertain write by retrying the same receipt without changing it", async () => {
    loseWriteResponse = true;
    await expect(revokeSessionChain(input())).rejects.toThrow(/^SESSION_REVOCATION_WRITE_FAILED$/);
    const original = { ...rows.get(CHAIN) };
    loseWriteResponse = false;
    await revokeSessionChain({ ...input(), revokedAt: new Date(AT.getTime() + 1000) });
    expect(rows.get(CHAIN)).toEqual(original);
  });

  it("refuses a failed read with only a closed error code", async () => {
    failRead = true;
    await expect(isSessionChainRevoked(CHAIN)).rejects.toThrow(/^SESSION_REVOCATION_READ_FAILED$/);
  });

  it("keeps a full request-pool queue refusal distinguishable, so the session check can retry it (BUG-8041)", async () => {
    poolFull = true;
    const thrown = await isSessionChainRevoked(CHAIN).catch((error: unknown) => error);
    expect(isPoolQueueFull(thrown)).toBe(true);
  });

  it("refuses failed writes and failed ownership readback without exposing provider details", async () => {
    failWrite = true;
    await expect(revokeSessionChain(input())).rejects.toThrow(/^SESSION_REVOCATION_WRITE_FAILED$/);
    expect(rows.size).toBe(0);
    failWrite = false; failRead = true;
    await expect(revokeSessionChain(input())).rejects.toThrow(/^SESSION_REVOCATION_WRITE_FAILED$/);
  });

  it.each(["missing", "rejected"])("refuses both operations when the database is %s", async outcome => {
    if (outcome === "missing") mocks.getDb.mockResolvedValue(null);
    else mocks.getDb.mockRejectedValue(providerError());
    await expect(isSessionChainRevoked(CHAIN)).rejects.toThrow(/^SESSION_REVOCATION_UNAVAILABLE$/);
    await expect(revokeSessionChain(input())).rejects.toThrow(/^SESSION_REVOCATION_UNAVAILABLE$/);
    expect(queries).toHaveLength(0);
  });

  it.each(["", "not-a-uuid", CHAIN.toUpperCase(), "00000000-0000-0000-0000-000000000000", "7c9e6679-7425-90de-944b-e07fc1f90ae7"])("rejects invalid chain %j before accessing the database", async sessionChainId => {
    await expect(isSessionChainRevoked(sessionChainId)).rejects.toThrow(/^SESSION_REVOCATION_INVALID_INPUT$/);
    await expect(revokeSessionChain({ ...input(), sessionChainId })).rejects.toThrow(/^SESSION_REVOCATION_INVALID_INPUT$/);
    expect(mocks.getDb).not.toHaveBeenCalled();
  });

  it.each([0, -1, 1.5, 2_147_483_648, NaN])("rejects invalid owner %j", async userId => {
    await expect(revokeSessionChain({ ...input(), userId })).rejects.toThrow(/^SESSION_REVOCATION_INVALID_INPUT$/);
    expect(mocks.getDb).not.toHaveBeenCalled();
  });

  it.each([new Date(NaN), new Date("0999-12-31T23:59:59.999Z"), new Date("+010000-01-01T00:00:00.000Z")])("rejects a timestamp outside DATETIME(3) %j", async revokedAt => {
    await expect(revokeSessionChain({ ...input(), revokedAt })).rejects.toThrow(/^SESSION_REVOCATION_INVALID_INPUT$/);
    expect(mocks.getDb).not.toHaveBeenCalled();
  });
});
