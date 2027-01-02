// @vitest-environment node
// D-083: the queue picker hands every agent the same next task, in Claude
// Code's order, and never two agents the same one. Pins each decision.
import { execFileSync, spawnSync } from "node:child_process";
import { writeSplit } from "./splitAssignments.mjs";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import * as core from "./nextTaskCore.mjs";
import {
  IDLE_MS, ciStateFromRuns, ciRunsHaveCompleted, epicSummaries, localSyncIssues, markerSubject, mergeDecisionRegister, mergedBranchPullFact, parseDecisionFile, parseDecisionRegister, parseMarker, pickNextTask, reviewStateOf, roleOf, statusBoard, validateAssignments,
} from "./nextTaskCore.mjs";
import { renderBoard, renderPick } from "./nextTaskText.mjs";
import { branchFactsBatched, branchFactsPerRef, reportMergeDocsOnly, runLocalCleanup } from "./next-task.mjs";
import { nullableBoundedGitReader } from "./provenanceGitOutput.mjs";
import { scopeViolations } from "./scope-check.mjs";

const root = path.resolve(__dirname, "..");
const real = core.readRowRegister(path.join(root, "docs/plans/rows"));
// decisions files (docs/decisions/README.md): the register is the table rows plus the moved D-<id>.md files.
const realRegister = mergeDecisionRegister([
  ...parseDecisionRegister(readFileSync(path.join(root, "docs/DECISIONS.md"), "utf8")),
  ...readdirSync(path.join(root, "docs/decisions")).filter(name => core.decisionIdFromFileName(name) !== null).map(name => parseDecisionFile(readFileSync(path.join(root, "docs/decisions", name), "utf8"))),
]);
const exists = (p: string) => existsSync(path.join(root, p));
const NOW = Date.parse("2026-10-20T12:00:00Z");
const HOUR = 3_600_000;
const green = { state: "green", sha: "a".repeat(40), url: "https://ci/run/1" };

type Marker = { verb: string; id: string; who: string; verdict?: string };
type Branch = { tipMs: number; merged: boolean; markers: Marker[]; tipSha?: string };
const task = (id: string, extra: Record<string, unknown> = {}) => ({
  id, title: `${id} title`, row: id, packet: "docs/plans/FND-1-toolchain-and-test-collection.md",
  tier: 2, lane: id, branch: `agent/queue/${id.toLowerCase()}`, status: "todo", dependsOn: [] as string[], ...extra,
});
const claimBy = (who: string, id: string, hoursAgo = 1, merged = false): Branch =>
  ({ tipMs: NOW - hoursAgo * HOUR, tipSha: "a".repeat(40), merged, markers: [{ verb: "Claim", id, who }] });
type Report = { id: string; status: string; who: string; at: number; note: string; mergeDocsOnly?: boolean };
type PickOpts = { branches?: [string, Branch][]; prs?: [string, string][] | null; prCi?: [string, string][]; prCiAt?: [string, number][]; merged?: [string, string[]][] | null; reports?: Report[]; claimant?: string; ci?: object; register?: ReturnType<typeof parseDecisionRegister>; prFacts?: [string, Record<string, unknown>][] };
const pick = (tasks: ReturnType<typeof task>[], opts: PickOpts = {}) =>
  pickNextTask({
    tasks, mainCi: opts.ci ?? green, branches: new Map(opts.branches ?? []), openPrs: opts.prs === null ? null : new Map(opts.prs ?? []),
    prCi: new Map((opts.prCi ?? []).map(([b, state]) => [b, { state, ...(state === "green" ? { sha: "a".repeat(40) } : {}), at: new Map(opts.prCiAt ?? []).get(b) }])), reports: opts.reports ?? [],
    mergedHeads: opts.merged === null ? null : new Map((opts.merged ?? []).map(([b, shas]) => [b, new Set(shas)])),
    prFacts: new Map(opts.prFacts ?? []),
    now: NOW, claimant: opts.claimant ?? null, register: opts.register ?? [],
  });
type Outcome = { kind: string; id: string | null };
type RegisterEntry = ReturnType<typeof parseDecisionRegister>[number];
/** A pick in one line, so a pick and an independently computed expectation compare with `toEqual`. */
const outcomeOf = (picked: ReturnType<typeof pickNextTask>): Outcome =>
  "task" in picked ? { kind: picked.kind, id: picked.task.id } : { kind: picked.kind, id: null };
/** One register entry as the fixtures need it: an id and the tasks its "Affects tasks:" cell names. */
const decisionEntry = (id: string, affects: string[] | null = null): RegisterEntry =>
  ({ id, number: Number(id.slice(2)), date: "2026-11-01", title: `${id} fixture`, affects });

/**
 * D-202's staleness rule, restated from the prose rather than imported (owner finite acceptance findings, PR #952,
 * 2026-11-02, gap 1): a row is stale when a decision newer than its `syncedTo` stamp names it, and the newest such
 * decision is the one it must be re-synced to. `core.outOfSyncOf` answers the same question, so calling it here would
 * let one production mistake satisfy both the picker and its expectation — measured: an inclusive-stamp mutation made
 * the picker and its imported oracle answer `resync` together and the live check still passed.
 */
const newestAffectingDecision = (t: { id: string; syncedTo?: string }, register: RegisterEntry[]): string | null => {
  if (!register.length || !t.syncedTo) return null;
  const at = register.findIndex(e => e.id === t.syncedTo);
  if (at < 0) return null;
  for (let i = register.length - 1; i > at; i -= 1) if (register[i].affects?.includes(t.id)) return register[i].id;
  return null;
};

/**
 * D-509's levels, restated from the prose of docs/plans/PICKER-priority.md and importing nothing from the picker, for
 * the same reason as the oracle below: one production mistake must not satisfy both sides of a comparison. Returns
 * each open row's level as a number (0 for P0). The clock is the fixtures' `NOW`; the roadmap's later rows are left
 * out on both sides (these picks pass none), and scripts/nextTaskPriority.test.ts pins that rule on its own.
 */
const restatedLevels = (tasks: ReturnType<typeof task>[], register: RegisterEntry[] = []): Map<string, number> => {
  const DAY = 24 * HOUR;
  const today = Math.floor(NOW / DAY) * DAY;
  const dayOf = (date: string) => Date.parse(`${date.length === 7 ? `${date}-01` : date}T00:00:00Z`);
  // A decision dated within the last 14 days (tomorrow's date still counts: the register runs ahead of UTC).
  const named = new Set(register.filter(e => dayOf(e.date) >= today - 14 * DAY && dayOf(e.date) <= today + DAY).flatMap(e => e.affects ?? []));
  const open = tasks.filter(t => t.status !== "done");
  const isDone = (id: string) => tasks.some(t => t.id === id && t.status === "done");
  const level = new Map<string, number>(), placed = new Set<string>();
  for (const t of open) {
    const row = t as ReturnType<typeof task> & { note?: string; priority?: string; priorityBy?: string };
    const note = String(row.note ?? "");
    const release = /[-.]release$/.test(t.id) || /^(?:Release|Turn on)\s/.test(t.title);
    let own = 2;
    if (/^Fixes release: [a-f0-9]{40}\s*$/m.test(note) || /^Fixes incident: #[1-9][0-9]*\s*$/m.test(note) || /^P0(?![A-Za-z0-9])/.test(t.title)) own = 0;
    else if (named.has(t.id) || (release && t.dependsOn.every(isDone))) own = 1;
    else if (/^D-048-K-/.test(t.id) || t.status === "architect" || t.status === "owner") own = 3;
    // An override needs its decision and never lowers a computed P0.
    const set = ["P0", "P1", "P2", "P3"].indexOf(row.priority ?? "");
    if (own !== 0 && set >= 0 && /^D-\d{3,}$/.test(row.priorityBy ?? "")) { level.set(t.id, set); placed.add(t.id); }
    else level.set(t.id, own);
  }
  // A dependency of a P0 row is P0, and of a P1 row P1, through every open link; a row is only ever raised.
  for (const from of [0, 1]) {
    for (let moved = true; moved;) {
      moved = false;
      for (const t of open) {
        if (level.get(t.id) !== from) continue;
        for (const d of t.dependsOn) {
          if ((level.get(d) ?? -1) <= from || (from === 1 && placed.has(d))) continue;
          level.set(d, from);
          moved = true;
        }
      }
    }
  }
  return level;
};

/**
 * D-272's empty-board eligibility property, restated independently (owner finite acceptance findings, PR #952,
 * 2026-11-02). This is written from the picker's contract in prose, not from its code, so it is a real cross-check:
 * on a green main with no branches, no pull requests and no reports, the picker hands the first row in order whose
 * dependencies are all done and whose status it can hand — a `todo` row as a `build`, a row still waiting for its
 * packet as an `architect` — except that a row a newer decision names (D-202) is handed as a `resync` first.
 * `done`, `in-review` and `owner` rows are not ordinary build candidates. Shared files (D-314) and busy lanes
 * (D-399) never hold another row's build; isolated worktrees and integration preserve both changes.
 * D-509 (owner, Dec 10 2026) puts a level above that order: the highest level with such a row is handed first, and
 * "first row in order" holds inside one level (`restatedLevels` above). A held P0 row's build-ahead counts as P0,
 * so P0 hands its work ahead before any ready row at a lower level; P1 to P3 hand ready work first and work ahead
 * only once no level has a ready row left.
 * D-315 (owner, Nov 10 2026): when nothing at a level is ready, the oldest row at that level held only by unfinished
 * dependencies is worked ahead on its own branch — as a `build`, an `architect` row, or its `resync` when a newer
 * decision names it — except that a row waiting on a dependency parked at `owner` comes after every other one (D-399).
 *
 * The first version of this property returned early on `stop`/`wait` (zero assertions), asserted `build`
 * unconditionally (so a legitimate architect-first registry failed) and let a `resync`/`architect` re-hand of a
 * closed row through. This restatement has no early return, treats every handable kind as first-class, and is
 * pinned by fixed boards and an assertion count. It imports nothing from the picker: staleness and eligibility
 * are restated from their prose, so a production mistake cannot satisfy both sides of the comparison.
 */
const emptyBoardEligibleRow = (tasks: ReturnType<typeof task>[], register: RegisterEntry[] = []): Outcome => {
  const doneIds = new Set(tasks.filter(t => t.status === "done").map(t => t.id));
  const unmet = (t: ReturnType<typeof task>) => (t.dependsOn ?? []).filter(d => !doneIds.has(d));
  const stale = (t: ReturnType<typeof task>) => newestAffectingDecision(t, register) !== null;
  // D-509: the highest level with a row to hand comes first; inside a level, the first row in list order.
  const level = restatedLevels(tasks, register);
  // Ready work at one level: every dependency done, stale first (resync), then architect, then todo.
  const readyAt = (at: number): Outcome | null => {
    for (const t of tasks) {
      if (t.status === "done" || level.get(t.id) !== at || unmet(t).length) continue;
      if (stale(t) && t.status !== "owner") return { kind: "resync", id: t.id };
      if (t.status === "architect") return { kind: "architect", id: t.id };
      if (t.status !== "todo") continue;
      return { kind: "build", id: t.id };
    }
    return null;
  };
  // D-315 work ahead at one level: the oldest row held only by unfinished dependencies, rows whose unmet dependency
  // waits for the owner last (D-399); a stale row is re-synced first (D-202). With none, the first in-sync row
  // parked at `owner` that has a packet is built ahead (never landed). A stale owner row stays with the owner.
  const aheadAt = (at: number): Outcome | null => {
    const byId = new Map(tasks.map(t => [t.id, t]));
    const held = tasks.filter(t => (t.status === "todo" || t.status === "architect") && level.get(t.id) === at && unmet(t).length > 0 && !(t as { needsAccess?: unknown }).needsAccess);
    const parkedDep = (t: ReturnType<typeof task>) => unmet(t).some(d => byId.get(d)?.status === "owner");
    for (const t of [...held.filter(t => !parkedDep(t)), ...held.filter(parkedDep)]) {
      if (stale(t)) return { kind: "resync", id: t.id };
      if (t.status === "architect") return { kind: "architect", id: t.id };
      return { kind: "build", id: t.id };
    }
    const parked = tasks.find(t => level.get(t.id) === at && t.status === "owner" && typeof t.packet === "string" && !stale(t));
    return parked ? { kind: "build", id: parked.id } : null;
  };
  const p0 = readyAt(0) ?? aheadAt(0);
  if (p0) return p0;
  for (let at = 1; at < 4; at += 1) {
    const ready = readyAt(at);
    if (ready) return ready;
  }
  for (let at = 1; at < 4; at += 1) {
    const ahead = aheadAt(at);
    if (ahead) return ahead;
  }
  return { kind: "none", id: null };
};

describe("the task list Claude Code keeps (docs/plans/rows/)", () => {
  it("is valid and every packet it names exists", () => {
    expect(validateAssignments(real, exists, realRegister)).toEqual([]);
  });

  it("agrees with the independent oracle on the live registry, whatever its first row happens to be", () => {
    // D-272's property, minus the part that pinned live data. It used to pin the registry's first four rows by id
    // and assert that the first eligible row was handed in one particular kind, so a legitimate change to any of
    // those rows turned main red and - because a deploy only takes a commit whose own CI is green - blocked every
    // deploy behind it (24 Dec 2026: row SEARCH-universal, with two merged fixes waiting on a green commit). The
    // resolver's behaviour is pinned on fixtures in the next test and on the 18 fixed boards after it. What stays
    // here is the half that is a property of the resolver rather than of the data: the picker and the independent
    // oracle agree on the real registry, the row it hands is one it may hand, and the D-202 badge matches the
    // register. If the registry itself is in a state nobody expected, that is `validateAssignments` and the
    // registry owner's business, not a deploy blocker hidden inside a picker test.
    const emptyBoard = { mainCi: green, branches: new Map(), openPrs: new Map(), now: NOW, claimant: null };
    const first = pickNextTask({ tasks: real.tasks, register: realRegister, ...emptyBoard });
    const oracle = emptyBoardEligibleRow(real.tasks, realRegister);
    expect(outcomeOf(first)).toEqual(oracle);
    expect(oracle.kind).not.toBe("none");
    const picked = (first as { task: { id: string; status: string; dependsOn?: string[] }; ahead?: string[] }).task;
    expect(picked.status).not.toBe("done");
    const doneIds = new Set(real.tasks.filter((t: { id?: string; status?: string }) => t.status === "done").map((t: { id?: string }) => t.id));
    // D-315: a row handed ahead of unfinished dependencies names exactly those dependencies on `ahead`; any other
    // pick has them all done.
    expect((picked.dependsOn ?? []).filter(d => !doneIds.has(d))).toEqual((first as { ahead?: string[] }).ahead ?? []);
    expect(newestAffectingDecision(picked, realRegister) === null).toBe(oracle.kind !== "resync");
  });

  it("hands the first eligible row as resync while a newer decision names it, and as build once it is stamped", () => {
    // The live-registry half of that property, moved onto fixtures, because the row's own kind cannot decide this:
    // the register can. A picker that dropped the badge, or kept it after a stamp, fails one of these four lines,
    // and the second assertion in each pair is the independent oracle rather than the same code path again.
    const stamped = [decisionEntry("D-1"), decisionEntry("D-2", ["FIXTURE-first"])];
    const behind = [task("FIXTURE-first", { syncedTo: "D-1" })];
    expect(outcomeOf(pick(behind, { register: stamped }))).toEqual({ kind: "resync", id: "FIXTURE-first" });
    expect(outcomeOf(pick(behind, { register: stamped }))).toEqual(emptyBoardEligibleRow(behind, stamped));
    const cleared = [task("FIXTURE-first", { syncedTo: "D-2" })];
    expect(outcomeOf(pick(cleared, { register: stamped }))).toEqual({ kind: "build", id: "FIXTURE-first" });
    expect(outcomeOf(pick(cleared, { register: stamped }))).toEqual(emptyBoardEligibleRow(cleared, stamped));
  });

  it("restates the first-pick property on 18 fixed boards, each rejecting a specific wrong picker", () => {
    // The wrong pickers the first version of the property let through (owner findings, PR #952, 2026-11-02):
    // returning the second or the last eligible row, handing a closed, `in-review` or `owner` row, handing a row
    // whose dependency is not done, answering `none`/`wait` while work is outstanding, never answering `architect`,
    // and re-handing a closed row. Every board below fixes one exact answer, so a wrong picker disagrees with at
    // least one of them. `staleOne` is one register used three times; only the row's `status` and `syncedTo` differ
    // between those boards, which is what makes the D-202 resync badge testable at all.
    const staleOne = [decisionEntry("D-1"), decisionEntry("D-2", ["A"])];
    const boards: { name: string; tasks: ReturnType<typeof task>[]; register?: RegisterEntry[]; expect: Outcome }[] = [
      { name: "empty registry", tasks: [], expect: { kind: "none", id: null } },
      { name: "one todo row", tasks: [task("A")], expect: { kind: "build", id: "A" } },
      { name: "first row closed", tasks: [task("A", { status: "done" }), task("B")], expect: { kind: "build", id: "B" } },
      { name: "only the last row is open", tasks: [task("A", { status: "done" }), task("B", { status: "done" }), task("C")], expect: { kind: "build", id: "C" } },
      { name: "two todo rows", tasks: [task("A"), task("B")], expect: { kind: "build", id: "A" } },
      { name: "owner row is never handed before a todo row", tasks: [task("A", { status: "owner" }), task("B")], expect: { kind: "build", id: "B" } },
      { name: "owner row alone is built ahead (D-399)", tasks: [task("A", { status: "done" }), task("B", { status: "owner" })], expect: { kind: "build", id: "B" } },
      { name: "owner row without a packet is never handed", tasks: [task("A", { status: "owner", packet: null })], expect: { kind: "none", id: null } },
      { name: "in-review row is never handed", tasks: [task("A", { status: "in-review" }), task("B")], expect: { kind: "build", id: "B" } },
      { name: "dependency not done, hand the dependency", tasks: [task("A", { dependsOn: ["B"] }), task("B")], expect: { kind: "build", id: "B" } },
      { name: "dependency done, hand the row", tasks: [task("A", { dependsOn: ["B"] }), task("B", { status: "done" })], expect: { kind: "build", id: "A" } },
      { name: "architect row alone", tasks: [task("A", { status: "architect" })], expect: { kind: "architect", id: "A" } },
      // D-509: a row waiting for its packet is P3, so the ready todo row below it (P2) is handed first.
      { name: "architect row above a todo row", tasks: [task("A", { status: "architect" }), task("B")], expect: { kind: "build", id: "B" } },
      { name: "stale row is handed as resync", tasks: [task("A", { syncedTo: "D-1" })], register: staleOne, expect: { kind: "resync", id: "A" } },
      // MS4, which survived every mutant before this board existed: a stale row the owner holds is never handed —
      // not even as a `resync`, because the badge is a hand-out and an `owner` row is not handed at all.
      { name: "stale owner row is never handed as resync", tasks: [task("A", { status: "owner", syncedTo: "D-1" })], register: staleOne, expect: { kind: "none", id: null } },
      { name: "row stamped at the newest decision is a build", tasks: [task("A", { syncedTo: "D-2" })], register: staleOne, expect: { kind: "build", id: "A" } },
      // D-315: a row held only by a dependency parked at `owner` has no ready row at its level, so the oldest such row
      // is worked ahead of its dependency (never landed until the dependency is done).
      { name: "row held only by an owner dependency is built ahead", tasks: [task("A", { dependsOn: ["B"] }), task("B", { status: "owner" })], expect: { kind: "build", id: "A" } },
      // D-315/D-399: rows ahead whose dependency is not parked at `owner` come before one waiting on the owner's row.
      { name: "rows ahead wait on an owner dependency last", tasks: [task("A", { dependsOn: ["B"] }), task("B", { status: "owner" }), task("C", { dependsOn: ["D"] }), task("D", { dependsOn: ["E"] }), task("E", { status: "owner" })], expect: { kind: "build", id: "C" } },
    ];
    const answers = boards.map(board => {
      const actual = outcomeOf(pick(board.tasks, { register: board.register ?? [] }));
      expect(actual, board.name).toEqual(board.expect);
      expect(emptyBoardEligibleRow(board.tasks, board.register ?? []), `${board.name} (oracle)`).toEqual(board.expect);
      return `${actual.kind}:${actual.id}`;
    });
    // The boards pin every handable kind and are not one repeated answer, so a property that answered a constant —
    // `none`, `wait`, or always the first or the last row — cannot satisfy all 18 lines above.
    expect(answers).toHaveLength(18);
    expect(new Set(answers).size).toBeGreaterThanOrEqual(6);
    for (const kind of ["none", "build", "architect", "resync"]) expect(answers.some(a => a.startsWith(`${kind}:`))).toBe(true);
  });

  it.each([
    { name: "shared file across lanes", candidate: { owns: ["shared/contract.ts"] }, waiting: { owns: ["shared/contract.ts"] } },
    { name: "shared file and lane", candidate: { lane: "shared", owns: ["shared/contract.ts"] }, waiting: { lane: "shared", owns: ["shared/contract.ts"] } },
    { name: "overlapping directory ownership", candidate: { owns: ["shared/contract.ts"] }, waiting: { owns: ["shared/**"] } },
    { name: "busy lane without ownership", candidate: { lane: "shared" }, waiting: { lane: "shared" } },
  ])("keeps the first build eligible with an in-review $name (D-314/D-399)", ({ candidate, waiting }) => {
    const tasks = [task("A", candidate), task("B", { status: "in-review", ...waiting })];
    const expected = { kind: "build", id: "A" };
    expect(outcomeOf(pick(tasks))).toEqual(expected);
    expect(emptyBoardEligibleRow(tasks)).toEqual(expected);
  });


  it("does not let a later row's status move the first pick", () => {
    // A later todo row is not a hold: changing it to owner only removes a candidate. D-314/D-399 also prevent
    // shared-file and busy-lane holds; the fixed boards above exercise those independently of registry contents.
    const first = outcomeOf(pick(real.tasks, { register: realRegister }));
    expect(first.kind).not.toBe("none");
    expect(first.id).not.toBe(null);
    const at = real.tasks.findIndex((t: { id?: string }) => t.id === first.id);
    const target = real.tasks.slice(at + 1).find((t: { status?: string }) => t.status === "todo");
    expect(target).toBeTruthy();
    const moved = real.tasks.map((t: { id?: string }) => (t.id === target?.id ? { ...t, status: "owner" } : t));
    expect(outcomeOf(pick(moved, { register: realRegister }))).toEqual(first);
    expect(emptyBoardEligibleRow(moved, realRegister)).toEqual(first);
  });


  it("rejects unknown keys, duplicates, bad branches, missing packets, unknown dependencies and cycles", () => {
    const bad = {
      version: 1, repo: "o/r", extra: true,
      tasks: [
        task("A", { colour: "red", dependsOn: ["B"] }),
        task("A", { branch: "feature/x", dependsOn: ["B"] }),
        task("B", { packet: null, dependsOn: ["A", "Z"] }),
        task("C", { branch: "agent/review/c", packet: "docs/plans/nope.md", tier: 4, status: "doing" }),
      ],
    };
    const errors = validateAssignments(bad, exists).join("\n");
    for (const expected of [
      'unknown top-level key "extra"', 'unknown key "colour"', "duplicate id", "branch must be agent/<owner>/<slug>",
      "a todo task needs a packet", "depends on unknown task Z", "dependency cycle", "reserved for review locks",
      "packet docs/plans/nope.md does not exist", "tier must be 1, 2 or 3", "status must be one of",
    ]) expect(errors).toContain(expected);
  });
});

describe("main's CI decides first (D-082)", () => {
  const run = (status: string, conclusion: string | null, sha = "b".repeat(40)) => ({ status, conclusion, head_sha: sha, html_url: `https://ci/${sha.slice(0, 4)}` });

  it("reads green, red, running, running after red, and unknown from the newest runs", () => {
    expect(ciStateFromRuns([run("completed", "success")]).state).toBe("green");
    expect(ciStateFromRuns([run("completed", "failure")]).state).toBe("red");
    expect(ciStateFromRuns([run("in_progress", null), run("completed", "success")]).state).toBe("running");
    expect(ciStateFromRuns([run("in_progress", null), run("completed", "failure")]).state).toBe("running-after-red");
    expect(ciStateFromRuns([run("completed", "cancelled"), run("completed", "failure")]).state).toBe("red");
    expect(ciStateFromRuns([]).state).toBe("unknown");
  });

  it("pages past a queued backlog until a completed run is found (PICKER-main-ci-backlog)", () => {
    // 20 Dec 2026: 11 queued main CI runs pushed the last completed run past the newest page, so the
    // picker read main's CI as unknown and stopped every session.
    expect(ciRunsHaveCompleted([run("queued", null), run("in_progress", null)])).toBe(false);
    expect(ciRunsHaveCompleted([run("queued", null), run("completed", "success")])).toBe(true);
    expect(ciRunsHaveCompleted([run("completed", "cancelled"), run("completed", "skipped")])).toBe(false);
    expect(ciRunsHaveCompleted([])).toBe(false);
    // The newest run is still the queued one; the completed run found on a later page decides green/red.
    const queued = Array.from({ length: 100 }, () => run("queued", null));
    const done = run("completed", "success", "d".repeat(40));
    expect(ciStateFromRuns([...queued, done]).state).toBe("running");
    expect(ciStateFromRuns([...queued, run("completed", "failure", "d".repeat(40))]).state).toBe("running-after-red");
  });

  it("while main is red, fixing it comes first and only one agent gets it; the rest get non-landing work (D-324)", () => {
    const red = { state: "red", sha: "c".repeat(40), url: "https://ci/red" };
    expect(pick([task("A")], { ci: red })).toMatchObject({ kind: "fix-main", lock: "agent/queue/fix-main-cccccccc", parent: null });
    const held: [string, Branch] = ["agent/queue/fix-main-cccccccc", claimBy("Kimi · s2", "fix-main-cccccccc")];
    // The fix is in hand: nobody is handed a second fix-main; the next session builds on a branch and is told nothing lands.
    const other = pick([task("A")], { ci: red, branches: [held] });
    expect(other).toMatchObject({ kind: "build", task: { id: "A" }, mainRedNote: true });
    expect(renderPick(other, { who: "Qwen · s1", date: "2026-11-11", claimed: false })).toContain("land nothing and merge nothing into main until main's CI is green");
    // With nothing else eligible the honest answer is still red main's wait (an owner row with no packet has nothing to build).
    expect(pick([task("A", { status: "owner", packet: null })], { ci: red, branches: [held] })).toMatchObject({ kind: "wait", mainRed: true });
    // D-399 with D-324: red main holds landings only, so a parked row with a packet is built ahead on its branch meanwhile.
    expect(pick([task("A", { status: "owner" })], { ci: red, branches: [held] })).toMatchObject({ kind: "build", task: { id: "A" }, parked: "it waits for the owner" });
    const stale: [string, Branch] = ["agent/queue/fix-main-cccccccc", claimBy("Kimi · s2", "fix-main-cccccccc", 30)];
    expect(pick([task("A")], { ci: red, branches: [stale] })).toMatchObject({ kind: "fix-main", parent: "agent/queue/fix-main-cccccccc" });
  });

  it("stops when CI cannot be read; while CI re-runs after a failure, work goes on and landings wait (D-324)", () => {
    expect(pick([task("A")], { ci: { state: "unknown" } }).kind).toBe("stop");
    expect(pick([task("A")], { ci: { state: "running-after-red" } })).toMatchObject({ kind: "build", task: { id: "A" }, mainRedNote: true });
    expect(pick([task("A", { status: "owner", packet: null })], { ci: { state: "running-after-red" } })).toMatchObject({ kind: "wait", mainRed: true });
    expect(pick([task("A")], { ci: { state: "running" } })).toMatchObject({ kind: "build", ciRunning: true });
  });
});

describe("new work: order, dependencies, lanes and claims", () => {
  it("skips tasks waiting on another task, a busy lane, a claim, a packet someone is writing or the owner", () => {
    const tasks = [
      task("A", { status: "architect", packet: null }), task("B", { dependsOn: ["A"] }),
      task("C", { lane: "shared" }), task("D", { lane: "shared" }), task("E", { status: "owner" }), task("F"),
    ];
    const writing: [string, Branch] = ["agent/architect/a", claimBy("Kimi · s3", "A", 1)];
    const result = pick(tasks, { branches: [["agent/queue/c", claimBy("Qwen · s1", "C")], writing] });
    // D-399: D shares C's busy lane, which no longer holds a build, so the oldest free row D comes before F.
    expect(result).toMatchObject({ kind: "build", task: { id: "D" } });
    const withoutD = tasks.filter(t => t.id !== "D");
    expect(pick(withoutD, { branches: [["agent/queue/c", claimBy("Qwen · s1", "C")], writing] })).toMatchObject({ kind: "build", task: { id: "F" } });
    // D-509: a row waiting for its packet is P3, so with nobody writing A's packet the ready builds D and F (P2) still
    // come first. D-109: once they are gone the next agent writes the packet, before B is built ahead of it.
    expect(pick(tasks, { branches: [["agent/queue/c", claimBy("Qwen · s1", "C")]] })).toMatchObject({ kind: "build", task: { id: "D" } });
    const noReadyBuild = tasks.filter(t => !["D", "F"].includes(t.id));
    expect(pick(noReadyBuild, { branches: [["agent/queue/c", claimBy("Qwen · s1", "C")]] })).toMatchObject({ kind: "architect", task: { id: "A" } });
  });

  it("counts a branch merged into main as done, so its dependents unblock", () => {
    const tasks = [task("A"), task("B", { dependsOn: ["A"] })];
    expect(pick(tasks, { branches: [["agent/queue/a", claimBy("Qwen · s1", "A", 2, true)]] })).toMatchObject({ kind: "build", task: { id: "B" } });
  });

  it("treats a branch started from the packet's legacy name as a claim", () => {
    expect(pick([task("A"), task("B")], { branches: [["agent/opencode/a", claimBy("x", "A")]] })).toMatchObject({ task: { id: "B" } });
  });

  it("hands over a claim nobody has pushed to for 2 hours before any lower task (queue rule 2, D-085)", () => {
    const result = pick([task("A"), task("B")], { branches: [["agent/queue/a", claimBy("Gemini · s3", "A", 3)]] });
    expect(result).toMatchObject({ kind: "takeover", task: { id: "A" }, from: "Gemini · s3" });
  });

  it("says why nothing is pickable", () => {
    const result = pick([task("A", { status: "done" }), task("B", { status: "owner", packet: null })]);
    // D-509: the reasons are listed in hand-out order, so the open rows come first and the finished ones last.
    expect(result).toEqual({ kind: "none", skipped: [{ id: "B", reason: "waits for the owner" }, { id: "A", reason: "done" }] });
  });
});

describe("Tier 1 review loop on review locks", () => {
  const t1 = task("M", { tier: 1, lane: "money" });
  const built: [string, Branch] = ["agent/queue/m", claimBy("DeepSeek · s4", "M", 2)];
  const pr: [string, string] = ["agent/queue/m", "https://github.com/o/r/pull/9"];
  const lock = (...markers: Marker[]): [string, Branch] => ["agent/review/m", { tipMs: NOW - HOUR, merged: false, markers }];

  it("offers the review before new work, never to the agent that built it", () => {
    expect(pick([t1, task("N")], { branches: [built], prs: [pr] })).toMatchObject({ kind: "review", lock: "agent/review/m", builder: "DeepSeek · s4" });
    expect(pick([t1, task("N")], { branches: [built], prs: [pr], claimant: "DeepSeek · s4" })).toMatchObject({ kind: "build", task: { id: "N" } });
  });

  it("moves review -> findings -> fix -> review again, and the reviewer never fixes", () => {
    const reviewing = lock({ verb: "Review claim", id: "M", who: "Mistral · r1" });
    expect(pick([t1], { branches: [built, reviewing], prs: [pr] }).kind).toBe("none");
    const findings = lock({ verb: "Review claim", id: "M", who: "Mistral · r1" }, { verb: "Verdict", id: "M", who: "Mistral · r1", verdict: "findings" });
    expect(reviewStateOf(findings[1])).toBe("needs-fix");
    expect(pick([t1], { branches: [built, findings], prs: [pr] })).toMatchObject({ kind: "fix" });
    expect(pick([t1], { branches: [built, findings], prs: [pr], claimant: "Mistral · r1" }).kind).toBe("none");
    const fixed = lock(...findings[1].markers, { verb: "Fix claim", id: "M", who: "Kimi · f1" }, { verb: "Fixed", id: "M", who: "Kimi · f1" });
    expect(pick([t1], { branches: [built, fixed], prs: [pr], claimant: "Kimi · f1" }).kind).toBe("none");
    expect(pick([t1], { branches: [built, fixed], prs: [pr], claimant: "Mistral · r1" })).toMatchObject({ kind: "review", lockExists: true });
  });

  it("leaves a passed review to its reviewer to land", () => {
    const passed = lock({ verb: "Review claim", id: "M", who: "Mistral · r1" }, { verb: "Verdict", id: "M", who: "Mistral · r1", verdict: "pass" });
    const result = pick([t1], { branches: [built, passed], prs: [pr] });
    expect(result).toEqual({ kind: "none", skipped: [{ id: "M", reason: "review passed; Mistral · r1 lands it" }] });
  });

  it("re-offers a review lock that went quiet for 2 hours", () => {
    const quiet: [string, Branch] = ["agent/review/m", { tipMs: NOW - IDLE_MS - HOUR, merged: false, markers: [{ verb: "Review claim", id: "M", who: "Mistral · r1" }] }];
    expect(pick([t1], { branches: [built, quiet], prs: [pr] })).toMatchObject({ kind: "review", lockExists: true });
  });
});

// D-085 (owner, Oct 20): build, resume, continue and next all run the picker.
// Your own unfinished work comes back first; everything else goes in strict
// priority order, and work nobody has touched for 2 hours is free again.
describe("own work first, then strict priority (D-085)", () => {
  const t1 = task("M", { tier: 1, lane: "money" });
  const built: [string, Branch] = ["agent/queue/m", claimBy("DeepSeek · s4", "M", 1)];
  const pr: [string, string] = ["agent/queue/m", "https://github.com/o/r/pull/9"];
  const lock = (...markers: Marker[]): [string, Branch] => ["agent/review/m", { tipMs: NOW - HOUR, merged: false, markers }];
  const red = { state: "red", sha: "c".repeat(40), url: "https://ci/red" };
  const mine: [string, Branch] = ["agent/queue/a", claimBy("Qwen · s1", "A", 1)];

  it("the idle window is 2 hours", () => {
    expect(IDLE_MS).toBe(2 * HOUR);
  });

  it("hands an agent back its own open claim before any new work, and never to anyone else", () => {
    expect(pick([task("A"), task("B")], { branches: [mine], claimant: "Qwen · s1" })).toMatchObject({ kind: "continue", of: "build", task: { id: "A" }, work: "agent/queue/a" });
    expect(pick([task("A"), task("B")], { branches: [mine], claimant: "Kimi · s2" })).toMatchObject({ kind: "build", task: { id: "B" } });
  });

  it("gives an idle claim back to its owner if the owner returns first; anyone else takes it over", () => {
    const quiet: [string, Branch] = ["agent/queue/a", claimBy("Qwen · s1", "A", 3)];
    expect(pick([task("A"), task("B")], { branches: [quiet], claimant: "Qwen · s1" })).toMatchObject({ kind: "continue", task: { id: "A" } });
    expect(pick([task("A"), task("B")], { branches: [quiet], claimant: "Kimi · s2" })).toMatchObject({ kind: "takeover", task: { id: "A" }, from: "Qwen · s1" });
  });

  it("a heartbeat keeps a long step alive; without one the claim is free after 2 hours", () => {
    const old: [string, Branch] = ["agent/queue/a", claimBy("Qwen · s1", "A", 5)];
    const beat: [string, Branch] = ["agent/heartbeat/a", { tipMs: NOW - HOUR / 2, merged: false, markers: [{ verb: "Heartbeat", id: "A", who: "Qwen · s1" }] }];
    expect(pick([task("A"), task("B")], { branches: [old, beat], claimant: "Kimi · s2" })).toMatchObject({ kind: "build", task: { id: "B" } });
    expect(pick([task("A"), task("B")], { branches: [old], claimant: "Kimi · s2" })).toMatchObject({ kind: "takeover", task: { id: "A" } });
  });

  it("after a takeover the task belongs to the agent that took it over", () => {
    const taken: [string, Branch] = ["agent/queue/a", { tipMs: NOW - HOUR, merged: false, markers: [{ verb: "Claim", id: "A", who: "Qwen · s1" }, { verb: "Takeover", id: "A", who: "Kimi · s2" }] }];
    expect(pick([task("A"), task("B")], { branches: [taken], claimant: "Qwen · s1" })).toMatchObject({ kind: "build", task: { id: "B" } });
    expect(pick([task("A"), task("B")], { branches: [taken], claimant: "Kimi · s2" })).toMatchObject({ kind: "continue", task: { id: "A" } });
  });

  it("several agents started at once each get a different task, and each later gets its own back", () => {
    const tasks = [task("A"), task("B"), task("C")];
    const agents = ["Qwen · s1", "Kimi · s2", "Gemini · s3"];
    const branches: [string, Branch][] = [];
    const got: string[] = [];
    for (const who of agents) {
      const p = pick(tasks, { branches, claimant: who });
      expect(p.kind).toBe("build");
      if (p.kind !== "build") return;
      got.push(p.task.id);
      branches.push([p.task.branch, claimBy(who, p.task.id, 0)]);
    }
    expect(got).toEqual(["A", "B", "C"]);
    agents.forEach((who, i) => expect(pick(tasks, { branches, claimant: who })).toMatchObject({ kind: "continue", task: { id: got[i] } }));
    expect(pick(tasks, { branches, claimant: "Mistral · s5" }).kind).toBe("none");
  });

  it("finishing pending work comes before any new work, each top down (owner: \"completing a pending task is important than taking new one\")", () => {
    const abandonedA: [string, Branch] = ["agent/queue/a", claimBy("Qwen · s1", "A", 3)];
    expect(pick([task("A"), task("B")], { branches: [abandonedA], claimant: "Kimi · s2" })).toMatchObject({ kind: "takeover", task: { id: "A" } });
    const abandonedB: [string, Branch] = ["agent/queue/b", claimBy("Qwen · s1", "B", 3)];
    expect(pick([task("A"), task("B")], { branches: [abandonedB], claimant: "Kimi · s2" })).toMatchObject({ kind: "takeover", task: { id: "B" } });
    expect(pick([task("A"), t1], { branches: [built], prs: [pr], claimant: "Kimi · s2" })).toMatchObject({ kind: "review", task: { id: "M" } });
    const abandonedC: [string, Branch] = ["agent/queue/c", claimBy("Qwen · s1", "C", 3)];
    expect(pick([task("A"), task("B"), task("C")], { branches: [abandonedB, abandonedC], claimant: "Kimi · s2" })).toMatchObject({ kind: "takeover", task: { id: "B" } });
  });

  it("a builder whose Tier 1 pull request waits for review takes new work; its reviewer, fixer and lander continue theirs", () => {
    const reviewing = lock({ verb: "Review claim", id: "M", who: "Mistral · r1" });
    expect(pick([t1, task("N")], { branches: [built, reviewing], prs: [pr], prCi: [["agent/queue/m", "green"]], claimant: "DeepSeek · s4" })).toMatchObject({ kind: "build", task: { id: "N" } });
    expect(pick([t1, task("N")], { branches: [built, reviewing], prs: [pr], prCi: [["agent/queue/m", "green"]], claimant: "Mistral · r1" })).toMatchObject({ kind: "continue", of: "review", task: { id: "M" }, lock: "agent/review/m", pr: pr[1] });
    const fixing = lock({ verb: "Review claim", id: "M", who: "Mistral · r1" }, { verb: "Verdict", id: "M", who: "Mistral · r1", verdict: "findings" }, { verb: "Fix claim", id: "M", who: "Kimi · f1" });
    expect(pick([t1, task("N")], { branches: [built, fixing], prs: [pr], prCi: [["agent/queue/m", "green"]], claimant: "Kimi · f1" })).toMatchObject({ kind: "continue", of: "fix", task: { id: "M" } });
    const passed = lock({ verb: "Review claim", id: "M", who: "Mistral · r1" }, { verb: "Verdict", id: "M", who: "Mistral · r1", verdict: "pass" });
    expect(pick([t1, task("N")], { branches: [built, passed], prs: [pr], prCi: [["agent/queue/m", "green"]], claimant: "Mistral · r1" })).toMatchObject({ kind: "continue", of: "land", task: { id: "M" } });
  });

  it("while main is red, the agent holding the fix lock continues it instead of waiting on itself, and red main still beats own work", () => {
    const held: [string, Branch] = ["agent/queue/fix-main-cccccccc", claimBy("Kimi · s2", "fix-main-cccccccc")];
    expect(pick([task("A")], { ci: red, branches: [held], claimant: "Kimi · s2" })).toMatchObject({ kind: "continue", of: "fix-main", lock: "agent/queue/fix-main-cccccccc" });
    // D-324: another session is never handed a second fix; it works on a branch meanwhile.
    expect(pick([task("A")], { ci: red, branches: [held], claimant: "Qwen · s1" })).toMatchObject({ kind: "build", task: { id: "A" }, mainRedNote: true });
    expect(pick([task("A")], { ci: red, branches: [mine], claimant: "Qwen · s1" }).kind).toBe("fix-main");
  });
});

describe("built but not green, or green but not landed, and nobody on it (D-085)", () => {
  const t2pr: [string, string] = ["agent/queue/a", "https://github.com/o/r/pull/7"];
  const t1 = task("M", { tier: 1, lane: "money" });
  const built: [string, Branch] = ["agent/queue/m", claimBy("DeepSeek · s4", "M", 3)];
  const pr: [string, string] = ["agent/queue/m", "https://github.com/o/r/pull/9"];

  it("a pull request with red CI goes to the next agent once its owner has been quiet for 2 hours; until then it is theirs", () => {
    const quiet: [string, Branch] = ["agent/queue/a", claimBy("Qwen · s1", "A", 3)];
    expect(pick([task("A"), task("B")], { branches: [quiet], prs: [t2pr], prCi: [["agent/queue/a", "red"]], claimant: "Kimi · s2" })).toMatchObject({ kind: "green", task: { id: "A" }, pr: t2pr[1], from: "Qwen · s1" });
    const busy: [string, Branch] = ["agent/queue/a", claimBy("Qwen · s1", "A", 1)];
    // Its owner is on it: nothing in its lane or depending on it starts until it is green; other lanes go on (D-109).
    expect(pick([task("A"), task("B", { lane: "A" })], { branches: [busy], prs: [t2pr], prCi: [["agent/queue/a", "red"]], claimant: "Kimi · s2" })).toMatchObject({ kind: "wait", gate: "A" });
    expect(pick([task("A"), task("B")], { branches: [busy], prs: [t2pr], prCi: [["agent/queue/a", "red"]], claimant: "Kimi · s2" })).toMatchObject({ kind: "build", task: { id: "B" } });
    expect(pick([task("A"), task("B")], { branches: [busy], prs: [t2pr], prCi: [["agent/queue/a", "red"]], claimant: "Qwen · s1" })).toMatchObject({ kind: "continue", of: "green", task: { id: "A" } });
  });

  it("a red Tier 1 pull request is made green before any review, never by its reviewer", () => {
    const reviewing: [string, Branch] = ["agent/review/m", { tipMs: NOW - 3 * HOUR, merged: false, markers: [{ verb: "Review claim", id: "M", who: "Mistral · r1" }] }];
    expect(pick([t1], { branches: [built, reviewing], prs: [pr], prCi: [["agent/queue/m", "red"]], claimant: "Kimi · s2" })).toMatchObject({ kind: "green", task: { id: "M" } });
    // Its reviewer keeps the review it holds (a red PR is a finding), but never takes the code fix.
    expect(pick([t1], { branches: [built, reviewing], prs: [pr], prCi: [["agent/queue/m", "red"]], claimant: "Mistral · r1" })).toMatchObject({ kind: "continue", of: "review" });
    const fresh: [string, Branch] = ["agent/review/m", { tipMs: NOW - 3 * HOUR, merged: false, markers: [{ verb: "Review claim", id: "M", who: "Mistral · r1" }, { verb: "Verdict", id: "M", who: "Mistral · r1", verdict: "findings" }] }];
    expect(pick([t1], { branches: [built, fresh], prs: [pr], prCi: [["agent/queue/m", "red"]], claimant: "Mistral · r1" })).toMatchObject({ kind: "wait", gate: "M" });
    expect(pick([t1], { branches: [built], prs: [pr], prCi: [["agent/queue/m", "red"]], claimant: "DeepSeek · s4" })).toMatchObject({ kind: "continue", of: "green" });
  });

  it("waits while a pull request's CI is still running", () => {
    const quiet: [string, Branch] = ["agent/queue/a", claimBy("Qwen · s1", "A", 3)];
    expect(pick([task("A")], { branches: [quiet], prs: [t2pr], prCi: [["agent/queue/a", "running"]], claimant: "Kimi · s2" }).kind).toBe("none");
  });

  it("a green Tier 2 pull request nobody lands goes to the next agent to land", () => {
    const quiet: [string, Branch] = ["agent/queue/a", claimBy("Qwen · s1", "A", 3)];
    expect(pick([task("A")], { branches: [quiet], prs: [t2pr], prCi: [["agent/queue/a", "green"]], claimant: "Kimi · s2" })).toMatchObject({ kind: "land", task: { id: "A" }, tier1: false });
    const busy: [string, Branch] = ["agent/queue/a", claimBy("Qwen · s1", "A", 1)];
    expect(pick([task("A")], { branches: [busy], prs: [t2pr], prCi: [["agent/queue/a", "green"]], claimant: "Qwen · s1" })).toMatchObject({ kind: "continue", of: "land" });
  });

  it("a passed Tier 1 review whose reviewer went quiet is landed by someone who neither built nor fixed it", () => {
    const passed: [string, Branch] = ["agent/review/m", { tipMs: NOW - 3 * HOUR, merged: false, markers: [{ verb: "Review claim", id: "M", who: "Mistral · r1" }, { verb: "Verdict", id: "M", who: "Mistral · r1", verdict: "pass" }] }];
    expect(pick([t1], { branches: [built, passed], prs: [pr], prCi: [["agent/queue/m", "green"]], claimant: "Kimi · s2" })).toMatchObject({ kind: "land", task: { id: "M" }, tier1: true, lock: "agent/review/m" });
    expect(pick([t1], { branches: [built, passed], prs: [pr], prCi: [["agent/queue/m", "green"]], claimant: "DeepSeek · s4" }).kind).toBe("none");
    const landing: [string, Branch] = ["agent/review/m", { tipMs: NOW - HOUR, merged: false, markers: [...passed[1].markers, { verb: "Land claim", id: "M", who: "Kimi · s2" }] }];
    expect(reviewStateOf(landing[1])).toBe("landing");
    expect(pick([t1], { branches: [built, landing], prs: [pr], prCi: [["agent/queue/m", "green"]], claimant: "Kimi · s2" })).toMatchObject({ kind: "continue", of: "land" });
    expect(pick([t1], { branches: [built, landing], prs: [pr], prCi: [["agent/queue/m", "green"]], claimant: "Gemini · s3" }).kind).toBe("none");
  });
});

describe("dependsOn holds a landing, not only a build (D-134)", () => {
  const prB: [string, string] = ["agent/queue/b", "https://github.com/o/r/pull/8"];
  it("a green pull request whose dependency is not done is never handed out to land", () => {
    const quietB: [string, Branch] = ["agent/queue/b", claimBy("Qwen · s1", "B", 3)];
    const tasks = [task("A"), task("B", { dependsOn: ["A"] }), task("C")];
    expect(pick(tasks, { branches: [quietB], prs: [prB], prCi: [["agent/queue/b", "green"]], claimant: "Kimi · s2" })).toMatchObject({ kind: "build", task: { id: "A" } });
    const doneA: [string, Branch] = ["agent/queue/a", claimBy("Mistral · s5", "A", 5, true)];
    expect(pick(tasks, { branches: [doneA, quietB], prs: [prB], prCi: [["agent/queue/b", "green"]], claimant: "Kimi · s2" })).toMatchObject({ kind: "land", task: { id: "B" } });
  });
  it("a packet whose dependency is not done waits; the packet it depends on comes first", () => {
    const tasks = [task("F", { status: "architect", packet: null }), task("P", { status: "architect", packet: null, dependsOn: ["F"] }), task("C")];
    const writingF: [string, Branch] = ["agent/architect/f", claimBy("Qwen · s1", "F", 1)];
    expect(pick(tasks, { branches: [writingF], claimant: "Kimi · s2" })).toMatchObject({ kind: "build", task: { id: "C" } });
    // D-509: both packets are P3, so the ready build C (P2) comes first; between the packets, the one depended on does.
    expect(pick(tasks, { claimant: "Kimi · s2" })).toMatchObject({ kind: "build", task: { id: "C" } });
    expect(pick(tasks.filter(t => t.id !== "C"), { claimant: "Kimi · s2" })).toMatchObject({ kind: "architect", task: { id: "F" } });
  });
  it("a task whose dependency is not done gets no work handed out: no continue, takeover or make-green (D-134)", () => {
    const tasks = [task("A", { lane: "X" }), task("B", { dependsOn: ["A"] })];
    const mineB: [string, Branch] = ["agent/queue/b", claimBy("Kimi · s2", "B", 0.5)];
    expect(pick(tasks, { branches: [mineB], prs: [prB], prCi: [["agent/queue/b", "green"]], claimant: "Kimi · s2" })).toMatchObject({ kind: "build", task: { id: "A" } });
    const quietB: [string, Branch] = ["agent/queue/b", claimBy("Qwen · s1", "B", 3)];
    expect(pick(tasks, { branches: [quietB], claimant: "Kimi · s2" })).toMatchObject({ kind: "build", task: { id: "A" } });
    const red = pick(tasks, { branches: [quietB], prs: [prB], prCi: [["agent/queue/b", "red"]], claimant: "Kimi · s2" });
    expect(red).toMatchObject({ kind: "build", task: { id: "A" } });
    const writingA: [string, Branch] = ["agent/queue/a", claimBy("Mistral · s5", "A", 0.5)];
    // D-407 (4) amends D-134 here: with nothing else free, a QUIET withheld draft whose CI is red is handed out to be
    // kept current (never landed); its normal stages stay withheld until A is done. D-412 (1): only once A itself has
    // an open pull request with green required CI (B is about to become landable).
    const prA: [string, string] = ["agent/queue/a", "https://github.com/o/r/pull/7"];
    expect(pick(tasks, { branches: [writingA, quietB], prs: [prA, prB], prCi: [["agent/queue/a", "green"], ["agent/queue/b", "red"]], claimant: "Kimi · s2" }))
      .toMatchObject({ kind: "takeover", task: { id: "B" }, refresh: "its draft's required CI is red" });
    // While B's own holder is active, B is still theirs and nothing is handed out.
    const activeB: [string, Branch] = ["agent/queue/b", claimBy("Qwen · s1", "B", 0.5)];
    const none = pick(tasks, { branches: [writingA, activeB], prs: [prB], prCi: [["agent/queue/b", "red"]], claimant: "Kimi · s2" });
    expect(none).toMatchObject({ kind: "none" });
    expect(none.kind === "none" && none.skipped.find(x => x.id === "B")?.reason).toBe("waits for A");
  });
  it("a Tier 1 pull request whose dependency is not done is not reviewed or landed yet; its reviewer moves on", () => {
    const t1 = task("M", { tier: 1, lane: "money", dependsOn: ["A"] });
    const built: [string, Branch] = ["agent/queue/m", claimBy("DeepSeek · s4", "M", 3)];
    const prM: [string, string] = ["agent/queue/m", "https://github.com/o/r/pull/9"];
    expect(pick([t1, task("A", { lane: "X" })], { branches: [built], prs: [prM], claimant: "Gemini · s3" })).toMatchObject({ kind: "build", task: { id: "A" } });
    const passedByMe: [string, Branch] = ["agent/review/m", { tipMs: NOW - 0.2 * HOUR, merged: false, markers: [{ verb: "Review claim", id: "M", who: "Gemini · s3" }, { verb: "Verdict", id: "M", who: "Gemini · s3", verdict: "pass" }] }];
    expect(pick([t1, task("A", { lane: "X" })], { branches: [built, passedByMe], prs: [prM], claimant: "Gemini · s3" })).toMatchObject({ kind: "build", task: { id: "A" } });
  });
  it("a held task waiting for a dependency is not own work; the agent continues its real work, and --heartbeat keeps every claim alive", () => {
    const tasks = [task("A", { lane: "X" }), task("B", { dependsOn: ["A"] }), task("Y")];
    const mineB: [string, Branch] = ["agent/queue/b", claimBy("Kimi · s2", "B", 0.5)];
    const mineY: [string, Branch] = ["agent/queue/y", claimBy("Kimi · s2", "Y", 0.5)];
    const branches = new Map([mineB, mineY]);
    const prCi = new Map([["agent/queue/b", { state: "green" }]]);
    expect(pick(tasks, { branches: [mineB, mineY], prs: [prB], prCi: [["agent/queue/b", "green"]], claimant: "Kimi · s2" })).toMatchObject({ kind: "continue", of: "build", task: { id: "Y" } });
    expect(core.heldBy({ tasks, branches, openPrs: new Map([prB]), prCi, claimant: "Kimi · s2", now: NOW })).toMatchObject({ of: "build", task: { id: "Y" } });
    // The heartbeat keeps the waiting claim alive too: it is nobody's work yet, but it stays Kimi's.
    expect(core.heldAllBy({ tasks, branches, openPrs: new Map([prB]), prCi, claimant: "Kimi · s2", now: NOW }).map((h: { task: { id: string } }) => h.task.id)).toEqual(["B", "Y"]);
    // Once A is done, B is Kimi's work again.
    const done = [{ ...tasks[0], status: "done" }, tasks[1], tasks[2]];
    expect(pick(done, { branches: [mineB, mineY], prs: [prB], prCi: [["agent/queue/b", "green"]], claimant: "Kimi · s2" })).toMatchObject({ kind: "continue", task: { id: "B" } });
  });
  it("a task that waits for a dependency never holds its lane, so two waiting tasks cannot deadlock one lane or two", () => {
    const oneLane = [task("O", { lane: "L", dependsOn: ["X"] }), task("P", { lane: "L", dependsOn: ["Q"] }), task("X", { lane: "L" }), task("Q", { lane: "L" })];
    const builtO: [string, Branch] = ["agent/queue/o", claimBy("Qwen · s1", "O", 0.5)];
    const builtP: [string, Branch] = ["agent/queue/p", claimBy("Kimi · s2", "P", 0.5)];
    expect(pick(oneLane, { branches: [builtO, builtP], claimant: "Mistral · s5" })).toMatchObject({ kind: "build", task: { id: "X" } });
    const crossLane = [task("O1", { lane: "L", dependsOn: ["X"] }), task("O2", { lane: "M", dependsOn: ["Y"] }), task("X", { lane: "M" }), task("Y", { lane: "L" })];
    const built1: [string, Branch] = ["agent/queue/o1", claimBy("Qwen · s1", "O1", 3)];
    const built2: [string, Branch] = ["agent/queue/o2", claimBy("Kimi · s2", "O2", 3)];
    expect(pick(crossLane, { branches: [built1, built2], claimant: "Mistral · s5" })).toMatchObject({ kind: "build", task: { id: "X" } });
    expect(pick(crossLane, { branches: [built1, built2, ["agent/queue/x", claimBy("Mistral · s5", "X", 0.2)]], claimant: "Gemini · s3" })).toMatchObject({ kind: "build", task: { id: "Y" } });
  });
  it("a Tier 1 pull request built outside the picker is not reviewed while its branch is still being pushed", () => {
    const t1 = task("M", { tier: 1, lane: "money" });
    const prM: [string, string] = ["agent/queue/m", "https://github.com/o/r/pull/9"];
    const outside = (hoursAgo: number): [string, Branch] => ["agent/queue/m", { tipMs: NOW - hoursAgo * HOUR, merged: false, markers: [] }];
    const fresh = pick([t1], { branches: [outside(0.5)], prs: [prM], prCi: [["agent/queue/m", "green"]], claimant: "Gemini · s3" });
    expect(fresh).toMatchObject({ kind: "none" });
    expect(fresh.kind === "none" && fresh.skipped.find(x => x.id === "M")?.reason).toContain("built outside the picker");
    expect(pick([t1], { branches: [outside(3)], prs: [prM], prCi: [["agent/queue/m", "green"]], claimant: "Gemini · s3" })).toMatchObject({ kind: "review", task: { id: "M" } });
    // After a picker fix round the fresh pushes are the fixer's, so the re-review is handed out at once.
    const lockM: [string, Branch] = ["agent/review/m", { tipMs: NOW - 0.2 * HOUR, merged: false, markers: [
      { verb: "Review claim", id: "M", who: "Mistral · r1" }, { verb: "Verdict", id: "M", who: "Mistral · r1", verdict: "findings" },
      { verb: "Fix claim", id: "M", who: "Kimi · f1" }, { verb: "Fixed", id: "M", who: "Kimi · f1" }] }];
    expect(pick([t1], { branches: [outside(0.2), lockM], prs: [prM], prCi: [["agent/queue/m", "green"]], claimant: "Gemini · s3" })).toMatchObject({ kind: "review", task: { id: "M" } });
    // But an outside push after the Fixed marker is new work the fix round never saw: the review waits again.
    const lockOld: [string, Branch] = ["agent/review/m", { ...lockM[1], tipMs: NOW - 5 * HOUR }];
    expect(pick([t1], { branches: [outside(0.2), lockOld], prs: [prM], prCi: [["agent/queue/m", "green"]], claimant: "Gemini · s3" })).toMatchObject({ kind: "none" });
  });
  it("the board keeps a built task's colour while it waits: red for a red pull request, in progress otherwise", () => {
    const built: [string, Branch] = ["agent/queue/b", claimBy("Qwen · s1", "B", 3)];
    const board = (ci: string) => statusBoard({ tasks: [task("A"), task("B", { dependsOn: ["A"] }), task("C", { dependsOn: ["A"] })], branches: new Map([built]), openPrs: new Map([prB]), prCi: new Map([["agent/queue/b", { state: ci }]]), reports: [], now: NOW });
    expect(board("red").map(r => [r.id, r.state, r.health])).toEqual([["A", "todo", "open"], ["B", "waiting", "red"], ["C", "waiting", "open"]]);
    expect(board("green").find(r => r.id === "B")?.health).toBe("progress");
    // A red or blocked report on a waiting built task also reads red.
    for (const status of ["red", "blocked"]) {
      const rows = statusBoard({ tasks: [task("A"), task("B", { dependsOn: ["A"] })], branches: new Map([built]), openPrs: new Map([prB]), prCi: new Map([["agent/queue/b", { state: "green", sha: "a".repeat(40) }]]), reports: [{ id: "B", status, who: "Qwen · s1", at: NOW - HOUR, note: "stuck" }], now: NOW });
      expect(rows.find(r => r.id === "B")?.health).toBe("red");
    }
    // A packet being written for a task that waits keeps reading in progress, not 'not started'.
    const held: [string, Branch] = ["agent/architect/p", claimBy("Qwen · s1", "P", 0.5)];
    const packet = statusBoard({ tasks: [task("A"), task("P", { status: "architect", packet: null, dependsOn: ["A"] })], branches: new Map([held]), openPrs: new Map(), reports: [], now: NOW });
    expect(packet.find(r => r.id === "P")).toMatchObject({ state: "waiting", health: "progress" });
  });
  it("a reviewer whose passed review waits to land continues the next review it holds", () => {
    const t1 = task("M", { tier: 1, lane: "money", dependsOn: ["A"] });
    const t2 = task("N", { tier: 1, lane: "money2" });
    const builtM: [string, Branch] = ["agent/queue/m", claimBy("DeepSeek · s4", "M", 3)];
    const builtN: [string, Branch] = ["agent/queue/n", claimBy("DeepSeek · s5", "N", 3)];
    const passedM: [string, Branch] = ["agent/review/m", { tipMs: NOW - 0.2 * HOUR, merged: false, markers: [{ verb: "Review claim", id: "M", who: "Gemini · s3" }, { verb: "Verdict", id: "M", who: "Gemini · s3", verdict: "pass" }] }];
    const reviewingN: [string, Branch] = ["agent/review/n", { tipMs: NOW - 0.2 * HOUR, merged: false, markers: [{ verb: "Review claim", id: "N", who: "Gemini · s3" }] }];
    const prs: [string, string][] = [["agent/queue/m", "https://github.com/o/r/pull/9"], ["agent/queue/n", "https://github.com/o/r/pull/10"]];
    expect(pick([t1, t2, task("A", { lane: "X" })], { branches: [builtM, builtN, passedM, reviewingN], prs, claimant: "Gemini · s3" })).toMatchObject({ kind: "continue", of: "review", task: { id: "N" } });
  });
  it("a red dependent that waits for its dependency never gates or holds that dependency's lane", () => {
    const busyB: [string, Branch] = ["agent/queue/b", claimBy("Qwen · s1", "B", 0.5)];
    const tasks = [task("B", { lane: "L", dependsOn: ["A"] }), task("A", { lane: "L" })];
    expect(pick(tasks, { branches: [busyB], prs: [prB], prCi: [["agent/queue/b", "red"]], claimant: "Kimi · s2" })).toMatchObject({ kind: "build", task: { id: "A" } });
  });
  it("tasks that share a plan row write their status in their packet, and landing is via the squash-merge button (BRANCH-HYGIENE-2, DEPLOY-squash-only)", () => {
    const ctx = { who: "Kimi · s2", date: "2026-10-21", claimed: true };
    const shared = [task("A", { row: "D-048", lane: "a" }), task("B", { row: "D-048", lane: "b" })];
    const text = renderPick(pick(shared, { claimant: "Kimi · s2" }), ctx);
    expect(text).toContain("Status section of");
    expect(text).not.toContain("§3b row \"D-048\" to \"in progress");
    const own = renderPick(pick([task("C")], { claimant: "Kimi · s2" }), ctx);
    expect(own).toContain("§3b row \"C\"");
    expect(own).toContain("gh pr merge <number> --squash");
    expect(own).not.toContain("merge-commit");
    expect(own).toContain("node scripts/branch-cleanup.mjs --apply --only <task id>");
    expect(own).not.toContain("git push origin <sha>:main");
  });
  it("a lane-mate that depends on a task never makes that task's lane busy (no deadlock)", () => {
    const tasks = [task("A", { lane: "L" }), task("B", { lane: "L", dependsOn: ["A"] })];
    const quietB: [string, Branch] = ["agent/queue/b", claimBy("Qwen · s1", "B", 3)];
    expect(pick(tasks, { branches: [quietB], prs: [prB], prCi: [["agent/queue/b", "green"]], claimant: "Kimi · s2" })).toMatchObject({ kind: "build", task: { id: "A" } });
  });
  it("the board shows every task whose dependency is not done as waiting, with or without a branch", () => {
    const quietB: [string, Branch] = ["agent/queue/b", claimBy("Qwen · s1", "B", 3)];
    const rows = statusBoard({ tasks: [task("A"), task("B", { dependsOn: ["A"] }), task("P", { status: "architect", packet: null, dependsOn: ["A"] })], branches: new Map([quietB]), openPrs: new Map([prB]), prCi: new Map([["agent/queue/b", { state: "green", sha: "a".repeat(40) }]]), reports: [], now: NOW });
    expect(rows.map(r => [r.id, r.state])).toEqual([["A", "todo"], ["B", "waiting"], ["P", "waiting"]]);
  });
  it("a Tier 1 pull request whose review passed waits to land until its dependency is done", () => {
    const t1 = task("M", { tier: 1, lane: "money", dependsOn: ["A"] });
    const built: [string, Branch] = ["agent/queue/m", claimBy("DeepSeek · s4", "M", 3)];
    const prM: [string, string] = ["agent/queue/m", "https://github.com/o/r/pull/9"];
    const passed: [string, Branch] = ["agent/review/m", { tipMs: NOW - 3 * HOUR, merged: false, markers: [{ verb: "Review claim", id: "M", who: "Kimi · r1" }, { verb: "Verdict", id: "M", who: "Kimi · r1", verdict: "pass" }] }];
    expect(pick([t1, task("A")], { branches: [built, passed], prs: [prM], claimant: "Gemini · s3" })).toMatchObject({ kind: "build", task: { id: "A" } });
  });
});

describe("a red priority holds its lane and its dependents (D-085, narrowed by D-109: \"dont block tasks let open models execute\")", () => {
  const busyA: [string, Branch] = ["agent/queue/a", claimBy("Qwen · s1", "A", 1)];
  const quietA: [string, Branch] = ["agent/queue/a", claimBy("Qwen · s1", "A", 3)];
  const red = (status: string, at = NOW - HOUR, note = "gate red on coverage") => ({ id: "A", status, who: "Qwen · s1", at, note });

  it("a red report from an active owner makes its lane wait, and a newer green report releases it", () => {
    expect(pick([task("A"), task("B", { lane: "A" })], { branches: [busyA], reports: [red("red")], claimant: "Kimi · s2" })).toMatchObject({ kind: "wait", gate: "A" });
    expect(pick([task("A"), task("B")], { branches: [busyA], reports: [red("red")], claimant: "Kimi · s2" })).toMatchObject({ kind: "build", task: { id: "B" } });
    // Reports arrive newest first (the log's order), never sorted by an agent's clock.
    expect(pick([task("A"), task("B")], { branches: [busyA], reports: [{ ...red("green"), at: NOW - 2 * HOUR }, red("red")], claimant: "Kimi · s2" })).toMatchObject({ kind: "build", task: { id: "B" } });
  });

  it("a red report whose owner went quiet goes to the next agent to make green", () => {
    expect(pick([task("A"), task("B")], { branches: [quietA], reports: [red("red", NOW - 3 * HOUR)], claimant: "Kimi · s2" })).toMatchObject({ kind: "takeover", task: { id: "A" } });
  });

  it("D-200: a blocked task goes to any other session to unblock; while one is on it, its lane waits and other lanes go on", () => {
    expect(pick([task("A"), task("B")], { branches: [busyA], reports: [red("blocked")], claimant: "Claude Code · s9" })).toMatchObject({ kind: "unblock", task: { id: "A" }, report: { status: "blocked" } });
    expect(pick([task("A"), task("B", { lane: "A" })], { branches: [quietA], reports: [red("blocked", NOW - 3 * HOUR)], claimant: "Kimi · s2" })).toMatchObject({ kind: "unblock", task: { id: "A" } });
    const unblocking: [string, Branch] = ["agent/architect/a", { tipMs: NOW - 0.5 * HOUR, merged: false, markers: [{ verb: "Unblock", id: "A", who: "Mistral · u1" }] }];
    expect(pick([task("A"), task("B", { lane: "A" })], { branches: [quietA, unblocking], reports: [red("blocked", NOW - 3 * HOUR)], claimant: "Kimi · s2" })).toMatchObject({ kind: "wait", gate: "A" });
    expect(pick([task("A"), task("B")], { branches: [quietA, unblocking], reports: [red("blocked", NOW - 3 * HOUR)], claimant: "Kimi · s2" })).toMatchObject({ kind: "build", task: { id: "B" } });
  });

  it("new work above the red priority or in another lane starts; nothing in its lane or depending on it does", () => {
    expect(pick([task("N"), task("A"), task("B")], { branches: [busyA], reports: [red("red")], claimant: "Kimi · s2" })).toMatchObject({ kind: "build", task: { id: "N" } });
    const below = [task("A"), task("B", { lane: "A" }), task("C", { dependsOn: ["A"] }), task("C2", { dependsOn: ["C"] }), task("D")];
    expect(pick(below, { branches: [busyA], reports: [red("red")], claimant: "Kimi · s2" })).toMatchObject({ kind: "build", task: { id: "D" } });
  });

  it("a red priority holds the CEO only in its own lane: reviews elsewhere and packets go on", () => {
    const t1 = task("M", { tier: 1, lane: "money" });
    const builtM: [string, Branch] = ["agent/queue/m", claimBy("DeepSeek · s4", "M", 1)];
    const prM: [string, string] = ["agent/queue/m", "https://github.com/o/r/pull/9"];
    expect(pick([task("A"), t1], { branches: [busyA, builtM], prs: [prM], reports: [red("red")], claimant: "Claude Code · s9" })).toMatchObject({ kind: "review", task: { id: "M" } });
    expect(pick([task("A"), { ...t1, lane: "A" }], { branches: [busyA, builtM], prs: [prM], reports: [red("red")], claimant: "Claude Code · s9" }).kind).toBe("ceo");
    expect(pick([task("A"), task("P", { status: "architect", packet: null })], { branches: [busyA], reports: [red("red")], claimant: "Claude Code · s9" })).toMatchObject({ kind: "architect", task: { id: "P" } });
  });

  it("the board marks each priority's health, top down", () => {
    const rows = statusBoard({ tasks: [task("A"), task("B")], branches: new Map([busyA]), openPrs: new Map(), reports: [red("red")], now: NOW });
    expect(rows.map(r => [r.id, r.health])).toEqual([["A", "red"], ["B", "open"]]);
  });
});

describe("tasks waiting for a packet (D-085; any agent writes it since D-109)", () => {
  const arch = task("P", { status: "architect", packet: null });

  const builtB = task("B", { status: "done" });

  it("are offered to any agent in priority order", () => {
    // D-509: a row waiting for its packet is P3, so the ready build B (P2) is handed first, whoever asks.
    expect(pick([arch, task("B")], { claimant: "Claude Code · s9" })).toMatchObject({ kind: "build", task: { id: "B" } });
    expect(pick([arch, task("B")], { claimant: "Qwen · s1" })).toMatchObject({ kind: "build", task: { id: "B" } });
    // With no ready build left, any agent writes the packet.
    expect(pick([arch, builtB], { claimant: "Claude Code · s9" })).toMatchObject({ kind: "architect", task: { id: "P" }, lock: "agent/architect/p", lockExists: false });
    expect(pick([arch, builtB], { claimant: "Qwen · s1" })).toMatchObject({ kind: "architect", task: { id: "P" }, lock: "agent/architect/p" });
    // A decision of the last 14 days that names the row makes it P1: its packet then comes before the P2 build.
    const named = [{ ...decisionEntry("D-2", ["P"]), date: "2026-10-19" }];
    expect(pick([arch, task("B")], { claimant: "Qwen · s1", register: named })).toMatchObject({ kind: "architect", task: { id: "P" }, priority: { level: "P1" } });
    const writing: [string, Branch] = ["agent/architect/p", claimBy("Kimi · s3", "P", 1)];
    expect(pick([arch, task("B")], { branches: [writing], claimant: "Qwen · s1" })).toMatchObject({ kind: "build", task: { id: "B" } });
  });

  it("an architect claim continues for its holder, waits for others, and is free again after 2 quiet hours", () => {
    const held: [string, Branch] = ["agent/architect/p", claimBy("Claude Code · s9", "P", 1)];
    // D-509: the packet is P3 work, so its holder is handed the ready build B (P2) first and told it still holds
    // the packet; the packet comes back once no ready build is left.
    expect(pick([arch, task("B")], { branches: [held], claimant: "Claude Code · s9" })).toMatchObject({ kind: "build", task: { id: "B" }, holds: { id: "P", branch: "agent/architect/p" } });
    expect(pick([arch, builtB], { branches: [held], claimant: "Claude Code · s9" })).toMatchObject({ kind: "continue", of: "architect", task: { id: "P" } });
    expect(pick([arch, task("B")], { branches: [held], claimant: "Claude Code · s7" })).toMatchObject({ kind: "build", task: { id: "B" } });
    const quiet: [string, Branch] = ["agent/architect/p", claimBy("Claude Code · s9", "P", 3)];
    expect(pick([arch, builtB], { branches: [quiet], claimant: "Claude Code · s7" })).toMatchObject({ kind: "architect", lockExists: true, from: "Claude Code · s9" });
  });
});

// D-200 (owner, Oct 24): Claude Code builds like any other session; nothing waits for one model.
describe("Claude Code sessions build too (D-200)", () => {
  const ceo = "Claude Code · s9";
  const t1 = task("M", { tier: 1, lane: "money" });
  const built: [string, Branch] = ["agent/queue/m", claimBy("DeepSeek · s4", "M", 1)];
  const pr: [string, string] = ["agent/queue/m", "https://github.com/o/r/pull/9"];

  it("is handed a build, a takeover, a red pull request, findings to fix and a Tier 2 landing", () => {
    expect(pick([task("A")], { claimant: ceo })).toMatchObject({ kind: "build", task: { id: "A" } });
    expect(pick([task("A")], { branches: [["agent/queue/a", claimBy("Qwen · s1", "A", 3)]], claimant: ceo })).toMatchObject({ kind: "takeover", task: { id: "A" } });
    const t2pr: [string, string] = ["agent/queue/a", "https://github.com/o/r/pull/7"];
    expect(pick([task("A")], { branches: [["agent/queue/a", claimBy("Qwen · s1", "A", 3)]], prs: [t2pr], prCi: [["agent/queue/a", "red"]], claimant: ceo })).toMatchObject({ kind: "green", task: { id: "A" } });
    expect(pick([task("A")], { branches: [["agent/queue/a", claimBy("Qwen · s1", "A", 3)]], prs: [t2pr], prCi: [["agent/queue/a", "green"]], claimant: ceo })).toMatchObject({ kind: "land", task: { id: "A" } });
    const findings: [string, Branch] = ["agent/review/m", { tipMs: NOW - HOUR, merged: false, markers: [{ verb: "Review claim", id: "M", who: "Kimi · r2" }, { verb: "Verdict", id: "M", who: "Kimi · r2", verdict: "findings" }] }];
    expect(pick([t1], { branches: [built, findings], prs: [pr], claimant: ceo })).toMatchObject({ kind: "fix", task: { id: "M" } });
  });

  it("takes red main, its own work, packets and Tier 1 reviews, in priority order", () => {
    const red = { state: "red", sha: "c".repeat(40), url: "https://ci/red" };
    expect(pick([task("A")], { ci: red, claimant: ceo }).kind).toBe("fix-main");
    expect(pick([task("A")], { branches: [["agent/queue/a", claimBy(ceo, "A", 1)]], claimant: ceo })).toMatchObject({ kind: "continue", of: "build" });
    expect(pick([task("A"), t1], { branches: [built], prs: [pr], claimant: ceo })).toMatchObject({ kind: "review", task: { id: "M" } });
    // Pending before new: a review waiting on the CEO comes before writing a new packet. D-509: a row waiting for its
    // packet is P3, so a ready build (P2) comes before the packet too, and the packet once no build is left.
    expect(pick([task("P", { status: "architect", packet: null }), t1], { branches: [built], prs: [pr], claimant: ceo })).toMatchObject({ kind: "review", task: { id: "M" } });
    expect(pick([task("P", { status: "architect", packet: null }), task("A")], { claimant: ceo })).toMatchObject({ kind: "build", task: { id: "A" } });
    expect(pick([task("P", { status: "architect", packet: null }), task("A", { status: "done" })], { claimant: ceo })).toMatchObject({ kind: "architect", task: { id: "P" } });
  });

  it("prints the CEO review when nothing at its level waits", () => {
    const text = renderPick({ kind: "ceo", skipped: [{ id: "A", reason: "in progress by Qwen · s1 on agent/queue/a" }] }, { who: ceo, date: "2026-10-20", claimed: true });
    expect(text).toContain("NEXT: CEO REVIEW");
    expect(text).toContain("rate");
    expect(text).toContain("docs/plans/rows/");
  });
});

describe("local and origin stay in sync (D-085)", () => {
  const remote = new Map<string, Branch>([["agent/queue/a", claimBy("Qwen · s1", "A", 1)], ["agent/queue/b", claimBy("Kimi · s2", "B", 1)]]);

  it("blocks new work while your own task branch has unpushed commits or uncommitted changes", () => {
    const out = localSyncIssues({ local: [{ branch: "agent/queue/a", ahead: 2, dirty: false, path: "/wt/a" }, { branch: "agent/queue/a", ahead: 0, dirty: true, path: "/wt/a2" }], branches: remote, claimant: "Qwen · s1" });
    expect(out.blocking).toHaveLength(2);
    expect(out.blocking[0]).toContain("git -C /wt/a push origin agent/queue/a");
    expect(out.blocking[1]).toContain("uncommitted changes in /wt/a2");
  });

  it("only notes another agent's or an unclaimed local branch, and is quiet when everything is pushed", () => {
    const out = localSyncIssues({ local: [{ branch: "agent/queue/b", ahead: 1, dirty: false, path: "/wt/b" }, { branch: "agent/claude/new", ahead: null, dirty: false, path: "/wt/n" }], branches: remote, claimant: "Qwen · s1" });
    expect(out.blocking).toEqual([]);
    expect(out.notes.join("\n")).toContain("agent/queue/b");
    expect(out.notes.join("\n")).toContain("agent/claude/new is not on origin");
    expect(localSyncIssues({ local: [{ branch: "agent/queue/a", ahead: 0, dirty: false, path: "/wt/a" }], branches: remote, claimant: "Qwen · s1" })).toEqual({ blocking: [], notes: [], unpushed: [] });
  });

  it("notes a local main behind origin so nobody reads stale docs", () => {
    expect(localSyncIssues({ local: [], branches: remote, claimant: null, mainBehind: 7 }).notes.join("\n")).toContain("7 commits behind origin/main");
  });

  it("shows a local branch that is merged but not deleted as a note, never as blocking (BRANCH-HYGIENE-2)", () => {
    const out = localSyncIssues({
      local: [{ branch: "agent/queue/a", ahead: 2, dirty: false, path: "/wt/a", merged: true }],
      branches: remote,
      claimant: "Qwen · s1",
    });
    expect(out.blocking).toEqual([]);
    expect(out.unpushed).toEqual([]);
    expect(out.notes.join("\n")).toContain("agent/queue/a is merged but not deleted: git branch -d agent/queue/a");
  });
});

describe("markers and printed steps", () => {
  it("round-trips every marker", () => {
    for (const [verb, verdict] of [["Claim"], ["Takeover"], ["Review claim"], ["Fix claim"], ["Land claim"], ["Heartbeat"], ["Fixed"], ["Verdict", "pass"], ["Verdict", "findings"]]) {
      const subject = markerSubject(verb, "GO-LIVE-1", "Qwen 3 · s1", verdict);
      expect(parseMarker(subject)).toEqual({ verb, id: "GO-LIVE-1", who: "Qwen 3 · s1", ...(verdict ? { verdict } : {}) });
    }
    expect(parseMarker("Fix the claim flow")).toBeNull();
  });

  it("tells a Tier 1 and a Tier 2 builder alike to land only when green (D-370, D-389)", () => {
    const ctx = { who: "Qwen · s1", date: "2026-10-20", claimed: true };
    const t1 = renderPick({ kind: "build", task: task("M", { tier: 1 }), ciRunning: false }, ctx);
    expect(t1).toContain("Land under D-082");
    expect(t1).toContain("auto-merge");
    expect(t1).not.toContain("DRAFT");
    expect(t1).not.toContain("different session");
    const t2 = renderPick({ kind: "build", task: task("N"), ciRunning: true }, ctx);
    expect(t2).toContain("Land under D-082");
    expect(t2).toContain('"status" to "done" in its row file docs/plans/rows/*-N.json');
    expect(t2).toContain("push nothing to main until it is green");
    expect(renderPick({ kind: "build", task: task("N"), ciRunning: false }, { ...ctx, claimed: false })).toContain("--claim");
  });

  it("tells every builder to push after each commit and to heartbeat through long steps (D-085)", () => {
    const text = renderPick({ kind: "build", task: task("N"), ciRunning: false }, { who: "Qwen · s1", date: "2026-10-20", claimed: true });
    expect(text).toContain("Push your branch after every commit");
    expect(text).toContain('--heartbeat --as "Qwen · s1"');
  });

  it("prints a continue as already yours, with where you stopped, and no claim step", () => {
    const ctx = { who: "Qwen · s1", date: "2026-10-20", claimed: true };
    const text = renderPick({ kind: "continue", of: "build", task: task("A"), work: "agent/queue/a" }, ctx);
    expect(text).toContain("NEXT: CONTINUE A");
    expect(text).toContain("already yours");
    expect(text).toContain("git log --oneline origin/main..origin/agent/queue/a");
    expect(text).not.toContain("--claim");
    for (const of of ["review", "fix", "land", "green", "architect", "fix-main"]) {
      const pickOf = { kind: "continue", of, task: task("M", { tier: 1 }), work: "agent/queue/m", pr: "https://github.com/o/r/pull/9", lock: "agent/review/m", sha: "c".repeat(40), url: "https://ci/red" };
      expect(renderPick(pickOf, ctx)).toContain("already yours");
    }
  });

  it("every landing text says squash, never the retired merge-commit instruction (BUG-8113, DEPLOY-squash-only)", () => {
    const ctx = { who: "Kimi · s2", date: "2026-01-02", claimed: true };
    const base = { task: task("S", { tier: 2 }), work: "agent/queue/s", pr: "https://github.com/o/r/pull/11", lock: "agent/review/s", lockExists: true };
    const texts = [
      renderPick({ kind: "land", ...base }, ctx),
      renderPick({ kind: "land", ...base, packet: true }, ctx),
      renderPick({ kind: "fix-main", sha: "d".repeat(40), url: "https://ci/run/3", lock: "agent/queue/fix-main-dddddddd", parent: null, from: null }, ctx),
      renderPick({ kind: "land", task: task("BUG-8113", { bugIssue: true, issueNumber: 8113, branch: "agent/bug/8113-picker-landing-text", tier: 2 }), work: "agent/bug/8113-picker-landing-text", pr: "https://github.com/o/r/pull/12", lock: "agent/review/8113" }, ctx),
    ];
    for (const text of texts) {
      expect(text).toContain("gh pr merge <number> --squash");
      expect(text).not.toContain("gh pr merge <number> --merge");
      expect(text).not.toContain("merge-commit");
      expect(text).not.toContain("Create a merge commit");
      expect(text).not.toContain("never `--squash`");
    }
  });

  it("prints make-green, land and architect steps", () => {
    const ctx = { who: "Kimi · s2", date: "2026-10-20", claimed: true };
    const green = renderPick({ kind: "green", task: task("A"), work: "agent/queue/a", pr: "https://github.com/o/r/pull/7", from: "Qwen · s1", since: NOW - 3 * HOUR }, ctx);
    expect(green).toContain("MAKE GREEN A");
    expect(green).toContain("https://github.com/o/r/pull/7");
    const land1 = renderPick({ kind: "land", task: task("M", { tier: 1 }), work: "agent/queue/m", pr: "https://github.com/o/r/pull/9", lock: "agent/review/m", tier1: true, from: "Mistral · r1" }, ctx);
    expect(land1).toContain("LAND M");
    expect(land1).toContain("re-run the full gate");
    expect(land1).toContain("gh pr merge <number> --squash");
    expect(land1).toContain("never `--admin`, `--merge` or `--rebase`");
    expect(land1).toContain("node scripts/branch-cleanup.mjs --apply --only <task id>");
    const fixMain = renderPick({ kind: "fix-main", sha: "c".repeat(40), url: "https://ci/run/2", lock: "agent/queue/fix-main-cccccccc", parent: null, from: null }, ctx);
    expect(fixMain).toContain("gh pr merge <number> --squash");
    expect(fixMain).toContain("never `--admin`, `--merge` or `--rebase`");
    expect(fixMain).toContain("node scripts/branch-cleanup.mjs --apply --only <task id>");
    // D-074: a Tier 1 landing checks that nothing was pushed after the pass verdict.
    expect(land1).toContain("was never reviewed (D-074)");
    expect(land1).toContain("<reviewed>..origin/agent/queue/m ^origin/main");
    expect(land1).toContain("git log --merges --cc");
    const review = renderPick({ kind: "review", task: task("M", { tier: 1 }), work: "agent/queue/m", pr: "https://github.com/o/r/pull/9", lock: "agent/review/m", lockExists: true, builder: "Qwen · s1" }, ctx);
    expect(review).toContain("Before reading any code, record the head you review");
    expect(review).toContain("Name <reviewed> with your verdict, never a fresh rev-parse");
    expect(review).not.toContain("goes back to review");
    const arch = renderPick({ kind: "architect", task: task("P", { status: "architect", packet: null }), lock: "agent/architect/p", lockExists: false }, { ...ctx, who: "Claude Code · s9" });
    expect(arch).toContain("WRITE THE PACKET FOR P");
    expect(arch).toContain("docs/DELEGATION.md");
  });

  it("reserves the review, heartbeat and architect prefixes", () => {
    const doc = { version: 1, repo: "o/r", tasks: [task("A", { branch: "agent/heartbeat/a" }), task("B", { branch: "agent/architect/b" })] };
    expect(validateAssignments(doc, exists).filter(e => e.includes("reserved"))).toHaveLength(2);
  });

  it("ends every work step list with the report to the CEO", () => {
    const ctx = { who: "Qwen · s1", date: "2026-10-20", claimed: true };
    for (const p of [
      { kind: "build", task: task("N"), ciRunning: false },
      { kind: "continue", of: "build", task: task("A"), work: "agent/queue/a" },
      { kind: "green", task: task("A"), work: "agent/queue/a", pr: "https://github.com/o/r/pull/7", from: "x", since: NOW },
      { kind: "review", task: task("M", { tier: 1 }), work: "agent/queue/m", pr: "https://github.com/o/r/pull/9", lock: "agent/review/m", lockExists: false, builder: "x" },
    ]) expect(renderPick(p, ctx)).toContain(`--report <green|red|blocked|review|landed> --task ${p.task.id} --as "Qwen · s1"`);
  });
});

// The organisation (owner, Oct 20): the open models (CTO, CDO and the rest)
// report the status of every priority task to the CEO (Claude Code), who reads
// one board, in priority order, before deciding direction (D-085).
describe("status reports to the CEO and the board (D-085)", () => {
  it("round-trips a report with its status", () => {
    const subject = markerSubject("Report", "GO-LIVE-1", "Qwen 3 · s1", "green");
    expect(subject).toBe("Report GO-LIVE-1: green — Qwen 3 · s1");
    expect(parseMarker(subject)).toEqual({ verb: "Report", id: "GO-LIVE-1", status: "green", who: "Qwen 3 · s1" });
    expect(parseMarker("Report GO-LIVE-1: shiny — Qwen 3 · s1")).toBeNull();
  });

  it("names the executive role from the lane", () => {
    expect(roleOf(task("A", { lane: "design" }))).toBe("CDO");
    expect(roleOf(task("A", { lane: "design-system" }))).toBe("CDO");
    expect(roleOf(task("A", { lane: "d048-platform" }))).toBe("CDO");
    expect(roleOf(task("A", { lane: "payments" }))).toBe("CTO");
    expect(roleOf(task("A", { lane: "d049-platform" }))).toBe("CTO");
  });

  it("accepts only optional epic strings with the assignment identifier shape", () => {
    expect(validateAssignments({ version: 1, repo: "o/r", tasks: [task("A")] }, exists)).toEqual([]);
    for (const epic of ["D-048-p3", "epic.v2", "A1-foo.bar"]) {
      expect(validateAssignments({ version: 1, repo: "o/r", tasks: [task("A", { epic })] }, exists)).toEqual([]);
    }
    for (const epic of ["", " bad", "bad ", "bad/epic", "bad_epic", 42, null, false, [], {}]) {
      const errors = validateAssignments({ version: 1, repo: "o/r", tasks: [task("A", { epic })] }, exists);
      expect(errors.some(e => e.includes("epic"))).toBe(true);
    }
  });

  it("adds epic and only valid open-PR behind-main data to board rows", () => {
    const tasks = [
      task("A", { epic: "D-048-p3" }),
      task("B", { epic: "D-048-p3" }),
      task("C", { status: "done", epic: "D-048-p3" }),
      task("D", { status: "done", epic: "D-048-p3" }),
      task("U", { epic: "D-049" }),
      task("N"),
    ];
    const openPrs = new Map([
      ["agent/queue/a", "https://github.com/o/r/pull/1"],
      ["agent/queue/b", "https://github.com/o/r/pull/2"],
      ["agent/queue/c", "https://github.com/o/r/pull/3"],
    ]);
    const rows = statusBoard({
      tasks, branches: new Map([
        ["agent/queue/a", claimBy("Builder · a", "A")],
        ["agent/queue/b", claimBy("Builder · b", "B")],
        ["agent/queue/c", claimBy("Builder · c", "C")],
      ]), openPrs,
      prCi: new Map([["agent/queue/a", { state: "green" }], ["agent/queue/b", { state: "green" }]]),
      prBehind: new Map([["agent/queue/a", 4], ["agent/queue/b", "bad"], ["agent/queue/c", 9], ["agent/queue/u", null]]),
      now: NOW,
    });
    expect(rows.map(r => [r.id, r.epic, r.behindMain])).toEqual([
      ["A", "D-048-p3", 4], ["B", "D-048-p3", null], ["C", "D-048-p3", undefined],
      ["D", "D-048-p3", undefined], ["U", "D-049", undefined], ["N", undefined, undefined],
    ]);
    expect(rows[2]).toMatchObject({ pr: "https://github.com/o/r/pull/3" });
    expect(rows[2]).not.toHaveProperty("behindMain");
  });

  it("keeps a measured zero distinct from missing or invalid behind-main data", () => {
    for (const [measured, expected] of [[0, 0], [undefined, null], [null, null], [-1, null], [1.5, null], [NaN, null], [Infinity, null], ["2", null]]) {
      const rows = statusBoard({
        tasks: [task("A")], branches: new Map([["agent/queue/a", claimBy("Builder · a", "A")]]),
        openPrs: new Map([["agent/queue/a", "https://github.com/o/r/pull/1"]]),
        prBehind: new Map([["agent/queue/a", measured]]), now: NOW,
      });
      expect(rows[0].behindMain).toBe(expected);
    }
    expect(renderBoard([])).not.toContain("released:");
    expect(epicSummaries([])).toEqual([]);
  });

  it("summarizes epics in first-seen order and renders summaries without dropping rows", () => {
    const rows = [
      { id: "A", title: "A title", tier: 2, role: "CTO", state: "pr-green", health: "green", holder: null, quietHours: null, pr: "https://github.com/o/r/pull/1", behindMain: 2, report: null, epic: "D-048-p3" },
      { id: "B", title: "B title", tier: 2, role: "CDO", state: "done", health: "done", holder: null, quietHours: null, pr: "https://github.com/o/r/pull/2", report: null, epic: "D-048-p3" },
      { id: "C", title: "C title", tier: 2, role: "CTO", state: "done", health: "done", holder: null, quietHours: null, pr: null, report: null, epic: "D-049" },
      { id: "D", title: "D title", tier: 2, role: "CTO", state: "todo", health: "red", holder: null, quietHours: null, pr: null, report: null, epic: "D-048-p3" },
      { id: "E", title: "E title", tier: 2, role: "CTO", state: "todo", health: "open", holder: null, quietHours: null, pr: null, report: null },
    ];
    expect(epicSummaries(rows)).toEqual([
      { epic: "D-048-p3", total: 3, done: 1, prs: 1, red: 1, released: ["B"] },
      { epic: "D-049", total: 1, done: 1, prs: 0, red: 0, released: ["C"] },
    ]);
    const text = renderBoard(rows);
    expect(text).toMatch(/1\. A[\s\S]*2\. B[\s\S]*3\. C[\s\S]*4\. D[\s\S]*5\. E/);
    expect(text).toContain("D-048-p3: 1/3 done, 1 PR, 1 red, released: B");
    expect(text).toContain("D-049: 1/1 done, 0 PR, 0 red, released: C");
    expect(text).toContain("behind main 2");
    expect(renderBoard([{ ...rows[0], behindMain: null }])).toContain("behind main unknown");
  });

  it("shows every task in priority order with its state, holder, quiet time and latest report", () => {
    const tasks = [task("A"), task("B", { tier: 1 }), task("C"), task("D", { status: "done" }), task("E", { status: "owner" })];
    const branches = new Map<string, Branch>([
      ["agent/queue/a", claimBy("Qwen · s1", "A", 3)],
      ["agent/queue/b", claimBy("Kimi · s2", "B", 1)],
    ]);
    const reports = [
      { id: "B", status: "green", who: "Kimi · s2", at: NOW - HOUR / 2, note: "CI green" },
      { id: "B", status: "review", who: "Kimi · s2", at: NOW - HOUR, note: "draft PR open" },
      { id: "A", status: "red", who: "Qwen · s1", at: NOW - 4 * HOUR, note: "gate red on the coverage test" },
    ];
    const rows = statusBoard({ tasks, branches, openPrs: new Map([["agent/queue/b", "https://github.com/o/r/pull/9"]]), prCi: new Map([["agent/queue/b", { state: "green", sha: "a".repeat(40) }]]), reports, now: NOW });
    expect(rows.map(r => [r.id, r.state])).toEqual([["A", "quiet"], ["B", "pr-green"], ["C", "todo"], ["D", "done"], ["E", "owner"]]);
    expect(rows[0]).toMatchObject({ holder: "Qwen · s1", role: "CTO", quietHours: 3, report: { status: "red", note: "gate red on the coverage test" } });
    expect(rows[1].report).toMatchObject({ status: "green" });
    const text = renderBoard(rows);
    expect(text).toContain("STATUS BOARD");
    expect(text).toContain("A");
    expect(text).toContain("quiet 3h");
    expect(text).toContain("red — Qwen · s1: gate red on the coverage test");
  });

  it("shows the three reports after a standing block in oldest-first order while the task stays red", () => {
    // D-200: only a newer report from another session, or this session's own green or landed one, clears a block.
    const reports: Report[] = [
      { id: "A", status: "review", who: "Builder · s1", at: NOW - HOUR, note: "asked for a ruling" },
      { id: "A", status: "red", who: "Builder · s1", at: NOW - 2 * HOUR, note: "implementation underway" },
      { id: "A", status: "review", who: "Builder · s1", at: NOW - 3 * HOUR, note: "owner waiver reported" },
      { id: "A", status: "blocked", who: "Builder · s1", at: NOW - 4 * HOUR, note: "awaiting a ruling" },
      { id: "A", status: "green", who: "Builder · s1", at: NOW - 5 * HOUR, note: "predates block" },
    ];
    const rows = statusBoard({
      tasks: [task("A")], branches: new Map([["agent/queue/a", claimBy("Builder · s1", "A")]]),
      openPrs: new Map(), reports, now: NOW,
    });
    expect(rows[0]).toMatchObject({
      health: "red",
      report: { status: "blocked", newer: [
        { note: "owner waiver reported" },
        { note: "implementation underway" },
        { note: "asked for a ruling" },
      ] },
    });
    const text = renderBoard(rows);
    expect(text).toContain("report: blocked — Builder · s1: awaiting a ruling");
    for (const line of ["then: review — Builder · s1: owner waiver reported", "then: red — Builder · s1: implementation underway", "then: review — Builder · s1: asked for a ruling"]) expect(text).toContain(line);
    const notes = ["owner waiver reported", "implementation underway", "asked for a ruling"]
      .map(note => text.indexOf(note));
    expect(notes[0]).toBeLessThan(notes[1]);
    expect(notes[1]).toBeLessThan(notes[2]);
    expect(text).not.toContain("predates block");
  });

  it("shows at most three of five newer reports on the board and counts the rest", () => {
    const followUps = [5, 4, 3, 2, 1].map((n, i) => ({
      id: "A", status: "review", who: "Builder · s1", at: NOW - (i + 1) * HOUR, note: `follow-up ${n}`,
    }));
    const rows = statusBoard({
      tasks: [task("A")], branches: new Map([["agent/queue/a", claimBy("Builder · s1", "A")]]),
      openPrs: new Map(), reports: [...followUps, { id: "A", status: "blocked", who: "Builder · s1", at: NOW - 6 * HOUR, note: "awaiting CEO" }], now: NOW,
    });
    expect(rows[0].report.newer).toHaveLength(5);
    const text = renderBoard(rows);
    const firstThree = ["follow-up 1", "follow-up 2", "follow-up 3"]
      .map(note => text.indexOf(`then: review — Builder · s1: ${note}`));
    expect(firstThree.every(index => index >= 0)).toBe(true);
    expect(firstThree[0]).toBeLessThan(firstThree[1]);
    expect(firstThree[1]).toBeLessThan(firstThree[2]);
    expect(text).toContain("+2 more");
    expect(text).not.toContain("follow-up 4");
    expect(text).not.toContain("follow-up 5");
  });

  it("clears the block when another session reports after it, so no newer reports are listed (D-200)", () => {
    const reports: Report[] = [
      { id: "A", status: "review", who: "Kimi · s9", at: NOW, note: "ruling recorded" },
      { id: "A", status: "green", who: "Builder · s1", at: NOW - HOUR, note: "focused tests passed" },
      { id: "A", status: "green", who: "Builder · s1", at: NOW - 2 * HOUR, note: "implementation underway" },
      { id: "A", status: "green", who: "Builder · s1", at: NOW - 3 * HOUR, note: "owner waiver reported" },
      { id: "A", status: "blocked", who: "Builder · s1", at: NOW - 4 * HOUR, note: "awaiting a ruling" },
    ];
    const rows = statusBoard({
      tasks: [task("A")], branches: new Map([["agent/queue/a", claimBy("Builder · s1", "A")]]),
      openPrs: new Map(), reports, now: NOW,
    });
    expect(rows[0].report).toMatchObject({ status: "review", newer: [] });
    expect(rows[0].health).not.toBe("red");
  });

  it("prints every newer report in full before ruling, including on a resumed unblock", () => {
    const newer = [
      { id: "A", status: "green", who: "Builder · s1", at: NOW - 2 * HOUR, note: "owner waiver recorded" },
      { id: "A", status: "green", who: "Builder · s1", at: NOW - HOUR, note: "focused tests passed" },
    ];
    const report = { id: "A", status: "blocked", who: "Builder · s1", at: NOW - 3 * HOUR, note: "awaiting CEO ruling", newer };
    const shared = { task: task("A"), report, lock: "agent/architect/a", lockExists: false };
    const picks = [
      { kind: "unblock", ...shared },
      { kind: "continue", of: "unblock", ...shared },
    ];
    for (const pickResult of picks) {
      const text = renderPick(pickResult, { who: "Claude Code · s9", date: "2026-10-23", claimed: true });
      expect(text).toContain("Read these newer reports before ruling; a builder may have recorded an owner's word.");
      expect(text).toContain(new Date(NOW - 2 * HOUR).toISOString());
      const notes = ["owner waiver recorded", "focused tests passed"].map(note => text.indexOf(note));
      expect(notes.every(index => index >= 0)).toBe(true);
      expect(notes[0]).toBeLessThan(notes[1]);
    }
  });

  it("the CEO review starts from the board", () => {
    const text = renderPick({ kind: "ceo", skipped: [], board: [{ id: "A", title: "A title", tier: 2, role: "CTO", state: "todo", holder: null, quietHours: null, pr: null, report: null }] }, { who: "Claude Code · s9", date: "2026-10-20", claimed: true });
    expect(text).toContain("STATUS BOARD");
    expect(text).toContain("CEO REVIEW");
  });
});

// The adversarial review of D-085 (Oct 20): each finding pinned with the
// failing case it reported, so the picker never hands two agents one task.
describe("hardening from the D-085 review", () => {
  const t1 = task("M", { tier: 1, lane: "money" });
  const pr: [string, string] = ["agent/queue/m", "https://github.com/o/r/pull/9"];
  const prA: [string, string] = ["agent/queue/a", "https://github.com/o/r/pull/7"];
  const lockOf = (hoursAgo: number, ...markers: Marker[]): [string, Branch] => ["agent/review/m", { tipMs: NOW - hoursAgo * HOUR, merged: false, markers }];
  const blocked = { id: "A", status: "blocked", who: "Qwen · s1", at: NOW - HOUR, note: "needs a ruling on refunds" };

  it("stops when the pull requests or the merged pull requests cannot be read; one task's unreadable PR CI only skips that task (D-109)", () => {
    const reviewing = lockOf(0.5, { verb: "Review claim", id: "M", who: "Kimi · r1" });
    expect(pick([t1], { branches: [["agent/queue/m", claimBy("DeepSeek · s4", "M", 5)], reviewing], prs: null, claimant: "Gemini · s3" }).kind).toBe("stop");
    expect(pick([task("A")], { merged: null }).kind).toBe("stop");
    expect(pick([task("A"), task("B")], { branches: [["agent/queue/a", claimBy("Qwen · s1", "A", 1)]], prs: [prA], prCi: [["agent/queue/a", "error"]], claimant: "Kimi · s2" })).toMatchObject({ kind: "build", task: { id: "B" } });
  });

  it("an unblock is claimed like a packet: one session gets it, and it comes back to that session", () => {
    const busyA: [string, Branch] = ["agent/queue/a", claimBy("Qwen · s1", "A", 1)];
    const lock: [string, Branch] = ["agent/architect/a", { tipMs: NOW - HOUR, merged: false, markers: [{ verb: "Unblock", id: "A", who: "Claude Code · s7" }] }];
    expect(pick([task("A"), task("B")], { branches: [busyA], reports: [blocked], claimant: "Claude Code · s9" })).toMatchObject({ kind: "unblock", lock: "agent/architect/a", lockExists: false });
    expect(pick([task("A"), task("B")], { branches: [busyA], reports: [blocked], claimant: "Kimi · s2" })).toMatchObject({ kind: "unblock", lock: "agent/architect/a", lockExists: false });
    expect(pick([task("A"), task("B")], { branches: [busyA, lock], reports: [blocked], claimant: "Claude Code · s9" })).toMatchObject({ kind: "build", task: { id: "B" } });
    expect(pick([task("A"), task("B", { lane: "A" })], { branches: [busyA, lock], reports: [blocked], claimant: "Claude Code · s9" }).kind).toBe("ceo");
    expect(pick([task("A"), task("B")], { branches: [busyA, lock], reports: [blocked], claimant: "Claude Code · s7" })).toMatchObject({ kind: "continue", of: "unblock", task: { id: "A" } });
    const quiet: [string, Branch] = ["agent/architect/a", { ...lock[1], tipMs: NOW - 3 * HOUR }];
    expect(pick([task("A"), task("B")], { branches: [busyA, quiet], reports: [blocked], claimant: "Claude Code · s9" })).toMatchObject({ kind: "unblock", from: "Claude Code · s7" });
  });

  it("a squash-merged pull request counts as done, so a landed task is never rebuilt or taken over", () => {
    const tasks = [task("A"), task("B", { dependsOn: ["A"] })];
    const landed: [string, Branch] = ["agent/queue/a", { ...claimBy("Qwen · s1", "A", 3), tipSha: "f00d" }];
    expect(pick(tasks, { branches: [landed], merged: [["agent/queue/a", ["f00d"]]], claimant: "Kimi · s2" })).toMatchObject({ kind: "build", task: { id: "B" } });
    expect(pick(tasks, { merged: [["agent/queue/a", ["f00d"]]], claimant: "Kimi · s2" })).toMatchObject({ kind: "build", task: { id: "B" } });
    // New commits after the merge are new work on that branch, not the landed head.
    expect(pick(tasks, { branches: [landed], merged: [["agent/queue/a", ["beef"]]], claimant: "Kimi · s2" })).toMatchObject({ kind: "takeover", task: { id: "A" } });
  });

  it("on a Tier 1 pull request the review lock decides: a reviewer's red report never makes the builder wait or the reviewer fix", () => {
    const findings = lockOf(0.4, { verb: "Review claim", id: "M", who: "Kimi · r1" }, { verb: "Verdict", id: "M", who: "Kimi · r1", verdict: "findings" });
    const said = [{ id: "M", status: "red", who: "Kimi · r1", at: NOW - 0.4 * HOUR, note: "3 findings" }];
    expect(pick([t1], { branches: [["agent/queue/m", claimBy("DeepSeek · s4", "M", 1)], findings], prs: [pr], prCi: [["agent/queue/m", "green"]], reports: said, claimant: "DeepSeek · s4" })).toMatchObject({ kind: "fix" });
    const result = pick([t1], { branches: [["agent/queue/m", claimBy("DeepSeek · s4", "M", 3)], findings], prs: [pr], prCi: [["agent/queue/m", "green"]], reports: said, claimant: "Kimi · r1" });
    expect(["green", "fix", "takeover"]).not.toContain(result.kind);
  });

  it("nobody reviews or lands code they ever built or fixed, across takeovers and fix rounds", () => {
    const takenOver: [string, Branch] = ["agent/queue/m", { tipMs: NOW - HOUR, merged: false, markers: [{ verb: "Claim", id: "M", who: "DeepSeek · s4" }, { verb: "Takeover", id: "M", who: "Kimi · s2" }] }];
    expect(pick([t1], { branches: [takenOver], prs: [pr], prCi: [["agent/queue/m", "green"]], claimant: "DeepSeek · s4" }).kind).not.toBe("review");
    const rounds = lockOf(3,
      { verb: "Review claim", id: "M", who: "Mistral · r1" }, { verb: "Verdict", id: "M", who: "Mistral · r1", verdict: "findings" },
      { verb: "Fix claim", id: "M", who: "Kimi · f1" }, { verb: "Fixed", id: "M", who: "Kimi · f1" },
      { verb: "Review claim", id: "M", who: "Mistral · r2" }, { verb: "Verdict", id: "M", who: "Mistral · r2", verdict: "findings" },
      { verb: "Fix claim", id: "M", who: "Gemini · f2" }, { verb: "Fixed", id: "M", who: "Gemini · f2" });
    expect(pick([t1], { branches: [["agent/queue/m", claimBy("DeepSeek · s4", "M", 3)], rounds], prs: [pr], claimant: "Kimi · f1" }).kind).not.toBe("review");
    expect(pick([t1], { branches: [["agent/queue/m", claimBy("DeepSeek · s4", "M", 3)], rounds], prs: [pr], claimant: "Qwen · s1" })).toMatchObject({ kind: "review" });
  });

  it("a fixer or lander pushing to the pull request's branch keeps its stage, whatever the lock's age", () => {
    const work: [string, Branch] = ["agent/queue/m", { tipMs: NOW - 10 * 60_000, merged: false, markers: [{ verb: "Claim", id: "M", who: "DeepSeek · s4" }] }];
    const fixing = lockOf(3, { verb: "Review claim", id: "M", who: "Mistral · r1" }, { verb: "Verdict", id: "M", who: "Mistral · r1", verdict: "findings" }, { verb: "Fix claim", id: "M", who: "Kimi · f1" });
    expect(pick([t1], { branches: [work, fixing], prs: [pr], prCi: [["agent/queue/m", "green"]], claimant: "Gemini · s3" }).kind).not.toBe("fix");
    const landing = lockOf(3, { verb: "Review claim", id: "M", who: "Mistral · r1" }, { verb: "Verdict", id: "M", who: "Mistral · r1", verdict: "pass" }, { verb: "Land claim", id: "M", who: "Kimi · l1" });
    expect(pick([t1], { branches: [work, landing], prs: [pr], prCi: [["agent/queue/m", "green"]], claimant: "Gemini · s3" }).kind).not.toBe("land");
  });

  it("heartbeats on a review lock never change its stage, and a side heartbeat counts only for the branch's holder", () => {
    const beat = lockOf(0.1, { verb: "Review claim", id: "M", who: "Mistral · r1" }, { verb: "Verdict", id: "M", who: "Mistral · r1", verdict: "findings" }, { verb: "Heartbeat", id: "M", who: "Mistral · r1" });
    expect(reviewStateOf(beat[1], "M")).toBe("needs-fix");
    const left: [string, Branch] = ["agent/queue/m", claimBy("DeepSeek · s4", "M", 5)];
    const reviewersBeat: [string, Branch] = ["agent/heartbeat/m", { tipMs: NOW - 10 * 60_000, merged: false, markers: [{ verb: "Heartbeat", id: "M", who: "Mistral · r1" }] }];
    const reviewing = lockOf(0.2, { verb: "Review claim", id: "M", who: "Mistral · r1" });
    expect(pick([t1, task("B")], { branches: [left, reviewing, reviewersBeat], prs: [pr], prCi: [["agent/queue/m", "red"]], claimant: "Gemini · s3" })).toMatchObject({ kind: "green", task: { id: "M" } });
  });

  it("a marker for another task, or with another id, never changes a branch's holder", () => {
    const mixed: [string, Branch] = ["agent/queue/a", { tipMs: NOW - HOUR, merged: false, markers: [{ verb: "Claim", id: "A", who: "Qwen · s1" }, { verb: "Claim", id: "B", who: "Gemini · s3" }] }];
    expect(pick([task("A"), task("B")], { branches: [mixed], claimant: "Qwen · s1" })).toMatchObject({ kind: "continue", task: { id: "A" } });
  });

  it("pending work ranked above your own comes first; a red priority whose owner is on it does not stop your own work", () => {
    const mineC: [string, Branch] = ["agent/queue/c", claimBy("Kimi · s2", "C", 0.5)];
    const quietRedA: [string, Branch] = ["agent/queue/a", claimBy("Qwen · s1", "A", 3)];
    expect(pick([task("A"), task("C")], { branches: [quietRedA, mineC], prs: [prA], prCi: [["agent/queue/a", "red"]], claimant: "Kimi · s2" }))
      .toMatchObject({ kind: "green", task: { id: "A" }, holds: { id: "C", branch: "agent/queue/c" } });
    const busyRedA: [string, Branch] = ["agent/queue/a", claimBy("Qwen · s1", "A", 0.5)];
    expect(pick([task("A"), task("C")], { branches: [busyRedA, mineC], prs: [prA], prCi: [["agent/queue/a", "red"]], claimant: "Kimi · s2" })).toMatchObject({ kind: "continue", task: { id: "C" } });
    // Pending work below your own waits for you to finish.
    expect(pick([task("C"), task("A")], { branches: [quietRedA, mineC], prs: [prA], prCi: [["agent/queue/a", "red"]], claimant: "Kimi · s2" })).toMatchObject({ kind: "continue", task: { id: "C" } });
  });

  it("a blocked task waits for another session or the owner: its holder is told so, any other session gets the unblock", () => {
    const busyA: [string, Branch] = ["agent/queue/a", claimBy("Qwen · s1", "A", 1)];
    // D-315: the holder is never handed its own unblock, but is handed other work (B); the wait comes only when nothing is left.
    expect(pick([task("A"), task("B")], { branches: [busyA], reports: [blocked], claimant: "Qwen · s1" })).toMatchObject({ kind: "build", task: { id: "B" } });
    const own = pick([task("A")], { branches: [busyA], reports: [blocked], claimant: "Qwen · s1" });
    expect(own).toMatchObject({ kind: "wait", gate: "A", blocked: true, own: true });
    expect(renderPick(own, { who: "Qwen · s1", date: "2026-10-20", claimed: true })).toContain("neither raised the block nor holds the task, or the owner");
    const ctx = { who: "Kimi · s2", date: "2026-10-20", claimed: false };
    const other = pick([task("A"), task("B", { lane: "A" })], { branches: [busyA], reports: [blocked], claimant: "Kimi · s2" });
    expect(other).toMatchObject({ kind: "unblock", task: { id: "A" } });
    const text = renderPick(other, ctx);
    expect(text).toContain("D-200");
    expect(text).toContain("owner");
    expect(text).not.toContain("until main is green");
  });

  it("a red-priority WAIT says what it waits on, not main", () => {
    const busyA: [string, Branch] = ["agent/queue/a", claimBy("Qwen · s1", "A", 1)];
    const text = renderPick(pick([task("A"), task("B", { lane: "A" })], { branches: [busyA], reports: [{ id: "A", status: "red", who: "Qwen · s1", at: NOW - HOUR, note: "x" }], claimant: "Kimi · s2" }), { who: "Kimi · s2", date: "d", claimed: false });
    expect(text).not.toContain("until main is green");
    expect(text).toContain("ranked below A");
  });

  it("a red report older than a green CI run on its pull request no longer holds anything", () => {
    const busyA: [string, Branch] = ["agent/queue/a", claimBy("Qwen · s1", "A", 1)];
    const old = { id: "A", status: "red", who: "Qwen · s1", at: NOW - 5 * HOUR, note: "x" };
    expect(pick([task("A"), task("B")], { branches: [busyA], prs: [prA], prCi: [["agent/queue/a", "green"]], prCiAt: [["agent/queue/a", NOW - HOUR]], reports: [old], claimant: "Kimi · s2" })).toMatchObject({ kind: "build", task: { id: "B" } });
  });

  it("--heartbeat keeps what you hold alive even while main is red", () => {
    const branches = new Map<string, Branch>([["agent/queue/a", claimBy("Qwen · s1", "A", 1)], ["agent/queue/fix-main-cccccccc", claimBy("Kimi · s2", "fix-main-cccccccc", 1)]]);
    expect(core.heldBy({ tasks: [task("A")], branches, openPrs: new Map(), claimant: "Qwen · s1", mainSha: "c".repeat(40) })).toMatchObject({ kind: "continue", of: "build", task: { id: "A" } });
    expect(core.heldBy({ tasks: [task("A")], branches, openPrs: new Map(), claimant: "Kimi · s2", mainSha: "c".repeat(40) })).toMatchObject({ of: "fix-main", lock: "agent/queue/fix-main-cccccccc" });
    expect(core.heldBy({ tasks: [task("A")], branches, openPrs: new Map(), claimant: "Gemini · s3", mainSha: null })).toBeNull();
  });

  it("a holder back on a quiet claim re-takes it on the ref a takeover would push to, so the first push wins", () => {
    const a = (hoursAgo: number) => new Map<string, Branch>([["agent/queue/a", claimBy("Qwen · s1", "A", hoursAgo)]]);
    const own = { kind: "continue", of: "build", task: task("A"), work: "agent/queue/a" };
    expect(core.leaseFor(own, a(1), NOW)).toMatchObject({ ref: "agent/heartbeat/a", verb: "Heartbeat", reclaim: false });
    expect(core.leaseFor(own, a(1.6), NOW)).toMatchObject({ ref: "agent/queue/a", verb: "Claim", reclaim: true });
    expect(core.leaseFor(own, a(5), NOW)).toMatchObject({ ref: "agent/queue/a", reclaim: true });
    expect(core.leaseFor({ kind: "continue", of: "review", task: t1, lock: "agent/review/m" }, a(5), NOW)).toMatchObject({ ref: "agent/review/m", verb: "Heartbeat" });
    expect(core.leaseFor({ kind: "continue", of: "fix-main", sha: "c".repeat(40), lock: "agent/queue/fix-main-cccccccc" }, new Map([["agent/queue/fix-main-cccccccc", claimBy("Kimi · s2", "fix-main-cccccccc", 2)]]), NOW))
      .toMatchObject({ ref: "agent/queue/fix-main-cccccccc", id: "fix-main-cccccccc", reclaim: true });
  });

  it("the red-main fixer works on the lock branch and keeps it alive; the fix is the one push D-082 allows", () => {
    const ctx = { who: "Kimi · s2", date: "d", claimed: true };
    for (const p of [{ kind: "fix-main", sha: "c".repeat(40), url: "u", lock: "agent/queue/fix-main-cccccccc" }, { kind: "continue", of: "fix-main", sha: "c".repeat(40), url: "u", lock: "agent/queue/fix-main-cccccccc" }]) {
      const text = renderPick(p, ctx);
      expect(text).toContain('--heartbeat --as "Kimi · s2"');
      expect(text).toContain("worktree add ../skipwaitmanus-wt/fix-main-cccccccc-s2 agent/queue/fix-main-cccccccc");
      expect(text).not.toContain("main's own CI is green");
    }
  });

  it("a freshly claimed packet's worktree tracks the lock the claim pushed", () => {
    const text = renderPick({ kind: "architect", task: task("P", { status: "architect", packet: null }), lock: "agent/architect/p", lockExists: false }, { who: "Claude Code · s9", date: "d", claimed: true });
    expect(text).not.toContain("-b agent/architect/p origin/main");
    expect(text).toContain("worktree add ../skipwaitmanus-wt/architect-p-s9 agent/architect/p");
  });

  it("local sync covers packets, fixes and landings; never tells anyone to push onto someone else's branch", () => {
    const packet = localSyncIssues({ local: [{ branch: "agent/architect/p", ahead: 3, dirty: true, path: "/wt/p" }], branches: new Map([["agent/architect/p", claimBy("Claude Code · s9", "P", 3)]]), claimant: "Claude Code · s9", tasks: [task("P", { status: "architect", packet: null })] });
    expect(packet.blocking).toHaveLength(2);
    const fixer = localSyncIssues({
      local: [{ branch: "agent/queue/m", ahead: 2, dirty: false, path: "/wt/m" }],
      branches: new Map([["agent/queue/m", claimBy("DeepSeek · s4", "M", 3)], lockOf(1, { verb: "Review claim", id: "M", who: "Mistral · r1" }, { verb: "Verdict", id: "M", who: "Mistral · r1", verdict: "findings" }, { verb: "Fix claim", id: "M", who: "Kimi · f1" })]),
      claimant: "Kimi · f1", tasks: [t1],
    });
    expect(fixer.blocking).toHaveLength(1);
    expect(fixer.unpushed).toEqual(["agent/queue/m"]);
    const taken = localSyncIssues({ local: [{ branch: "agent/queue/a", ahead: 3, dirty: false, path: "/wt/a" }], branches: new Map([["agent/queue/a", { tipMs: NOW, merged: false, markers: [{ verb: "Claim", id: "A", who: "Qwen · s1" }, { verb: "Takeover", id: "A", who: "Kimi · s2" }] }]]), claimant: "Qwen · s1", tasks: [task("A")] });
    expect(taken.blocking).toEqual([]);
    expect(taken.notes.join("\n")).toContain("never push or force-push to it");
    expect(taken.notes.join("\n")).toContain("agent/queue/a-salvage");
  });

  it("a restarted session that picked a new name is told which name holds its local work", () => {
    const out = localSyncIssues({ local: [{ branch: "agent/queue/a", ahead: 2, dirty: true, path: "/wt/a" }], branches: new Map([["agent/queue/a", claimBy("Qwen 3 · 14:05", "A", 0.3)]]), claimant: "Qwen 3 · 15:40", tasks: [task("A")] });
    expect(out.notes.join("\n")).toContain('--claim "Qwen 3 · 14:05"');
  });

  it("names: a bare model name gets a session tag; any Claude session is the CEO; notes and names are cleaned for a public repo", () => {
    expect(core.sessionName("Qwen 3", "k3f9")).toBe("Qwen 3 · k3f9");
    expect(core.sessionName("Qwen 3 · s1", "k3f9")).toBe("Qwen 3 · s1");
    expect(core.isArchitect("Claude · s1")).toBe(true);
    expect(pick([task("A")], { claimant: "Claude · s1" }).kind).toBe("build");
    const note = core.sanitizeNote(`push failed: https://x-access-token:${"t".repeat(20)}@github.com/o/r token ghp_${"a".repeat(36)} mail jane@example.com x\u202e\u0085y\u2028z`);
    expect(note).not.toMatch(/ghp_|jane@example\.com|x-access-token|t{20}/);
    expect(note).not.toMatch(/[\p{Cc}\p{Cf}\u2028\u2029]/u);
    expect(core.sanitizeName("Qwen\n3 ·\u202e s1")).toBe("Qwen 3 · s1");
  });

  it("a push refused by another agent's push is a race; any other refusal is an error", () => {
    expect(core.classifyPushError(" ! [rejected]        abc -> agent/queue/a (fetch first)")).toBe("race");
    expect(core.classifyPushError("remote: Permission to o/r.git denied to bot.")).toBe("error");
    expect(core.classifyPushError("remote: error: GH013: Repository rule violations found")).toBe("error");
  });

  it("the board shows a Tier 1 pull request's review, and is green only once its review passed", () => {
    const findings = lockOf(1, { verb: "Review claim", id: "M", who: "Mistral · r1" }, { verb: "Verdict", id: "M", who: "Mistral · r1", verdict: "findings" });
    const rows = statusBoard({ tasks: [t1], branches: new Map([["agent/queue/m", claimBy("DeepSeek · s4", "M", 1)], findings]), openPrs: new Map([pr]), prCi: new Map([["agent/queue/m", { state: "green" }]]), now: NOW });
    expect(rows[0].health).not.toBe("green");
    expect(renderBoard(rows)).toContain("review needs-fix");
    const arch = statusBoard({ tasks: [task("P", { status: "architect", packet: null })], branches: new Map(), openPrs: new Map(), reports: [{ ...blocked, id: "P" }], now: NOW });
    expect(arch[0].health).toBe("open");
  });
});

// The second independent review of D-085 (Oct 21): each finding pinned with its reproduced case.
describe("hardening from the second D-085 review", () => {
  const t1 = task("M", { tier: 1, lane: "money" });
  const pr: [string, string] = ["agent/queue/m", "https://github.com/o/r/pull/9"];
  const lockOf = (hoursAgo: number, ...markers: Marker[]): [string, Branch] => ["agent/review/m", { tipMs: NOW - hoursAgo * HOUR, merged: false, markers }];
  const passedBy = (who: string): Marker[] => [{ verb: "Review claim", id: "M", who }, { verb: "Verdict", id: "M", who, verdict: "pass" }];

  it("F1: a refused heartbeat on a shared lock is never retried on top of the agent that won it", () => {
    const branches = new Map<string, Branch>([["agent/queue/a", claimBy("Qwen · s1", "A", 0.5)]]);
    for (const of of ["review", "fix", "architect", "unblock"]) expect(core.leaseFor({ kind: "continue", of, task: t1, lock: "agent/review/m" }, branches, NOW).retry).toBe(false);
    expect(core.leaseFor({ kind: "continue", of: "land", tier1: true, task: t1, lock: "agent/review/m" }, branches, NOW).retry).toBe(false);
    expect(core.leaseFor({ kind: "continue", of: "build", task: task("A"), work: "agent/queue/a" }, branches, NOW)).toMatchObject({ ref: "agent/heartbeat/a", retry: true });
    expect(core.leaseFor({ kind: "continue", of: "build", task: task("A"), work: "agent/queue/a" }, new Map([["agent/queue/a", claimBy("Qwen · s1", "A", 3)]]), NOW).retry).toBe(false);
  });

  it("F2: CI that turns red after a passed review goes to a fix stage, so the change is reviewed again; never to the builder, reviewer or lander as green or land", () => {
    const fresh: [string, Branch] = ["agent/queue/m", claimBy("DeepSeek · s4", "M", 0.5)];
    const passed = lockOf(0.3, ...passedBy("Mistral · r1"));
    const red = { prs: [pr], prCi: [["agent/queue/m", "red"]] as [string, string][] };
    expect(pick([t1], { branches: [fresh, passed], ...red, claimant: "DeepSeek · s4" })).not.toMatchObject({ kind: "continue", of: "green" });
    expect(pick([t1], { branches: [fresh, passed], ...red, claimant: "Mistral · r1" })).not.toMatchObject({ kind: "continue", of: "land" });
    const quiet: [string, Branch] = ["agent/queue/m", claimBy("DeepSeek · s4", "M", 3)];
    expect(pick([t1], { branches: [quiet, lockOf(3, ...passedBy("Mistral · r1"))], ...red, claimant: "Gemini · s3" })).toMatchObject({ kind: "fix", task: { id: "M" } });
    const landing = lockOf(3, ...passedBy("Mistral · r1"), { verb: "Land claim", id: "M", who: "Kimi · l1" });
    expect(pick([t1], { branches: [quiet, landing], ...red, claimant: "Gemini · s3" })).toMatchObject({ kind: "fix" });
    expect(pick([t1], { branches: [quiet, landing], ...red, claimant: "Kimi · l1" }).kind).not.toBe("fix");
  });

  it("F3: a reviewer who returned findings is never told to push onto the pull request's branch", () => {
    const findings = lockOf(1, { verb: "Review claim", id: "M", who: "Mistral · r1" }, { verb: "Verdict", id: "M", who: "Mistral · r1", verdict: "findings" });
    const out = localSyncIssues({ local: [{ branch: "agent/queue/m", ahead: 1, dirty: true, path: "/wt/m-review" }], branches: new Map([["agent/queue/m", claimBy("DeepSeek · s4", "M", 3)], findings]), claimant: "Mistral · r1", tasks: [t1] });
    expect(out.blocking).toEqual([]);
  });

  it("F4: a lander pushing to the pull request's branch in the passed stage keeps it", () => {
    const work: [string, Branch] = ["agent/queue/m", { tipMs: NOW - 9 * 60_000, merged: false, markers: [{ verb: "Claim", id: "M", who: "DeepSeek · s4" }] }];
    expect(pick([t1], { branches: [work, lockOf(2.5, ...passedBy("Mistral · r1"))], prs: [pr], prCi: [["agent/queue/m", "green"]], claimant: "Gemini · s3" }).kind).not.toBe("land");
  });

  it("F5: a long session name survives cleaning and a second claim unchanged", () => {
    const name = core.sessionName("x".repeat(62), "ab12");
    expect(core.sanitizeName(name)).toBe(name);
    expect(core.sessionName(name, "zz99")).toBe(name);
  });

  it("F6 (D-200): a newer report from another session clears a block, the blocker's own newer report clears it only when green or landed, and only the task's own people or a Claude Code session may report on it", () => {
    const busyA: [string, Branch] = ["agent/queue/a", claimBy("Qwen · s1", "A", 1)];
    const block = { id: "A", status: "blocked", who: "Qwen · s1", at: NOW - HOUR, note: "x" };
    const after = (who: string, status: string) => ({ id: "A", status, who, at: NOW - 0.5 * HOUR, note: "" });
    expect(pick([task("A"), task("B")], { branches: [busyA], reports: [after("Kimi · s2", "review"), block], claimant: "Mistral · s3" })).toMatchObject({ kind: "build", task: { id: "B" } });
    expect(pick([task("A"), task("B")], { branches: [busyA], reports: [after("Claude Code · s9", "review"), block], claimant: "Kimi · s2" })).toMatchObject({ kind: "build", task: { id: "B" } });
    expect(pick([task("A"), task("B")], { branches: [busyA], reports: [after("Qwen · s1", "review"), block], claimant: "Kimi · s2" })).toMatchObject({ kind: "unblock", task: { id: "A" } });
    expect(pick([task("A"), task("B")], { branches: [busyA], reports: [after("Qwen · s1", "green"), block], claimant: "Kimi · s2" })).toMatchObject({ kind: "build", task: { id: "B" } });
    const branches = new Map([busyA]);
    expect(core.mayReport({ task: task("A"), branches, claimant: "Kimi · s2" })).toBe(false);
    expect(core.mayReport({ task: task("A"), branches, claimant: "Qwen · s1" })).toBe(true);
    expect(core.mayReport({ task: task("A"), branches, claimant: "Claude Code · s9" })).toBe(true);
  });

  it("F7: a blocked task of yours does not stop your other work", () => {
    const branches: [string, Branch][] = [["agent/queue/a", claimBy("Qwen · s1", "A", 1)], ["agent/queue/c", claimBy("Qwen · s1", "C", 1)]];
    expect(pick([task("A"), task("C")], { branches, reports: [{ id: "A", status: "blocked", who: "Qwen · s1", at: NOW - HOUR, note: "x" }], claimant: "Qwen · s1" })).toMatchObject({ kind: "continue", task: { id: "C" } });
  });

  it("F8: the board names who holds a Tier 1 review stage, and a restarted session is pointed at its own stage name", () => {
    const reviewing = lockOf(1, { verb: "Review claim", id: "M", who: "Qwen 3 · cccc" });
    const branches = new Map<string, Branch>([["agent/queue/m", claimBy("DeepSeek · s4", "M", 1)], reviewing]);
    const rows = statusBoard({ tasks: [t1], branches, openPrs: new Map([pr]), now: NOW });
    expect(rows[0].stage).toBe("Qwen 3 · cccc");
    expect(renderBoard(rows)).toContain("Qwen 3 · cccc");
    const out = localSyncIssues({ local: [{ branch: "agent/queue/m", ahead: 0, dirty: true, path: "/wt/m" }], branches, claimant: "Qwen 3 · dddd", tasks: [t1] });
    expect(out.notes.join("\n")).toContain('--claim "Qwen 3 · cccc"');
  });

  it("F9: names read from markers are cleaned", () => {
    expect(parseMarker("Claim A: Qwen\u001b[2J\u202e · s1")?.who).not.toMatch(/[\p{Cc}\p{Cf}]/u);
  });

  it("F11: one fix-main lock at a time, even when a newer commit is red", () => {
    const held: [string, Branch] = ["agent/queue/fix-main-cccccccc", claimBy("Kimi · s2", "fix-main-cccccccc", 1)];
    const newer = { state: "red", sha: "d".repeat(40), url: "https://ci/red2" };
    // D-324: still one lock only; the other session gets branch work, never a second fix-main.
    const second = pick([task("A")], { ci: newer, branches: [held], claimant: "Gemini · s3" });
    expect(second.kind).not.toBe("fix-main");
    expect(second).toMatchObject({ kind: "build", mainRedNote: true });
    expect(pick([task("A")], { ci: newer, branches: [held], claimant: "Kimi · s2" })).toMatchObject({ kind: "continue", of: "fix-main", lock: "agent/queue/fix-main-cccccccc" });
    expect(core.heldBy({ tasks: [task("A")], branches: new Map([held]), openPrs: new Map(), claimant: "Kimi · s2", mainSha: "d".repeat(40) })).toMatchObject({ of: "fix-main", lock: "agent/queue/fix-main-cccccccc" });
  });

  it("F13: the CEO prefix ignores case, and the board agrees with the picker on Tier 1 red reports", () => {
    expect(core.isArchitect("claude code · s1")).toBe(true);
    expect(pick([], { claimant: "claude code · s1" }).kind).toBe("ceo");
    const rows = statusBoard({ tasks: [t1], branches: new Map([["agent/queue/m", claimBy("DeepSeek · s4", "M", 1)]]), openPrs: new Map([pr]), prCi: new Map([["agent/queue/m", { state: "green" }]]), reports: [{ id: "M", status: "red", who: "Mistral · r1", at: NOW - HOUR, note: "3 findings" }], now: NOW });
    expect(rows[0].health).not.toBe("red");
  });
});

describe("PICKER-landing-slot: one landing at a time, without discipline", () => {
  const t2prA: [string, string] = ["agent/queue/a", "https://github.com/o/r/pull/11"];
  const t2prB: [string, string] = ["agent/queue/b", "https://github.com/o/r/pull/12"];
  const taskA = task("A", { tier: 2, lane: "lane-a" });
  const taskB = task("B", { tier: 2, lane: "lane-b" });
  const builtA: [string, Branch] = ["agent/queue/a", claimBy("Lander 1 · s1", "A", 1)];
  const builtB: [string, Branch] = ["agent/queue/b", claimBy("Lander 2 · s2", "B", 1)];

  it("reserves agent/queue/landing as a marker-only ref", () => {
    const doc = { version: 1, repo: "o/r", tasks: [task("A", { branch: "agent/queue/landing" })] };
    expect(validateAssignments(doc, exists).filter(e => e.includes("reserved"))).toHaveLength(1);
    expect(core.LAND_SLOT).toBe("agent/queue/landing");
  });

  it("two landers: the second waits and names the first", () => {
    const slotHeld: [string, Branch] = ["agent/queue/landing", {
      tipMs: NOW - 5 * 60_000,
      merged: false,
      markers: [{ verb: "Land claim", id: "A", who: "Lander 1 · s1" }],
    }];
    const branches = [builtA, builtB, slotHeld];
    const prs = [t2prA, t2prB];
    const prCi: [string, string][] = [["agent/queue/a", "green"], ["agent/queue/b", "green"]];

    expect(pick([taskA, taskB], { branches, prs, prCi, claimant: "Lander 1 · s1" })).toMatchObject({
      kind: "continue",
      of: "land",
      task: { id: "A" },
    });

    const second = pick([taskA, taskB], { branches, prs, prCi, claimant: "Lander 2 · s2" });
    expect(second).toMatchObject({
      kind: "wait",
      landing: true,
      holder: "Lander 1 · s1",
    });
    expect(second.reason).toContain("Lander 1 · s1");

    const text = renderPick(second, { who: "Lander 2 · s2", date: "2026-10-23", claimed: false });
    expect(text).toContain("Lander 1 · s1");
    expect(text).toContain("NEXT: WAIT");
  });

  it("a quiet slot is taken over", () => {
    const slotQuiet: [string, Branch] = ["agent/queue/landing", {
      tipMs: NOW - 35 * 60_000,
      merged: false,
      markers: [{ verb: "Land claim", id: "A", who: "Lander 1 · s1" }],
    }];
    const branches = [builtA, builtB, slotQuiet];
    const prs = [t2prA, t2prB];
    const prCi: [string, string][] = [["agent/queue/a", "green"], ["agent/queue/b", "green"]];

    const res = pick([taskA, taskB], { branches, prs, prCi, claimant: "Lander 2 · s2" });
    expect(res).toMatchObject({
      kind: "continue",
      of: "land",
      task: { id: "B" },
    });
  });

  it("--landed by someone else is refused", () => {
    const slotHeld: [string, Branch] = ["agent/queue/landing", {
      tipMs: NOW - 5 * 60_000,
      merged: false,
      markers: [{ verb: "Land claim", id: "A", who: "Lander 1 · s1" }],
    }];
    const branches = new Map<string, Branch>([slotHeld]);

    const err = core.releaseLandingSlotError({ branches, task: taskA, claimant: "Lander 2 · s2", now: NOW });
    expect(err).toContain("only the lander holding agent/queue/landing releases it");
    expect(err).toContain("Lander 1 · s1");

    const ok = core.releaseLandingSlotError({ branches, task: taskA, claimant: "Lander 1 · s1", now: NOW });
    expect(ok).toBeNull();

    const slotReleased: [string, Branch] = ["agent/queue/landing", {
      tipMs: NOW - 2 * 60_000,
      merged: false,
      markers: [
        { verb: "Land claim", id: "A", who: "Lander 1 · s1" },
        { verb: "Landed", id: "A", who: "Lander 1 · s1" },
      ],
    }];
    const freeBranches = new Map<string, Branch>([slotReleased]);
    const slot = core.landingSlot(freeBranches, NOW);
    expect(slot.holder).toBeNull();
    expect(slot.quiet).toBe(true);
  });

  it("red main still beats everything", () => {
    const slotHeld: [string, Branch] = ["agent/queue/landing", {
      tipMs: NOW - 5 * 60_000,
      merged: false,
      markers: [{ verb: "Land claim", id: "A", who: "Lander 1 · s1" }],
    }];
    const red = { state: "red", sha: "e".repeat(40), url: "https://ci/red" };
    const branches = [builtA, builtB, slotHeld];
    const prs = [t2prA, t2prB];
    const prCi: [string, string][] = [["agent/queue/a", "green"], ["agent/queue/b", "green"]];

    const res = pick([taskA, taskB], { ci: red, branches, prs, prCi, claimant: "Lander 2 · s2" });
    expect(res).toMatchObject({
      kind: "fix-main",
    });
  });
});

describe("D-344 (1) session-independent reviews and landings (amending D-151)", () => {
  const money = task("M", { tier: 1 });
  const next = task("N");
  const built: [string, Branch] = [money.branch, claimBy("DeepSeek · s4", "M", 3)];
  const pr: [string, string] = [money.branch, "https://github/pr/1"];
  const lock = (...markers: Marker[]): [string, Branch] => ["agent/review/m", { tipMs: NOW - 3 * HOUR, merged: false, markers }];

  it("skips the builder session's own review and selects the next eligible build; another session of its model may review", () => {
    expect(pick([money, next], { branches: [built], prs: [pr], claimant: "DeepSeek · s4" }))
      .toMatchObject({ kind: "build", task: { id: "N" } });
    expect(pick([money, next], { branches: [built], prs: [pr], claimant: "DeepSeek · other" }))
      .toMatchObject({ kind: "review", task: { id: "M" } });
  });

  it.each(["Fixed", "Fix claim"])("excludes the fixer session known by %s; another session of its model may review", verb => {
    const fixed = lock({ verb, id: "M", who: "Qoder · fixer" }, { verb: "Fixed", id: "M", who: "Qoder · fixer" });
    expect(pick([money, next], { branches: [built, fixed], prs: [pr], claimant: "Qoder · fixer" }))
      .toMatchObject({ kind: "build", task: { id: "N" } });
    expect(pick([money, next], { branches: [built, fixed], prs: [pr], claimant: "Qoder · other" }))
      .toMatchObject({ kind: "review", task: { id: "M" } });
  });

  it.each(["Kimi · independent", "Claude Code · ceo"])("offers an independent review to %s", claimant => {
    expect(pick([money, next], { branches: [built], prs: [pr], claimant }))
      .toMatchObject({ kind: "review", task: { id: "M" } });
  });

  it("returns a re-review to its independent findings reviewer", () => {
    const fixed = lock(
      { verb: "Review claim", id: "M", who: "Mistral · reviewer" },
      { verb: "Verdict", id: "M", who: "Mistral · reviewer", verdict: "findings" },
      { verb: "Fixed", id: "M", who: "Qoder · fixer" },
    );
    expect(pick([money, next], { branches: [built, fixed], prs: [pr], claimant: "Mistral · reviewer" }))
      .toMatchObject({ kind: "review", task: { id: "M" } });
  });

  it.each(["DeepSeek · s4", "Qoder · fixer"])("excludes builder/fixer session %s from landing", claimant => {
    const passed = lock(
      { verb: "Fixed", id: "M", who: "Qoder · fixer" },
      { verb: "Review claim", id: "M", who: "Mistral · reviewer" },
      { verb: "Verdict", id: "M", who: "Mistral · reviewer", verdict: "pass" },
    );
    expect(pick([money, next], { branches: [built, passed], prs: [pr], prCi: [["agent/queue/m", "green"]], claimant }))
      .toMatchObject({ kind: "build", task: { id: "N" } });
    expect(pick([money], { branches: [built, passed], prs: [pr], prCi: [["agent/queue/m", "green"]], claimant: "Kimi · independent" }))
      .toMatchObject({ kind: "land", task: { id: "M" } });
  });

  it("prints the model and outside-picker attribution checks", () => {
    const selection = pick([money], { branches: [built], prs: [pr], claimant: "Kimi · independent" });
    const text = renderPick(selection, "Kimi · independent");
    expect(text).toContain("No session of your model");
    expect(text).toContain("outside the picker");
    expect(text).toContain("post no verdict");
  });
});

describe("actual next-task --status integration", () => {
  it("counts main-only commits behind an open PR and renders its epic and role", () => {
    const fixture = mkdtempSync(path.join(os.tmpdir(), "next-task-status-"));
    const work = path.join(fixture, "work");
    const origin = path.join(fixture, "origin.git");
    const mock = path.join(fixture, "mock.mjs");
    const runGit = (args: string[]) => execFileSync("git", args, { cwd: work, encoding: "utf8" }).trim();
    const run = (args: string[]) => execFileSync("git", args, { cwd: work, encoding: "utf8" });
    const mainSha = "a".repeat(40);
    const branchSha = "b".repeat(40);
    try {
      mkdirSync(work, { recursive: true });
      execFileSync("git", ["init", "--bare", origin], { encoding: "utf8" });
      run(["init", "-b", "main"]);
      run(["config", "user.name", "Fixture"]);
      run(["config", "user.email", "fixture@example.test"]);
      run(["remote", "add", "origin", origin]);
      mkdirSync(path.join(work, "docs/plans"), { recursive: true });
      writeFileSync(path.join(work, "docs/plans/test.md"), "# fixture\n");
      // D-202: the picker reads the register beside the list; A was last synced to D-001, so D-003 (which names it) holds it.
      writeFileSync(path.join(work, "docs/DECISIONS.md"), [
        "# Decisions",
        "",
        "| ID | Date | Decision | Evidence | Notes | Status |",
        "|---|---|---|---|---|---|",
        "| D-001 | 2026-10-19 | **One** | e | — | adopted |",
        "| D-002 | 2026-10-20 | **Two** | e | — | adopted |",
        "| D-003 | 2026-10-21 | **Three** | e | Affects tasks: A. | adopted |",
        "",
      ].join("\n"));
      writeSplit({
        version: 1,
        repo: "o/r",
        tasks: [{
          id: "A", title: "Fixture task", row: "A", packet: "docs/plans/test.md", tier: 2,
          lane: "design", branch: "agent/queue/a", status: "todo", dependsOn: [], epic: "E", syncedTo: "D-001",
        }],
      }, path.join(work, "docs/plans/rows"));
      run(["add", "."]);
      run(["commit", "-m", "root"]);
      run(["commit", "--allow-empty", "-m", "main-only 1"]);
      run(["commit", "--allow-empty", "-m", "main-only 2"]);
      run(["push", "-u", "origin", "main"]);
      const rootSha = runGit(["rev-list", "--max-parents=0", "HEAD"]);
      run(["branch", "agent/queue/a", rootSha]);
      run(["switch", "agent/queue/a"]);
      run(["commit", "--allow-empty", "-m", "Claim A: Builder · fixture"]);
      run(["push", "-u", "origin", "agent/queue/a"]);
      run(["switch", "main"]);

      writeFileSync(mock, `
const response = body => ({ ok: true, status: 200, json: async () => body });
globalThis.fetch = async input => {
  const url = String(input);
  if (url.includes('/actions/workflows/ci.yml/runs?branch=main')) return response({ workflow_runs: [
    { status: 'completed', conclusion: 'success', head_sha: '${mainSha}', head_branch: 'main', updated_at: '2026-10-23T12:00:00Z', html_url: 'https://example.test/ci/main' },
  ] });
  if (url.includes('/actions/workflows/ci.yml/runs?per_page=100')) return response({ workflow_runs: [
    { status: 'completed', conclusion: 'success', head_sha: '${branchSha}', head_branch: 'agent/queue/a', updated_at: '2026-10-23T12:00:00Z', html_url: 'https://example.test/ci/branch' },
  ] });
  if (url.includes('/pulls?state=open')) return response([{ head: { repo: { full_name: 'o/r' }, ref: 'agent/queue/a' }, html_url: 'https://example.test/pr/1' }]);
  if (url.includes('/pulls?state=closed')) return response([]);
  throw new Error('unexpected fetch: ' + url);
};
`);
      const result = execFileSync(process.execPath, ["--import", mock, path.join(root, "scripts/next-task.mjs"), "--status"], {
        cwd: work,
        encoding: "utf8",
        env: { ...process.env, GH_TOKEN: "fixture-not-real", NODE_USE_ENV_PROXY: "1" },
      });
      expect(result).toContain("behind main 2");
      expect(result).toContain("E: 0/1 done, 1 PR");
      expect(result).toContain("CDO");
      expect(result).toContain("Register: D-003, 2026-10-21");
      expect(result).toContain("re-sync (D-003)");
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  });

  it("pages past a queued main CI backlog to find the last completed run (PICKER-main-ci-backlog)", () => {
    const fixture = mkdtempSync(path.join(os.tmpdir(), "next-task-main-ci-backlog-"));
    const work = path.join(fixture, "work");
    const origin = path.join(fixture, "origin.git");
    const mock = path.join(fixture, "mock.mjs");
    const run = (args: string[]) => execFileSync("git", args, { cwd: work, encoding: "utf8" });
    const mainSha = "a".repeat(40);
    try {
      mkdirSync(work, { recursive: true });
      execFileSync("git", ["init", "--bare", origin], { encoding: "utf8" });
      run(["init", "-b", "main"]);
      run(["config", "user.name", "Fixture"]);
      run(["config", "user.email", "fixture@example.test"]);
      run(["remote", "add", "origin", origin]);
      mkdirSync(path.join(work, "docs/plans"), { recursive: true });
      writeFileSync(path.join(work, "docs/plans/test.md"), "# fixture\n");
      writeFileSync(path.join(work, "docs/DECISIONS.md"), [
        "# Decisions",
        "",
        "| ID | Date | Decision | Evidence | Notes | Status |",
        "|---|---|---|---|---|---|",
        "| D-001 | 2026-10-19 | **One** | e | — | adopted |",
        "",
      ].join("\n"));
      writeSplit({
        version: 1,
        repo: "o/r",
        tasks: [{
          id: "A", title: "Fixture task", row: "A", packet: "docs/plans/test.md", tier: 2,
          lane: "design", branch: "agent/queue/a", status: "todo", dependsOn: [], epic: "E", syncedTo: "D-001",
        }],
      }, path.join(work, "docs/plans/rows"));
      run(["add", "."]);
      run(["commit", "-m", "root"]);
      run(["push", "-u", "origin", "main"]);

      writeFileSync(mock, `
const response = body => ({ ok: true, status: 200, json: async () => body });
const queued = Array.from({ length: 100 }, (_, i) => ({ id: i + 1, status: 'queued', conclusion: null, head_sha: '${mainSha}', head_branch: 'main', updated_at: '2026-12-20T01:00:00Z', html_url: 'https://example.test/ci/q' }));
globalThis.fetch = async input => {
  const url = String(input);
  if (url.includes('/actions/workflows/ci.yml/runs?branch=main')) {
    if (url.includes('&page=1')) return response({ workflow_runs: queued });
    return response({ workflow_runs: [{ id: 999, status: 'completed', conclusion: 'success', head_sha: '${mainSha}', head_branch: 'main', updated_at: '2026-12-20T00:00:00Z', html_url: 'https://example.test/ci/main' }] });
  }
  if (url.includes('/pulls?state=open')) return response([]);
  if (url.includes('/pulls?state=closed')) return response([]);
  if (url.includes('/issues?state=open')) return response([]);
  throw new Error('unexpected fetch: ' + url);
};
`);
      const result = execFileSync(process.execPath, ["--import", mock, path.join(root, "scripts/next-task.mjs"), "--status"], {
        cwd: work,
        encoding: "utf8",
        env: { ...process.env, GH_TOKEN: "fixture-not-real", NODE_USE_ENV_PROXY: "1" },
      });
      expect(result).toContain("main CI: running");
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  });
});

// PROCESS-review-gate (D-166): a verdict names the head it reviewed, so CI can tell a pass on this head from a pass on an older one.
describe("actual next-task --verdict integration", () => {
  const setup = () => {
    const fixture = mkdtempSync(path.join(os.tmpdir(), "next-task-verdict-"));
    const work = path.join(fixture, "work");
    const origin = path.join(fixture, "origin.git");
    const mock = path.join(fixture, "mock.mjs");
    const run = (args: string[]) => execFileSync("git", args, { cwd: work, encoding: "utf8" }).trim();
    mkdirSync(work, { recursive: true });
    execFileSync("git", ["init", "--bare", origin], { encoding: "utf8" });
    run(["init", "-b", "main"]);
    run(["config", "user.name", "Fixture"]);
    run(["config", "user.email", "fixture@example.test"]);
    run(["remote", "add", "origin", origin]);
    mkdirSync(path.join(work, "docs/plans"), { recursive: true });
    writeFileSync(path.join(work, "docs/plans/test.md"), "# fixture\n");
    writeFileSync(path.join(work, "docs/DECISIONS.md"), [
      "# Decisions", "", "| ID | Date | Decision | Evidence | Notes | Status |", "|---|---|---|---|---|---|",
      "| D-001 | 2026-10-19 | **One** | e | — | adopted |", "",
    ].join("\n"));
    writeSplit({
      version: 1, repo: "o/r",
      tasks: [{ id: "A", title: "Fixture task", row: "A", packet: "docs/plans/test.md", tier: 1, lane: "process", branch: "agent/queue/a", status: "in-review", dependsOn: [], syncedTo: "D-001" }],
    }, path.join(work, "docs/plans/rows"));
    run(["add", "."]);
    run(["commit", "-m", "root"]);
    run(["push", "-u", "origin", "main"]);
    run(["switch", "-c", "agent/queue/a"]);
    run(["commit", "--allow-empty", "-m", "Claim A: Builder · b1"]);
    writeFileSync(path.join(work, "docs/plans/test.md"), "# fixture, built\n");
    run(["commit", "-am", "A: the work"]);
    run(["push", "-u", "origin", "agent/queue/a"]);
    const head = run(["rev-parse", "HEAD"]);
    run(["switch", "-c", "agent/review/a", "main"]);
    run(["commit", "--allow-empty", "-m", "Review claim A: Reviewer · r1"]);
    run(["push", "-u", "origin", "agent/review/a"]);
    run(["switch", "main"]);
    writeFileSync(mock, `
const response = body => ({ ok: true, status: 200, json: async () => body });
globalThis.fetch = async input => {
  const url = String(input);
  if (url.includes('/actions/workflows/ci.yml/runs')) return response({ workflow_runs: [] });
  if (url.includes('/pulls?state=open')) return response([{ head: { repo: { full_name: 'o/r' }, ref: 'agent/queue/a', sha: '${"0".repeat(40)}' }, html_url: 'https://example.test/pr/1' }]);
  if (url.includes('/pulls?state=closed')) return response([]);
  throw new Error('unexpected fetch: ' + url);
};
`);
    const picker = (args: string[]) => spawnSync(process.execPath, ["--import", mock, path.join(root, "scripts/next-task.mjs"), ...args], {
      cwd: work, encoding: "utf8", env: { ...process.env, GH_TOKEN: "fixture-not-real", NODE_USE_ENV_PROXY: "1" },
    });
    const lockBody = () => run(["log", "-1", "--format=%b", "origin/agent/review/a"]);
    const lockSubject = () => run(["log", "-1", "--format=%s", "origin/agent/review/a"]);
    return { fixture, run, picker, head, lockBody, lockSubject };
  };

  it("records 'reviewed <sha>' (the task branch's tip on origin) in the verdict marker's body, subject unchanged", () => {
    const f = setup();
    try {
      const res = f.picker(["--verdict", "pass", "--task", "A", "--as", "Reviewer · r1"]);
      expect(res.status, res.stderr).toBe(0);
      expect(f.lockSubject()).toBe(markerSubject("Verdict", "A", "Reviewer · r1", "pass"));
      expect(f.lockBody()).toBe(`reviewed ${f.head}`);
    } finally {
      rmSync(f.fixture, { recursive: true, force: true });
    }
  });

  it("lets the reviewer who passed re-record the pass on the current head, and nobody else", () => {
    const f = setup();
    try {
      expect(f.picker(["--verdict", "pass", "--task", "A", "--as", "Reviewer · r1"]).status).toBe(0);
      // A merge of main onto the task branch after the pass: the reviewer names the new head.
      f.run(["switch", "agent/queue/a"]);
      f.run(["merge", "--no-ff", "-m", "Merge main", "main"]);
      f.run(["push", "origin", "agent/queue/a"]);
      const merged = f.run(["rev-parse", "HEAD"]);
      f.run(["switch", "main"]);
      const other = f.picker(["--verdict", "pass", "--task", "A", "--as", "Other · o1"]);
      expect(other.status).not.toBe(0);
      const again = f.picker(["--verdict", "pass", "--task", "A", "--as", "Reviewer · r1"]);
      expect(again.status, again.stderr).toBe(0);
      expect(f.lockBody()).toBe(`reviewed ${merged}`);
    } finally {
      rmSync(f.fixture, { recursive: true, force: true });
    }
  });
});

/*
 * PICKER-owns-scope (docs/plans/PICKER-PARALLEL.md): a task declares the files it will
 * touch, so two lanes cannot edit one file unseen. `owns` holds paths, folder prefixes
 * ending in "/", globs using "*" and "**", and " (switch only)" for a file a task may
 * only flip a flag in.
 */
describe("PICKER-owns-scope: declared file ownership", () => {
  it("matches exact paths, folder prefixes and globs, and keeps a single star inside one folder", () => {
    expect(core.ownsMatches("client/src/pages/Landed.tsx", "client/src/pages/Landed.tsx")).toBe(true);
    expect(core.ownsMatches("client/src/pages/", "client/src/pages/Landed.tsx")).toBe(true);
    expect(core.ownsMatches("client/src/**", "client/src/a/b/c.ts")).toBe(true);
    expect(core.ownsMatches("client/src/*.ts", "client/src/a/b.ts")).toBe(false);
    expect(core.ownsMatches("server/db.ts", "server/db.tsx")).toBe(false);
    expect(core.ownsMatches("./server/db.ts", "server/db.ts")).toBe(true);
    expect(core.ownsEntry("shared/planCatalog.ts (switch only)")).toEqual({ pattern: "shared/planCatalog.ts", switchOnly: true });
    expect(core.ownsEntry("shared/planCatalog.ts").switchOnly).toBe(false);
  });

  it("accepts two live tasks that own overlapping paths with no dependency between them (D-309, D-314)", () => {
    const doc = {
      version: 1, repo: "o/r", tasks: [
        task("A", { owns: ["client/src/pages/"] }),
        task("B", { owns: ["client/src/pages/Landed.tsx"] }),
      ],
    };
    expect(validateAssignments(doc, exists)).toEqual([]);
  });

  it("allows the same overlap when one task waits for the other", () => {
    const doc = {
      version: 1, repo: "o/r", tasks: [
        task("A", { owns: ["client/src/pages/"] }),
        task("B", { owns: ["client/src/pages/Landed.tsx"], dependsOn: ["A"] }),
      ],
    };
    expect(validateAssignments(doc, exists).filter(e => e.includes("overlapping"))).toEqual([]);
  });

  it("lets disjoint ownership through, and refuses a malformed owns", () => {
    const ok = { version: 1, repo: "o/r", tasks: [task("A", { owns: ["client/src/pages/"] }), task("B", { owns: ["server/db.ts"] })] };
    expect(validateAssignments(ok, exists).filter(e => e.includes("overlapping"))).toEqual([]);
    const bad = { version: 1, repo: "o/r", tasks: [task("A", { owns: "client/src/pages/" })] };
    expect(validateAssignments(bad, exists).join("\n")).toContain("owns must be a non-empty array of paths");
    const empty = { version: 1, repo: "o/r", tasks: [task("A", { owns: [] })] };
    expect(validateAssignments(empty, exists).join("\n")).toContain("owns must be a non-empty array of paths");
  });

  it("hands out a build that shares files with another lane's open task, naming it; no overlap names nothing (D-309, D-314)", () => {
    const claimant = "workbuddy · b0eb";
    const shared = pick([task("A", { status: "in-review", owns: ["client/src/pages/"] }), task("B", { owns: ["client/src/pages/Landed.tsx"] })], { claimant });
    expect(shared).toMatchObject({ kind: "build", task: { id: "B" }, overlaps: ["A"] });
    expect(renderPick(shared, { who: claimant, date: "2026-11-10", claimed: false })).toContain("Shares owned files with open A (D-309, D-314)");
    const free = pick([task("A", { status: "in-review", owns: ["client/src/pages/"] }), task("B", { owns: ["server/db.ts"] })], { claimant });
    expect(free.kind).toBe("build");
    expect(free).not.toHaveProperty("overlaps");
    expect(renderPick(free, { who: claimant, date: "2026-11-10", claimed: false })).not.toContain("Shares owned files");
  });
});
/*
 * PICKER-owns-scope: the runtime guard. It judges what the branch changed against the
 * owns its task declared on origin/main, and fails open only when it cannot run at all.
 */
describe("PICKER-owns-scope: the scope check", () => {
  it("passes inside owns and fails outside it", () => {
    const owns = ["client/src/pages/"];
    expect(scopeViolations({ owns, changed: ["client/src/pages/Landed.tsx"] })).toEqual([]);
    // server/ has its own message: a task that owns nothing there may not touch it at all.
    expect(scopeViolations({ owns, changed: ["client/src/pages/Landed.tsx", "server/db.ts"] }).join("\n")).toContain("owns nothing under shared/ or server/");
  });

  it("always allows the task's own packet and its status line", () => {
    const owns = ["client/src/pages/"];
    expect(scopeViolations({ owns, changed: ["docs/plans/ROW20.md", "docs/plans/rows/0001-A.json"], packet: "docs/plans/ROW20.md" })).toEqual([]);
  });

  it("fails on a test file it does not own", () => {
    const owns = ["client/src/pages/Landed.tsx"];
    expect(scopeViolations({ owns, changed: ["client/src/pages/other.test.tsx"] }).join("\n")).toContain("a test file outside this task's owns");
  });

  it("fails on shared/ or server/ when the task owns neither", () => {
    const owns = ["client/src/pages/"];
    expect(scopeViolations({ owns, changed: ["shared/moneyCopy.ts"] }).join("\n")).toContain("owns nothing under shared/ or server/");
  });

  it("bounds a switch-only file at twelve changed lines", () => {
    const owns = ["shared/planCatalog.ts (switch only)"];
    expect(scopeViolations({ owns, changed: ["shared/planCatalog.ts"], lineCounts: new Map([["shared/planCatalog.ts", 12]]) })).toEqual([]);
    expect(scopeViolations({ owns, changed: ["shared/planCatalog.ts"], lineCounts: new Map([["shared/planCatalog.ts", 13]]) }).join("\n")).toContain("changed 13 lines");
  });
/* GATE-removal, 20 Dec 2026: the founder removed the ownership, queue row and ten-gate checks from the merge path, so this CLI behaviour no longer exists. The rule functions it exercised are still covered directly. */

  it.skip("fails open when it cannot run at all, and says so", () => {
    // Outside a pull request every gate in scope-check stands aside, so this tests scope-check's own fail-open on any
    // branch. GITHUB_EVENT_PATH must be cleared with GITHUB_EVENT_NAME: the spawn inherits the real CI event file, and
    // test-integrity reads the pull-request body from it and judges the pull request under test before scope-check
    // reaches its fail-open path (PROCESS-nextTask-failopen, 19 Dec 2026 - it failed on #3589, #3663, #3664 and passed
    // on #3658, #3659, #3665, #3668). Clearing it keeps this case deterministic locally and in CI.
    const run = spawnSync(process.execPath, ["scripts/scope-check.mjs", "no-such-task"], {
      encoding: "utf8",
      cwd: root,
      env: { ...process.env, GITHUB_EVENT_NAME: "push", GITHUB_EVENT_PATH: "", GITHUB_HEAD_REF: "", GITHUB_BASE_REF: "" },
    });
    expect(run.status).toBe(0);
    expect(`${run.stdout}${run.stderr}`).toContain("could not run");
  });
});

describe("PICKER-lane-busy", () => {
  const builder = "Qwen · busy";
  const laneTasks = (ownsA: string[] | undefined, ownsB: string[] | undefined) => [
    task("A", { tier: 1, lane: "cluster", owns: ownsA }),
    task("B", { lane: "cluster", owns: ownsB }),
  ];
  const waiting = (ci = "green"): PickOpts => ({
    claimant: builder,
    branches: [["agent/queue/a", claimBy(builder, "A", 0.5)]],
    prs: [["agent/queue/a", "#1"]], prCi: [["agent/queue/a", ci]],
  });
  it("builds disjoint work while the builder's green Tier 1 PR awaits independent review", () => {
    expect(pick(laneTasks(["client/a.ts"], ["client/b.ts"]), waiting())).toMatchObject({ kind: "build", task: { id: "B" } });
  });
  // D-399 (owner, Nov 25: "no wait no holds"): a busy lane never holds a build. Overlapping files are named, so the
  // builder works in its own worktree and the second lander merges main (D-309, D-314); unknown ownership names none.
  it("builds same-lane work with overlapping ownership, naming the overlap", () => {
    expect(pick(laneTasks(["client/"], ["client/b.ts"]), waiting())).toMatchObject({ kind: "build", task: { id: "B" }, overlaps: ["A"] });
  });
  it.each([[undefined, ["client/b.ts"]], [["client/a.ts"], undefined], [undefined, undefined]])(
    "builds same-lane work with missing ownership, naming no overlap (%j, %j)", (a, b) => {
      const result = pick(laneTasks(a, b), waiting());
      expect(result).toMatchObject({ kind: "build", task: { id: "B" } });
      expect(result).not.toHaveProperty("overlaps");
    },
  );
  // Another session is handed B; A's own builder keeps its own work first (D-085), which is not a lane hold.
  it("hands A's pending review first when its CI is unknown (real work, not a hold)", () => {
    expect(pick(laneTasks(["client/a.ts"], ["client/b.ts"]), { ...waiting("unknown"), claimant: "Kimi · next" })).toMatchObject({ kind: "review", task: { id: "A" } });
  });
  // A red task still holds its own lane (D-109, unchanged by D-399's busy-lane change).
  it("keeps the same-lane hold of a red PR whose builder is making it green", () => {
    expect(pick(laneTasks(["client/a.ts"], ["client/b.ts"]), { ...waiting("red"), claimant: "Kimi · next" }).kind).not.toBe("build");
  });
  it.each(["running", "running-after-red", "error"])("builds disjoint same-lane work beside an active %s PR", ci => {
    expect(pick(laneTasks(["client/a.ts"], ["client/b.ts"]), { ...waiting(ci), claimant: "Kimi · next" })).toMatchObject({ kind: "build", task: { id: "B" } });
  });
  it("builds disjoint same-lane work beside a claimed build with no PR", () => {
    expect(pick(laneTasks(["client/a.ts"], ["client/b.ts"]), { ...waiting(), prs: [], claimant: "Kimi · next" })).toMatchObject({ kind: "build", task: { id: "B" } });
  });
  it("releases disjoint work while a green Tier 2 PR waits for landing", () => {
    const tasks = laneTasks(["client/a.ts"], ["client/b.ts"]);
    tasks[0].tier = 2;
    expect(pick(tasks, { ...waiting(), claimant: "Kimi · next" })).toMatchObject({ kind: "build", task: { id: "B" } });
  });
  it("still prioritizes an eligible independent review", () => {
    expect(pick(laneTasks(["client/a.ts"], ["client/b.ts"]), { ...waiting(), claimant: "Kimi · review" })).toMatchObject({ kind: "review", task: { id: "A" } });
  });
  it("lets an architect write a same-lane packet below a blocked priority someone else is unblocking", () => {
    const tasks = [task("A", { lane: "cluster" }), task("B", { lane: "cluster", status: "architect" })];
    const unblocking: [string, Branch] = ["agent/architect/a", { tipMs: NOW - 0.5 * HOUR, merged: false, markers: [{ verb: "Unblock", id: "A", who: "Mistral · u1" }] }];
    const opts = waiting();
    expect(pick(tasks, { ...opts, branches: [...(opts.branches ?? []), unblocking], claimant: "Kimi · architect", reports: [{ id: "A", status: "blocked", who: builder, at: NOW, note: "needs CEO" }] })).toMatchObject({ kind: "architect", task: { id: "B" } });
  });
  it("does not bypass an architect's unfinished explicit dependency", () => {
    const tasks = [task("A", { lane: "cluster" }), task("B", { lane: "cluster", status: "architect", dependsOn: ["A"] })];
    expect(pick(tasks, { ...waiting(), claimant: "Kimi · architect", reports: [{ id: "A", status: "blocked", who: builder, at: NOW, note: "needs CEO" }] }).kind).not.toBe("architect");
  });
});

// Findings from the independent review of #640 (D-200): one block rule for the picker, the board and the reports.
describe("D-200 block rule: nobody clears a block they raised or a task they hold", () => {
  const busyA: [string, Branch] = ["agent/queue/a", claimBy("Qwen · s1", "A", 1)];
  const at = (h: number) => NOW - h * HOUR;
  const rep = (who: string, status: string, hoursAgo: number) => ({ id: "A", status, who, at: at(hoursAgo), note: "" });
  const unblockLock = (who: string, hoursAgo = 0.5): [string, Branch] => ["agent/architect/a", { tipMs: at(hoursAgo), merged: false, markers: [{ verb: "Unblock", id: "A", who }] }];

  it("an unblocker that reports the block itself hands it on: it waits, its lock holds nobody off, and its own review does not clear it", () => {
    const tasks = [task("A"), task("B", { lane: "A" })];
    const branches = [busyA, unblockLock("Mistral · u1")];
    const reports = [rep("Mistral · u1", "blocked", 0.2), rep("Qwen · s1", "blocked", 2)];
    expect(pick(tasks, { branches, reports, claimant: "Mistral · u1" })).toMatchObject({ kind: "wait", gate: "A", blocked: true });
    expect(pick(tasks, { branches, reports, claimant: "Kimi · s2" })).toMatchObject({ kind: "unblock", task: { id: "A" }, from: "Mistral · u1" });
    const after = [rep("Mistral · u1", "review", 0.1), ...reports];
    expect(pick(tasks, { branches, reports: after, claimant: "Kimi · s2" })).toMatchObject({ kind: "unblock", task: { id: "A" } });
    expect(core.heldBy({ tasks, branches: new Map(branches), openPrs: new Map(), reports, claimant: "Mistral · u1", now: NOW })).toBeNull();
  });

  it("a second block does not let the first blocker clear its own question", () => {
    const reports = [rep("Cue · c1", "review", 0.1), rep("Kimi · s2", "blocked", 0.5), rep("Cue · c1", "blocked", 1)];
    expect(pick([task("A"), task("B")], { branches: [busyA], reports, claimant: "Mistral · s3" })).toMatchObject({ kind: "unblock", task: { id: "A" } });
    expect(pick([task("A"), task("B", { lane: "A" })], { branches: [busyA], reports, claimant: "Cue · c1" })).toMatchObject({ kind: "wait", gate: "A", blocked: true });
  });

  it("the holder of a task someone else blocked is not offered the unblock, and only its green or landed report clears it", () => {
    const blocked = [rep("Mistral · r1", "blocked", 1)];
    // D-315: other work first (never the unblock of its own task); the own wait only when nothing else is eligible.
    expect(pick([task("A"), task("B")], { branches: [busyA], reports: blocked, claimant: "Qwen · s1" })).toMatchObject({ kind: "build", task: { id: "B" } });
    expect(pick([task("A")], { branches: [busyA], reports: blocked, claimant: "Qwen · s1" })).toMatchObject({ kind: "wait", gate: "A", own: true });
    expect(pick([task("A"), task("B")], { branches: [busyA], reports: [rep("Qwen · s1", "review", 0.5), ...blocked], claimant: "Kimi · s2" })).toMatchObject({ kind: "unblock", task: { id: "A" } });
    expect(pick([task("A"), task("B")], { branches: [busyA], reports: [rep("Qwen · s1", "green", 0.5), ...blocked], claimant: "Kimi · s2" })).toMatchObject({ kind: "build", task: { id: "B" } });
    const rows = statusBoard({ tasks: [task("A")], branches: new Map([busyA]), openPrs: new Map(), reports: [rep("Qwen · s1", "review", 0.5), ...blocked], now: NOW });
    expect(rows[0]).toMatchObject({ health: "red", report: { status: "blocked", who: "Mistral · r1" } });
  });

  it("a holder with other work keeps building it instead of being handed the unblock of its own blocked task", () => {
    const ceo = "Claude Code · s9";
    const branches: [string, Branch][] = [["agent/queue/a", claimBy(ceo, "A", 1)], ["agent/queue/c", claimBy(ceo, "C", 1)]];
    expect(pick([task("A"), task("C")], { branches, reports: [rep("Kimi · r2", "blocked", 0.5)], claimant: ceo })).toMatchObject({ kind: "continue", task: { id: "C" } });
  });

  it("a Claude Code session that raised a block waits; it never gets the CEO review telling it to clear that block", () => {
    const reports = [rep("Claude Code · s9", "blocked", 0.5)];
    expect(pick([task("A"), task("B", { lane: "A" })], { branches: [busyA], reports, claimant: "Claude Code · s9" })).toMatchObject({ kind: "wait", gate: "A", blocked: true });
  });

  it("the unblock steps say to report before landing the ruling, and how to hand on a block you cannot decide", () => {
    const text = renderPick({ kind: "unblock", task: task("A"), report: rep("Qwen · s1", "blocked", 1), lock: "agent/architect/a", lockExists: false }, { who: "Kimi · s2", date: "d", claimed: true });
    expect(text).toContain("Report before you land the ruling's pull request");
    expect(text).toContain("report it `blocked`");
  });
});

// Cue's blocks, Oct 24-25: a session that may not take a task, a review worktree with no packages, git-only access.
describe("an agent is never stuck on its own limits (D-200 (5))", () => {
  it("--avoid hands a session something else, without a blocked report and without lifting a red task's hold", () => {
    expect(pick([task("A"), task("B")], { claimant: "Cue Agent · c1" })).toMatchObject({ kind: "build", task: { id: "A" } });
    expect(pickNextTask({ tasks: [task("A"), task("B")], mainCi: { state: "green" }, branches: new Map(), openPrs: new Map(), now: NOW, claimant: "Cue Agent · c1", avoid: new Set(["A"]) })).toMatchObject({ kind: "build", task: { id: "B" } });
    const busyA: [string, Branch] = ["agent/queue/a", claimBy("Qwen · s1", "A", 1)];
    const redA = { id: "A", status: "red", who: "Qwen · s1", at: NOW - HOUR, note: "x" };
    expect(pickNextTask({ tasks: [task("A"), task("B", { lane: "A" })], mainCi: { state: "green" }, branches: new Map([busyA]), openPrs: new Map(), reports: [redA], now: NOW, claimant: "Cue Agent · c1", avoid: new Set(["A"]) })).toMatchObject({ kind: "wait", gate: "A" });
  });

  it("every worktree step and the review step install the pinned packages, and a verdict needs no GitHub permission", () => {
    const ctx = { who: "Cue Agent · c1", date: "2026-10-25", claimed: true };
    const review = renderPick({ kind: "review", task: task("M", { tier: 1 }), work: "agent/queue/m", pr: "https://github.com/o/r/pull/9", lock: "agent/review/m", lockExists: true, builder: "Qwen · s1" }, ctx);
    expect(review).toContain("pnpm install --frozen-lockfile");
    expect(review).toContain("always allowed");
    expect(review).toContain("a GitHub review is never required");
    expect(review).toContain("--avoid M");
    const build = renderPick({ kind: "build", task: task("A") }, ctx);
    expect(build).toContain("pnpm install --frozen-lockfile");
    expect(build).not.toContain("report it blocked to avoid");
  });
});

// D-200: two switch-only claims on one wiring file never make two tasks wait for each other (#649).
describe("switch-only claims share a file", () => {
  it("two switch-only claims on the same file do not overlap; a full claim still overlaps a switch-only one", () => {
    expect(core.ownsOverlap(["server/_core/index.ts (switch only)"], ["server/_core/index.ts (switch only)"])).toBe(false);
    expect(core.ownsOverlap(["server/_core/index.ts (switch only)"], ["server/_core/index.ts"])).toBe(true);
    expect(core.ownsOverlap(["server/_core/index.ts"], ["server/_core/"])).toBe(true);
    expect(core.ownsOverlap(["server/_core/index.ts (switch only)"], ["server/_core/"])).toBe(true);
  });

  it("the registry accepts two open tasks that each hold a switch-only claim on one file, and since D-314 a full claim too", () => {
    const doc = { version: 1, repo: "o/r", tasks: [
      { ...task("A"), packet: "docs/plans/p.md", owns: ["server/a.ts", "server/_core/index.ts (switch only)"] },
      { ...task("B"), packet: "docs/plans/p.md", owns: ["server/b.ts", "server/_core/index.ts (switch only)"] },
    ] };
    expect(validateAssignments(doc, () => true)).toEqual([]);
    // D-309/D-314: the full claim still overlaps (ownsOverlap, above), but an overlap no longer needs a dependency.
    const full = { ...doc, tasks: [doc.tasks[0], { ...doc.tasks[1], owns: ["server/b.ts", "server/_core/index.ts"] }] };
    expect(core.ownsOverlap(full.tasks[0].owns, full.tasks[1].owns)).toBe(true);
    expect(validateAssignments(full, () => true)).toEqual([]);
  });
});

/*
 * D-202 (docs/plans/PICKER-decision-sync.md): the register is data too. Each task
 * records the newest decision its packet was checked against (`syncedTo`), a decision
 * names the tasks it changes (`Affects tasks:`), and the picker withholds out-of-sync
 * work until a re-sync updates the packet and the stamp. Every pick prints the newest
 * decisions first, and the board opens with the register's newest entry.
 */
describe("D-202: reading the decision register", () => {
  it("reads the real register's ids, dates, titles and Affects tasks trailers", () => {
    const byId = new Map(realRegister.map(e => [e.id, e]));
    expect(byId.size).toBe(realRegister.length);
    // The one month-only date in the register (D-004) is read, never skipped.
    expect(byId.get("D-004").date).toBe("2026-10");
    expect(byId.get("D-136")).toMatchObject({ date: "2026-10-22" });
    expect(byId.get("D-136").title).toContain("Skippy (the code name Skippie stays in code and routes)");
    expect(byId.get("D-136").title.length).toBeLessThanOrEqual(160);
    expect(byId.get("D-154").title).toContain("BYOR waits for the demand list");
    // No trailer means null, not [].
    expect(byId.get("D-136").affects).toBeNull();
    // D-202's decision text quotes the trailer before the real one: the last occurrence wins.
    expect(byId.get("D-202").affects).toEqual(["PICKER-decision-sync"]);
    // A parenthetical gloss never becomes an id (D-219, D-221).
    expect(byId.get("D-219").affects).toContain("PRICING-banded-oct25");
    expect(byId.get("D-219").affects).toContain("D-099-bonus-pages");
    expect(byId.get("D-219").affects).not.toContain("D-217");
    expect(byId.get("D-219").affects).not.toContain("D-048-F-credits");
    expect(byId.get("D-221").affects).toContain("DECISION-COPY-oct26");
    expect(byId.get("D-221").affects).not.toContain("D-048-p3-support");
    // Trailing prose after the ids is not read as ids (D-201, D-205, D-223).
    expect(byId.get("D-201").affects).toContain("SKIPPY-7");
    expect(byId.get("D-201").affects).not.toContain("AGENTS.md");
    expect(byId.get("D-205").affects).toEqual(["BRANCH-HYGIENE-1", "BRANCH-HYGIENE-2"]);
    expect(byId.get("D-223").affects).toEqual(["D-100-security-audit"]);
    expect(byId.get("D-222").affects).toEqual(["D-222-referral-count-shell"]);
  });

  it("reads ids, 'none', a missing trailer, a plain title and a long one cut to 160 characters", () => {
    const register = parseDecisionRegister([
      "| D-001 | 2026-10-01 | **One** | e | Affects tasks: A, B. Docs: docs/x.md | adopted |",
      "| D-002 | 2026-10-02 | **Two** | e | Affects tasks: none. Affects `ADOPTION.md` | adopted |",
      "| D-003 | 2026-10-03 | **Three** | e | — | adopted |",
      "| D-004 | 2026-10-04 | A plain `title` here | e | — | adopted |",
      `| D-005 | 2026-10-05 | ${"x".repeat(200)} | e | — | adopted |`,
    ].join("\n"));
    expect(register.map(e => e.affects)).toEqual([["A", "B"], [], null, null, null]);
    expect(register[2].title).toBe("Three");
    expect(register[3].title).toBe("A plain title here");
    expect(register[4].title).toHaveLength(160);
  });

  it("throws, naming the line, on a malformed row or a duplicate id", () => {
    expect(() => parseDecisionRegister("intro\n| D-001 | October 1 | **One** | e | — | adopted |")).toThrow(/DECISIONS\.md:2/);
    expect(() => parseDecisionRegister("| D-12 | 2026-10-01 | **One** | e | — | adopted |")).toThrow(/DECISIONS\.md:1/);
    expect(() => parseDecisionRegister("| D-001 | 2026-10-01 | **One** | e | — | adopted |\n| D-001 | 2026-10-02 | **Two** | e | — | adopted |")).toThrow(/duplicate D-001/);
  });

  it("reads a four-digit decision id after D-999 (D-1000)", () => {
    const register = parseDecisionRegister([
      "| D-999 | 2026-12-20 | **Nine nine nine** | e | — | adopted |",
      "| D-1000 | 2026-12-21 | **One thousand** | e | Affects tasks: A | adopted |",
    ].join("\n"));
    expect(register.map(e => e.id)).toEqual(["D-999", "D-1000"]);
    expect(register[1].number).toBe(1000);
    expect(register[1].affects).toEqual(["A"]);
    expect(() => parseDecisionRegister("| D-10 | 2026-10-01 | **Ten** | e | — | adopted |")).toThrow(/DECISIONS\.md:1/);
    expect(() => parseDecisionRegister("| D-abc | 2026-10-01 | **Bad** | e | — | adopted |")).toThrow(/DECISIONS\.md:1/);
  });
});

describe("block evidence accepts four-digit decision ids", () => {
  it("round-trips a D-1000 decision reference and refuses a two-digit one", () => {
    const evidence = { version: 1, work: [], decisions: ["D-1000"], doneDependencies: [] };
    const body = core.blockedReportBody("Needs evidence", evidence);
    expect(core.parseReportBody(body)).toEqual({ note: "Needs evidence", evidence });
    expect(() => core.parseReportBody('Needs evidence\nblock-evidence {"version":1,"work":[],"decisions":["D-10"],"doneDependencies":[]}')).toThrow(/block evidence/i);
  });
});

describe("D-202: syncedTo is validated against the register", () => {
  const one = parseDecisionRegister("| D-001 | 2026-10-01 | **One** | e | — | adopted |");
  const errorsOf = (extra: Record<string, unknown>) =>
    validateAssignments({ version: 1, repo: "o/r", tasks: [task("A", extra)] }, exists, one).join("\n");

  it("requires syncedTo on every task that is not done, and only accepts an entry that exists", () => {
    expect(errorsOf({})).toContain("syncedTo");
    expect(errorsOf({ syncedTo: "D-9" })).toContain("syncedTo");
    expect(errorsOf({ syncedTo: "D-009" })).toContain("D-009");
    expect(errorsOf({ syncedTo: "D-001" })).toBe("");
  });

  it("accepts a four-digit syncedTo and still refuses a two-digit one", () => {
    const register = parseDecisionRegister([
      "| D-999 | 2026-12-20 | **Nine nine nine** | e | — | adopted |",
      "| D-1000 | 2026-12-21 | **One thousand** | e | — | adopted |",
    ].join("\n"));
    const errors = (extra: Record<string, unknown>) =>
      validateAssignments({ version: 1, repo: "o/r", tasks: [task("A", extra)] }, exists, register).join("\n");
    expect(errors({ syncedTo: "D-1000" })).toBe("");
    expect(errors({ syncedTo: "D-10" })).toContain("syncedTo");
  });

  it("lets a done task omit it, but never lets one name a missing entry", () => {
    expect(errorsOf({ status: "done" })).toBe("");
    expect(errorsOf({ status: "done", syncedTo: "D-009" })).toContain("D-009");
  });
});

const registerOf = (affects: string[]) => parseDecisionRegister([
  "| D-001 | 2026-10-01 | **One** | e | — | adopted |",
  "| D-002 | 2026-10-02 | **Two** | e | — | adopted |",
  `| D-003 | 2026-10-03 | **Three** | e | Affects tasks: ${affects.join(", ")}. | adopted |`,
].join("\n"));

describe("D-202: out-of-sync work is withheld and re-synced", () => {
  it("hands an out-of-sync task to any session as a re-sync, never as its build", () => {
    const register = registerOf(["A"]);
    const stale = task("A", { syncedTo: "D-001" });
    expect(pick([stale], { register })).toMatchObject({ kind: "resync", task: { id: "A" } });
    expect(pick([stale], { register, claimant: "Qwen 3 · s1" })).toMatchObject({ kind: "resync", task: { id: "A" } });
    // No CEO gate (D-200): a Claude session may take it too.
    expect(pick([stale], { register, claimant: "Claude Code · s9" })).toMatchObject({ kind: "resync", task: { id: "A" } });
  });

  it("withholds a takeover, a review and a landing until the packet is re-synced", () => {
    const register = registerOf(["A", "M"]);
    const halfBuilt: [string, Branch] = ["agent/queue/a", claimBy("Qwen · s1", "A", 3)];
    expect(pick([task("A", { syncedTo: "D-003" })], { branches: [halfBuilt] })).toMatchObject({ kind: "takeover" });
    expect(pick([task("A", { syncedTo: "D-001" })], { branches: [halfBuilt], register })).toMatchObject({ kind: "resync" });
    const built: [string, Branch] = ["agent/queue/m", claimBy("DeepSeek · s4", "M", 3)];
    const lock: [string, Branch] = ["agent/review/m", { tipMs: NOW, merged: false, markers: [{ verb: "Fixed", id: "M", who: "DeepSeek · s4" }] }];
    const pr: [string, string] = ["agent/queue/m", "https://x/pull/1"];
    const tier1 = { tier: 1, syncedTo: "D-003" };
    expect(pick([task("M", tier1)], { branches: [built, lock], prs: [pr], prCi: [["agent/queue/m", "green"]], claimant: "Kimi · r1" })).toMatchObject({ kind: "review" });
    expect(pick([task("M", { ...tier1, syncedTo: "D-001" })], { branches: [built, lock], prs: [pr], prCi: [["agent/queue/m", "green"]], claimant: "Kimi · r1", register })).toMatchObject({ kind: "resync" });
  });

  it("hands the task out again once it is re-synced to the newest entry", () => {
    const register = registerOf(["A"]);
    expect(pick([task("A", { syncedTo: "D-001" })], { register })).toMatchObject({ kind: "resync" });
    expect(pick([task("A", { syncedTo: "D-003" })], { register })).toMatchObject({ kind: "build", task: { id: "A" } });
  });

  it("an out-of-sync lane-mate never makes its lane busy", () => {
    const register = registerOf(["A"]);
    const staleA = task("A", { syncedTo: "D-001", lane: "L" });
    const freshB = task("B", { syncedTo: "D-003", lane: "L" });
    const branches: [string, Branch][] = [["agent/queue/a", claimBy("Qwen · s1", "A", 3)]];
    expect(pick([freshB, staleA], { branches, register })).toMatchObject({ kind: "build", task: { id: "B" } });
  });

  it("a holder continuing an out-of-sync task is handed the re-sync, not the build", () => {
    const register = registerOf(["A"]);
    const branches: [string, Branch][] = [["agent/queue/a", claimBy("Qwen · s1", "A", 0.5)]];
    expect(pick([task("A", { syncedTo: "D-001" })], { branches, register, claimant: "Qwen · s1" })).toMatchObject({ kind: "resync", task: { id: "A" } });
  });

  it("the board shows re-sync (D-nnn) instead of the state of an out-of-sync task", () => {
    const register = registerOf(["A"]);
    const rows = statusBoard({ tasks: [task("A", { syncedTo: "D-001" }), task("B", { syncedTo: "D-003" })], branches: new Map(), openPrs: new Map(), now: NOW, register });
    expect(rows[0].state).toBe("re-sync (D-003)");
    expect(rows[1].state).toBe("todo");
    expect(renderBoard(rows)).toContain("re-sync (D-003)");
  });

  it("prints re-sync steps that update the packet and the stamp, then land as docs", () => {
    const text = renderPick({ kind: "resync", task: task("A", { syncedTo: "D-001" }), lock: "agent/architect/a", lockExists: false, decisions: ["D-003"] }, { who: "Kimi · s1", date: "2026-10-20", claimed: true, register: registerOf(["A"]) });
    expect(text).toContain("RESYNC A");
    expect(text).toContain("syncedTo");
    expect(text).toContain("D-003");
    expect(text).toContain("docs change");
  });
});

describe("D-202: every pick opens with the newest decisions", () => {
  const register = parseDecisionRegister([
    "| D-001 | 2026-10-01 | **One** | e | — | adopted |",
    "| D-002 | 2026-10-02 | **Two** | e | — | adopted |",
    "| D-003 | 2026-10-03 | **Three** | e | — | adopted |",
    "| D-004 | 2026-10-04 | **Four** | e | — | adopted |",
    "| D-005 | 2026-10-05 | **Five** | e | — | adopted |",
    "| D-006 | 2026-10-06 | **Six** | e | — | adopted |",
  ].join("\n"));
  const ctx = { who: "Kimi · s1", date: "2026-10-20", claimed: true, register };
  const report = { id: "A", status: "blocked", who: "Qwen · s1", at: NOW - HOUR, note: "" };

  it("lists the five newest entries, every entry newer than the task's syncedTo, and the stop rule", () => {
    const text = renderPick({ kind: "build", task: task("A", { syncedTo: "D-002" }) }, ctx);
    expect(text.startsWith("Newest decisions (read before you work):")).toBe(true);
    expect(text).toContain("D-002 · 2026-10-02 · Two");
    expect(text).toContain("D-003 · 2026-10-03 · Three");
    expect(text).toContain("D-006 · 2026-10-06 · Six");
    expect(text).not.toContain("D-001 ·");
    expect(text).toContain('--report blocked "A: conflicts with D-nnn"');
    expect(text).toContain("A newer decision always beats an older packet, note or chat message.");
    expect(text.indexOf("Newest decisions")).toBeLessThan(text.indexOf("NEXT: BUILD"));
  });

  it("opens every kind of pick, for every role", () => {
    const picks: Record<string, unknown>[] = [
      { kind: "stop", reason: "x" },
      { kind: "wait", reason: "x", gate: "A" },
      { kind: "none", skipped: [] },
      { kind: "ceo", skipped: [] },
      { kind: "fix-main", sha: "a".repeat(40), lock: "agent/queue/fix-main-aaaaaaaa", from: "x" },
      { kind: "unblock", task: task("A"), report, lock: "agent/architect/a", lockExists: false },
      { kind: "review", task: task("M", { tier: 1 }), work: "agent/queue/m", pr: "https://x", lock: "agent/review/m", lockExists: true, builder: "Q" },
      { kind: "fix", task: task("M"), work: "agent/queue/m", pr: "https://x", lock: "agent/review/m" },
      { kind: "green", task: task("A"), work: "agent/queue/a", pr: "https://x", why: "red", since: NOW, from: "Q" },
      { kind: "land", task: task("A"), work: "agent/queue/a", pr: "https://x", tier1: false, from: "Q" },
      { kind: "architect", task: task("A"), lock: "agent/architect/a", lockExists: false },
      { kind: "takeover", task: task("A"), work: "agent/queue/a", since: NOW, from: "Q" },
      { kind: "build", task: task("A") },
      { kind: "continue", of: "build", task: task("A"), work: "agent/queue/a", tier1: false },
      { kind: "resync", task: task("A"), lock: "agent/architect/a", lockExists: false, decisions: ["D-006"] },
      { kind: "continue", of: "resync", task: task("A"), lock: "agent/architect/a" },
    ];
    for (const p of picks) expect(renderPick(p as never, ctx).startsWith("Newest decisions (read before you work):")).toBe(true);
  });
});

describe("D-942: the latest report and the assignment row agree", () => {
  const report = (id: string, status: string): Report => ({ id, status, who: "Qwen · s1", at: NOW - HOUR, note: "status" });
  const row = (id: string, extra: Record<string, unknown> = {}) => task(id, extra);
  const board = (tasks: ReturnType<typeof task>[], reports: Report[]) =>
    statusBoard({ tasks, branches: new Map(), openPrs: new Map(), reports, now: NOW });

  it("withholds a latest-landed row still marked todo from build, hands its landed-report re-sync and shows it stale", () => {
    expect(pick([row("A"), row("B")], { reports: [report("A", "landed")] })).toMatchObject({ kind: "resync", task: { id: "A" }, landedReport: true });
    expect(pick([row("A")], { reports: [report("A", "landed")] }).kind).not.toBe("build");
    // Once the row is marked done, the row is withheld from build and the next build (B) is handed.
    expect(pick([row("A", { status: "done" }), row("B")], { reports: [report("A", "landed")] })).toMatchObject({ kind: "build", task: { id: "B" } });
    const rows = board([row("A")], [report("A", "landed")]);
    expect(rows[0]).toMatchObject({ id: "A", state: "stale (landed report)", reportGap: "landed-report-not-done" });
  });

  it("tells the landed-report re-sync to set the row done, keep its fields and report landed", () => {
    const picked = pick([row("A")], { reports: [report("A", "landed")] });
    const text = renderPick(picked as never, { who: "Kimi · r1", date: "2026-10-20", claimed: true, register: registerOf([]) });
    expect(text).toContain('set A\'s "status" to "done"');
    expect(text).toContain('preserving its "syncedTo", "owns", "note"');
    expect(text).toContain("--report landed --task A");
  });

  it("shows a landed bug-issue task done with no report gap and keeps it out of the latest-landed mismatch list", () => {
    const bug = row("BUG-3632", { row: "PICKER-bug-issues", bugIssue: true, issueNumber: 3632 });
    const rows = board([bug], [report("BUG-3632", "landed")]);
    expect(rows[0]).toMatchObject({ id: "BUG-3632", state: "done", reportGap: null });
    expect(rows.filter(r => r.reportGap)).toEqual([]);
    expect(pick([bug], { reports: [report("BUG-3632", "landed")] })).toMatchObject({ kind: "none" });
    // The audit flag for an assignment row stays: a done row whose latest report is not landed is still flagged.
    expect(board([row("A", { status: "done" })], [report("A", "review")])[0]).toMatchObject({ state: "done", reportGap: "done-row-without-landed-report" });
  });

  it("keeps a latest-landed row whose assignment row is done clean", () => {
    const rows = board([row("A", { status: "done" })], [report("A", "landed")]);
    expect(rows[0]).toMatchObject({ id: "A", state: "done", reportGap: null });
  });

  it("leaves a latest-review row marked todo open to the picker", () => {
    expect(pick([row("A")], { reports: [report("A", "review")] })).toMatchObject({ kind: "build", task: { id: "A" } });
    const rows = board([row("A")], [report("A", "review")]);
    expect(rows[0]).toMatchObject({ id: "A", state: "todo", reportGap: null });
  });

  it("flags a done row whose latest report is not landed, without touching the row status", () => {
    const rows = board([row("A", { status: "done" })], [report("A", "review")]);
    expect(rows[0]).toMatchObject({ id: "A", state: "done", reportGap: "done-row-without-landed-report" });
    expect(row("A", { status: "done" }).status).toBe("done");
  });

  it("does not invent a report gap for an old done row that never had a report", () => {
    const rows = board([row("A", { status: "done" })], []);
    expect(rows[0]).toMatchObject({ id: "A", state: "done", reportGap: null });
  });
});

describe("D-1042: a registration landing is not the row's landing", () => {
  const report = (id: string, status: string, note: string): Report => ({ id, status, who: "Claude Code · r1", at: NOW - HOUR, note });
  const row = (id: string, extra: Record<string, unknown> = {}) => task(id, extra);
  const board = (tasks: ReturnType<typeof task>[], reports: Report[]) =>
    statusBoard({ tasks, branches: new Map(), openPrs: new Map(), reports, now: NOW });
  const registration = "PR #4369 merged as f53f70e31: registered D-1021 and Tier 2 row A; docs-only";

  it("hands a todo row whose newest report is a registration landing as a build, not a resync", () => {
    const picked = pick([row("A")], { reports: [report("A", "landed", registration)] });
    expect(picked).toMatchObject({ kind: "build", task: { id: "A" } });
    expect(picked.kind).not.toBe("resync");
    const rows = board([row("A")], [report("A", "landed", registration)]);
    expect(rows[0]).toMatchObject({ id: "A", state: "todo", reportGap: null });
  });

  it("shows the honest done-row gap when a done row's newest report is a registration landing", () => {
    const rows = board([row("A", { status: "done" })], [report("A", "landed", registration)]);
    expect(rows[0]).toMatchObject({ id: "A", state: "done", reportGap: "done-row-without-landed-report" });
  });

  it("still hands the landed-report resync for a build landing note", () => {
    const buildNote = "PR #4420 merged as f46e60cc8: fixed the stale pass reason and tests green";
    expect(pick([row("A")], { reports: [report("A", "landed", buildNote)] })).toMatchObject({ kind: "resync", task: { id: "A" }, landedReport: true });
    expect(board([row("A")], [report("A", "landed", buildNote)])[0]).toMatchObject({ id: "A", state: "stale (landed report)", reportGap: "landed-report-not-done" });
  });

  it("treats only a landed report with a registered D-nnn note as a registration landing", () => {
    expect(core.isRegistrationLanding({ status: "landed", note: registration })).toBe(true);
    expect(core.isRegistrationLanding({ status: "landed", note: "Registered D-1021 and row A" })).toBe(true);
    expect(core.isRegistrationLanding({ status: "landed", note: "PR #4420 merged: registered D-1021 fix" })).toBe(true);
    expect(core.isRegistrationLanding({ status: "landed", note: "PR #4420 merged: fixed the row" })).toBe(false);
    expect(core.isRegistrationLanding({ status: "landed", note: "registered D- and row A" })).toBe(false);
    expect(core.isRegistrationLanding({ status: "landed", note: "" })).toBe(false);
    expect(core.isRegistrationLanding({ status: "landed" })).toBe(false);
    expect(core.isRegistrationLanding({ status: "green", note: registration })).toBe(false);
    expect(core.isRegistrationLanding(null)).toBe(false);
  });
});

describe("D-1125: a docs-only merge landing is not the row's landing", () => {
  const report = (id: string, status: string, note: string, mergeDocsOnly?: boolean): Report => ({
    id, status, who: "Claude Code · r1", at: NOW - HOUR, note, ...(mergeDocsOnly === undefined ? {} : { mergeDocsOnly }),
  });
  const row = (id: string, extra: Record<string, unknown> = {}) => task(id, extra);
  const board = (tasks: ReturnType<typeof task>[], reports: Report[]) =>
    statusBoard({ tasks, branches: new Map(), openPrs: new Map(), reports, now: NOW });
  // The GROUP-provider replay: PR #4705 merged as 07441e860 changed docs/plans/GROUP-plan-split.md alone.
  const docsOnlyNote = "PR #4705 merged as 07441e860: verification re-sync recorded in docs/plans/GROUP-plan-split.md; row stays todo";

  it("hands a todo row whose newest report is a docs-only merge landing as a build, not a resync", () => {
    const picked = pick([row("A")], { reports: [report("A", "landed", docsOnlyNote, true)] });
    expect(picked).toMatchObject({ kind: "build", task: { id: "A" } });
    expect(picked.kind).not.toBe("resync");
    const rows = board([row("A")], [report("A", "landed", docsOnlyNote, true)]);
    expect(rows[0]).toMatchObject({ id: "A", state: "todo", reportGap: null });
  });

  it("shows the honest done-row gap when a done row's newest report is a docs-only merge landing", () => {
    const rows = board([row("A", { status: "done" })], [report("A", "landed", docsOnlyNote, true)]);
    expect(rows[0]).toMatchObject({ id: "A", state: "done", reportGap: "done-row-without-landed-report" });
  });

  it("still hands the landed-report resync for a code merge landing", () => {
    const codeNote = "PR #5123 merged as 01256b3ac: fixed the job link and tests green";
    expect(pick([row("A")], { reports: [report("A", "landed", codeNote, false)] })).toMatchObject({ kind: "resync", task: { id: "A" }, landedReport: true });
    expect(board([row("A")], [report("A", "landed", codeNote, false)])[0]).toMatchObject({ id: "A", state: "stale (landed report)", reportGap: "landed-report-not-done" });
  });

  it("treats an unreadable merge diff as a landing (fail-open)", () => {
    const note = "PR #4705 merged as 07441e860: verification re-sync";
    expect(pick([row("A")], { reports: [report("A", "landed", note)] })).toMatchObject({ kind: "resync", task: { id: "A" }, landedReport: true });
    expect(board([row("A")], [report("A", "landed", note)])[0]).toMatchObject({ id: "A", state: "stale (landed report)", reportGap: "landed-report-not-done" });
  });

  it("reads the merge sha from the report note and treats only a landed report with a docs-only merge as non-build", () => {
    expect(core.reportMergeSha(docsOnlyNote)).toBe("07441e860");
    expect(core.reportMergeSha("PR #5124 merged bfd6d78da, row done")).toBe("bfd6d78da");
    expect(core.reportMergeSha("PR #5113 merged (5afa0151a, 23 Dec 21:31Z)")).toBe("5afa0151a");
    expect(core.reportMergeSha("PR #5100 (merge `7acbfee44`, head `70ca43e6d`)")).toBe("7acbfee44");
    expect(core.reportMergeSha("PR #4420 merged: fixed the row")).toBeNull();
    // D-1212: the EXPLORE-real-device-paint verifier's exact note, and the other "into/to main" forms.
    expect(core.reportMergeSha("Docs-only PR #5324 merged into main as c6b04863d; row stays todo")).toBe("c6b04863d");
    expect(core.reportMergeSha("PR #5330 merged into main (`abc1234`, 24 Dec)")).toBe("abc1234");
    expect(core.reportMergeSha("PR #5331 merged to main as abc1234")).toBe("abc1234");
    expect(core.reportMergeSha("PR #5332 merged into main: fixed the row")).toBeNull();
    expect(core.reportMergeSha("")).toBeNull();
    expect(core.reportMergeSha(null)).toBeNull();
    expect(core.isDocsOnlyLanding({ status: "landed", mergeDocsOnly: true })).toBe(true);
    expect(core.isDocsOnlyLanding({ status: "landed", mergeDocsOnly: false })).toBe(false);
    expect(core.isDocsOnlyLanding({ status: "landed" })).toBe(false);
    expect(core.isDocsOnlyLanding({ status: "green", mergeDocsOnly: true })).toBe(false);
    expect(core.isDocsOnlyLanding(null)).toBe(false);
  });

  it("decides docs-only from one git diff on the named merge and fails open when it cannot be read", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "next-task-merge-docs-"));
    const run = (args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
    try {
      run(["init", "-b", "main"]);
      run(["config", "user.name", "Fixture"]);
      run(["config", "user.email", "fixture@example.test"]);
      mkdirSync(path.join(dir, "docs/plans"), { recursive: true });
      mkdirSync(path.join(dir, "server"), { recursive: true });
      writeFileSync(path.join(dir, "docs/plans/a.md"), "# a\n");
      writeFileSync(path.join(dir, "server/a.ts"), "export const a = 1;\n");
      run(["add", "."]);
      run(["commit", "-m", "root"]);
      run(["switch", "-c", "docs-only"]);
      writeFileSync(path.join(dir, "docs/plans/a.md"), "# a\nchanged\n");
      run(["add", "."]);
      run(["commit", "-m", "docs only"]);
      run(["switch", "main"]);
      run(["merge", "--no-ff", "docs-only", "-m", "merge docs only"]);
      const docsMerge = run(["rev-parse", "HEAD"]);
      run(["switch", "-c", "code-change"]);
      writeFileSync(path.join(dir, "server/a.ts"), "export const a = 2;\n");
      run(["add", "."]);
      run(["commit", "-m", "code change"]);
      run(["switch", "main"]);
      run(["merge", "--no-ff", "code-change", "-m", "merge code change"]);
      const codeMerge = run(["rev-parse", "HEAD"]);
      const read = (cmd: string, ...args: string[]) => {
        try { return execFileSync("git", [cmd, ...args], { cwd: dir, encoding: "utf8" }); }
        catch { return null; }
      };
      expect(reportMergeDocsOnly(`PR #1 merged as ${docsMerge.slice(0, 9)}: docs-only re-sync`, read)).toBe(true);
      expect(reportMergeDocsOnly(`PR #2 merged as ${codeMerge.slice(0, 9)}: code fix`, read)).toBe(false);
      expect(reportMergeDocsOnly("PR #3 merged as deadbeef: unreadable", read)).toBeUndefined();
      expect(reportMergeDocsOnly("PR #4 merged: no sha", read)).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// D-1330: a landed report that names only its PR (no merge sha) resolves the PR's merge commit from the
// merged pull requests the picker already loaded, and runs the same docs-only diff on it (D-1125).
describe("D-1330: a landed note naming only its PR is still checked for a docs-only merge", () => {
  const NOTE_5972 = "PR #5972 merged (docs-only re-sync to D-1321: packet Status line + assignments.json syncedTo D-1321; all queue checks passed; D-1310..D-1321 read, only own registration D-1321 applies)";

  it("reads a PR number from a landed note and leaves the merge-sha forms to reportMergeSha", () => {
    expect(core.reportMergePrNumber(NOTE_5972)).toBe(5972);
    expect(core.reportMergePrNumber("Pull request #4321 merged: docs only")).toBe(4321);
    expect(core.reportMergePrNumber("PR #4420 merged: fixed the row")).toBe(4420);
    expect(core.reportMergePrNumber("docs-only re-sync without a number")).toBeNull();
    expect(core.reportMergePrNumber(null)).toBeNull();
    expect(core.reportMergeSha(NOTE_5972)).toBeNull();
    expect(core.reportMergeSha("PR #4705 merged as 07441e860: verification re-sync")).toBe("07441e860");
  });

  it("decides docs-only from the resolved PR merge diff and keeps unknown or unreadable PRs fail-open", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "next-task-pr-merge-docs-"));
    const run = (args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
    try {
      run(["init", "-b", "main"]);
      run(["config", "user.name", "Fixture"]);
      run(["config", "user.email", "fixture@example.test"]);
      mkdirSync(path.join(dir, "docs/plans"), { recursive: true });
      mkdirSync(path.join(dir, "server"), { recursive: true });
      writeFileSync(path.join(dir, "docs/plans/a.md"), "# a\n");
      writeFileSync(path.join(dir, "server/a.ts"), "export const a = 1;\n");
      run(["add", "."]);
      run(["commit", "-m", "root"]);
      run(["switch", "-c", "docs-only"]);
      writeFileSync(path.join(dir, "docs/plans/a.md"), "# a\nchanged\n");
      run(["add", "."]);
      run(["commit", "-m", "docs only"]);
      run(["switch", "main"]);
      run(["merge", "--no-ff", "docs-only", "-m", "merge docs only"]);
      const docsMerge = run(["rev-parse", "HEAD"]);
      run(["switch", "-c", "code-change"]);
      writeFileSync(path.join(dir, "server/a.ts"), "export const a = 2;\n");
      run(["add", "."]);
      run(["commit", "-m", "code change"]);
      run(["switch", "main"]);
      run(["merge", "--no-ff", "code-change", "-m", "merge code change"]);
      const codeMerge = run(["rev-parse", "HEAD"]);
      const read = (cmd: string, ...args: string[]) => {
        try { return execFileSync("git", [cmd, ...args], { cwd: dir, encoding: "utf8" }); }
        catch { return null; }
      };
      const merged = new Map<number, string>([[5972, docsMerge], [5973, codeMerge], [5974, "0".repeat(40)]]);
      expect(reportMergeDocsOnly(NOTE_5972, read, merged)).toBe(true);
      expect(reportMergeDocsOnly("PR #5973 merged (changed server code and tests green)", read, merged)).toBe(false);
      expect(reportMergeDocsOnly("PR #9999 merged (unknown pull request)", read, merged)).toBeUndefined();
      expect(reportMergeDocsOnly("PR #5974 merged (no readable merge commit)", read, merged)).toBeUndefined();
      expect(reportMergeDocsOnly(NOTE_5972, read)).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("hands the row as a build for a docs-only PR merge, a resync for a code merge, and stays fail-open for an unknown or unreadable PR", () => {
    const pickerWith = (note: string) => {
      const fixture = mkdtempSync(path.join(os.tmpdir(), "next-task-pr-note-cli-"));
      const work = path.join(fixture, "work"), origin = path.join(fixture, "origin.git"), mock = path.join(fixture, "mock.mjs");
      const run = (args: string[]) => execFileSync("git", args, { cwd: work, encoding: "utf8" }).trim();
      try {
        mkdirSync(work, { recursive: true });
        execFileSync("git", ["init", "--bare", origin], { encoding: "utf8" });
        run(["init", "-b", "main"]);
        run(["config", "user.name", "Fixture"]);
        run(["config", "user.email", "fixture@example.test"]);
        run(["remote", "add", "origin", origin]);
        mkdirSync(path.join(work, "docs/plans"), { recursive: true });
        mkdirSync(path.join(work, "server"), { recursive: true });
        writeFileSync(path.join(work, "docs/plans/test.md"), "# fixture\n");
        writeFileSync(path.join(work, "server/a.ts"), "export const a = 1;\n");
        writeFileSync(path.join(work, "docs/DECISIONS.md"), [
          "# Decisions", "", "| ID | Date | Decision | Evidence | Notes | Status |", "|---|---|---|---|---|---|",
          "| D-001 | 2026-10-19 | **One** | e | Affects tasks: none. | adopted |", "",
        ].join("\n"));
        writeSplit({
          version: 1, repo: "o/r",
          tasks: [{ id: "A", title: "Fixture task", row: "A", packet: "docs/plans/test.md", tier: 2, lane: "A", branch: "agent/queue/a", status: "todo", dependsOn: [], syncedTo: "D-001" }],
        }, path.join(work, "docs/plans/rows"));
        run(["add", "."]);
        run(["commit", "-m", "root"]);
        run(["switch", "-c", "docs-only"]);
        writeFileSync(path.join(work, "docs/plans/a.md"), "# a\n");
        run(["add", "."]);
        run(["commit", "-m", "docs only"]);
        run(["switch", "main"]);
        run(["merge", "--no-ff", "docs-only", "-m", "merge docs only"]);
        const docsMerge = run(["rev-parse", "HEAD"]);
        run(["switch", "-c", "code-change"]);
        writeFileSync(path.join(work, "server/a.ts"), "export const a = 2;\n");
        run(["commit", "-am", "code change"]);
        run(["switch", "main"]);
        run(["merge", "--no-ff", "code-change", "-m", "merge code change"]);
        const codeMerge = run(["rev-parse", "HEAD"]);
        const rootSha = run(["rev-list", "--max-parents=0", "HEAD"]);
        run(["push", "-u", "origin", "main"]);
        const reportSha = run(["commit-tree", `${codeMerge}^{tree}`, "-p", codeMerge, "-m", "Report A: landed — Builder · fixture", "-m", note]);
        run(["push", "origin", `${reportSha}:refs/heads/agent/reports/log`]);
        run(["fetch", "origin"]);
        const pull = (number: number, sha: string | undefined, ref: string) => ({ number, merged_at: "2026-12-27T11:25:20Z", ...(sha ? { merge_commit_sha: sha } : {}), head: { ref, sha: rootSha, repo: { full_name: "o/r" } }, html_url: `https://example.test/pr/${number}` });
        const closed = [pull(5972, docsMerge, "agent/architect/fixture-docs-only"), pull(5973, codeMerge, "agent/architect/fixture-code-change"), pull(5974, undefined, "agent/architect/fixture-no-merge")];
        writeFileSync(mock, `
const response = body => ({ ok: true, status: 200, json: async () => body });
globalThis.fetch = async input => {
  const url = String(input);
  if (url.includes('/actions/workflows/ci.yml/runs?branch=main')) return response({ workflow_runs: [{ status: 'completed', conclusion: 'success', head_sha: '${codeMerge}', head_branch: 'main', updated_at: '2026-12-27T12:00:00Z', html_url: 'https://example.test/ci/main' }] });
  if (url.includes('/actions/workflows/ci.yml/runs')) return response({ workflow_runs: [] });
  if (url.includes('/pulls?state=open')) return response([]);
  if (url.includes('/pulls?state=closed')) return response(${JSON.stringify(closed)});
  if (url.includes('/issues?state=open')) return response([]);
  throw new Error('unexpected fetch: ' + url);
};
`);
        return spawnSync(process.execPath, ["--import", mock, path.join(root, "scripts/next-task.mjs"), "--claim", "Builder · fixture"], {
          cwd: work, encoding: "utf8", timeout: 30_000,
          env: { ...process.env, NEXT_TASK_LIST_REF: "origin/main", NODE_USE_ENV_PROXY: "1", GH_TOKEN: "fixture-not-real" },
        });
      } finally {
        rmSync(fixture, { recursive: true, force: true });
      }
    };
    const docsOnly = pickerWith(NOTE_5972);
    expect(docsOnly.status, docsOnly.stderr).toBe(0);
    expect(docsOnly.stdout).toContain("NEXT: BUILD A");
    expect(docsOnly.stdout).not.toContain("NEXT: RESYNC A");
    const code = pickerWith("PR #5973 merged (changed the server job link code and tests green)");
    expect(code.status, code.stderr).toBe(0);
    expect(code.stdout).toContain("NEXT: RESYNC A");
    const unknown = pickerWith("PR #9999 merged (unknown pull request)");
    expect(unknown.status, unknown.stderr).toBe(0);
    expect(unknown.stdout).toContain("NEXT: RESYNC A");
    const noMerge = pickerWith("PR #5974 merged (no readable merge commit)");
    expect(noMerge.status, noMerge.stderr).toBe(0);
    expect(noMerge.stdout).toContain("NEXT: RESYNC A");
  });
});

describe("D-986 (PICKER-merged-pr-resync): a row whose own branch pull request merged is verified, never rebuilt", () => {
  const merge = "b".repeat(40);
  const mergedPull = (number: number) => ({ state: "merged", number, mergeSha: merge });
  const apiPaging = () => {
    const found = (real as { assignments?: unknown[]; tasks?: unknown[] }).assignments?.find?.(row => (row as { id?: string }).id === "SEARCH-api-paging")
      ?? (real as { tasks?: { id: string }[] }).tasks?.find(row => row.id === "SEARCH-api-paging")
      ?? (Array.isArray(real) ? (real as { id: string }[]).find(row => row.id === "SEARCH-api-paging") : undefined);
    if (!found) throw new Error("SEARCH-api-paging row missing from docs/plans/rows/");
    return { ...(found as Record<string, unknown>), status: "todo" };
  };

  it("hands SEARCH-api-paging as a verification re-sync, not a build, when its own branch PR merged", () => {
    const row = apiPaging();
    const picked = pick([row as ReturnType<typeof task>], { prFacts: [[String(row.branch), { ownBranchPull: mergedPull(3638) }]] });
    expect(picked).toMatchObject({ kind: "resync", task: { id: "SEARCH-api-paging" }, mergedBranchPr: { number: 3638, mergeSha: merge } });
    expect(picked.kind).not.toBe("build");
    const text = renderPick(picked as never, { who: "DeepSeek · r1", date: "2026-12-21", claimed: true, register: registerOf([]) });
    expect(text).toContain("verification re-sync");
    expect(text).toContain("#3638");
    expect(text).toContain("live acceptance");
  });

  it("keeps a merged PR whose live acceptance is still open as a verification re-sync and never marks the row done from the PR alone", () => {
    const picked = pick([task("A")], { prFacts: [["agent/queue/a", { ownBranchPull: mergedPull(4001) }]] });
    expect(picked).toMatchObject({ kind: "resync", task: { id: "A" }, mergedBranchPr: { number: 4001, mergeSha: merge } });
    const text = renderPick(picked as never, { who: "DeepSeek · r1", date: "2026-12-21", claimed: true, register: registerOf([]) });
    expect(text).toContain("A merged pull request alone never marks the row done");
    expect(text).toContain('set A\'s "status" to "done" only when every remaining live acceptance leg is verified');
    expect(text).toContain("otherwise leave the row open with the remaining leg recorded");
    const rows = statusBoard({ tasks: [task("A")], branches: new Map(), openPrs: new Map(), prFacts: new Map([["agent/queue/a", { ownBranchPull: mergedPull(4001) }]]), reports: [], now: NOW });
    expect(rows[0]).toMatchObject({ id: "A", state: "verify (merged PR)", health: "progress" });
  });

  it("tells the verifier to move a row that stays open to a fresh carrier, so the same verification is not handed out again (D-1209, #5357)", () => {
    const picked = pick([task("A")], { prFacts: [["agent/queue/a", { ownBranchPull: mergedPull(4001) }]] });
    expect(picked).toMatchObject({ kind: "resync", task: { id: "A" }, mergedBranchPr: { number: 4001 } });
    const text = renderPick(picked as never, { who: "DeepSeek · r1", date: "2026-12-21", claimed: true, register: registerOf([]) });
    expect(text).toContain("If the row stays open, in the same commit move its \"branch\" to the fresh carrier agent/queue/a-20261221");
    expect(text).toContain("pull request #4001 on agent/queue/a would otherwise hand this same verification out again");
    expect(text).toContain("add that row to \"dependsOn\"");
    expect(text).toContain("reports it blocked instead of rebuilding");
    // The done path is unchanged: only an open row moves.
    expect(text).toContain('set A\'s "status" to "done" only when every remaining live acceptance leg is verified');
    // A missing or malformed date never invents one.
    const undated = renderPick(picked as never, { who: "DeepSeek · r1", date: "", claimed: true, register: registerOf([]) });
    expect(undated).toContain("the fresh carrier agent/queue/a-<yyyymmdd>");
  });

  it("keeps today's state on an unreadable lookup and never invents a verification re-sync", () => {
    const picked = pick([task("A")], { prFacts: [["agent/queue/a", { ownBranchPull: { unreadable: true } }]] });
    expect(picked).toMatchObject({ kind: "build", task: { id: "A" } });
    expect(picked.kind).not.toBe("resync");
    const rows = statusBoard({ tasks: [task("A")], branches: new Map(), openPrs: new Map(), prFacts: new Map([["agent/queue/a", { ownBranchPull: { unreadable: true } }]]), reports: [], now: NOW });
    expect(rows[0]).toMatchObject({ id: "A", state: "todo" });
  });

  it("keeps bug-issue rows on their bug path and ignores a task-style own-branch fact there", () => {
    const bug = task("BUG-9", { bugIssue: true, issueNumber: 9, row: "PICKER-bug-issues" });
    const picked = pick([bug], { prFacts: [[bug.branch, { ownBranchPull: mergedPull(77) }]] });
    expect(picked).not.toHaveProperty("mergedBranchPr");
  });

  it("hands the verification re-sync ahead of its dependencies without build hand-off when nothing else is free", () => {
    const picked = pick([task("A", { dependsOn: ["LATER"] }), task("LATER", { status: "owner" })], { prFacts: [["agent/queue/a", { ownBranchPull: mergedPull(4002) }]] });
    expect(picked).toMatchObject({ kind: "resync", task: { id: "A" }, mergedBranchPr: { number: 4002 }, ahead: ["LATER"] });
  });
});

// D-1348 (PICKER-verify-merged-done): a todo row whose branch merged must show the verify state before it reads done.
describe("PICKER-verify-merged-done: a merged row shows the verify state before done (D-1348)", () => {
  const branch = "agent/queue/a";
  const tip = "b".repeat(40);
  const merge = "c".repeat(40);
  const mergedPull = (number: number) => ({ state: "merged", number, mergeSha: merge });
  const mergedBranches = () => new Map([[branch, { tipMs: NOW - HOUR, tipSha: tip, merged: true, markers: [] }]]);
  const mergedHeads = new Map([[branch, new Set([tip])]]);

  it("shows verify (merged PR) with its priority and standing report when the branch already merged (mergedHeads populated)", () => {
    const reports = [{ id: "A", status: "blocked", who: "Kimi · s2", at: NOW - HOUR, note: "live cutover still unverified" }];
    const rows = statusBoard({
      tasks: [task("A")], branches: mergedBranches(), openPrs: new Map(), mergedHeads,
      prFacts: new Map([[branch, { ownBranchPull: mergedPull(4001) }]]), reports, now: NOW,
    });
    expect(rows[0]).toMatchObject({
      id: "A", state: "verify (merged PR)", health: "progress", priority: "P2", priorityRule: "other base and v1 work",
      report: { status: "blocked", who: "Kimi · s2", note: "live cutover still unverified" },
    });
  });

  it("shows verify (landed branch) for a batch-landed branch with no own-branch pull request, keeping its priority", () => {
    const rows = statusBoard({
      tasks: [task("A")], branches: mergedBranches(), openPrs: new Map(), mergedHeads,
      prFacts: new Map([[branch, { ownBranchPull: { state: "landed-branch" } }]]), reports: [], now: NOW,
    });
    expect(rows[0]).toMatchObject({ id: "A", state: "verify (landed branch)", health: "progress", priority: "P2", priorityRule: "other base and v1 work" });
  });

  it("keeps today's state for a row whose row status is done or whose latest report is landed", () => {
    const doneRow = statusBoard({
      tasks: [task("A", { status: "done" })], branches: mergedBranches(), openPrs: new Map(), mergedHeads,
      prFacts: new Map([[branch, { ownBranchPull: mergedPull(4001) }]]), reports: [], now: NOW,
    });
    expect(doneRow[0]).toMatchObject({ id: "A", state: "done" });
    const landedReport = statusBoard({
      tasks: [task("A")], branches: mergedBranches(), openPrs: new Map(), mergedHeads,
      prFacts: new Map([[branch, { ownBranchPull: mergedPull(4001) }]]),
      reports: [{ id: "A", status: "landed", who: "Builder · x", at: NOW - HOUR, note: "PR #4001 merged" }], now: NOW,
    });
    expect(landedReport[0]).toMatchObject({ id: "A", state: "stale (landed report)" });
  });

  it("hands a batch-landed branch with no own-branch PR as a verification re-sync pointing at the packet acceptance line, never a build", () => {
    const picked = pick([task("A")], { prFacts: [[branch, { ownBranchPull: { state: "landed-branch" } }]] });
    expect(picked).toMatchObject({ kind: "resync", task: { id: "A" }, landedBranch: true });
    expect(picked.kind).not.toBe("build");
    const text = renderPick(picked as never, { who: "DeepSeek · r1", date: "2026-12-27", claimed: true, register: registerOf([]) });
    expect(text).toContain("verification re-sync");
    expect(text).toContain("acceptance");
    expect(text).toContain("never a build");
  });

  it("resolves a known-merged branch's merged PR from the closed page or lookup, and carries no PR as a landed branch", () => {
    const pull = (number: number, extra: Record<string, unknown> = {}) => ({ number, merged_at: "2026-12-27T10:00:00Z", merge_commit_sha: merge, head: { ref: branch, sha: tip }, ...extra });
    expect(mergedBranchPullFact({ branch, pagePull: pull(4001) })).toEqual({ state: "merged", number: 4001, mergeSha: merge });
    expect(mergedBranchPullFact({ branch, lookup: [pull(4002)] })).toEqual({ state: "merged", number: 4002, mergeSha: merge });
    expect(mergedBranchPullFact({ branch, pagePull: null, lookup: [] })).toEqual({ state: "landed-branch" });
    expect(mergedBranchPullFact({ branch, pagePull: null, lookup: null })).toEqual({ unreadable: true });
  });

  it("--claim on a branch already merged into main reads its merged PR and hands VERIFY, not BUILD", () => {
    const fixture = mkdtempSync(path.join(os.tmpdir(), "next-task-verify-merged-"));
    const work = path.join(fixture, "work"), origin = path.join(fixture, "origin.git"), mock = path.join(fixture, "mock.mjs");
    const run = (args: string[]) => execFileSync("git", args, { cwd: work, encoding: "utf8" }).trim();
    try {
      mkdirSync(work, { recursive: true });
      execFileSync("git", ["init", "--bare", origin], { encoding: "utf8" });
      run(["init", "-b", "main"]);
      run(["config", "user.name", "Fixture"]);
      run(["config", "user.email", "fixture@example.test"]);
      run(["remote", "add", "origin", origin]);
      mkdirSync(path.join(work, "docs/plans"), { recursive: true });
      writeFileSync(path.join(work, "docs/plans/test.md"), "# fixture\n");
      writeFileSync(path.join(work, "docs/DECISIONS.md"), [
        "# Decisions", "", "| ID | Date | Decision | Evidence | Notes | Status |", "|---|---|---|---|---|---|",
        "| D-001 | 2026-10-19 | **One** | e | Affects tasks: none. | adopted |", "",
      ].join("\n"));
      writeSplit({
        version: 1, repo: "o/r",
        tasks: [{ id: "A", title: "Fixture task", row: "A", packet: "docs/plans/test.md", tier: 2, lane: "A", branch: "agent/queue/a", status: "todo", dependsOn: [], syncedTo: "D-001" }],
      }, path.join(work, "docs/plans/rows"));
      run(["add", "."]);
      run(["commit", "-m", "root"]);
      run(["checkout", "-b", "agent/queue/a"]);
      writeFileSync(path.join(work, "work-a.ts"), "export const a = 1;\n");
      run(["add", "."]);
      run(["commit", "-m", "work"]);
      run(["checkout", "main"]);
      run(["merge", "--no-ff", "agent/queue/a", "-m", "merge work"]);
      const mergeSha = run(["rev-parse", "HEAD"]);
      const workSha = run(["rev-parse", "agent/queue/a"]);
      run(["push", "-u", "origin", "main"]);
      run(["fetch", "origin"]);
      const pull = { number: 4001, merged_at: "2026-12-27T10:00:00Z", merge_commit_sha: mergeSha, head: { ref: "agent/queue/a", sha: workSha, repo: { full_name: "o/r" } }, html_url: "https://example.test/pr/4001" };
      writeFileSync(mock, `
const response = body => ({ ok: true, status: 200, json: async () => body });
globalThis.fetch = async input => {
  const url = String(input);
  if (url.includes('/actions/workflows/ci.yml/runs')) return response({ workflow_runs: [{ status: 'completed', conclusion: 'success', head_sha: '${mergeSha}', head_branch: 'main', updated_at: '2026-12-27T12:00:00Z', html_url: 'https://example.test/ci/main' }] });
  if (url.includes('/pulls?state=open')) return response([]);
  if (url.includes('/pulls?state=closed')) return response(${JSON.stringify([pull])});
  if (url.includes('/issues?state=open')) return response([]);
  throw new Error('unexpected fetch: ' + url);
};
`);
      const claimed = spawnSync(process.execPath, ["--import", mock, path.join(root, "scripts/next-task.mjs"), "--claim", "Builder · fixture"], {
        cwd: work, encoding: "utf8", timeout: 30_000,
        env: { ...process.env, NEXT_TASK_LIST_REF: "origin/main", NODE_USE_ENV_PROXY: "1", GH_TOKEN: "fixture-not-real" },
      });
      expect(claimed.status, claimed.stderr).toBe(0);
      expect(claimed.stdout).toContain("NEXT: VERIFY A");
      expect(claimed.stdout).not.toContain("NEXT: BUILD A");
    } finally {
      rmSync(fixture, { recursive: true, force: true });
    }
  });
});

describe("runLocalCleanup (BRANCH-HYGIENE-2)", () => {
  it("deletes merged local branches whose upstream is gone and reports one line", () => {
    const deleted: string[] = [];
    const logs: string[] = [];
    const errors: string[] = [];
    const mockTryGit = (cmd: string, ...args: string[]) => {
      if (cmd === "worktree" && args[0] === "list") return "worktree /repo\nbranch refs/heads/main\n\n";
      if (cmd === "for-each-ref") {
        return "main\t" + "a".repeat(40) + "\t\n" +
               "agent/queue/done-task\t" + "b".repeat(40) + "\t[gone]\n" +
               "agent/queue/active-task\t" + "c".repeat(40) + "\t[ahead 1]\n";
      }
      if (cmd === "merge-base" && args[0] === "--is-ancestor") {
        return args[1] === "b".repeat(40) ? "" : null;
      }
      if (cmd === "branch" && args[0] === "-d") {
        deleted.push(args[1]);
        return "";
      }
      return null;
    };
    const res = runLocalCleanup({
      tryGit: mockTryGit as any,
      log: (msg: string) => logs.push(msg),
      err: (msg: string) => errors.push(msg),
    });
    expect(deleted).toEqual(["agent/queue/done-task"]);
    expect(res.deleted).toEqual(["agent/queue/done-task"]);
    expect(logs.some(l => l.includes("LOCAL: deleted 1 of 1 merged local branches"))).toBe(true);
  });

  it("never blocks on git failure", () => {
    const mockTryGit = () => { throw new Error("git crash"); };
    const res = runLocalCleanup({ tryGit: mockTryGit as any });
    expect(res.deleted).toEqual([]);
    expect(res.failed).toEqual([]);
  });
});

// PICKER-branch-scan-batch (D-324): the picker's branch scan reads every ref in a bounded number of git processes,
// not three per ref, and answers exactly what the per-ref read answers for the same tips.
describe("PICKER-branch-scan-batch: batched branch scan", () => {
  const fixture = () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "branch-scan-"));
    const id = { GIT_AUTHOR_NAME: "Fixture", GIT_AUTHOR_EMAIL: "fixture@example.invalid", GIT_COMMITTER_NAME: "Fixture", GIT_COMMITTER_EMAIL: "fixture@example.invalid" };
    const g = (args: string[], input?: string, env: Record<string, string> = {}) =>
      execFileSync("git", args, { cwd: dir, encoding: "utf8", input, env: { ...process.env, ...id, ...env } }).trim();
    g(["init", "-q"]);
    const tree = (files: Record<string, string>) => g(["mktree"], Object.entries(files).map(([name, body]) => `100644 blob ${g(["hash-object", "-w", "--stdin"], body)}\t${name}\n`).join(""));
    let clock = 1_790_000_000;
    const commit = (t: string, parents: string[], subject: string, at = (clock += 60)) =>
      g(["commit-tree", t, ...parents.flatMap(p => ["-p", p]), "-m", subject], undefined, { GIT_AUTHOR_DATE: `${at} +0000`, GIT_COMMITTER_DATE: `${at} +0000` });
    const base = tree({ "a.txt": "a" });
    const a = commit(base, [], "main one");
    const mainTree = tree({ "a.txt": "a", "b.txt": "b" });
    const b = commit(mainTree, [a], "main two");
    g(["update-ref", "refs/remotes/origin/main", b]);
    const tips: Record<string, string> = {};
    tips.merged = a;
    // Marker-only chain on main, including two markers in the same second.
    const c1 = commit(mainTree, [b], "Claim TASK-1: Fixture · aaaa", 1_800_000_000);
    tips.markerOnly = commit(mainTree, [c1], "Heartbeat TASK-1: Fixture · aaaa", 1_800_000_000);
    // File-changing work then a marker.
    const w1 = commit(tree({ "a.txt": "a", "b.txt": "b", "w.txt": "w" }), [b], "Work on TASK-2");
    tips.work = commit(tree({ "a.txt": "a", "b.txt": "b", "w.txt": "w" }), [w1], "Claim TASK-2: Fixture · bbbb");
    // An empty commit whose subject is not a marker.
    tips.emptyNonMarker = commit(mainTree, [b], "just a note");
    // Clock skew: the child is older than its parent.
    const s1 = commit(mainTree, [b], "Claim TASK-3: Fixture · cccc", 1_900_000_000);
    tips.skew = commit(mainTree, [s1], "Heartbeat TASK-3: Fixture · cccc", 1_700_000_000);
    // Main merged into a branch that forked before main's second commit.
    const f1 = commit(tree({ "a.txt": "a", "f.txt": "f" }), [a], "Fork work");
    const m1 = commit(tree({ "a.txt": "a", "b.txt": "b", "f.txt": "f" }), [f1, b], "Merge main into fork");
    tips.mainMergedIn = commit(tree({ "a.txt": "a", "b.txt": "b", "f.txt": "f" }), [m1], "Claim TASK-4: Fixture · dddd");
    // Two side lines beyond main merged together (a non-linear range).
    const x = commit(tree({ "a.txt": "a", "b.txt": "b", "x.txt": "x" }), [b], "Side x", 1_850_000_000);
    const y = commit(tree({ "a.txt": "a", "b.txt": "b", "y.txt": "y" }), [b], "Side y", 1_850_000_000);
    tips.sideMerge = commit(tree({ "a.txt": "a", "b.txt": "b", "x.txt": "x", "y.txt": "y" }), [x, y], "Merge side y");
    tips.sameTip = tips.work;
    const read = nullableBoundedGitReader({ cwd: dir, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
    let calls = 0;
    const counted = (...args: string[]) => { calls += 1; return read(...args); };
    return { dir, tips, commit, mainTree, b, read, counted, calls: () => calls, reset: () => { calls = 0; } };
  };

  it("equals the per-ref read for merged, marker-only, work, skewed, merge-holding and deleted refs", () => {
    const f = fixture();
    try {
      const all = [...Object.values(f.tips), "0123456789abcdef0123456789abcdef01234567"];
      const batched = branchFactsBatched(all, f.read);
      for (const tip of all) expect(batched.get(tip)).toEqual(branchFactsPerRef(tip, f.read));
      expect(batched.get(f.tips.merged)).toEqual({ merged: true, commits: [], merges: 0 });
      expect(batched.get(f.tips.skew)?.commits.map(c => c.subject)).toEqual(["Claim TASK-3: Fixture · cccc", "Heartbeat TASK-3: Fixture · cccc"]);
      expect(batched.get(f.tips.sideMerge)?.merges).toBe(1);
      expect(batched.get(f.tips.mainMergedIn)?.commits.map(c => c.subject)).toEqual(["Fork work", "Claim TASK-4: Fixture · dddd"]);
    } finally { rmSync(f.dir, { recursive: true, force: true }); }
  });

  it("reads N linear refs in two git processes, plus one ordered read for every merge-holding range together", () => {
    const f = fixture();
    try {
      const linear = Array.from({ length: 40 }, (_, i) => f.commit(f.mainTree, [f.b], `Heartbeat TASK-${i}: Fixture · eeee`));
      f.reset();
      const batched = branchFactsBatched([...linear, f.tips.merged, f.tips.work, f.tips.markerOnly], f.counted);
      expect(f.calls()).toBe(2);
      f.reset();
      // PICKER-branch-order-batch: two merge-holding ranges with no commit in common share one `rev-list --reverse`
      // instead of one `git log` each, so the scan costs two batched reads plus one ordered read.
      const disjoint = branchFactsBatched([...linear, f.tips.sideMerge, f.tips.mainMergedIn], f.counted);
      expect(f.calls()).toBe(3);
      for (const tip of linear) expect(batched.get(tip)).toEqual(branchFactsPerRef(tip, f.read));
      for (const tip of [f.tips.sideMerge, f.tips.mainMergedIn]) expect(disjoint.get(tip)).toEqual(branchFactsPerRef(tip, f.read));
    } finally { rmSync(f.dir, { recursive: true, force: true }); }
  });

  it("keeps its own ordered read for a range that shares a commit with another merge-holding range", () => {
    const f = fixture();
    try {
      // A takeover built on the merge-holding branch reaches every commit of that branch: the combined walk could
      // interleave them differently, so both keep their own read (2 batched + 2 ordered) and both stay exact.
      const takeover = f.commit(f.mainTree, [f.tips.sideMerge], "Claim TASK-5: Fixture · gggg");
      f.reset();
      const shared = branchFactsBatched([f.tips.sideMerge, takeover], f.counted);
      expect(f.calls()).toBe(4);
      for (const tip of [f.tips.sideMerge, takeover]) expect(shared.get(tip)).toEqual(branchFactsPerRef(tip, f.read));
      // The takeover's order is the branch's own order plus its claim last, never the combined walk's interleaving.
      const side = branchFactsPerRef(f.tips.sideMerge, f.read);
      expect(shared.get(takeover)?.commits.map(c => c.subject))
        .toEqual([...side.commits.map(c => c.subject), "Claim TASK-5: Fixture · gggg"]);
    } finally { rmSync(f.dir, { recursive: true, force: true }); }
  });

  it("falls back to the per-ref read when the batched read fails, never to a guess", () => {
    const f = fixture();
    try {
      const failing = (...args: string[]) => (args[0] === "rev-list" && args[1] === "--parents" ? null : f.read(...args));
      const tips = Object.values(f.tips);
      const batched = branchFactsBatched(tips, failing);
      for (const tip of tips) expect(batched.get(tip)).toEqual(branchFactsPerRef(tip, f.read));
    } finally { rmSync(f.dir, { recursive: true, force: true }); }
  });
});

// D-548, PICKER-superseded-bug-pr: the board prints the pull request's real state, never the session's report text.
describe("PICKER-superseded-bug-pr: board real pull request state", () => {
  it("prints closed/reopened from the PR facts even when the report says closed", () => {
    const NOW = Date.parse("2026-12-17T16:00:00Z");
    const branch = "agent/bug/2661-live-qa-lcp";
    const task = { id: "BUG-2661", title: "Live QA: LCP", row: "PICKER-bug-issues", packet: "docs/plans/QA-automated-testers.md", tier: 2, lane: "picker-bug-issues-2661", branch, status: "todo", dependsOn: [], bugIssue: true, issueNumber: 2661 };
    const rows = statusBoard({
      tasks: [task], branches: new Map([[branch, { tipMs: NOW - 3_600_000, tipSha: "b".repeat(40), merged: false, markers: [{ verb: "Claim", id: "BUG-2661", who: "Qwen · s1" }] }]]),
      openPrs: new Map(), prFacts: new Map([[branch, { prState: "closed/reopened", reopened: true }]]),
      reports: [{ id: "BUG-2661", status: "green", who: "Qwen · s1", at: NOW - 3_600_000, note: "PR #2887 closed as superseded" }], now: NOW,
    });
    expect(rows[0].prState).toBe("closed/reopened");
    expect(renderBoard(rows)).toContain("pr closed/reopened");
  });
});

// PICKER-red-main-starvation (D-1231, evidence #5422): on 24 Dec 2026 main stayed red for 70 minutes while four armed
// pull requests merged; every merge started a main CI run, and running-after-red only waited, so the fix stage was
// handed out only in the gaps between runs and nobody took it. While main's CI re-runs after a red run, its fix is
// now handed out exactly as for red, unless a fix is already in flight: a fix-main lock someone is still pushing to, or
// one that merged after the red run finished (GitHub deletes a lock's branch when its pull request merges, so the
// merged pull requests are read too).
describe("PICKER-red-main-starvation: red main's fix is handed out while main's CI re-runs (D-1231)", () => {
  const RED_SHA = "d".repeat(40);
  const RED_AT = NOW - HOUR;
  const rerun = { state: "running-after-red", sha: RED_SHA, url: "https://ci/main/red", at: RED_AT };
  const LOCK = "agent/queue/fix-main-dddddddd";
  const EARLIER = "agent/queue/fix-main-cccccccc";
  type Merge = { lock: string; at: number };
  const pickRerun = (tasks: ReturnType<typeof task>[], opts: { branches?: [string, Branch][]; claimant?: string; only?: string; ci?: object; fixMainMerges?: Merge[] | null } = {}) =>
    pickNextTask({
      tasks, mainCi: opts.ci ?? rerun, branches: new Map(opts.branches ?? []), openPrs: new Map(), prCi: new Map(), prFacts: new Map(),
      mergedHeads: new Map(), reports: [], now: NOW, claimant: opts.claimant ?? null, register: [],
      ...(opts.only ? { only: opts.only } : {}), ...(opts.fixMainMerges !== undefined ? { fixMainMerges: opts.fixMainMerges } : {}),
    });
  // An owner row with no packet has nothing to build, so the honest answer for the rest of the queue is the wait itself.
  const nothingElse = () => task("A", { status: "owner", packet: null });

  it("running-after-red with no fix-main lock hands out fix-main for the red commit, and the preview says FIX RED MAIN", () => {
    const result = pickRerun([task("A")]);
    expect(result).toMatchObject({ kind: "fix-main", sha: RED_SHA, url: "https://ci/main/red", lock: LOCK, parent: null, from: null });
    expect(renderPick(result, { who: "Qwen · s1", date: "2026-12-25", claimed: false })).toContain("FIX RED MAIN (P0) — dddddddd");
  });

  it("running-after-red while someone is fixing main: wait, with branch work where eligible, never a second fix-main", () => {
    const busy: [string, Branch] = [EARLIER, claimBy("Kimi · s2", "fix-main-cccccccc", 0.2)];
    expect(pickRerun([task("A")], { branches: [busy] })).toMatchObject({ kind: "build", task: { id: "A" }, mainRedNote: true });
    const waited = pickRerun([nothingElse()], { branches: [busy] });
    expect(waited).toMatchObject({ kind: "wait", mainRed: true });
    expect(waited.reason).toContain(`Kimi · s2 is fixing it on ${EARLIER}`);
  });

  it("running-after-red after a fix-main lock merged since the red run: wait for that run, never a second fix-main", () => {
    // GitHub deleted the lock's branch with the merge, so only the merged pull request records it.
    const fromPull = pickRerun([nothingElse()], { fixMainMerges: [{ lock: EARLIER, at: RED_AT + 10 * 60_000 }] });
    expect(fromPull).toMatchObject({ kind: "wait", mainRed: true });
    expect(fromPull.reason).toContain(`after ${EARLIER} landed`);
    expect(pickRerun([task("A")], { fixMainMerges: [{ lock: EARLIER, at: RED_AT + 10 * 60_000 }] })).toMatchObject({ kind: "build", task: { id: "A" }, mainRedNote: true });
    // A merged lock branch that survived (not yet pruned) counts by the same clock as an open lock.
    const survived: [string, Branch] = [EARLIER, claimBy("Kimi · s2", "fix-main-cccccccc", 0.5, true)];
    const fromBranch = pickRerun([nothingElse()], { branches: [survived] });
    expect(fromBranch).toMatchObject({ kind: "wait", mainRed: true });
    expect(fromBranch.reason).toContain(`after ${EARLIER} landed`);
  });

  it("running-after-red after a fix-main lock merged before the red run finished: that fix did not hold, so fix-main again", () => {
    expect(pickRerun([task("A")], { fixMainMerges: [{ lock: EARLIER, at: RED_AT - 10 * 60_000 }] })).toMatchObject({ kind: "fix-main", sha: RED_SHA, lock: LOCK });
    const old: [string, Branch] = [EARLIER, claimBy("Kimi · s2", "fix-main-cccccccc", 1.5, true)];
    expect(pickRerun([task("A")], { branches: [old] })).toMatchObject({ kind: "fix-main", sha: RED_SHA, lock: LOCK });
  });

  it("running-after-red with merged pull requests unknown: no fix-main on a guess, today's wait stands", () => {
    const result = pickRerun([nothingElse()], { fixMainMerges: null });
    expect(result).toMatchObject({ kind: "wait", mainRed: true });
    expect(result.reason).toContain("main's CI is running again after a failure");
  });

  it("running-after-red with the claimant's own fix-main lock: continue it", () => {
    const mine: [string, Branch] = [LOCK, claimBy("Qwen · s1", "fix-main-dddddddd", 0.3)];
    expect(pickRerun([task("A")], { branches: [mine], claimant: "Qwen · s1" })).toMatchObject({ kind: "continue", of: "fix-main", lock: LOCK });
  });

  it("running-after-red with nobody fixing main: --task refuses with the red-main sentence", () => {
    const result = pickRerun([task("A")], { only: "A" });
    expect(result).toMatchObject({ kind: "ineligible", task: { id: "A" } });
    expect(result.reason).toContain("main is red (dddddddd) and nobody is fixing it: its fix comes first (D-324)");
  });

  it("reads merged fix-main pull requests from the closed list the picker already loads; null when it could not be read", () => {
    const pull = (ref: string, merged_at: string | null, repo = "o/r") => ({ merged_at, head: { ref, repo: { full_name: repo } } });
    expect(core.fixMainMergesOf([
      pull(EARLIER, "2026-12-24T16:20:00Z"), pull(LOCK, null), pull("agent/queue/fix-main-eeeeeeee", "2026-12-24T16:21:00Z", "fork/r"),
      pull("agent/architect/fix-main-ffffffff", "2026-12-24T16:22:00Z"), pull("agent/queue/a", "2026-12-24T16:23:00Z"),
    ], "o/r")).toEqual([{ lock: EARLIER, at: Date.parse("2026-12-24T16:20:00Z") }]);
    expect(core.fixMainMergesOf(null, "o/r")).toBeNull();
  });

  it("running and green are unchanged: no fix-main is handed out", () => {
    expect(pickRerun([task("A")], { ci: { state: "running", sha: RED_SHA, url: "https://ci/main/run", at: RED_AT } })).toMatchObject({ kind: "build", task: { id: "A" }, ciRunning: true });
    expect(pickRerun([task("A")], { ci: green })).toMatchObject({ kind: "build", task: { id: "A" }, ciRunning: false });
  });
});
