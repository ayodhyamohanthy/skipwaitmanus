// @vitest-environment node
// PICKER-single-flight (D-324, D-321 (11)): measured on the owner's Mac, 114 concurrent picker
// processes (oldest 2 h 56 min) drove load average to 624-1006 and two of my own --claim runs took
// 75 and 17 minutes without finishing. `sample` showed the runs inside uv__run_timers -> Function::Call,
// so they were running, not deadlocked: one clone was starved by its own concurrent runs.
//
// Every case below is written so it FAILS without the lock. A first draft passed 4 of 5 without the
// fix because those cases only asserted that a run *eventually* reached NEXT:, which is true either
// way; the fixture now holds a run inside its GitHub reads (`delayMs`) so overlap is deterministic.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { alivePid, cleanupFixtures, deadPid, fixture, lockDuringRun, running } from "./nextTaskSingleFlight.testkit";

afterAll(cleanupFixtures);

describe("one picker run per clone", () => {
  it("refuses a live lock: exit 4, WAIT copy, no marker pushed", () => {
    const f = fixture();
    f.writeLock({ pid: alivePid(), startedAt: new Date().toISOString() });
    const res = f.picker(["--as", "Fixture · refs"]);
    const out = `${res.stdout}\n${res.stderr}`;
    expect(res.status).toBe(4);
    expect(out).toContain("another picker run is in progress");
    expect(out).toContain("NEXT: WAIT");
    expect(out).not.toMatch(/^NEXT: (BUILD|REVIEW|LAND|CONTINUE|FIX|MAKE GREEN|RESYNC|UNBLOCK|CEO)/m);
    const refs = execFileSync("git", ["--git-dir", path.join(f.dir, "origin.git"), "for-each-ref", "--format=%(refname)"], { encoding: "utf8" });
    expect(refs).not.toContain("agent/queue/a");
  }, 120_000);

  it("holds the lock for its own run and removes it on exit", async () => {
    const f = fixture({ delayMs: 8000 });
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
    const f = fixture({ delayMs: 8000 });
    const dead = deadPid();
    f.writeLock({ pid: dead, startedAt: new Date().toISOString() });
    const child = f.pickerAsync(["--as", "Fixture · taker"]);
    let alive = true;
    // Wait for the taker's own record, skipping the dead owner's stale one.
    const seenPromise = lockDuringRun(f.lock, () => alive, body => Number(body?.pid) !== dead);
    const res = await running(child);
    alive = false;
    const seen = await seenPromise;
    expect(res.out).not.toContain("another picker run is in progress");
    expect(seen).not.toBeNull();
    // The taker replaced the dead owner's record with its own pid.
    expect(Number(seen?.pid)).not.toBe(dead);
    expect(Number(seen?.pid)).toBeGreaterThan(0);
  }, 120_000);

  // Found live after #1557: its takeover rule treated a lock as stale once it passed 30 minutes
  // even while its owner was alive, so a 40-minute run was seized and two runs overlapped on one
  // clone -- the livelock the lock exists to prevent. Age must never override a live pid.
  it("never takes over a lock whose owner is still alive, however old the lock is", () => {
    const f = fixture();
    f.writeLock({ pid: alivePid(), startedAt: new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString() });
    const res = f.picker(["--as", "Fixture · refs"]);
    const out = `${res.stdout}\n${res.stderr}`;
    expect(res.status).toBe(4);
    expect(out).toContain("another picker run is in progress");
    // The live owner's record is untouched: the refusing run wrote nothing over it.
    expect(JSON.parse(readFileSync(f.lock, "utf8")).pid).toBe(alivePid());
  }, 120_000);

  it("never lets a missing timestamp make a live owner stale", () => {
    const f = fixture();
    f.writeLock({ pid: alivePid() });
    const res = f.picker(["--as", "Fixture · refs"]);
    const out = `${res.stdout}\n${res.stderr}`;
    expect(res.status).toBe(4);
    expect(out).toContain("another picker run is in progress");
    expect(JSON.parse(readFileSync(f.lock, "utf8")).pid).toBe(alivePid());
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

  it("respects a fresh unreadable lock and takes it over after the takeover age", () => {
    const f = fixture();
    writeFileSync(f.lock, "{");
    const fresh = f.picker(["--as", "Fixture · refs"]);
    expect(fresh.status).toBe(4);
    expect(`${fresh.stdout}\n${fresh.stderr}`).toContain("another picker run is in progress");
    expect(readFileSync(f.lock, "utf8")).toBe("{");

    const old = new Date(Date.now() - 3 * 60 * 60 * 1000);
    utimesSync(f.lock, old, old);
    const stale = f.picker(["--as", "Fixture · refs"]);
    const out = `${stale.stdout}\n${stale.stderr}`;
    expect(out).toContain("NEXT:");
    expect(out).not.toContain("another picker run is in progress");
  }, 120_000);

  it("lets exactly one of two overlapping runs proceed and makes the other wait", async () => {
    const f = fixture({ delayMs: 8000 });
    const results = await Promise.all([
      running(f.pickerAsync(["--as", "Fixture · one"])),
      // Start the second only once the first certainly holds the lock.
      new Promise<{ code: number | null; out: string }>(resolve => setTimeout(() => {
        running(f.pickerAsync(["--as", "Fixture · two"])).then(resolve);
      }, 1500)),
    ]);
    const waited = results.filter(r => r.code === 4 && r.out.includes("another picker run is in progress"));
    const proceeded = results.filter(r => r.code !== 4 && /^NEXT: (BUILD|REVIEW|LAND|CONTINUE)/m.test(r.out));
    expect(waited).toHaveLength(1);
    expect(proceeded).toHaveLength(1);
  }, 180_000);
});
