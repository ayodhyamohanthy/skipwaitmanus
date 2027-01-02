import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CLOUD_ROUTES, autoLandCandidates, autoLandHold, graphqlOrRest, prNumberOf, releaseHoldLine, runAutoLand, UPDATE_BEHIND_BRANCHES, assignPendingDecisionIdAtLand, pendingDecisionFilesIn } from "./autoLand.mjs";

// PICKER-auto-land (D-371): green, in-sync task pull requests land on their own.
const SHA = "a".repeat(40);
const OTHER = "b".repeat(40);
const url = (n: number) => `https://github.com/o/r/pull/${n}`;
const task = (id: string, status = "todo") => ({ id, branch: `agent/queue/${id.toLowerCase()}`, status });

describe("autoLandCandidates", () => {
  const tasks = [task("A"), task("B"), task("C"), task("D", "owner"), task("E"), task("F")];
  const prCi = new Map<string, { state: string; sha?: string }>([
    ["agent/queue/a", { state: "green", sha: SHA }],
    ["agent/queue/b", { state: "green", sha: SHA }],
    ["agent/queue/c", { state: "green", sha: SHA }],
    ["agent/queue/d", { state: "green", sha: SHA }],
    ["agent/queue/e", { state: "running", sha: SHA }],
    ["agent/queue/f", { state: "green" }],
  ]);
  const rows = [
    { id: "A", state: "pr-green", health: "green", pr: url(1) },
    { id: "B", state: "pr-green", health: "red", pr: url(2) }, // reported blocked or red
    { id: "C", state: "re-sync (D-371)", health: "open", pr: url(3) }, // out of sync
    { id: "D", state: "pr-green", health: "green", pr: url(4) }, // parked
    { id: "E", state: "pr-green", health: "green", pr: url(5) }, // CI moved on
    { id: "F", state: "pr-green", health: "green", pr: url(6) }, // no green sha
    { id: "Z", state: "pr-green", health: "green", pr: url(7) }, // no such task
    { id: "A", state: "pr-green", health: "progress", pr: url(8) }, // review still pending under the old rule
  ];

  it("keeps only green rows of open, unparked tasks with a green CI head", () => {
    expect(autoLandCandidates({ rows, tasks, prCi })).toEqual([{ id: "A", number: 1, branch: "agent/queue/a", sha: SHA, quietHours: null }]);
  });

  it("reads the number from a PR URL and nothing else", () => {
    expect(prNumberOf(url(1402))).toBe(1402);
    expect(prNumberOf("https://github.com/o/r/pull/0")).toBeNull();
    expect(prNumberOf("https://github.com/o/r/issues/5")).toBeNull();
    expect(prNumberOf(undefined)).toBeNull();
  });
});

describe("autoLandHold", () => {
  it("holds while main is not green or the pull requests are unknown", () => {
    expect(autoLandHold({ mainCi: { state: "green" }, openPrs: new Map() })).toBeNull();
    expect(autoLandHold({ mainCi: { state: "red" }, openPrs: new Map() })).toContain("main CI is red");
    expect(autoLandHold({ mainCi: { state: "running-after-red" }, openPrs: new Map() })).toContain("running-after-red");
    expect(autoLandHold({ mainCi: { state: "unknown" }, openPrs: new Map() })).toContain("unknown");
    expect(autoLandHold({ mainCi: { state: "green" }, openPrs: null })).toBe("pull requests unreadable");
  });
});

describe("runAutoLand", () => {
  const base = { state: "open", merged: false, draft: false, node_id: "N", mergeable_state: "clean", auto_merge: null };
  function harness(pulls: Record<number, object>, fail: Partial<Record<string, string>> = {}) {
    const calls: string[] = [];
    const lines: string[] = [];
    const io = {
      readPull: async (n: number) => { calls.push(`read ${n}`); if (fail.read) throw new Error(fail.read); return pulls[n]; },
      markReady: async (id: string) => { calls.push(`ready ${id}`); if (fail.ready) throw new Error(fail.ready); },
      updateBranch: async (n: number, sha: string) => { calls.push(`update ${n} ${sha.slice(0, 1)}`); },
      enableAutoMerge: async (id: string) => { calls.push(`auto ${id}`); if (fail.auto) throw new Error(fail.auto); },
      mergeNow: async (n: number, sha: string) => { calls.push(`merge ${n} ${sha.slice(0, 1)}`); },
      log: (line: string) => lines.push(line),
    };
    return { io, calls, lines };
  }
  const c = (number: number, quietHours: number | null = 3) => ({ id: `T${number}`, number, branch: `agent/queue/t${number}`, sha: SHA, quietHours });
  const pr = (number: number, extra: object = {}) => ({ ...base, head: { ref: `agent/queue/t${number}`, sha: SHA }, ...extra });

  it("does not update a branch only because it is behind main (D-542: the up-to-date rule is off)", async () => {
    expect(UPDATE_BEHIND_BRANCHES).toBe(false);
    const h = harness({ 1: pr(1, { draft: true, mergeable_state: "behind" }) });
    const r = await runAutoLand([c(1)], h.io);
    expect(h.calls).toEqual(["read 1", "ready N", "auto N"]);
    expect(r).toEqual([{ id: "T1", number: 1, outcome: "queued", detail: "ready, auto-merge on" }]);
  });

  it("still reports a conflicting branch to its holder without updating it", async () => {
    const h = harness({ 5: pr(5, { mergeable_state: "dirty" }) });
    const r = await runAutoLand([c(5)], h.io);
    expect(h.calls).toEqual(["read 5"]);
    expect(r[0]).toEqual({ id: "T5", number: 5, outcome: "conflict", detail: "merge conflict with main; the holder merges main" });
  });

  it("with updateBehind on, marks a draft ready, updates a behind branch and turns auto-merge on", async () => {
    const h = harness({ 1: pr(1, { draft: true, mergeable_state: "behind" }) });
    const r = await runAutoLand([c(1)], h.io, { updateBehind: true });
    expect(h.calls).toEqual(["read 1", "ready N", "update 1 a", "auto N"]);
    expect(r).toEqual([{ id: "T1", number: 1, outcome: "queued", detail: "ready, updated with main, auto-merge on" }]);
    expect(h.lines).toEqual(["auto-land: T1 #1 queued (ready, updated with main, auto-merge on)"]);
  });

  it("does nothing more for a PR already queued", async () => {
    const h = harness({ 2: pr(2, { auto_merge: { merge_method: "squash" } }) });
    expect((await runAutoLand([c(2)], h.io))[0].outcome).toBe("already-queued");
    expect(h.calls).toEqual(["read 2"]);
  });

  it("leaves a conflicting, closed, moved or foreign-branch PR alone", async () => {
    const h = harness({
      3: pr(3, { mergeable_state: "dirty" }),
      4: pr(4, { state: "closed" }),
      5: pr(5, { head: { ref: "agent/queue/t5", sha: OTHER } }),
      6: pr(6, { head: { ref: "someone/else", sha: SHA } }),
      7: pr(7, { merged: true }),
    });
    const r = await runAutoLand([c(3), c(4), c(5), c(6), c(7)], h.io);
    expect(r.map(x => x.outcome)).toEqual(["conflict", "skipped", "skipped", "skipped", "skipped"]);
    expect(h.calls.filter(x => !x.startsWith("read"))).toEqual([]);
  });

  it("reports an API failure and still lands the next candidate", async () => {
    const pulls = { 8: pr(8, { draft: true }), 9: pr(9) };
    const h = harness(pulls, { ready: "GraphQL 403" });
    const r = await runAutoLand([c(8), c(9)], h.io);
    expect(r[0]).toEqual({ id: "T8", number: 8, outcome: "error", detail: "GraphQL 403" });
    expect(r[1].outcome).toBe("queued");
    expect(h.calls).toContain("auto N");
  });

  it("leaves a draft alone while its holder was active in the last 2 hours", async () => {
    const h = harness({ 10: pr(10, { draft: true }), 11: pr(11, { draft: true }) });
    const r = await runAutoLand([c(10, 1), c(11, null)], h.io);
    expect(r.map(x => x.outcome)).toEqual(["skipped", "skipped"]);
    expect(r[0].detail).toContain("draft");
    expect(h.calls).toEqual(["read 10", "read 11"]);
  });

  it("merges a clean ready PR over REST when auto-merge cannot be enabled", async () => {
    const h = harness({ 12: pr(12) }, { auto: "GitHub GraphQL answered 403" });
    const r = await runAutoLand([c(12)], h.io);
    expect(r[0]).toEqual({ id: "T12", number: 12, outcome: "queued", detail: "merged" });
    expect(h.calls).toEqual(["read 12", "auto N", "merge 12 a"]);
  });

  it("never merges a behind or draft PR over REST", async () => {
    const h = harness({ 13: pr(13, { mergeable_state: "behind" }) }, { auto: "GitHub GraphQL answered 403" });
    const r = await runAutoLand([c(13)], h.io, { updateBehind: true });
    expect(r[0].outcome).toBe("error");
    expect(h.calls).toEqual(["read 13", "update 13 a", "auto N"]);
  });

  it("does nothing with no candidates", async () => {
    const h = harness({});
    expect(await runAutoLand([], h.io)).toEqual([]);
    expect(h.calls).toEqual([]);
  });
});

// PICKER-auto-land-cloud (D-373 (4), D-376): the cloud route and the release hold.
describe("release hold (D-376)", () => {
  const REL = "c".repeat(40);
  const release = (states: string[], extra: object = {}) => ({ sha: REL, incidents: [1446], lights: states.map((state, i) => ({ number: i + 1, state, sha: REL })), ...extra });
  const red = release(["green", "green", "green", "green", "red", "green", "red"]);
  const green = release(["green", "green", "green", "green", "green", "green", "green"]);
  const tasks = [
    { id: "FIX", branch: "agent/queue/fix", status: "todo", note: `Repairs the release.\nFixes release: ${REL}` },
    { id: "INC", branch: "agent/queue/inc", status: "todo", note: "Fixes incident: #1446" },
    { id: "OTHER", branch: "agent/queue/other", status: "todo" },
  ];
  const prCi = new Map(tasks.map(t => [t.branch, { state: "green", sha: SHA }]));
  const rows = tasks.map((t, i) => ({ id: t.id, state: "pr-green", health: "green", pr: url(20 + i) }));
  const ids = (release: object | null) => autoLandCandidates({ rows, tasks, prCi, release }).map(c => c.id);

  it("lands only a registered release fix while the live release is red", () => {
    expect(ids(red)).toEqual(["FIX", "INC"]);
    expect(releaseHoldLine(red)).toBe(`live release ${REL.slice(0, 8)} is red on lights 5, 7; only a registered release fix or a documentation-only pull request lands (D-212, D-376, D-520 (5))`);
  });
  it("adds no hold for a green or unreadable release, or for a red light on another SHA", () => {
    expect(ids(green)).toEqual(["FIX", "INC", "OTHER"]);
    expect(ids(null)).toEqual(["FIX", "INC", "OTHER"]);
    expect(ids(release(["green", "green", "green", "red"], { lights: [{ number: 4, state: "red", sha: "d".repeat(40) }] }))).toEqual(["FIX", "INC", "OTHER"]);
    expect(releaseHoldLine(green)).toBeNull();
    expect(releaseHoldLine(null)).toBeNull();
  });
  it("lands nothing while red when no row is a registered fix", () => {
    expect(autoLandCandidates({ rows: rows.slice(2), tasks, prCi, release: red })).toEqual([]);
  });
});

// BUG-3150: GitHub computes mergeability lazily, so the first read after main moves can answer "unknown";
// when auto-merge then fails on a now-clean PR, one re-read settles it and the REST merge fallback lands it.
describe("mergeability re-read (BUG-3150)", () => {
  const base = { state: "open", merged: false, draft: false, node_id: "N", auto_merge: null };
  const c = (number: number) => ({ id: `T${number}`, number, branch: `agent/queue/t${number}`, sha: SHA, quietHours: 3 });
  const pr = (number: number, extra: object = {}) => ({ ...base, head: { ref: `agent/queue/t${number}`, sha: SHA }, mergeable_state: "clean", ...extra });
  const autoError = "GraphQL refused (403); REST route failed: GitHub /pulls/40/ccr/auto_merge answered 422";
  function harness(readings: Array<object | Error>) {
    const calls: string[] = [];
    let reads = 0;
    const io = {
      readPull: async (n: number) => {
        calls.push(`read ${n}`);
        const next = readings[Math.min(reads, readings.length - 1)];
        reads += 1;
        if (next instanceof Error) throw next;
        return next;
      },
      markReady: async () => {},
      updateBranch: async () => {},
      enableAutoMerge: async () => { calls.push("auto"); throw new Error(autoError); },
      mergeNow: async (n: number, sha: string) => { calls.push(`merge ${n} ${sha.slice(0, 1)}`); },
      log: () => {},
    };
    return { io, calls };
  }

  it("re-reads an unknown first read and merges now when the PR is clean and not a draft", async () => {
    const h = harness([pr(40, { mergeable_state: "unknown" }), pr(40)]);
    const r = await runAutoLand([c(40)], h.io);
    expect(r).toEqual([{ id: "T40", number: 40, outcome: "queued", detail: "merged" }]);
    expect(h.calls).toEqual(["read 40", "auto", "read 40", "merge 40 a"]);
  });

  it("does not re-read a PR whose first read was already clean or behind", async () => {
    const clean = harness([pr(41)]);
    expect((await runAutoLand([c(41)], clean.io))[0].detail).toBe("merged");
    expect(clean.calls).toEqual(["read 41", "auto", "merge 41 a"]);
    const behind = harness([pr(42, { mergeable_state: "behind" })]);
    expect((await runAutoLand([c(42)], behind.io))[0].outcome).toBe("error");
    expect(behind.calls).toEqual(["read 42", "auto"]);
  });

  it.each([
    ["still unknown", [pr(43, { mergeable_state: "unknown" }), pr(43, { mergeable_state: "unknown" })]],
    ["behind", [pr(43, { mergeable_state: "unknown" }), pr(43, { mergeable_state: "behind" })]],
    ["dirty", [pr(43, { mergeable_state: "unknown" }), pr(43, { mergeable_state: "dirty" })]],
    ["a draft", [pr(43, { mergeable_state: "unknown" }), pr(43, { draft: true })]],
    ["closed", [pr(43, { mergeable_state: "unknown" }), pr(43, { state: "closed" })]],
    ["merged", [pr(43, { mergeable_state: "unknown" }), pr(43, { merged: true })]],
    ["moved to another head", [pr(43, { mergeable_state: "unknown" }), pr(43, { head: { ref: "agent/queue/t43", sha: OTHER } })]],
    ["unreadable", [pr(43, { mergeable_state: "unknown" }), new Error("read failed")]],
  ])("keeps the auto-merge error and never merges when the re-read is %s", async (_name, readings) => {
    const h = harness(readings);
    const r = await runAutoLand([c(43)], h.io);
    expect(r).toEqual([{ id: "T43", number: 43, outcome: "error", detail: autoError }]);
    expect(h.calls).toEqual(["read 43", "auto", "read 43"]);
  });
});

describe("cloud route (D-373 (4))", () => {
  const refused = () => Object.assign(new Error("GitHub GraphQL answered 403"), { status: 403 });
  const base = { state: "open", merged: false, node_id: "N", auto_merge: null };
  const c = (number: number) => ({ id: `T${number}`, number, branch: `agent/queue/t${number}`, sha: SHA, quietHours: 3 });
  const pr = (number: number, extra: object = {}) => ({ ...base, draft: false, mergeable_state: "clean", head: { ref: `agent/queue/t${number}`, sha: SHA }, ...extra });
  function io(pulls: Record<number, object>, { graphql = refused, restFails = [] as number[] } = {}) {
    const calls: string[] = [];
    const rest = (route: { method: string; path: string; body: object }, number: number) => {
      calls.push(`${route.method} ${route.path} ${JSON.stringify(route.body)}`);
      if (restFails.includes(number)) throw new Error("GitHub /ccr answered 422");
    };
    return {
      calls,
      io: {
        readPull: async (n: number) => pulls[n],
        markReady: graphqlOrRest(async () => { calls.push("graphql ready"); throw graphql(); }, async (_id: string, n: number) => rest(CLOUD_ROUTES.ready(n), n)),
        updateBranch: async (n: number) => { calls.push(`update ${n}`); },
        enableAutoMerge: graphqlOrRest(async () => { calls.push("graphql auto"); throw graphql(); }, async (_id: string, n: number) => rest(CLOUD_ROUTES.autoMerge(n), n)),
        mergeNow: async (n: number) => { calls.push(`merge ${n}`); },
        log: () => {},
      },
    };
  }

  it("marks a quiet draft ready and turns auto-merge on over REST when GraphQL is refused", async () => {
    const h = io({ 30: pr(30, { draft: true, mergeable_state: "behind" }) });
    const r = await runAutoLand([c(30)], h.io, { updateBehind: true });
    expect(r).toEqual([{ id: "T30", number: 30, outcome: "queued", detail: "ready, updated with main, auto-merge on" }]);
    expect(h.calls).toEqual([
      "graphql ready", "POST /pulls/30/ccr/ready_for_review {}",
      "update 30",
      "graphql auto", 'PUT /pulls/30/ccr/auto_merge {"merge_method":"squash"}',
    ]);
  });

  it("reports a failed REST route on its own line and still lands the next candidate", async () => {
    const h = io({ 31: pr(31, { mergeable_state: "behind" }), 32: pr(32) }, { restFails: [31] });
    const r = await runAutoLand([c(31), c(32)], h.io);
    expect(r[0]).toEqual({ id: "T31", number: 31, outcome: "error", detail: "GraphQL refused (403); REST route failed: GitHub /ccr answered 422" });
    expect(r[1]).toEqual({ id: "T32", number: 32, outcome: "queued", detail: "auto-merge on" });
    expect(h.calls).not.toContain("merge 31");
  });

  it("never takes the REST route for a GraphQL error other than the proxy's 403", async () => {
    const other = () => Object.assign(new Error("GitHub GraphQL answered 502"), { status: 502 });
    const h = io({ 33: pr(33, { draft: true }) }, { graphql: other });
    const r = await runAutoLand([c(33)], h.io);
    expect(r[0]).toEqual({ id: "T33", number: 33, outcome: "error", detail: "GitHub GraphQL answered 502" });
    expect(h.calls).toEqual(["graphql ready"]);
    const plain = graphqlOrRest(async () => { throw new Error("no status"); }, async () => "rest");
    await expect(plain()).rejects.toThrow("no status");
  });

  it("always asks for a merge commit, never squash or rebase", () => {
    expect(CLOUD_ROUTES.autoMerge(7)).toEqual({ method: "PUT", path: "/pulls/7/ccr/auto_merge", body: { merge_method: "squash" } });
    expect(CLOUD_ROUTES.ready(7)).toEqual({ method: "POST", path: "/pulls/7/ccr/ready_for_review", body: {} });
  });
});

// D-548, PICKER-superseded-bug-pr: a superseded or closed-and-reopened pull request is never a landing candidate.
describe("autoLand: superseded or reopened pull requests (D-548)", () => {
  const tasks = [task("A"), task("B"), task("C"), task("D")];
  const prCi = new Map(tasks.map(t => [t.branch, { state: "green", sha: SHA }]));
  const rows = tasks.map((t, i) => ({ id: t.id, state: "pr-green", health: "green", pr: url(31 + i) }));

  it("skips a reopened PR, a superseded PR and a report recording Superseded; a normal green PR still qualifies", () => {
    const prFacts = new Map<string, Record<string, unknown>>([
      ["agent/queue/a", { reopened: true }],
      ["agent/queue/b", { superseded: true }],
    ]);
    const withReport = rows.map(r => r.id === "C" ? { ...r, report: { status: "green", who: "X", note: "Superseded: PR #2877 landed the same fix; closed." } } : r);
    expect(autoLandCandidates({ rows: withReport, tasks, prCi, prFacts }).map(c => c.id)).toEqual(["D"]);
    expect(autoLandCandidates({ rows, tasks, prCi, prFacts }).map(c => c.id)).toEqual(["C", "D"]);
  });

  it("never enables auto-merge on a superseded or reopened PR read live", async () => {
    const base = { state: "open", merged: false, draft: false, node_id: "N", mergeable_state: "clean", auto_merge: null };
    const calls: string[] = [];
    const io = {
      readPull: async (n: number) => ({ ...base, head: { ref: `agent/queue/t${n}`, sha: SHA }, ...(n === 1 ? { body: "Superseded by #2877. Closing this duplicate." } : { reopened: true }) }),
      markReady: async () => { calls.push("ready"); },
      updateBranch: async () => { calls.push("update"); },
      enableAutoMerge: async () => { calls.push("auto"); },
      mergeNow: async () => { calls.push("merge"); },
      log: () => {},
    };
    const candidates = [1, 2].map(n => ({ id: `T${n}`, number: n, branch: `agent/queue/t${n}`, sha: SHA, quietHours: 3 }));
    const r = await runAutoLand(candidates, io);
    expect(r.map(x => x.outcome)).toEqual(["skipped", "skipped"]);
    expect(r[0].detail).toContain("superseded");
    expect(r[1].detail).toContain("reopened");
    expect(calls).toEqual([]);
  });
});

const gitOut = (cwd: string, args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

// PROCESS-decision-id-assign-at-land (D-1289): a pending decision file is given its id before auto-merge arms.
describe("decision id assignment at land (D-1289)", () => {
  const base = { state: "open", merged: false, draft: false, node_id: "N", mergeable_state: "clean", auto_merge: null };
  const candidate = (number: number) => ({ id: `T${number}`, number, branch: `agent/queue/t${number}`, sha: SHA, quietHours: 3 });
  const pull = (number: number, extra: object = {}) => ({ ...base, head: { ref: `agent/queue/t${number}`, sha: SHA }, ...extra });
  const tempDirs: string[] = [];
  afterEach(() => { for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

  function harness(calls: string[], extra: Record<string, unknown> = {}) {
    const io = {
      readPull: async (n: number) => { calls.push(`read ${n}`); return pull(n); },
      markReady: async () => { calls.push("ready"); },
      updateBranch: async () => { calls.push("update"); },
      enableAutoMerge: async () => { calls.push("auto"); },
      mergeNow: async () => { calls.push("merge"); },
      log: () => {},
      ...extra,
    };
    return io;
  }

  it("assigns the pending decision id before auto-merge is turned on", async () => {
    const calls: string[] = [];
    const io = harness(calls, {
      preparePendingDecision: async (c: { number: number }) => { calls.push(`assign ${c.number}`); return { needed: true, ids: ["D-1291"], sha: OTHER }; },
    });
    const r = await runAutoLand([candidate(50)], io);
    expect(calls).toEqual(["read 50", "assign 50", "auto"]);
    expect(r).toEqual([{ id: "T50", number: 50, outcome: "queued", detail: "decision id D-1291 assigned, auto-merge on" }]);
  });

  it("marks a quiet draft ready only after assigning the pending id", async () => {
    const calls: string[] = [];
    const io = harness(calls, {
      readPull: async (n: number) => { calls.push(`read ${n}`); return pull(n, { draft: true }); },
      preparePendingDecision: async () => { calls.push("assign"); return { needed: true, ids: ["D-1292"], sha: OTHER }; },
    });
    const r = await runAutoLand([candidate(51)], io);
    expect(calls).toEqual(["read 51", "assign", "ready", "auto"]);
    expect(r[0]).toEqual({ id: "T51", number: 51, outcome: "queued", detail: "decision id D-1292 assigned, ready, auto-merge on" });
  });

  it("leaves a candidate with no pending decision file untouched", async () => {
    const calls: string[] = [];
    const io = harness(calls, { preparePendingDecision: async () => { calls.push("assign"); return { needed: false }; } });
    const r = await runAutoLand([candidate(52)], io);
    expect(calls).toEqual(["read 52", "assign", "auto"]);
    expect(r).toEqual([{ id: "T52", number: 52, outcome: "queued", detail: "auto-merge on" }]);
  });

  it("does not update a behind branch with the old head after pushing the assigned id", async () => {
    const calls: string[] = [];
    const io = harness(calls, {
      readPull: async (n: number) => { calls.push(`read ${n}`); return pull(n, { mergeable_state: "behind" }); },
      preparePendingDecision: async () => { calls.push("assign"); return { needed: true, ids: ["D-1293"], sha: OTHER }; },
    });
    const r = await runAutoLand([candidate(53)], io, { updateBehind: true });
    expect(calls).toEqual(["read 53", "assign", "auto"]);
    expect(r[0].outcome).toBe("queued");
  });

  it("never merges over REST after pushing a new head when auto-merge fails", async () => {
    const calls: string[] = [];
    const io = harness(calls, {
      preparePendingDecision: async () => { calls.push("assign"); return { needed: true, ids: ["D-1294"], sha: OTHER }; },
      enableAutoMerge: async () => { calls.push("auto"); throw new Error("GraphQL refused (403); REST route failed: GitHub /ccr answered 422"); },
    });
    const r = await runAutoLand([candidate(54)], io);
    expect(r[0].outcome).toBe("error");
    expect(calls).toEqual(["read 54", "assign", "auto"]);
  });

  it("reports a failed assignment without arming auto-merge", async () => {
    const calls: string[] = [];
    const io = harness(calls, {
      preparePendingDecision: async () => { calls.push("assign"); throw new Error("push rejected"); },
    });
    const r = await runAutoLand([candidate(55)], io);
    expect(calls).toEqual(["read 55", "assign"]);
    expect(r).toEqual([{ id: "T55", number: 55, outcome: "error", detail: "push rejected" }]);
  });

  it("recognises only pending decision paths among changed files", () => {
    expect(pendingDecisionFilesIn(["docs/decisions/D-PENDING-alpha.md", "docs/decisions/D-1291.md", "docs/plans/PROCESS-x.md"])).toEqual(["docs/decisions/D-PENDING-alpha.md"]);
    expect(pendingDecisionFilesIn([])).toEqual([]);
  });

  it("commits and pushes the next id above origin/main's register on a real branch", () => {
    const root = mkdtempSync(join(tmpdir(), "skipwait-land-"));
    tempDirs.push(root);
    const origin = join(root, "origin.git");
    const repo = join(root, "repo");
    mkdirSync(repo);
    gitOut(root, ["init", "--bare", "--quiet", origin]);
    gitOut(repo, ["init", "--quiet", "-b", "main"]);
    gitOut(repo, ["config", "user.name", "Test"]);
    gitOut(repo, ["config", "user.email", "test@example.invalid"]);
    mkdirSync(join(repo, "docs", "decisions"), { recursive: true });
    writeFileSync(join(repo, "docs", "DECISIONS.md"), "# Decisions\n\n| ID | Date | Decision |\n|---|---|---|\n");
    writeFileSync(join(repo, "docs", "decisions", "D-1291.md"), "---\nid: D-1291\ndate: 2026-12-26\nstatus: active\naffects: none\n---\n**On main**\n\nBody.\n");
    // PROCESS-decision-id-high-water: the mark decides the next id, so a register that main can assign from carries one.
    writeFileSync(join(repo, "docs", "decisions", "ID_HIGH_WATER.json"), "{\n  \"highWater\": 1292\n}\n");
    gitOut(repo, ["add", "."]);
    gitOut(repo, ["commit", "--quiet", "-m", "main"]);
    gitOut(repo, ["remote", "add", "origin", origin]);
    gitOut(repo, ["push", "--quiet", "-u", "origin", "main"]);
    gitOut(repo, ["checkout", "--quiet", "-b", "agent/queue/pending-1291"]);
    writeFileSync(join(repo, "docs", "decisions", "D-PENDING-1291.md"), "---\nid: D-PENDING\ndate: 2026-12-26\nstatus: active\naffects: none\n---\n**Pending**\n\nBody.\n");
    gitOut(repo, ["add", "."]);
    gitOut(repo, ["commit", "--quiet", "-m", "pending"]);
    const sha = gitOut(repo, ["rev-parse", "HEAD"]);
    gitOut(repo, ["push", "--quiet", "origin", "HEAD:refs/heads/agent/queue/pending-1291"]);
    gitOut(repo, ["fetch", "--quiet", "origin", "+refs/heads/main:refs/remotes/origin/main", "+refs/heads/agent/queue/pending-1291:refs/remotes/origin/agent/queue/pending-1291"]);
    const result = assignPendingDecisionIdAtLand({ id: "T1", number: 1, branch: "agent/queue/pending-1291", sha, quietHours: 3 }, { cwd: repo });
    expect(result).toMatchObject({ needed: true, ids: ["D-1292"] });
    const remoteTip = gitOut(repo, ["ls-remote", "origin", "refs/heads/agent/queue/pending-1291"]).split(/\s+/)[0];
    expect(gitOut(repo, ["show", `${remoteTip}:docs/decisions/D-1292.md`])).toContain("id: D-1292");
    expect(() => gitOut(repo, ["show", `${remoteTip}:docs/decisions/D-PENDING-1291.md`])).toThrow();

    gitOut(repo, ["checkout", "--quiet", "-b", "agent/queue/no-pending", "main"]);
    writeFileSync(join(repo, "notes.txt"), "not a decision file\n");
    gitOut(repo, ["add", "notes.txt"]);
    gitOut(repo, ["commit", "--quiet", "-m", "no pending file"]);
    const plainSha = gitOut(repo, ["rev-parse", "HEAD"]);
    gitOut(repo, ["push", "--quiet", "origin", "HEAD:refs/heads/agent/queue/no-pending"]);
    gitOut(repo, ["fetch", "--quiet", "origin", "+refs/heads/agent/queue/no-pending:refs/remotes/origin/agent/queue/no-pending"]);
    const untouched = assignPendingDecisionIdAtLand({ id: "T2", number: 2, branch: "agent/queue/no-pending", sha: plainSha, quietHours: 3 }, { cwd: repo });
    expect(untouched).toEqual({ needed: false });
    expect(gitOut(repo, ["ls-remote", "origin", "refs/heads/agent/queue/no-pending"]).split(/\s+/)[0]).toBe(plainSha);
  });
});

// Tree identity at merge time (docs/DEPLOY.md, "Rebase immediately before merging"): the merge commit GitHub builds
// is the tested tree only while the base has not moved since the run that went green. The gate is recorded on every
// cycle and is a hard gate on the one path where we choose the tree ourselves (mergeNow).
describe("runAutoLand: the merge tree gate", () => {
  const base = { state: "open", merged: false, draft: false, node_id: "N", mergeable_state: "clean", auto_merge: null };
  const c = (number: number) => ({ id: `T${number}`, number, branch: `agent/queue/t${number}`, sha: SHA, quietHours: 3 });
  const pr = (number: number, extra: object = {}) => ({ ...base, head: { ref: `agent/queue/t${number}`, sha: SHA }, ...extra });
  const tree = verdict => async () => ({ verdict, reason: `the ${verdict} reason` });

  it("records a stale merge tree without changing whether auto-merge is armed", async () => {
    const calls: string[] = [];
    const io = {
      readPull: async () => pr(50),
      markReady: async () => {}, updateBranch: async () => {}, mergeNow: async () => {},
      enableAutoMerge: async () => { calls.push("auto"); },
      mergeTree: tree("stale"),
      log: () => {},
    };
    const r = await runAutoLand([c(50)], io);
    expect(calls).toEqual(["auto"]);
    expect(r[0].detail).toContain("merge tree stale: the stale reason");
  });

  it("refuses the immediate merge when the merge tree is not the tested one, and says which", async () => {
    for (const verdict of ["stale", "untested"]) {
      const calls: string[] = [];
      const io = {
        readPull: async () => (calls.push("read"), calls.length === 1 ? pr(51, { mergeable_state: "unknown" }) : pr(51)),
        markReady: async () => {}, updateBranch: async () => {}, mergeTree: tree(verdict),
        enableAutoMerge: async () => { throw new Error("GraphQL refused"); },
        mergeNow: async (n: number) => { calls.push(`merge ${n}`); },
        log: () => {},
      };
      const r = await runAutoLand([c(51)], io);
      expect(calls.filter(call => call.startsWith("merge")), verdict).toEqual([]);
      expect(r[0].outcome).toBe("error");
      expect(r[0].detail).toContain(`merge tree is ${verdict}`);
    }
  });

  it("merges now when the merge tree is tested", async () => {
    const calls: string[] = [];
    const io = {
      readPull: async () => (calls.push("read"), calls.length === 1 ? pr(52, { mergeable_state: "unknown" }) : pr(52)),
      markReady: async () => {}, updateBranch: async () => {}, mergeTree: tree("tested"),
      enableAutoMerge: async () => { throw new Error("GraphQL refused"); },
      mergeNow: async (n: number) => { calls.push(`merge ${n}`); },
      log: () => {},
    };
    const r = await runAutoLand([c(52)], io);
    expect(calls.filter(call => call.startsWith("merge"))).toEqual(["merge 52"]);
    expect(r[0].detail).toBe("merged");
  });
});
