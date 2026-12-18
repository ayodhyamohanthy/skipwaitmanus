// @vitest-environment node
// PICKER-single-flight (D-324, D-321 (11)), amended by PICKER-run-queue (D-470 (3)(b), (3)(c)):
// one picker run at a time per clone, and a second run queues inside the command instead of
// answering NEXT: WAIT (exit 4); a live holder older than 15 minutes is taken over as hung.
import { existsSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { releaseRunLock } from "./next-task.mjs";
import { alivePid, cleanupFixtures, deadPid, fixture, lockDuringRun, running } from "./nextTaskSingleFlight.testkit";

afterAll(cleanupFixtures);

describe("one picker run per clone (queued under D-470)", () => {
  it("queues behind a live lock until released, then reaches NEXT: without exiting 4", async () => {
    const f = fixture();
    f.writeLock({ pid: alivePid(), startedAt: new Date().toISOString() });
    const child = f.pickerAsync(["--as", "Fixture · refs"]);
    const done = running(child);
    await new Promise(r => setTimeout(r, 800));
    // Still waiting, and the live owner's lock is untouched.
    expect(JSON.parse(readFileSync(f.lock, "utf8")).pid).toBe(alivePid());
    expect(f.fetches()).toHaveLength(0);

    releaseRunLock(f.lock, alivePid());
    const res = await done;
    expect(res.code).toBe(0);
    expect(res.out).toContain("another picker run is in progress");
    expect(res.out).toContain("waiting for my turn");
    expect(res.out).toContain("NEXT:");
    expect(res.out).not.toContain("NEXT: WAIT");
  }, 120_000);

  it("holds the lock for its own run and removes it on exit", async () => {
    const f = fixture({ delayMs: 4000 });
    const child = f.pickerAsync(["--as", "Fixture · holder"]);
    let alive = true;
    const seenPromise = lockDuringRun(f.lock, () => alive);
    const res = await running(child);
    alive = false;
    const seen = await seenPromise;
    expect(res.out).toContain("NEXT:");
    expect(seen).not.toBeNull();
    expect(Number(seen?.pid)).toBeGreaterThan(0);
    expect(existsSync(f.lock)).toBe(false);
  }, 120_000);

  it("takes over a dead process's lock and records its own ownership", async () => {
    const f = fixture({ delayMs: 4000 });
    const dead = deadPid();
    f.writeLock({ pid: dead, startedAt: new Date().toISOString() });
    const child = f.pickerAsync(["--as", "Fixture · taker"]);
    let alive = true;
    const seenPromise = lockDuringRun(f.lock, () => alive, body => Number(body?.pid) !== dead);
    const res = await running(child);
    alive = false;
    const seen = await seenPromise;
    expect(res.out).not.toContain("another picker run is in progress");
    expect(seen).not.toBeNull();
    expect(Number(seen?.pid)).not.toBe(dead);
    expect(Number(seen?.pid)).toBeGreaterThan(0);
  }, 120_000);

  // D-470 (3)(c) amends PICKER-single-flight: a live holder older than 15 minutes is treated as hung
  // and taken over immediately so one stalled network read cannot block the clone forever.
  it("takes over a live lock older than 15 minutes at once (D-470 (3)(c))", () => {
    const f = fixture();
    f.writeLock({ pid: alivePid(), startedAt: new Date(Date.now() - 16 * 60 * 1000).toISOString() });
    const res = f.picker(["--as", "Fixture · refs"]);
    const out = `${res.stdout}\n${res.stderr}`;
    expect(res.status).toBe(0);
    expect(out).not.toContain("waiting for my turn");
    expect(out).toContain("NEXT:");
    expect(existsSync(f.lock)).toBe(false);
  }, 120_000);

  it("never lets a missing timestamp make a live owner look hung: queues until released", async () => {
    const f = fixture();
    f.writeLock({ pid: alivePid() });
    const child = f.pickerAsync(["--as", "Fixture · refs"]);
    const done = running(child);
    await new Promise(r => setTimeout(r, 800));
    expect(JSON.parse(readFileSync(f.lock, "utf8")).pid).toBe(alivePid());

    releaseRunLock(f.lock, alivePid());
    const res = await done;
    expect(res.code).toBe(0);
    expect(res.out).toContain("waiting for my turn");
    expect(res.out).toContain("NEXT:");
  }, 120_000);

  it("takes a dead owner's lock at once, so a killed run never blocks the clone", () => {
    const f = fixture();
    f.writeLock({ pid: deadPid(), startedAt: new Date().toISOString() });
    const res = f.picker(["--as", "Fixture · refs"]);
    const out = `${res.stdout}\n${res.stderr}`;
    expect(out).toContain("NEXT:");
    expect(out).not.toContain("another picker run is in progress");
  }, 120_000);

  it("takes an unparseable owner's lock at once", () => {
    const f = fixture();
    f.writeLock({ pid: "not-a-pid", startedAt: new Date().toISOString() });
    const res = f.picker(["--as", "Fixture · refs"]);
    const out = `${res.stdout}\n${res.stderr}`;
    expect(out).toContain("NEXT:");
    expect(out).not.toContain("another picker run is in progress");
  }, 120_000);

  it("queues behind a fresh unreadable partial lock and takes over an old unreadable lock", async () => {
    const f = fixture();
    writeFileSync(f.lock, "{");
    const freshChild = f.pickerAsync(["--as", "Fixture · refs"]);
    const freshDone = running(freshChild);
    await new Promise(r => setTimeout(r, 700));
    expect(readFileSync(f.lock, "utf8")).toBe("{");
    // Age the partial lock past takeover age while the waiter polls: it takes over and finishes.
    const old = new Date(Date.now() - 3 * 60 * 60 * 1000);
    utimesSync(f.lock, old, old);
    const freshRes = await freshDone;
    expect(freshRes.code).toBe(0);
    expect(freshRes.out).toContain("waiting for my turn");
    expect(freshRes.out).toContain("NEXT:");

    writeFileSync(f.lock, "{");
    utimesSync(f.lock, old, old);
    const stale = f.picker(["--as", "Fixture · refs"]);
    const out = `${stale.stdout}\n${stale.stderr}`;
    expect(out).toContain("NEXT:");
    expect(out).not.toContain("another picker run is in progress");
  }, 120_000);

  it("queues the second of two overlapping runs so both reach NEXT: sequentially", async () => {
    const f = fixture({ delayMs: 3000 });
    const results = await Promise.all([
      running(f.pickerAsync(["--as", "Fixture · one"])),
      new Promise<{ code: number | null; out: string }>(resolve => setTimeout(() => {
        running(f.pickerAsync(["--as", "Fixture · two"])).then(resolve);
      }, 800)),
    ]);
    const waited = results.filter(r => r.out.includes("waiting for my turn"));
    const proceeded = results.filter(r => r.code === 0 && /^NEXT: (BUILD|REVIEW|LAND|CONTINUE)/m.test(r.out));
    expect(waited).toHaveLength(1);
    expect(proceeded).toHaveLength(2);
  }, 180_000);
});
