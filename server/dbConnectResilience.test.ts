// The connection path behind every route: a cold container opening its MySQL pool. These pin the three properties
// the fix relies on, none of which the inherited mysql2 defaults gave us: the whole pool is opened at boot, a
// connection attempt that fails is tried once more, and a query error is never replayed.
import { describe, expect, it, vi } from "vitest";
import { DB_CONNECT_TIMEOUT_MS, isConnectError, resilientPool, retryOnceOnConnectError, warmPool } from "./db";

describe("database connection resilience", () => {
  it("opens every connection the pool may hold at boot", async () => {
    const query = vi.fn(() => Promise.resolve([[{ 1: 1 }], []]));
    await warmPool({ query }, 10);
    expect(query).toHaveBeenCalledTimes(10);
    expect(query).toHaveBeenCalledWith("SELECT 1");
  });

  it("never lets a failed warm-up fail startup", async () => {
    const query = vi.fn(() => Promise.reject(Object.assign(new Error("connect timed out"), { code: "ETIMEDOUT" })));
    await expect(warmPool({ query }, 3)).resolves.toBeUndefined();
    expect(query).toHaveBeenCalledTimes(3);
  });

  it("retries once when a connection attempt times out, and only then", async () => {
    const timeout = Object.assign(new Error("connect ETIMEDOUT"), { code: "ETIMEDOUT" });
    const attempts = vi.fn().mockRejectedValueOnce(timeout).mockResolvedValueOnce("connected");
    await expect(retryOnceOnConnectError(attempts)).resolves.toBe("connected");
    expect(attempts).toHaveBeenCalledTimes(2);

    const refused = Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" });
    const twice = vi.fn().mockRejectedValue(refused);
    await expect(retryOnceOnConnectError(twice)).rejects.toBe(refused);
    expect(twice).toHaveBeenCalledTimes(2);
  });

  it("does not replay a query error, and does not treat one as a connection failure", async () => {
    const duplicate = Object.assign(new Error("Duplicate entry"), { code: "ER_DUP_ENTRY" });
    const run = vi.fn().mockRejectedValue(duplicate);
    await expect(retryOnceOnConnectError(run)).rejects.toBe(duplicate);
    expect(run).toHaveBeenCalledTimes(1);
    expect(isConnectError(duplicate)).toBe(false);
    expect(isConnectError(Object.assign(new Error("x"), { code: "ETIMEDOUT" }))).toBe(true);
    expect(isConnectError(new Error("no code"))).toBe(false);
  });

  it("carries the retry through the pool methods drizzle uses, and leaves the rest alone", async () => {
    const timeout = Object.assign(new Error("connect ETIMEDOUT"), { code: "ETIMEDOUT" });
    const query = vi.fn().mockRejectedValueOnce(timeout).mockResolvedValueOnce([{ id: 1 }]);
    const getConnection = vi.fn().mockResolvedValue({ id: "connection" });
    const pool = resilientPool({ query, execute: vi.fn(), getConnection, end: vi.fn() });

    await expect(pool.query("SELECT 1")).resolves.toEqual([{ id: 1 }]);
    expect(query).toHaveBeenCalledTimes(2);
    await expect(pool.getConnection()).resolves.toEqual({ id: "connection" });
    expect(getConnection).toHaveBeenCalledTimes(1);
    // The handshake budget is ours, not an inherited default.
    expect(DB_CONNECT_TIMEOUT_MS).toBe(5_000);
  });
});
