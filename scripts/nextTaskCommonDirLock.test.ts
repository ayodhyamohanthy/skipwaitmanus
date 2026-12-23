// @vitest-environment node
// PICKER-no-clone-lock (owner, 21 Dec 2026): the run lock that used to be shared across the Git common directory is
// gone, so the root checkout, a linked worktree, a symlinked path to it and an independent clone all pick at the same
// time. These tests replace the common-directory queue suite; the property they keep is that concurrent runs never
// collide on a row and never block each other, and that the claim itself is what prevents a duplicate.
import { existsSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { cleanupFixtures, fixture, running } from "./nextTaskSingleFlight.testkit";

afterAll(cleanupFixtures);
const claimedIds = (out: string) => Array.from(out.matchAll(/NEXT: BUILD ([A-Z])\b/g)).map(match => match[1]);

describe("one clone, several working directories", () => {
  it("the root checkout and a linked worktree pick at the same time, both reach NEXT:, and neither writes a lock", async () => {
    const f = fixture({ delayMs: 1_200, tasks: 2 });
    const worktree = f.worktree("linked");
    const [root, linked] = await Promise.all([
      running(f.pickerAsync(["--claim", "Fixture · root"])),
      running(f.pickerAsyncAt(worktree.at, ["--claim", "Fixture · linked"])),
    ]);
    for (const result of [root, linked]) {
      expect(result.code, result.out).toBe(0);
      expect(result.out).toContain("NEXT:");
      expect(result.out).not.toContain("NEXT: WAIT");
    }
    expect(existsSync(f.lock)).toBe(false);
    expect(existsSync(worktree.legacyLock)).toBe(false);
  }, 120_000);

  it("two independent clones pick at the same time without touching each other's directory", async () => {
    const f = fixture({ delayMs: 800, tasks: 2 });
    const other = f.clone("second-clone");
    const [first, second] = await Promise.all([
      running(f.pickerAsync(["--claim", "Fixture · clone-one"])),
      running(f.pickerAsyncAt(other.at, ["--claim", "Fixture · clone-two"])),
    ]);
    for (const result of [first, second]) {
      expect(result.code, result.out).toBe(0);
      expect(result.out).toContain("NEXT:");
    }
    expect(existsSync(f.lock)).toBe(false);
    expect(existsSync(other.lock)).toBe(false);
  }, 120_000);
});

describe("the claim itself is what prevents a duplicate", () => {
  it("two sessions claiming the same row at the same instant: one wins it, the other takes the next row rather than erroring", async () => {
    const f = fixture({ delayMs: 1_200, tasks: 2 });
    const [first, second] = await Promise.all([
      running(f.pickerAsync(["--claim", "Fixture · racer-one", "--task", "A"])),
      running(f.pickerAsync(["--claim", "Fixture · racer-two", "--task", "A"])),
    ]);
    for (const result of [first, second]) {
      expect(result.code, result.out).toBe(0);
      expect(result.out).not.toContain("NEXT: NOT ELIGIBLE");
      expect(result.out).not.toContain("NEXT: WAIT");
    }
    // Exactly one session holds A, and the other did not fail: it took the next eligible row.
    const ids = [...claimedIds(first.out), ...claimedIds(second.out)];
    expect(ids.filter(id => id === "A")).toHaveLength(1);
    expect(new Set(ids)).toEqual(new Set(["A", "B"]));
    const lanes = f.originRefs().split("\n").filter(ref => /^refs\/heads\/agent\/queue\/[ab]$/.test(ref));
    expect(lanes).toHaveLength(2);
  }, 120_000);
});
