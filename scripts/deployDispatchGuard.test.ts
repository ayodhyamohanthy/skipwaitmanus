import { describe, expect, it } from "vitest";
import { DEPLOY_PENDING_BLOCK_MS, deployQueueBlocked } from "./deployDispatchGuard.mjs";

const NOW = Date.parse("2026-12-20T17:00:00Z");
const minutesAgo = minutes => new Date(NOW - minutes * 60_000).toISOString();

describe("one dispatch guard for every path that can dispatch a deploy", () => {
  it("does not block when nothing is queued or running", () => {
    expect(deployQueueBlocked([], NOW)).toMatchObject({ blocked: false });
    expect(deployQueueBlocked([{ id: 1, status: "completed", created_at: minutesAgo(30) }], NOW).blocked).toBe(false);
  });

  it("blocks when a run is queued, pending, waiting or in progress", () => {
    for (const status of ["queued", "pending", "waiting", "in_progress"]) {
      const result = deployQueueBlocked([{ id: 7, status, created_at: minutesAgo(2) }], NOW);
      expect(result.blocked, status).toBe(true);
      expect(result.reason).toContain("7");
    }
  });

  it("lets one dispatch through when the pending run is older than the window, and says why", () => {
    const stale = new Date(NOW - DEPLOY_PENDING_BLOCK_MS - 60_000).toISOString();
    const result = deployQueueBlocked([{ id: 9, status: "pending", created_at: stale }], NOW);
    expect(result.blocked).toBe(false);
    expect(result.stale).toBe(true);
    expect(result.reason).toContain("past the 20-minute window");
  });

  it("judges staleness on the oldest active run, not the newest", () => {
    const runs = [
      { id: 1, status: "pending", created_at: new Date(NOW - DEPLOY_PENDING_BLOCK_MS - 60_000).toISOString() },
      { id: 2, status: "queued", created_at: minutesAgo(1) },
    ];
    const result = deployQueueBlocked(runs, NOW);
    expect(result.stale).toBe(true);
    expect(result.reason).toContain("run 1");
  });
});

describe("the stale window never costs a queued deploy its slot", () => {
  // 2 Jan 2027, verbatim from the Deploy API runs: 53268800212 in progress since 07:54:01Z, 53269067322 pending
  // since 07:56:48Z for c1b0b9db (its push CI, 53264907134, concluded success at 07:42:54Z), and the dispatch
  // 53270929761 created at 08:15:10Z that cancelled it at 08:15:13Z with 0 jobs.
  const DISPATCH = Date.parse("2027-01-02T08:15:10Z");
  const stuck = { id: 53268800212, status: "in_progress", created_at: "2027-01-02T07:54:01Z", head_sha: "59aa7c39cb3ba102a9fd758a221a83078f24ec10" };
  const queued = { id: 53269067322, status: "pending", created_at: "2027-01-02T07:56:48Z", head_sha: "c1b0b9db0f009bf6a9b04d5bfd2d654ba99335b2" };

  it("blocks while a pending run for a qualified head waits behind the stuck run", () => {
    const result = deployQueueBlocked([stuck, queued], DISPATCH, DEPLOY_PENDING_BLOCK_MS, { qualifiedHeads: [queued.head_sha] });
    expect(result.blocked).toBe(true);
    expect(result.stale).toBe(false);
    expect(result.reason).toContain("53269067322");
    expect(result.reason).toContain("c1b0b9db0");
  });

  it("still allows one dispatch when no pending run waits for a qualified head", () => {
    const result = deployQueueBlocked([stuck], DISPATCH, DEPLOY_PENDING_BLOCK_MS, { qualifiedHeads: [queued.head_sha] });
    expect(result.blocked).toBe(false);
    expect(result.stale).toBe(true);
    expect(result.reason).toContain("53268800212");
  });

  it("still allows one dispatch when the waiting run is for a head that has not qualified", () => {
    const result = deployQueueBlocked([stuck, queued], DISPATCH, DEPLOY_PENDING_BLOCK_MS, { qualifiedHeads: [stuck.head_sha] });
    expect(result.blocked).toBe(false);
    expect(result.stale).toBe(true);
  });

  it("still allows one dispatch when the waiting run is itself past the window, so a stuck queue cannot wedge deploys", () => {
    const runs = [
      { id: 1, status: "in_progress", created_at: minutesAgo(40), head_sha: "a".repeat(40) },
      { id: 2, status: "pending", created_at: minutesAgo(25), head_sha: "b".repeat(40) },
    ];
    const result = deployQueueBlocked(runs, NOW, DEPLOY_PENDING_BLOCK_MS, { qualifiedHeads: ["b".repeat(40)] });
    expect(result.blocked).toBe(false);
    expect(result.stale).toBe(true);
  });
});
