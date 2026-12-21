// @vitest-environment node
// PICKER-common-dir-lock (D-324, D-321 (11), D-415 (4)(b)), amended by PICKER-run-queue (D-470 (3)(b)):
// the run lock and queue are shared across the Git common directory, so root checkout, linked worktrees
// and symlinked access share one FIFO line, while independent clones remain concurrent.
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { RUN_LOCK_TAKEOVER_MS } from "./next-task.mjs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { alivePid, cleanupFixtures, deadPid, fixture, lockDuringRun, running } from "./nextTaskSingleFlight.testkit";

afterAll(cleanupFixtures);

const WAIT = "another picker run is in progress";
const outOf = (r: { stdout: string; stderr: string }) => `${r.stdout}\n${r.stderr}`;

/** Starts `holderCwd` holding the lock inside mocked reads, launches queued runs from `waiterCwds`, and verifies all finish sequentially. */
async function whileQueuedAcross(f: ReturnType<typeof fixture>, holderCwd: string, waiterCwds: string[]) {
  const holderChild = f.pickerAsyncAt(holderCwd, ["--as", "Fixture · holder"]);
  let holderDoneAt = 0;
  const holderDone = running(holderChild).then(r => { holderDoneAt = Date.now(); return r; });
  const held = await lockDuringRun(f.lock, () => holderDoneAt === 0);
  expect(held).not.toBeNull();

  const waiters = waiterCwds.map((cwd, idx) =>
    running(f.pickerAsyncAt(cwd, ["--as", `Fixture · probe${idx}`])).then(r => ({ doneAt: Date.now(), ...r }))
  );
  // While holder is still in progress, the holder's own lock remains untouched.
  await new Promise(r => setTimeout(r, 500));
  expect(JSON.parse(readFileSync(f.lock, "utf8")).pid).toBe(held?.pid);

  const [holderRes, ...waiterResults] = await Promise.all([holderDone, ...waiters]);
  expect(holderRes.code).toBe(0);
  expect(holderRes.out).toContain("NEXT:");
  for (const w of waiterResults) {
    expect(w.code).toBe(0);
    expect(w.out).toContain("waiting for my turn");
    expect(w.out).toContain("NEXT:");
    expect(w.doneAt).toBeGreaterThanOrEqual(holderDoneAt);
  }
  expect(existsSync(f.lock)).toBe(false);
}

const expectRefused = (res: ReturnType<ReturnType<typeof fixture>["pickerAt"]>) => {
  expect(res.status).toBe(4);
  expect(outOf(res)).toContain(WAIT);
  expect(outOf(res)).not.toMatch(/^NEXT: (BUILD|REVIEW|LAND|CONTINUE|FIX|MAKE GREEN|RESYNC|UNBLOCK|CEO)/m);
};

describe("one picker queue per Git common directory", () => {
  it("queues a linked worktree while the root checkout's run holds the lock", async () => {
    const f = fixture({ delayMs: 2500 });
    const wt = f.worktree("wt-a");
    await whileQueuedAcross(f, f.work, [wt.at]);
    expect(f.originRefs()).not.toContain("agent/queue/a");
  }, 120_000);

  it("queues the root checkout while a linked worktree's run holds the lock", async () => {
    const f = fixture({ delayMs: 2500 });
    const wt = f.worktree("wt-a");
    await whileQueuedAcross(f, wt.at, [f.work]);
  }, 120_000);

  it("queues a sibling worktree, and through a symlink to it", async () => {
    const f = fixture({ delayMs: 2500 });
    const a = f.worktree("wt-a"), b = f.worktree("wt-b");
    const link = path.join(f.dir, "link-b");
    symlinkSync(b.at, link);
    await whileQueuedAcross(f, a.at, [b.at, link]);
  }, 120_000);

  it("keeps independent clones concurrent: each has its own lock", async () => {
    const f = fixture({ delayMs: 4000 });
    const other = f.clone("other");
    const holder = running(f.pickerAsync(["--as", "Fixture · holder"]));
    let alive = true;
    holder.then(() => { alive = false; });
    expect(await lockDuringRun(f.lock, () => alive)).not.toBeNull();
    const second = running(f.pickerAsyncAt(other.at, ["--as", "Fixture · other"]));
    expect(await lockDuringRun(other.lock, () => alive)).not.toBeNull();
    for (const res of await Promise.all([holder, second])) {
      expect(res.out).not.toContain(WAIT);
      expect(res.out).toContain("NEXT:");
    }
  }, 120_000);
});

describe("legacy worktree-local locks during cutover", () => {
  it("waits beside a live legacy owner, leaves its lock byte-identical while held, and runs once cleared", async () => {
    const f = fixture();
    const wt = f.worktree("wt-old");
    const body = JSON.stringify({ pid: alivePid(), startedAt: new Date().toISOString() });
    writeFileSync(wt.legacyLock, body);

    const child = f.pickerAsync(["--as", "Fixture · probe"]);
    const done = running(child);
    await new Promise(r => setTimeout(r, 700));
    expect(readFileSync(wt.legacyLock, "utf8")).toBe(body);
    expect(existsSync(f.lock)).toBe(false);

    rmSync(wt.legacyLock, { force: true });
    const res = await done;
    expect(res.code).toBe(0);
    expect(res.out).toContain("waiting for my turn");
    expect(res.out).toContain("NEXT:");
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

  it("refuses on fresh malformed legacy evidence, and takes over the same file once it is past the takeover bound", () => {
    const f = fixture();
    const wt = f.worktree("wt-old");
    writeFileSync(wt.legacyLock, "{");
    const fresh = f.picker(["--as", "Fixture · probe"]);
    expectRefused(fresh);
    expect(outOf(fresh)).toContain(wt.legacyLock);
    expect(readFileSync(wt.legacyLock, "utf8")).toBe("{");
    // PICKER-lock-self-heal: a killed session's partial write must not lock the clone until a person deletes it.
    const old = new Date(Date.now() - RUN_LOCK_TAKEOVER_MS - 60_000);
    utimesSync(wt.legacyLock, old, old);
    const res = f.picker(["--as", "Fixture · probe"]);
    expect(outOf(res)).not.toContain(WAIT);
    expect(outOf(res)).toContain("NEXT:");
    expect(existsSync(f.lock)).toBe(false);
  }, 120_000);

  it("refuses immediately on an unparseable legacy pid", () => {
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
