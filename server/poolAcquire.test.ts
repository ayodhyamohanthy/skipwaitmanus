// PERF-company-access-2s: a request that waits for a pooled connection costs the wait, not the query, so it takes the
// same time however much the query reads. These tests pin the measurement: the gap between a queued request and the
// connection it is given, warned about and never enforced.
import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import { watchPoolAcquire } from "./db";
import { rememberPoolFacts, resetPoolFactsForTests } from "./poolFacts";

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
    // POOL-headroom-facts (30 Dec 2026): the wait now travels with the pool's own counters and the last server-side
    // read of the ceiling and the peak, so a slow acquire says whether the queue was the pool or the database.
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toMatch(/^\[slow-pool-acquire\] 200ms pid=\S+ uptime_ms=\S+ local_total=unknown local_free=unknown local_queued=unknown max_connections=\S+ threads_connected=\S+ max_used_connections=\S+ facts_age_ms=\S+$/);
  });

  it("says nothing for an acquire with no queued request of its own", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const pool = new FakePool();
    watchPoolAcquire(pool, 0);
    pool.emit("acquire");
    expect(warn).not.toHaveBeenCalled();
  });

  it("carries the pool's own counters and the remembered server facts when it has them", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const pool = Object.assign(new FakePool(), { pool: { _allConnections: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], _freeConnections: [], _connectionQueue: [1, 2, 3] } });
    rememberPoolFacts({ maxConnections: "151", threadsConnected: "41", maxUsedConnections: "44" }, Date.now());
    watchPoolAcquire(pool, 0);
    pool.emit("enqueue");
    pool.emit("acquire");
    expect(String(warn.mock.calls[0][0])).toMatch(/^\[slow-pool-acquire\] \d+ms pid=\d+ uptime_ms=\d+ local_total=10 local_free=0 local_queued=3 max_connections=151 threads_connected=41 max_used_connections=44 facts_age_ms=\d+$/);
    resetPoolFactsForTests();
  });

  it("never throws out of a pool event", () => {
    const pool = new FakePool();
    watchPoolAcquire(pool, 0);
    expect(() => { pool.emit("enqueue"); pool.emit("acquire"); }).not.toThrow();
  });
});
