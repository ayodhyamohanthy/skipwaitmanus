// @vitest-environment node
// PICKER-run-queue (D-470 (3)(b), (3)(c)): a second picker run on one clone queues inside
// the command instead of answering NEXT: WAIT (exit 4), oldest first, with zero Git/GitHub
// reads while waiting; a live holder older than 15 minutes is taken over as hung; and
// releaseRunLock removes only its own pid's lock.
import { existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { RUN_LOCK_HUNG_MS, RUN_LOCK_TAKEOVER_MS, RUN_QUEUE_MAX_MS, acquireRunLock, legacyRunLockHolder, releaseRunLock, waitForRunTurn } from "./next-task.mjs";
import { alivePid, cleanupFixtures, deadPid, fixture, lockDuringRun, running } from "./nextTaskSingleFlight.testkit";

afterAll(cleanupFixtures);

describe("PICKER-run-queue: constants and unit guards", () => {
  it("exposes the 15-minute hung-holder threshold and 30-minute queue bound", () => {
    expect(RUN_LOCK_HUNG_MS).toBe(15 * 60 * 1000);
    expect(RUN_QUEUE_MAX_MS).toBe(30 * 60 * 1000);
  });

  it("takes over a live holder older than 15 minutes, and respects a younger live holder", () => {
    const f = fixture();
    const now = Date.parse("2026-12-05T14:00:00.000Z");
    f.writeLock({ pid: alivePid(), startedAt: new Date(now - 5 * 60_000).toISOString() });
    const young = acquireRunLock(f.lock, now, 999_001);
    expect(young.acquired).toBe(false);
    expect(young.held?.pid).toBe(alivePid());

    f.writeLock({ pid: alivePid(), startedAt: new Date(now - RUN_LOCK_HUNG_MS - 1000).toISOString() });
    const hung = acquireRunLock(f.lock, now, 999_002);
    expect(hung.acquired).toBe(true);
    expect(JSON.parse(readFileSync(f.lock, "utf8")).pid).toBe(999_002);
  });

  it("a taken-over holder exiting afterwards leaves its successor's lock file intact", () => {
    const f = fixture();
    const successorPid = 888_777;
    f.writeLock({ pid: successorPid, startedAt: "2026-12-05T14:00:00.000Z" });
    releaseRunLock(f.lock, 111_222);
    expect(existsSync(f.lock)).toBe(true);
    expect(JSON.parse(readFileSync(f.lock, "utf8")).pid).toBe(successorPid);

    releaseRunLock(f.lock, successorPid);
    expect(existsSync(f.lock)).toBe(false);
  });

  it("exits with waitedTimeout (exit 4) naming holder pid, age and queue length when past the 30-minute bound", () => {
    const f = fixture();
    let clock = Date.parse("2026-12-05T14:00:00.000Z");
    const startedIso = new Date(clock - 2 * 60_000).toISOString();
    f.writeLock({ pid: alivePid(), startedAt: startedIso });
    const lines: string[] = [];
    const res = waitForRunTurn(path.join(f.work, ".git"), {
      now: () => clock,
      sleep: (ms: number) => {
        clock += ms;
        f.writeLock({ pid: alivePid(), startedAt: new Date(clock - 60_000).toISOString() });
      },
      log: (line: string) => lines.push(line),
      maxWaitMs: RUN_QUEUE_MAX_MS,
      pollMs: 5 * 60_000,
    });
    expect(res.acquired).toBe(false);
    expect(res.timedOut).toBe(true);
    expect(res.message).toContain(`pid ${alivePid()}`);
    expect(res.message).toMatch(/queue length \d+/);
    expect(lines.some(l => l.includes("waiting for my turn"))).toBe(true);
  });
});

describe("PICKER-run-queue: real CLI concurrent runs", () => {
  it("a waiter makes zero GitHub reads while the lock is held, then runs once the holder releases", async () => {
    const f = fixture();
    // Hold the lock from this test process (no fetches running at all while held)
    f.writeLock({ pid: alivePid(), startedAt: new Date().toISOString() });
    expect(f.fetches()).toHaveLength(0);

    const waiter = f.pickerAsync(["--as", "Fixture · waiter"]);
    const waiterDone = running(waiter);
    // Wait 1200ms while waiter is queued: must have made 0 fetches
    await new Promise(r => setTimeout(r, 1200));
    expect(f.fetches()).toHaveLength(0);

    // Release our lock: waiter immediately proceeds and reaches NEXT:
    releaseRunLock(f.lock, alivePid());
    const res = await waiterDone;
    expect(res.code).toBe(0);
    expect(res.out).toContain("waiting for my turn");
    expect(res.out).toContain("NEXT:");
    expect(res.out).not.toContain("NEXT: WAIT");
    expect(f.fetches().length).toBeGreaterThan(0);
    expect(existsSync(f.lock)).toBe(false);
  }, 120_000);

  it("two simultaneous runs on one clone both reach NEXT:, second after first exits, neither exits 4", async () => {
    const f = fixture({ delayMs: 2500 });
    const first = f.pickerAsync(["--as", "Fixture · first"]);
    let firstExitedAt = 0;
    const firstDone = running(first).then(r => { firstExitedAt = Date.now(); return r; });
    expect(await lockDuringRun(f.lock, () => firstExitedAt === 0)).not.toBeNull();

    const second = f.pickerAsync(["--as", "Fixture · second"]);
    let secondExitedAt = 0;
    const secondDone = running(second).then(r => { secondExitedAt = Date.now(); return r; });

    const [r1, r2] = await Promise.all([firstDone, secondDone]);
    expect(r1.code).toBe(0);
    expect(r2.code).toBe(0);
    expect(r1.out).toContain("NEXT:");
    expect(r2.out).toContain("waiting for my turn");
    expect(r2.out).toContain("NEXT:");
    expect(secondExitedAt).toBeGreaterThanOrEqual(firstExitedAt);
    expect(existsSync(f.lock)).toBe(false);
  }, 120_000);

  it("serves five simultaneous runs in FIFO start order, one at a time, with dead queue entries skipped", async () => {
    const f = fixture({ delayMs: 800 });
    const queueDir = path.join(f.work, ".git/next-task-run.queue");
    mkdirSync(queueDir, { recursive: true });
    const dead = deadPid();
    writeFileSync(path.join(queueDir, `0000000000001-${dead}`), "");

    const children: Array<Promise<{ idx: number; finishedAt: number; code: number | null; out: string }>> = [];
    for (let idx = 1; idx <= 5; idx += 1) {
      const child = f.pickerAsync(["--as", `Fixture · w${idx}`]);
      children.push(running(child).then(r => ({ idx, finishedAt: Date.now(), ...r })));
      await new Promise(r => setTimeout(r, 180));
    }

    const settled = await Promise.all(children);
    for (const s of settled) {
      expect(s.code, `worker ${s.idx}: ${s.out}`).toBe(0);
      expect(s.out).toContain("NEXT:");
    }
    const finishOrder = [...settled].sort((a, b) => a.finishedAt - b.finishedAt).map(s => s.idx);
    expect(finishOrder).toEqual([1, 2, 3, 4, 5]);
    expect(existsSync(path.join(queueDir, `0000000000001-${dead}`))).toBe(false);
    expect(existsSync(f.lock)).toBe(false);
  }, 180_000);

  it("lets --report and --heartbeat bypass the run lock beside a live holder", () => {
    const f = fixture();
    const claimRes = f.picker(["--claim", "Fixture · holder"]);
    expect(claimRes.status).toBe(0);

    // Hold the run lock directly with a live pid for the whole test: if --report or --heartbeat waited on the lock, they would hang 30m.
    f.writeLock({ pid: alivePid(), startedAt: new Date().toISOString() });

    const rep = f.picker(["--report", "review", "--task", "A", "--as", "Fixture · holder", "--note", "parallel report ok"]);
    expect(rep.status).toBe(0);
    expect(`${rep.stdout}\n${rep.stderr}`).toContain("Reported to the CEO");
    expect(`${rep.stdout}\n${rep.stderr}`).not.toContain("waiting for my turn");

    const hb = f.picker(["--heartbeat", "--as", "Fixture · holder"]);
    expect(hb.status).toBe(0);
    expect(`${hb.stdout}\n${hb.stderr}`).toContain("Heartbeat recorded");
    expect(`${hb.stdout}\n${hb.stderr}`).not.toContain("waiting for my turn");

    // Live holder's lock is still untouched.
    expect(JSON.parse(readFileSync(f.lock, "utf8")).pid).toBe(alivePid());
  }, 120_000);
});

describe("PICKER-lock-self-heal: no clone stays locked until a person deletes a file", () => {
  const ageFile = (file: string, ms: number) => {
    const when = new Date(Date.now() - ms);
    utimesSync(file, when, when);
  };

  it("ignores a malformed legacy worktree lock once it is older than the takeover bound", () => {
    const f = fixture();
    const dir = path.join(f.work, ".git/worktrees/wt-stale");
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "next-task-run.lock");
    writeFileSync(file, '{"pid":');
    const now = Date.now();
    expect(legacyRunLockHolder(path.join(f.work, ".git"), now)?.unreadable).toBe(true);

    ageFile(file, RUN_LOCK_TAKEOVER_MS + 60_000);
    expect(legacyRunLockHolder(path.join(f.work, ".git"), Date.now())).toBeNull();
  });

  it("still refuses while a malformed legacy worktree lock is fresh", () => {
    const f = fixture();
    const dir = path.join(f.work, ".git/worktrees/wt-fresh");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "next-task-run.lock"), "not json");
    const held = legacyRunLockHolder(path.join(f.work, ".git"), Date.now());
    expect(held?.unreadable).toBe(true);
    expect(held?.file).toContain("wt-fresh");
  });

  it("takes over a live pid whose lock records no usable startedAt once the file is past the hung bound", () => {
    const f = fixture();
    writeFileSync(f.lock, JSON.stringify({ pid: alivePid() }));
    const now = Date.now();
    expect(acquireRunLock(f.lock, now, 999_101).acquired).toBe(false);

    ageFile(f.lock, RUN_LOCK_HUNG_MS + 60_000);
    expect(acquireRunLock(f.lock, Date.now(), 999_102).acquired).toBe(true);
  });

  it("does not let a future-dated startedAt hold the lock past the hung bound", () => {
    const f = fixture();
    writeFileSync(f.lock, JSON.stringify({ pid: alivePid(), startedAt: new Date(Date.now() + 6 * 60 * 60_000).toISOString() }));
    ageFile(f.lock, RUN_LOCK_HUNG_MS + 60_000);
    expect(acquireRunLock(f.lock, Date.now(), 999_103).acquired).toBe(true);
  });
});
