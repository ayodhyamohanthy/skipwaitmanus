// @vitest-environment node
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { afterAll, it } from "vitest";
import { LAND_SLOT, pickNextTask } from "./nextTaskCore.mjs";
import { localReview, neverIdle } from "./nextTaskStandIn.mjs";
import { alivePid, cleanupFixtures, fixture, running } from "./nextTaskSingleFlight.testkit";

afterAll(cleanupFixtures);

const me = "Fixture · mine";
const now = Date.parse("2026-12-20T00:00:00Z");
const sha = "a".repeat(40);
const task = (id: string) => ({
  id, title: id, row: id, packet: "docs/plans/test.md", tier: 2, lane: id,
  branch: "agent/queue/" + id.toLowerCase(), status: "todo", dependsOn: [], owns: [id + ".ts"],
});
const branch = (id: string, who = me, verb = "Claim") => ({
  tipSha: sha, tipMs: now - 60_000, merged: false, markers: [{ id, who, verb }],
});
function board() {
  const mine = { ...task("M"), title: "P0 ready to land" };
  return {
    claimant: me, now, mainCi: { state: "green", sha }, avoid: new Set<string>(),
    tasks: [mine, task("N"), task("O")],
    branches: new Map([[mine.branch, branch("M")], [LAND_SLOT, branch("Z", "Other", "Land claim")]]),
    openPrs: new Map([[mine.branch, "https://example.test/pull/1"]]),
    prCi: new Map([[mine.branch, { state: "green", sha }]]),
  };
}

it("a busy landing slot leaves a named session free to build, then returns its landing when free", () => {
  const input = board();
  const original = structuredClone(input);
  const raw = pickNextTask(input);
  assert.equal(raw.kind, "wait");
  const next = neverIdle(raw, input);
  assert.equal(next.kind, "build");
  assert.equal(next.task.id, "N");
  assert.equal(next.priority.level, "P2");
  assert.deepEqual(next.deferredLandings, ["M"]);
  assert.match(next.landingHold, /Other/);
  assert.deepEqual(input, original);
  input.branches.delete(LAND_SLOT);
  const resumed = neverIdle(pickNextTask(input), input);
  assert.equal(resumed.of, "land");
  assert.equal(resumed.task.id, "M");
});

it("the alternate pick honors avoidance and active claims, with the real hold visible if nothing is free", () => {
  const input = board();
  input.avoid.add("N");
  assert.equal(neverIdle(pickNextTask(input), input).task.id, "O");
  input.branches.set(task("O").branch, branch("O", "Other"));
  const result = neverIdle(pickNextTask(input), input);
  assert.equal(result.kind, "ceo");
  assert.match(result.standIn.held, /Other/);
  const targeted = { ...input, only: "M" };
  assert.equal(neverIdle(pickNextTask(targeted), targeted).kind, "ineligible");
});

it("resumes another owned stage before taking fresh work while the landing is busy", () => {
  const input = board();
  input.branches.set(task("O").branch, branch("O"));
  const result = neverIdle(pickNextTask(input), input);
  assert.equal(result.kind, "continue");
  assert.equal(result.task.id, "O");
});

it("defers all owned landings in one pass and never takes another agent's slot", () => {
  const input = board();
  const n = task("N");
  input.branches.set(n.branch, branch(n.id));
  input.openPrs.set(n.branch, "https://example.test/pull/2");
  input.prCi.set(n.branch, { state: "green", sha });
  const next = neverIdle(pickNextTask(input), input);
  assert.deepEqual(next.deferredLandings, ["M", "N"]);
  assert.equal(next.kind, "build");
  assert.equal(next.task.id, "O");
});

it("local checks exclude avoided rows and stay useful without a local queue", () => {
  const rows = [task("M"), task("N"), { ...task("O"), status: "done" }];
  assert.match(localReview(me, "Busy.", rows, new Set(["M"])), /packet for N /);
  assert.match(localReview(me, "Busy.", null), /docs\/PRD.md/);
  const checks = Array.from({ length: 32 }, (_, i) => localReview("Agent · " + String.fromCharCode(65 + i), "Busy.", rows));
  assert.ok(checks.some(text => text.includes("packet for M ")));
  assert.ok(checks.some(text => text.includes("packet for N ")));
  assert.equal(new Set(checks).size, 32);
});

it("concurrent claims get immediate local work without touching the live lock or origin", async () => {
  const f = fixture();
  const snapshot = f.originRefs();
  const lock = { pid: alivePid(), startedAt: new Date().toISOString() };
  f.writeLock(lock);
  const children = ["Fixture · one", "Fixture · two"].map(name => f.pickerAsync(["--claim", name]));
  const timeout = setTimeout(() => children.forEach(child => child.kill()), 10_000);
  try {
    const results = await Promise.all(children.map(child => running(child)));
    for (const result of results) {
      assert.equal(result.code, 0, result.out);
      assert.match(result.out, /NEXT: CEO REVIEW .*read-only/i);
      assert.match(result.out, /Nothing was claimed/);
      assert.match(result.out, /packet for A /);
      assert.doesNotMatch(result.out, /NEXT: WAIT|waiting for my turn|NEXT: BUILD/);
    }
    assert.notEqual(results[0].out, results[1].out);
    assert.deepEqual(JSON.parse(readFileSync(f.lock, "utf8")), lock);
    assert.deepEqual(f.fetches(), []);
    assert.equal(f.originRefs(), snapshot);
  } finally {
    clearTimeout(timeout);
  }
}, 20_000);

it("a malformed legacy lock gives local work without disturbing the lock or claiming a row", () => {
  const f = fixture();
  const wt = f.worktree("old");
  writeFileSync(wt.legacyLock, "{");
  const before = f.originRefs();
  const result = f.picker(["--claim", me]);
  assert.equal(result.status, 0);
  assert.match(result.stdout, /NEXT: CEO REVIEW .*read-only/i);
  assert.match(result.stdout, /unreadable|malformed/);
  assert.equal(readFileSync(wt.legacyLock, "utf8"), "{");
  assert.equal(f.originRefs(), before);
  assert.deepEqual(f.fetches(), []);
  assert.equal(f.picker(["--claim", me, "--task", "A"]).status, 4);
});

it("the free picker still claims a real row", () => {
  const f = fixture();
  const result = f.picker(["--claim", me]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /NEXT: BUILD A/);
  assert.match(f.originRefs(), /refs\/heads\/agent\/queue\/a/);
}, 30_000);

it("still respects the explicit task and red-main constraints", () => {
  const input = board();
  const only = { ...input, only: "N" };
  const targeted = neverIdle(pickNextTask(only), only);
  assert.equal(targeted.kind, "build");
  assert.equal(targeted.task.id, "N");
  const red = { ...input, mainCi: { state: "red", sha } };
  assert.equal(neverIdle(pickNextTask(red), red).kind, "fix-main");
});

it("keeps the landing slot busy even when all alternatives have been excluded", () => {
  const input = board();
  input.avoid = new Set(["N", "O"]);
  const held = input.branches.get(LAND_SLOT);
  const next = neverIdle(pickNextTask(input), input);
  assert.equal(next.kind, "ceo");
  assert.match(next.standIn.held, /Other/);
  assert.equal(input.branches.get(LAND_SLOT), held);
});

function repeatedRow(change: Record<string, unknown> = {}) {
  const f = fixture();
  const list = f.work + "/docs/plans/assignments.json";
  const doc = JSON.parse(readFileSync(list, "utf8"));
  doc.tasks.push({ ...doc.tasks[0], ...change });
  const contents = JSON.stringify(doc);
  writeFileSync(list, contents);
  f.git("commit", "-am", "second queue entry");
  f.git("push", "origin", "main");
  return { f, list, contents };
}

it("an identical row repeated on main gives one real claim and leaves the queue untouched", () => {
  const { f, list, contents } = repeatedRow();
  const first = f.picker(["--claim", me]);
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stderr, /identical.*A/);
  assert.match(first.stdout, /NEXT: BUILD A/);
  const second = f.picker(["--claim", "Fixture · other"]);
  assert.equal(second.status, 0, second.stderr);
  assert.doesNotMatch(second.stdout, /NEXT: BUILD A/);
  assert.equal(readFileSync(list, "utf8"), contents);
  assert.equal(f.git("show", "origin/main:docs/plans/assignments.json"), contents);
}, 30_000);

it("conflicting copies still fail validation before any claim", () => {
  const { f } = repeatedRow({ status: "done" });
  const before = f.originRefs();
  const result = f.picker(["--claim", me]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /duplicate id/);
  assert.equal(f.originRefs(), before);
  assert.deepEqual(f.fetches(), []);
}, 20_000);
