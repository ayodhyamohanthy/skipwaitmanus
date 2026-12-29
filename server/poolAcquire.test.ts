// PERF-company-access-2s: a request that waits for a pooled connection costs the wait, not the query, so it takes the
// same time however much the query reads. These tests pin the measurement: the gap between a queued request and the
// connection it is given, warned about and never enforced.
import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import { watchPoolAcquire } from "./db";

class FakePool extends EventEmitter {}

describe("pool acquire timing", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("warns with the wait, not with the query time, when a queued request waits too long", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const pool = new FakePool();
    watchPoolAcquire(pool, 50);
    let now = 1_000;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    pool.emit("enqueue");
    now = 1_040;
    pool.emit("acquire");
    expect(warn).not.toHaveBeenCalled();
    now = 1_041;
    pool.emit("enqueue");
    now = 1_241;
    pool.emit("acquire");
    expect(warn).toHaveBeenCalledWith("[slow-pool-acquire] 200ms");
  });

  it("says nothing for an acquire with no queued request of its own", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const pool = new FakePool();
    watchPoolAcquire(pool, 0);
    pool.emit("acquire");
    expect(warn).not.toHaveBeenCalled();
  });

  it("never throws out of a pool event", () => {
    const pool = new FakePool();
    watchPoolAcquire(pool, 0);
    expect(() => { pool.emit("enqueue"); pool.emit("acquire"); }).not.toThrow();
  });
});
