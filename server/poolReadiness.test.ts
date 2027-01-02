import { describe, expect, it, vi } from "vitest";
import { POOL_READY_MAX_WAIT_MS, POOL_READY_STEP_MS, poolReadyLogLine, waitForPoolReadiness, type PoolHeadroom } from "./poolReadiness";

// POOL-READY-GATE (2 Jan 2027): the gate that stops a replayed jobs tick from opening a fresh container's pool with a
// bulk sweep. These tests drive the clock and the pool reading, so the wait is proved in milliseconds rather than in
// the thirty seconds the real one may take.

/** A clock that advances only when the gate sleeps, so a bounded wait is proved without spending it. */
function fakeClock(start = 1_000_000) {
  let now = start;
  const sleeps: number[] = [];
  return {
    now: () => now,
    sleeps,
    sleep: async (ms: number) => { sleeps.push(ms); now += ms; },
  };
}

const headroom = (free: number, total: number, queued = 0): PoolHeadroom => ({ free, total, queued });

describe("waitForPoolReadiness", () => {
  it("does not wait at all when the pool already holds a free connection", async () => {
    const clock = fakeClock();
    const result = await waitForPoolReadiness({ read: () => headroom(2, 10), now: clock.now, sleep: clock.sleep });
    expect(result).toEqual({ outcome: "ready", waitedMs: 0, checks: 1, headroom: headroom(2, 10) });
    expect(clock.sleeps).toEqual([]);
  });

  it("waits in short increments while the pool has no free connection and runs once one appears", async () => {
    const clock = fakeClock();
    const readings = [headroom(0, 0), headroom(0, 0), headroom(1, 10, 0)];
    let index = 0;
    const read = vi.fn(() => readings[Math.min(index++, readings.length - 1)]!);
    const result = await waitForPoolReadiness({ read, now: clock.now, sleep: clock.sleep });
    expect(result.outcome).toBe("ready");
    expect(result.checks).toBe(3);
    expect(result.waitedMs).toBe(2 * POOL_READY_STEP_MS);
    expect(clock.sleeps).toEqual([POOL_READY_STEP_MS, POOL_READY_STEP_MS]);
    expect(read).toHaveBeenCalledTimes(3);
  });

  it("runs anyway after thirty seconds with no free connection, and never sleeps past the bound", async () => {
    const clock = fakeClock();
    const result = await waitForPoolReadiness({ read: () => headroom(0, 3), now: clock.now, sleep: clock.sleep });
    expect(result.outcome).toBe("timeout");
    expect(result.waitedMs).toBe(POOL_READY_MAX_WAIT_MS);
    expect(result.headroom).toEqual(headroom(0, 3));
    expect(clock.sleeps.reduce((sum, ms) => sum + ms, 0)).toBe(POOL_READY_MAX_WAIT_MS);
    expect(clock.sleeps.every(ms => ms <= POOL_READY_STEP_MS)).toBe(true);
    expect(result.checks).toBeGreaterThan(1);
  });

  it("does not wait when the pool cannot be read: a number that does not exist is not a pool that is empty", async () => {
    const clock = fakeClock();
    const result = await waitForPoolReadiness({ read: () => null, now: clock.now, sleep: clock.sleep });
    expect(result).toEqual({ outcome: "unreadable", waitedMs: 0, checks: 1, headroom: null });
    expect(clock.sleeps).toEqual([]);
  });

  it("treats a reading that throws as unreadable instead of failing the tick", async () => {
    const clock = fakeClock();
    const result = await waitForPoolReadiness({ read: () => { throw new Error("pool internals moved"); }, now: clock.now, sleep: clock.sleep });
    expect(result.outcome).toBe("unreadable");
    expect(clock.sleeps).toEqual([]);
  });

  it("honours a shorter bound and a custom step", async () => {
    const clock = fakeClock();
    const result = await waitForPoolReadiness({ read: () => headroom(0, 0), now: clock.now, sleep: clock.sleep, maxWaitMs: 1_000, stepMs: 400 });
    expect(result.outcome).toBe("timeout");
    expect(result.waitedMs).toBe(1_000);
    expect(clock.sleeps).toEqual([400, 400, 200]);
  });
});

describe("poolReadyLogLine", () => {
  it("prints one line with the outcome, the wait, the counters and the process identity", () => {
    const line = poolReadyLogLine({ outcome: "timeout", waitedMs: 30_000, checks: 120, headroom: headroom(0, 3) }, "sweeps");
    expect(line).toMatch(/^\[pool-ready\] outcome=timeout waited_ms=30000 checks=120 free=0 total=3 queued=0 scope=sweeps pid=\d+ uptime_ms=\d+$/);
  });

  it("says unknown rather than zero when no pool could be read", () => {
    const line = poolReadyLogLine({ outcome: "unreadable", waitedMs: 0, checks: 1, headroom: null });
    expect(line).toMatch(/^\[pool-ready\] outcome=unreadable waited_ms=0 checks=1 free=unknown total=unknown queued=unknown pid=\d+ uptime_ms=\d+$/);
  });
});
