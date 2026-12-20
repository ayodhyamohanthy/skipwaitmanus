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
