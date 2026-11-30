// @vitest-environment node
// PICKER-common-dir-lock (D-324, D-321 (11), D-415 (4)(b)): the run lock is one per Git common directory.
// Before this row the lock path came from `git rev-parse --git-dir`, which in a linked worktree is
// `<common>/worktrees/<name>`: the root checkout and each worktree took separate locks and ran expensive
// scans side by side on one clone. Each cross-worktree case below fails on that resolver.
import { mkdirSync, readFileSync, symlinkSync, utimesSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { alivePid, cleanupFixtures, deadPid, fixture, lockDuringRun, running } from "./nextTaskSingleFlight.testkit";

afterAll(cleanupFixtures);

const WAIT = "another picker run is in progress";
const outOf = (r: { stdout: string; stderr: string }) => `${r.stdout}\n${r.stderr}`;

/** Holds one run inside its mocked reads at `holderCwd`, runs `probe` while it holds, then lets it finish. */
async function whileHolding(f: ReturnType<typeof fixture>, holderCwd: string, probe: () => void) {
  const child = f.pickerAsyncAt(holderCwd, ["--as", "Fixture · holder"]);
  let alive = true;
  const done = running(child);
  done.then(() => { alive = false; });
  const held = await lockDuringRun(f.lock, () => alive);
  expect(held).not.toBeNull();
  probe();
  // The holder's own lock is still there: a refusal never removes another owner's lock.
  expect(JSON.parse(readFileSync(f.lock, "utf8")).pid).toBe(held?.pid);
  const res = await done;
  expect(res.out).toContain("NEXT:");
  expect(existsSync(f.lock)).toBe(false);
}

const expectRefused = (res: ReturnType<ReturnType<typeof fixture>["pickerAt"]>) => {
  expect(res.status).toBe(4);
  expect(outOf(res)).toContain(WAIT);
  expect(outOf(res)).not.toMatch(/^NEXT: (BUILD|REVIEW|LAND|CONTINUE|FIX|MAKE GREEN|RESYNC|UNBLOCK|CEO)/m);
};

describe("one picker run per Git common directory", () => {
  it("refuses a linked worktree while the root checkout's run holds the lock", async () => {
    const f = fixture({ delayMs: 8000 });
    const wt = f.worktree("wt-a");
    await whileHolding(f, f.work, () => expectRefused(f.pickerAt(wt.at, ["--as", "Fixture · probe"])));
    expect(f.originRefs()).not.toContain("agent/queue/a");
  }, 120_000);

  it("refuses the root checkout while a linked worktree's run holds the lock", async () => {
    const f = fixture({ delayMs: 8000 });
    const wt = f.worktree("wt-a");
    await whileHolding(f, wt.at, () => expectRefused(f.pickerAt(f.work, ["--as", "Fixture · probe"])));
  }, 120_000);

  it("refuses a sibling worktree, and through a symlink to it", async () => {
    const f = fixture({ delayMs: 8000 });
    const a = f.worktree("wt-a"), b = f.worktree("wt-b");
    const link = path.join(f.dir, "link-b");
    symlinkSync(b.at, link);
    await whileHolding(f, a.at, () => {
      expectRefused(f.pickerAt(b.at, ["--as", "Fixture · probe"]));
      expectRefused(f.pickerAt(link, ["--as", "Fixture · probe"]));
    });
  }, 120_000);

  it("keeps independent clones concurrent: each has its own lock", async () => {
    const f = fixture({ delayMs: 8000 });
    const other = f.clone("other");
    const holder = running(f.pickerAsync(["--as", "Fixture · holder"]));
    let alive = true;
    holder.then(() => { alive = false; });
    expect(await lockDuringRun(f.lock, () => alive)).not.toBeNull();
    // Started while the first clone's run holds its lock, so the two overlap.
    const second = running(f.pickerAsyncAt(other.at, ["--as", "Fixture · other"]));
    expect(await lockDuringRun(other.lock, () => alive)).not.toBeNull();
    for (const res of await Promise.all([holder, second])) {
      expect(res.out).not.toContain(WAIT);
      expect(res.out).toContain("NEXT:");
    }
  }, 120_000);
});

describe("legacy worktree-local locks during cutover", () => {
  it("refuses beside a live legacy owner and leaves its lock byte-identical", () => {
    const f = fixture();
    const wt = f.worktree("wt-old");
    const body = JSON.stringify({ pid: alivePid(), startedAt: new Date().toISOString() });
    writeFileSync(wt.legacyLock, body);
    expectRefused(f.picker(["--as", "Fixture · probe"]));
    expect(readFileSync(wt.legacyLock, "utf8")).toBe(body);
    // The refusing run released only the common lock it took.
    expect(existsSync(f.lock)).toBe(false);
  }, 120_000);

  it("ignores a dead legacy owner", () => {
    const f = fixture();
    const wt = f.worktree("wt-old");
    writeFileSync(wt.legacyLock, JSON.stringify({ pid: deadPid(), startedAt: new Date().toISOString() }));
    const res = f.picker(["--as", "Fixture · probe"]);
    expect(outOf(res)).not.toContain(WAIT);
    expect(outOf(res)).toContain("NEXT:");
    expect(existsSync(f.lock)).toBe(false);
  }, 120_000);

  it("refuses on malformed legacy evidence at any age, naming the file and leaving it unchanged", () => {
    const f = fixture();
    const wt = f.worktree("wt-old");
    writeFileSync(wt.legacyLock, "{");
    expectRefused(f.picker(["--as", "Fixture · probe"]));
    expect(readFileSync(wt.legacyLock, "utf8")).toBe("{");
    // Age is no evidence that the older owner died: an old malformed record still refuses (packet step 4).
    const old = new Date(Date.now() - 3 * 60 * 60 * 1000);
    utimesSync(wt.legacyLock, old, old);
    const res = f.picker(["--as", "Fixture · probe"]);
    expectRefused(res);
    expect(outOf(res)).toContain(wt.legacyLock);
    expect(readFileSync(wt.legacyLock, "utf8")).toBe("{");
    expect(existsSync(f.lock)).toBe(false);
  }, 120_000);

  it("refuses on an unparseable legacy pid", () => {
    const f = fixture();
    const wt = f.worktree("wt-old");
    const body = JSON.stringify({ pid: "not-a-pid", startedAt: new Date().toISOString() });
    writeFileSync(wt.legacyLock, body);
    expectRefused(f.picker(["--as", "Fixture · probe"]));
    expect(readFileSync(wt.legacyLock, "utf8")).toBe(body);
    expect(existsSync(f.lock)).toBe(false);
  }, 120_000);
});

describe("lock resolution failures and cleanup", () => {
  it("stops before any GitHub read when the Git common directory cannot be resolved", () => {
    const f = fixture();
    const outside = path.join(f.dir, "not-a-repo");
    mkdirSync(outside);
    const res = f.pickerAt(outside, ["--as", "Fixture · probe"]);
    expect(res.status).toBe(2);
    expect(outOf(res)).toContain("Git common directory");
    expect(f.fetches()).toHaveLength(0);
  }, 120_000);

  it("releases its own common lock when the run fails", () => {
    const f = fixture({ throwOnCi: true });
    const wt = f.worktree("wt-a");
    const res = f.pickerAt(wt.at, ["--as", "Fixture · probe"]);
    expect(res.status).not.toBe(0);
    expect(existsSync(f.lock)).toBe(false);
    expect(existsSync(wt.legacyLock)).toBe(false);
  }, 120_000);
});
