// @vitest-environment node
// PICKER-no-clone-lock (owner, 21 Dec 2026: "Like agents get work immediately"): the pick takes no clone-wide lock.
// These tests replace the single-flight suite that asserted the lock's queueing behaviour. The property they keep is
// the one that matters: two runs in one clone never collide, both reach NEXT:, and no lock file is written at all.
import { existsSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { releaseRunLock } from "./next-task.mjs";
import { alivePid, cleanupFixtures, fixture, running } from "./nextTaskSingleFlight.testkit";

afterAll(cleanupFixtures);
const outOf = (r: { stdout?: string | null; stderr?: string | null }) => `${r.stdout ?? ""}\n${r.stderr ?? ""}`;

describe("the pick takes no clone lock", () => {
  it("writes no lock file at any point while it runs, and still reaches NEXT:", async () => {
    const f = fixture({ delayMs: 800 });
    let sawLock = false;
    const child = f.pickerAsync(["--claim", "Fixture · no-lock"]);
    const poll = setInterval(() => { if (existsSync(f.lock)) sawLock = true; }, 25);
    const result = await running(child);
    clearInterval(poll);
    expect(result.code, result.out).toBe(0);
    expect(result.out).toContain("NEXT:");
    expect(result.out).not.toContain("NEXT: WAIT");
    expect(sawLock, "a lock file appeared during the run").toBe(false);
    expect(existsSync(f.lock)).toBe(false);
  }, 60_000);

  it("does its reads at once beside another session's live lock instead of idling until it clears", async () => {
    const f = fixture();
    f.writeLock({ pid: alivePid(), startedAt: new Date().toISOString() });
    const startedAt = Date.now();
    const result = await running(f.pickerAsync(["--as", "Fixture · beside-lock"]));
    expect(Date.now() - startedAt).toBeLessThan(20_000);
    expect(result.code, result.out).toBe(0);
    expect(result.out).toContain("NEXT:");
    expect(f.fetches().length).toBeGreaterThan(0);
  }, 60_000);

  it("a run whose GitHub read throws still exits non-zero and leaves no lock behind", async () => {
    const f = fixture({ throwOnCi: true });
    const result = await running(f.pickerAsync(["--as", "Fixture · throws"]));
    expect(result.code).not.toBe(0);
    expect(existsSync(f.lock)).toBe(false);
  }, 60_000);

  it("releaseRunLock still removes only its own pid's file, for any caller that opts into a lock", () => {
    // The command no longer takes this lock; the helper stays honest for the callers that still do.
    const f = fixture();
    const other = 888_777;
    f.writeLock({ pid: other, startedAt: "2026-12-05T14:00:00.000Z" });
    releaseRunLock(f.lock, 111_222);
    expect(existsSync(f.lock)).toBe(true);
    releaseRunLock(f.lock, other);
    expect(existsSync(f.lock)).toBe(false);
  });
});

describe("two runs in one clone at the same time", () => {
  it("both reach NEXT: and neither answers WAIT", async () => {
    const f = fixture({ delayMs: 1_200, tasks: 2 });
    const [first, second] = await Promise.all([
      running(f.pickerAsync(["--claim", "Fixture · first"])),
      running(f.pickerAsync(["--claim", "Fixture · second"])),
    ]);
    for (const result of [first, second]) {
      expect(result.code, result.out).toBe(0);
      expect(result.out).toContain("NEXT:");
      expect(result.out).not.toContain("NEXT: WAIT");
      expect(result.out).not.toContain("waiting at most");
    }
    expect(existsSync(f.lock)).toBe(false);
  }, 120_000);

  it("each claim lands on a different row, so nothing is claimed twice", async () => {
    const f = fixture({ delayMs: 1_200, tasks: 2 });
    await Promise.all([
      running(f.pickerAsync(["--claim", "Fixture · first"])),
      running(f.pickerAsync(["--claim", "Fixture · second"])),
    ]);
    const lanes = f.originRefs().split("\n").filter(ref => /^refs\/heads\/agent\/queue\/[ab]$/.test(ref));
    expect(lanes).toHaveLength(2);
  }, 120_000);
});
