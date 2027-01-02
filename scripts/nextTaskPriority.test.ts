// @vitest-environment node
// PICKER-priority (D-509, owner, Dec 10 2026): "i want all items to be automatically priotised as p0,p1,p2
// priorities automatically and agents should always pick by priority only p0 then p1 then p2". The same day, to a
// second session: "all agents should finish p0 tasks then only should go to p1 or p2 or the next". Every open row
// gets a level on every run, nobody hand-sorts, and the picker hands out the highest level with eligible work first.
import { execFileSync, spawnSync } from "node:child_process";
import { readRowRegister } from "./nextTaskCore.mjs";
import { writeSplit } from "./splitAssignments.mjs";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { autoLandCandidates } from "./autoLand.mjs";
import { parseDecisionRegister, pickNextTask, statusBoard, validateAssignments } from "./nextTaskCore.mjs";
import { PRIORITY_LEVELS, computePriorities, isLaterRow, laterRowsOf, priorityCounts } from "./nextTaskPriority.mjs";
import { renderBoard, renderBoardSummary, renderPick } from "./nextTaskText.mjs";

const root = path.resolve(__dirname, "..");
const NOW = Date.parse("2026-12-10T12:00:00Z");
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const green = { state: "green", sha: "a".repeat(40), url: "https://ci/run/1" };
const ME = "Qwen 3 · aa11";
const OTHER = "Qwen 3 · bb22";

type Row = { id: string; title: string; status: string; dependsOn: string[]; branch: string; [key: string]: unknown };
const task = (id: string, extra: Record<string, unknown> = {}): Row => ({
  id, title: `${id} title`, row: id, packet: "docs/plans/PICKER-priority.md", tier: 2, lane: id,
  branch: `agent/queue/${id.toLowerCase()}`, status: "todo", dependsOn: [] as string[], ...extra,
});
/** A row whose title says P0, the way a live breakage is registered. */
const p0 = (id: string, extra: Record<string, unknown> = {}) => task(id, { title: `P0: ${id} is broken on live`, ...extra });
const close = (tasks: Row[], id: string) => tasks.map(t => (t.id === id ? { ...t, status: "done" } : t));
const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const decision = (id: string, date: string, affects: string[] | null = null) =>
  ({ id, number: Number(id.slice(2)), date, title: `${id} fixture`, affects });
/** A decision two days old: inside the 14-day window. */
const recent = (id: string, affects: string[]) => decision(id, dayOf(NOW - 2 * DAY), affects);
const claimBy = (who: string, id: string, hoursAgo = 1) =>
  ({ tipMs: NOW - hoursAgo * HOUR, tipSha: "a".repeat(40), merged: false, markers: [{ verb: "Claim", id, who }] });
const roadmap = (v11: string[], v2: string[] = []) => [
  "# ROADMAP-versions", "",
  "## Base: go-live", "", "| Row | Status | What it adds |", "|---|---|---|", "| BASE-row | queued | first |", "",
  "## v1: the supply engine", "", "| Row | Status | What it adds |", "|---|---|---|", "| V1-row | queued | next |", "",
  "## v1.1: trust and return", "", "| Row | Status | What it adds |", "|---|---|---|", ...v11.map(cell => `| ${cell} | queued | later |`), "",
  "## v2: the category leader", "", "| Row | Status | What it adds |", "|---|---|---|", ...v2.map(cell => `| ${cell} | queued | much later |`), "",
  "## New rows (specs)", "", "### SPEC-row (architect, Tier 2, v2)", "", "| Row | Status | What it adds |", "|---|---|---|", "| SPEC-table-row | queued | not a version table |", "",
].join("\n");

type Extra = { register?: object[]; later?: ReturnType<typeof laterRowsOf>; doneIds?: Set<string> };
const priorities = (tasks: Row[], extra: Extra = {}) => computePriorities({ tasks, now: NOW, ...extra });
const levels = (tasks: Row[], extra: Extra = {}) =>
  Object.fromEntries([...priorities(tasks, extra)].map(([id, p]) => [id, p.level]));

type Opts = Extra & { branches?: [string, object][]; prs?: [string, string][]; prCi?: [string, string][]; reports?: object[]; claimant?: string | null; only?: string; ci?: object };
const pick = (tasks: Row[], opts: Opts = {}) => pickNextTask({
  tasks, mainCi: opts.ci ?? green, branches: new Map(opts.branches ?? []), openPrs: new Map(opts.prs ?? []),
  prCi: new Map((opts.prCi ?? []).map(([b, state]) => [b, { state, ...(state === "green" ? { sha: "a".repeat(40) } : {}) }])),
  reports: opts.reports ?? [], mergedHeads: new Map(), now: NOW, claimant: opts.claimant ?? null, register: opts.register ?? [],
  ...(opts.later ? { later: opts.later } : {}), ...(opts.only ? { only: opts.only } : {}),
});
const outcome = (picked: { kind: string; task?: { id: string } }) => ({ kind: picked.kind, id: picked.task?.id ?? null });

describe("the level every open row gets (D-509 (1))", () => {
  it("P0: a title that starts with P0, or a note carrying Fixes release: or Fixes incident:", () => {
    const tasks = [
      p0("TITLED"),
      task("RELEASE-FIX", { note: `Registered repair for light 6.\nFixes release: ${"b".repeat(40)}` }),
      task("INCIDENT-FIX", { note: "Fixes incident: #2417" }),
      task("MENTIONS", { title: "Reword the P0 rows on the board" }),
      task("LOOKALIKE", { title: "P01 migration" }),
      task("MALFORMED", { note: "Fixes release: the last one" }),
    ];
    expect(levels(tasks)).toEqual({ TITLED: "P0", "RELEASE-FIX": "P0", "INCIDENT-FIX": "P0", MENTIONS: "P2", LOOKALIKE: "P2", MALFORMED: "P2" });
    const rules = priorities(tasks);
    expect(rules.get("TITLED")?.rule).toBe('title starts with "P0"');
    expect(rules.get("RELEASE-FIX")?.rule).toBe("fixes release bbbbbbbb");
    expect(rules.get("INCIDENT-FIX")?.rule).toBe("fixes incident #2417");
  });

  it("P1: a decision dated within the last 14 days names the row under Affects tasks", () => {
    const register = [
      decision("D-600", dayOf(NOW - 15 * DAY), ["OLD"]),
      decision("D-601", dayOf(NOW - 14 * DAY), ["EDGE"]),
      decision("D-602", dayOf(NOW - DAY), ["NEW", "ALSO"]),
      // The register carries the owner's local date, which runs ahead of UTC: tomorrow's date is today's decision.
      decision("D-603", dayOf(NOW + DAY), ["TOMORROW"]),
      decision("D-604", dayOf(NOW + 30 * DAY), ["MISDATED"]),
      decision("D-605", dayOf(NOW), null),
      decision("D-606", dayOf(NOW), []),
    ];
    const tasks = ["OLD", "EDGE", "NEW", "ALSO", "TOMORROW", "MISDATED", "UNNAMED"].map(id => task(id));
    expect(levels(tasks, { register })).toEqual({ OLD: "P2", EDGE: "P1", NEW: "P1", ALSO: "P1", TOMORROW: "P1", MISDATED: "P2", UNNAMED: "P2" });
    expect(priorities(tasks, { register }).get("NEW")?.rule).toBe(`named by D-602 (${dayOf(NOW - DAY)})`);
    // Without a register, or without a clock, no decision is "recent": the rule never guesses.
    expect(levels(tasks)).toEqual(Object.fromEntries(tasks.map(t => [t.id, "P2"])));
    expect([...computePriorities({ tasks, register }).values()].map(p => p.level)).toEqual(tasks.map(() => "P2"));
  });

  it("P1: the newest decision in the window is the one the rule names, and a month-only date counts from its first day", () => {
    const tasks = [task("TWICE"), task("THIS-MONTH"), task("LAST-MONTH")];
    const register = [
      decision("D-610", "2026-11", ["LAST-MONTH"]), decision("D-611", "2026-12", ["THIS-MONTH"]),
      recent("D-612", ["TWICE"]), decision("D-613", dayOf(NOW), ["TWICE"]),
    ];
    expect(levels(tasks, { register })).toEqual({ TWICE: "P1", "THIS-MONTH": "P1", "LAST-MONTH": "P2" });
    expect(priorities(tasks, { register }).get("TWICE")?.rule).toContain("D-613");
  });

  it("P1: a release row whose build rows are all done", () => {
    const tasks = [
      task("BUILD-a", { status: "done" }), task("BUILD-b"),
      task("X-release", { dependsOn: ["BUILD-a"] }),
      task("Y-release", { dependsOn: ["BUILD-a", "BUILD-b"] }),
      task("Z.release"),
      task("SWITCH", { title: "Turn on the built results page (RESULTS_V2 true)", dependsOn: ["BUILD-a"] }),
      task("SHIP", { title: "Release the goal page to production", dependsOn: ["BUILD-b"] }),
      task("NOTES", { title: "Write the release notes" }),
    ];
    expect(levels(tasks)).toEqual({ "BUILD-b": "P2", "X-release": "P1", "Y-release": "P2", "Z.release": "P1", SWITCH: "P1", SHIP: "P2", NOTES: "P2" });
    expect(priorities(tasks).get("X-release")?.rule).toBe("release with its builds done");
  });

  it("P3: v1.1 and v2 rows of the roadmap, D-048-K retirements, and rows parked at architect or owner", () => {
    const later = laterRowsOf(roadmap(["LATER-a → LATER-b"], ["WILD-*"]));
    const tasks = [
      task("LATER-a"), task("LATER-b"), task("WILD-one"), task("D-048-K-kit-forms"),
      task("PACKET", { status: "architect", packet: null }), task("PARKED", { status: "owner" }),
      task("BASE-row"), task("V1-row"), task("PLAIN"),
    ];
    expect(levels(tasks, { later })).toEqual({
      "LATER-a": "P3", "LATER-b": "P3", "WILD-one": "P3", "D-048-K-kit-forms": "P3", PACKET: "P3", PARKED: "P3",
      "BASE-row": "P2", "V1-row": "P2", PLAIN: "P2",
    });
    const rules = priorities(tasks, { later });
    expect(rules.get("LATER-a")?.rule).toBe("v1.1 or v2 in the roadmap");
    expect(rules.get("D-048-K-kit-forms")?.rule).toBe("D-048-K retirement");
    expect(rules.get("PACKET")?.rule).toBe("parked at architect");
    expect(rules.get("PARKED")?.rule).toBe("parked at owner");
    expect(rules.get("PLAIN")?.rule).toBe("other base and v1 work");
  });

  it("gives a row the highest level whose rule it meets", () => {
    const later = laterRowsOf(roadmap(["LATER-named", "LATER-release"]));
    const register = [recent("D-620", ["LATER-named", "PARKED-named"])];
    const tasks = [
      task("LATER-named"),
      task("LATER-release"),
      task("PARKED-named", { status: "owner" }),
      p0("D-048-K-kit-broken"),
      p0("NAMED-AND-BROKEN"),
    ];
    expect(levels(tasks, { later, register: [...register, recent("D-621", ["NAMED-AND-BROKEN"])] })).toEqual({
      "LATER-named": "P1", "LATER-release": "P1", "PARKED-named": "P1", "D-048-K-kit-broken": "P0", "NAMED-AND-BROKEN": "P0",
    });
  });

  it("levels open rows only: a done row, or one the board knows has landed, gets none", () => {
    const tasks = [task("CLOSED", { status: "done" }), task("LANDED"), task("NEXT-release", { dependsOn: ["LANDED"] })];
    expect(levels(tasks)).toEqual({ LANDED: "P2", "NEXT-release": "P2" });
    // The board counts a merged pull request as done before the row's status says so; the level follows the board.
    expect(levels(tasks, { doneIds: new Set(["CLOSED", "LANDED"]) })).toEqual({ "NEXT-release": "P1" });
  });

  it("counts the rows at each level", () => {
    const tasks = [p0("A"), p0("B"), task("C"), task("D", { status: "owner" })];
    expect(priorityCounts(priorities(tasks).values())).toEqual({ P0: 2, P1: 0, P2: 1, P3: 1 });
    expect(PRIORITY_LEVELS).toEqual(["P0", "P1", "P2", "P3"]);
  });
});

describe("a dependency takes the level of the row that needs it (D-509 (1))", () => {
  it("a dependency of a P0 row is P0, through every link, and the rule names the row that needs it", () => {
    const tasks = [
      task("OTHER"),
      p0("TOP", { dependsOn: ["MID"] }),
      task("MID", { dependsOn: ["LEAF", "SHIPPED"] }),
      task("LEAF", { status: "owner" }),
      task("SHIPPED", { status: "done", dependsOn: ["BEHIND-DONE"] }),
      task("BEHIND-DONE"),
    ];
    // A finished dependency holds nothing, so nothing behind it is pulled up.
    expect(levels(tasks)).toEqual({ OTHER: "P2", TOP: "P0", MID: "P0", LEAF: "P0", "BEHIND-DONE": "P2" });
    expect(priorities(tasks).get("MID")?.rule).toBe("needed by P0 TOP");
    expect(priorities(tasks).get("LEAF")?.rule).toBe("needed by P0 MID");
  });

  it("a dependency of a P1 row is P1, even when the roadmap lists it for later", () => {
    const later = laterRowsOf(roadmap(["LATER-dep"]));
    const tasks = [task("HEAD", { dependsOn: ["LATER-dep"] }), task("LATER-dep", { dependsOn: ["DEEP"] }), task("DEEP"), task("ALONE")];
    expect(levels(tasks, { later, register: [recent("D-630", ["HEAD"])] })).toEqual({ HEAD: "P1", "LATER-dep": "P1", DEEP: "P1", ALONE: "P2" });
  });

  it("never lowers a row: a P0 that a P1 row needs stays P0", () => {
    const tasks = [task("NAMED", { dependsOn: ["BROKEN"] }), p0("BROKEN")];
    expect(levels(tasks, { register: [recent("D-631", ["NAMED"])] })).toEqual({ NAMED: "P1", BROKEN: "P0" });
  });
});

describe("an override needs the decision that set it and never lowers a computed P0 (D-509 (3))", () => {
  const register = [decision("D-509", "2026-12-10", ["A"])];
  const errorsOf = (extra: Record<string, unknown>) =>
    validateAssignments({ version: 1, repo: "o/r", tasks: [task("A", { syncedTo: "D-509", ...extra })] }, () => true, register);

  it("the validator accepts priority only together with priorityBy, a real D-nnn", () => {
    expect(errorsOf({})).toEqual([]);
    expect(errorsOf({ priority: "P0", priorityBy: "D-509" })).toEqual([]);
    expect(errorsOf({ priority: "P0" })).toEqual(["task A: a priority override needs priorityBy, the decision (D-nnn) that set it (D-509)"]);
    expect(errorsOf({ priorityBy: "D-509" })).toEqual(["task A: priorityBy names a decision but no priority is set"]);
    expect(errorsOf({ priority: "P4", priorityBy: "D-509" })).toEqual(["task A: priority must be P0, P1, P2 or P3"]);
    expect(errorsOf({ priority: "urgent", priorityBy: "D-509" })).toEqual(["task A: priority must be P0, P1, P2 or P3"]);
    expect(errorsOf({ priority: "P1", priorityBy: "the owner" })).toEqual(["task A: priorityBy must be D-nnn"]);
    expect(errorsOf({ priority: "P1", priorityBy: "D-999" })).toEqual(["task A: priorityBy D-999 is not an entry in docs/DECISIONS.md"]);
  });

  it("raises a row, and its dependencies follow", () => {
    const tasks = [task("PLAIN"), task("RAISED", { priority: "P0", priorityBy: "D-509", dependsOn: ["NEEDED"] }), task("NEEDED")];
    expect(levels(tasks)).toEqual({ PLAIN: "P2", RAISED: "P0", NEEDED: "P0" });
    expect(priorities(tasks).get("RAISED")?.rule).toBe("set by D-509");
  });

  it("never lowers a P0 computed from live breakage, its dependencies included", () => {
    const tasks = [
      p0("BROKEN", { priority: "P3", priorityBy: "D-509", dependsOn: ["NEEDED"] }),
      task("NEEDED", { priority: "P3", priorityBy: "D-509" }),
    ];
    expect(levels(tasks)).toEqual({ BROKEN: "P0", NEEDED: "P0" });
    expect(priorities(tasks).get("BROKEN")?.rule).toBe('title starts with "P0"');
  });

  it("may set any other level, and an override without its decision changes nothing", () => {
    const tasks = [task("NAMED", { priority: "P3", priorityBy: "D-509" }), task("UNSIGNED", { priority: "P0" })];
    expect(levels(tasks, { register: [recent("D-640", ["NAMED"])] })).toEqual({ NAMED: "P3", UNSIGNED: "P2" });
  });

  it("accepts a four-digit priorityBy decision (D-1000) and resolves its rule", () => {
    const register = [decision("D-1000", "2026-12-21", ["A"])];
    expect(validateAssignments({ version: 1, repo: "o/r", tasks: [task("A", { syncedTo: "D-1000", priority: "P0", priorityBy: "D-1000" })] }, () => true, register)).toEqual([]);
    const tasks = [task("A", { priority: "P0", priorityBy: "D-1000" })];
    expect(priorities(tasks, { register }).get("A")?.rule).toBe("set by D-1000");
  });
});

describe("the picker hands out the highest level with eligible work first (D-509 (2))", () => {
  it("hands a P0 row before a P2 row that sits above it in the array", () => {
    const got = pick([task("PLAIN"), p0("BROKEN")]);
    expect(outcome(got)).toEqual({ kind: "build", id: "BROKEN" });
  });

  it("goes P0, then P1, then P2, then P3, whatever the array order", () => {
    const later = laterRowsOf(roadmap([], ["LATER"]));
    const register = [recent("D-650", ["NAMED"])];
    let tasks = [task("LATER"), task("PLAIN"), task("NAMED"), p0("BROKEN")];
    const seen: string[] = [];
    for (let i = 0; i < 4; i += 1) {
      const got = pick(tasks, { register, later });
      seen.push(`${got.priority?.level}:${got.kind}:${got.task?.id}`);
      tasks = close(tasks, got.task.id);
    }
    expect(seen).toEqual(["P0:build:BROKEN", "P1:build:NAMED", "P2:build:PLAIN", "P3:build:LATER"]);
    expect(pick(tasks, { register, later }).kind).toBe("none");
  });

  it("keeps first in, first out inside a level", () => {
    const tasks = [task("PLAIN-1"), p0("BROKEN-1"), task("PLAIN-2"), p0("BROKEN-2")];
    expect(outcome(pick(tasks))).toEqual({ kind: "build", id: "BROKEN-1" });
    expect(outcome(pick(close(tasks, "BROKEN-1")))).toEqual({ kind: "build", id: "BROKEN-2" });
    expect(outcome(pick(close(close(tasks, "BROKEN-1"), "BROKEN-2")))).toEqual({ kind: "build", id: "PLAIN-1" });
  });

  it("hands a lower level only when nothing above it is eligible", () => {
    const tasks = [task("PLAIN"), p0("BROKEN")];
    // Another session is building the only P0 row: this session is not kept waiting.
    const got = pick(tasks, { claimant: ME, branches: [["agent/queue/broken", claimBy(OTHER, "BROKEN", 1)]] });
    expect(outcome(got)).toEqual({ kind: "build", id: "PLAIN" });
    expect(got.priority?.level).toBe("P2");
  });

  it("never hands a pending stage on a lower level before a new P0 build", () => {
    const tasks = [task("HALF"), p0("BROKEN")];
    // HALF is half-built and quiet for 3 hours: a takeover, which used to come before every new build.
    const branches: [string, object][] = [["agent/queue/half", claimBy(OTHER, "HALF", 3)]];
    expect(outcome(pick(tasks, { claimant: ME, branches }))).toEqual({ kind: "build", id: "BROKEN" });
    expect(outcome(pick(close(tasks, "BROKEN"), { claimant: ME, branches }))).toEqual({ kind: "takeover", id: "HALF" });
  });

  it("hands your own unfinished lower-level work back only after the higher level, and says you still hold it", () => {
    const tasks = [task("MINE"), p0("BROKEN")];
    const branches: [string, object][] = [["agent/queue/mine", claimBy(ME, "MINE", 1)]];
    const first = pick(tasks, { claimant: ME, branches });
    expect(outcome(first)).toEqual({ kind: "build", id: "BROKEN" });
    expect(first.holds).toEqual({ id: "MINE", branch: "agent/queue/mine" });
    const after = pick(close(tasks, "BROKEN"), { claimant: ME, branches });
    expect(after).toMatchObject({ kind: "continue", of: "build", task: { id: "MINE" } });
  });

  it("keeps today's order of work kinds inside one level: pending above your own, your own, then new builds", () => {
    const tasks = [p0("NEW"), p0("HALF"), p0("MINE")];
    const branches: [string, object][] = [["agent/queue/half", claimBy(OTHER, "HALF", 3)], ["agent/queue/mine", claimBy(ME, "MINE", 1)]];
    expect(outcome(pick(tasks, { claimant: ME, branches }))).toEqual({ kind: "takeover", id: "HALF" });
    const afterHalf = close(tasks, "HALF");
    expect(pick(afterHalf, { claimant: ME, branches })).toMatchObject({ kind: "continue", task: { id: "MINE" } });
    expect(outcome(pick(close(afterHalf, "MINE"), { claimant: ME, branches }))).toEqual({ kind: "build", id: "NEW" });
  });

  it("counts a held P0 row's build-ahead as P0 (D-315, D-399)", () => {
    const tasks = [task("NAMED"), p0("TOP", { dependsOn: ["BASE"] }), task("BASE")];
    // BASE is P0 because TOP needs it, and another session is building it: TOP is built ahead before any P1 row.
    const got = pick(tasks, { claimant: ME, register: [recent("D-660", ["NAMED"])], branches: [["agent/queue/base", claimBy(OTHER, "BASE", 1)]] });
    expect(got).toMatchObject({ kind: "build", task: { id: "TOP" }, ahead: ["BASE"], priority: { level: "P0" } });
  });

  it("builds a held P1 row ahead only after every level's ready work", () => {
    const tasks = [task("NAMED", { dependsOn: ["BASE"] }), task("BASE"), task("PLAIN")];
    const register = [recent("D-661", ["NAMED"])];
    const base: [string, object] = ["agent/queue/base", claimBy(OTHER, "BASE", 1)];
    expect(outcome(pick(tasks, { claimant: ME, register, branches: [base] }))).toEqual({ kind: "build", id: "PLAIN" });
    const ahead = pick(tasks, { claimant: ME, register, branches: [base, ["agent/queue/plain", claimBy(OTHER, "PLAIN", 1)]] });
    expect(ahead).toMatchObject({ kind: "build", task: { id: "NAMED" }, ahead: ["BASE"], priority: { level: "P1" } });
  });

  it("your own landing that waits for the landing slot hands out the lower-level work instead (3 Jan 2027)", () => {
    // ME built the P0 row, its pull request is green and ME lands it, but another session holds the landing slot.
    const tasks = [task("PLAIN"), p0("BROKEN")];
    const slot = { tipMs: NOW - 0.2 * HOUR, merged: false, markers: [{ verb: "Land claim", id: "ELSEWHERE", who: OTHER }] };
    const mine: [string, object][] = [["agent/queue/broken", claimBy(ME, "BROKEN", 1)]];
    const pr: [string, string][] = [["agent/queue/broken", "https://github.com/o/r/pull/9"]];
    // Ported: the WAIT used to be the answer here even though the P2 row PLAIN is eligible. It no longer is - the
    // session takes PLAIN and the landing is handed back the moment the slot frees (the assertion below).
    const waiting = pick(tasks, { claimant: ME, branches: [...mine, ["agent/queue/landing", slot]], prs: pr, prCi: [["agent/queue/broken", "green"]] });
    expect(waiting).toMatchObject({ kind: "build", task: { id: "PLAIN" } });
    expect(pick([p0("BROKEN")], { claimant: ME, branches: [...mine, ["agent/queue/landing", slot]], prs: pr, prCi: [["agent/queue/broken", "green"]] }))
      .toMatchObject({ kind: "wait", landing: true, holder: OTHER });
    // With the slot free, the landing is handed back before the P2 build.
    expect(pick(tasks, { claimant: ME, branches: mine, prs: pr, prCi: [["agent/queue/broken", "green"]] }))
      .toMatchObject({ kind: "continue", of: "land", task: { id: "BROKEN" }, priority: { level: "P0" } });
  });

  it("writes a parked dependency's packet before its dependent is built ahead", () => {
    const tasks = [task("NEEDS", { dependsOn: ["PACKET"] }), task("PACKET", { status: "architect", packet: null })];
    expect(outcome(pick(tasks, { claimant: ME }))).toEqual({ kind: "architect", id: "PACKET" });
  });

  it("a red lower-level row never holds a P0 lane-mate, and a red P0 row holds its lane whatever the array order", () => {
    const redReport = (id: string) => [{ id, status: "red", who: OTHER, at: NOW - HOUR / 2, note: "its tests fail" }];
    const lower = [task("RED", { lane: "shared" }), p0("BROKEN", { lane: "shared" })];
    const lowerRed = pick(lower, { claimant: ME, branches: [["agent/queue/red", claimBy(OTHER, "RED", 1)]], reports: redReport("RED") });
    expect(outcome(lowerRed)).toEqual({ kind: "build", id: "BROKEN" });
    const higher = [task("PLAIN", { lane: "shared" }), p0("BROKEN", { lane: "shared" })];
    const higherRed = pick(higher, { claimant: ME, branches: [["agent/queue/broken", claimBy(OTHER, "BROKEN", 1)]], reports: redReport("BROKEN") });
    expect(higherRed).toMatchObject({ kind: "wait", gate: "BROKEN" });
  });

  it("--task hands only the named row and says its level, but never over a higher level that is claimable", () => {
    // This test used to pin the opposite: a named P2 handed out while a P0 row sat claimable. That is the leak the
    // owner reported on 21 Dec 2026 - "No p0 then p1 then p2" - so the expectation is now the refusal, with the
    // higher row named, and the hand-out still happens once nothing above the row is claimable.
    expect(pick([task("PLAIN"), p0("BROKEN")], { only: "PLAIN" })).toMatchObject({
      kind: "ineligible", task: { id: "PLAIN" }, takeInstead: { id: "BROKEN", level: "P0" },
    });
    const held = pick([task("PLAIN"), p0("BROKEN")], { only: "PLAIN", branches: [["agent/queue/broken", claimBy(OTHER, "BROKEN")]] });
    expect(held).toMatchObject({ kind: "build", task: { id: "PLAIN" }, priority: { level: "P2", rule: "other base and v1 work" } });
  });

  it("says the level and its rule on every hand-out, the red-main fix included", () => {
    expect(pick([p0("BROKEN")]).priority).toEqual({ level: "P0", rule: 'title starts with "P0"' });
    const red = pick([task("PLAIN")], { ci: { state: "red", sha: "c".repeat(40), url: "https://ci/run/2" } });
    expect(red).toMatchObject({ kind: "fix-main", priority: { level: "P0", rule: "red main" } });
  });

  it("leaves a queue with one level exactly as it was handed out before", () => {
    const tasks = [task("A"), task("B", { dependsOn: ["A"] }), task("C")];
    expect(outcome(pick(tasks))).toEqual({ kind: "build", id: "A" });
    expect(outcome(pick(tasks, { claimant: ME, branches: [["agent/queue/a", claimBy(OTHER, "A", 1)]] }))).toEqual({ kind: "build", id: "C" });
    expect(pick(tasks, { claimant: ME, branches: [["agent/queue/a", claimBy(OTHER, "A", 1)], ["agent/queue/c", claimBy(OTHER, "C", 1)]] }))
      .toMatchObject({ kind: "build", task: { id: "B" }, ahead: ["A"] });
  });
});

describe("the board and the pick show the level (D-509, board)", () => {
  const later = laterRowsOf(roadmap([], ["LATER"]));
  const register = [recent("D-670", ["NAMED"])];
  const tasks = [task("SHIPPED", { status: "done" }), task("LATER"), task("PLAIN"), task("NAMED"), p0("BROKEN")];
  const board = () => statusBoard({ tasks, branches: new Map(), openPrs: new Map(), now: NOW, register, later });

  it("puts the level and its rule on every open row, and none on a done row", () => {
    expect(board().map(r => [r.id, r.priority ?? null, r.priorityRule ?? null])).toEqual([
      ["SHIPPED", null, null],
      ["LATER", "P3", "v1.1 or v2 in the roadmap"],
      ["PLAIN", "P2", "other base and v1 work"],
      ["NAMED", "P1", `named by D-670 (${dayOf(NOW - 2 * DAY)})`],
      ["BROKEN", "P0", 'title starts with "P0"'],
    ]);
  });

  it("--status prints a count per level at the top and the level with its rule on each open row", () => {
    const text = renderBoard(board());
    const lines = text.split("\n");
    expect(lines[1]).toBe("Priority (D-509): P0 1 · P1 1 · P2 1 · P3 1 open. The highest level with eligible work is handed out first; first in, first out inside a level.");
    expect(lines.find(l => l.includes("BROKEN — "))).toContain(' · Tier 2 · P0 (title starts with "P0") · ');
    expect(lines.find(l => l.includes("LATER — "))).toContain(" · P3 (v1.1 or v2 in the roadmap) · ");
    expect(lines.find(l => l.includes("SHIPPED — "))).not.toMatch(/ · P[0-3] \(/);
  });

  it("the short board every claim prints carries the same count, and stays short", () => {
    const text = renderBoardSummary(board());
    expect(text).toContain("Priority (D-509): P0 1 · P1 1 · P2 1 · P3 1 open.");
    expect(text.split("\n").length).toBeLessThan(10);
    // Rows without a level (a board built before D-509, a test fixture) print no count line.
    expect(renderBoardSummary([{ id: "A", title: "a", tier: 2, state: "todo", health: "open" }])).not.toContain("Priority (D-509)");
  });

  it("--claim prints the level and the rule of the task it hands out, right under its NEXT line", () => {
    const got = pick(tasks, { register, later });
    const lines = renderPick(got, { who: ME, date: "2026-12-10", claimed: false }).split("\n");
    const at = lines.findIndex(l => l.startsWith("NEXT: BUILD BROKEN"));
    expect(at).toBeGreaterThanOrEqual(0);
    expect(lines[at + 1]).toBe('Priority P0 (title starts with "P0"). The picker hands out the highest level with eligible work first: P0, then P1, P2, P3 (D-509).');
    // A pick with no level (a wait, nothing to pick) prints no priority line.
    expect(renderPick({ kind: "none", skipped: [] }, { who: ME, date: "2026-12-10", claimed: false })).not.toContain("Priority P");
  });
});

describe("the later rows are read from docs/plans/ROADMAP-versions.md (D-509 (1), P3)", () => {
  it("takes every row in the v1.1 and v2 tables: chains, alternatives, lists and prefixes", () => {
    const later = laterRowsOf(roadmap(
      ["ALERTS-contracts → ALERTS-migration → ALERTS-backend / ALERTS-ui → ALERTS-referrer-joins", "`D-048-K-*` and D-048-dark-mode"],
      ["SKIPPY-fix, SKIPPY-3, SKIPPY-6", "GROUP-*", "Referrer priority plan (D-196), company claim (D-107)"],
    ));
    for (const id of ["ALERTS-contracts", "ALERTS-migration", "ALERTS-backend", "ALERTS-ui", "ALERTS-referrer-joins", "D-048-dark-mode", "SKIPPY-fix", "SKIPPY-3", "SKIPPY-6"]) {
      expect(isLaterRow(later, id), id).toBe(true);
    }
    expect(isLaterRow(later, "D-048-K-kit")).toBe(true);
    expect(isLaterRow(later, "GROUP-claim")).toBe(true);
    // Not a row: the other versions, a table under the specs heading, a decision quoted in brackets, plain words.
    for (const id of ["BASE-row", "V1-row", "SPEC-row", "SPEC-table-row", "D-196", "D-107", "Row", "GROUPS", "D-048-p3"]) {
      expect(isLaterRow(later, id), id).toBe(false);
    }
  });

  it("reads nothing from a missing or empty file", () => {
    for (const text of [null, undefined, "", "# ROADMAP\n\nNo tables yet.\n"]) {
      const later = laterRowsOf(text as string);
      expect(isLaterRow(later, "ANY-row")).toBe(false);
    }
    expect(isLaterRow(null, "ANY-row")).toBe(false);
  });

  it("finds rows in the live roadmap file", () => {
    const later = laterRowsOf(readFileSync(path.join(root, "docs/plans/ROADMAP-versions.md"), "utf8"));
    expect(later.ids.size).toBeGreaterThanOrEqual(5);
    expect(later.ids.has("Row")).toBe(false);
  });
});

describe("auto-land takes the highest level first (D-509, D-371)", () => {
  it("orders the green pull requests by level, keeping board order inside a level", () => {
    const tasks = [task("PLAIN-1"), p0("BROKEN"), task("NAMED"), task("PLAIN-2")];
    const row = (id: string, number: number, priority?: string) =>
      ({ id, state: "pr-green", health: "green", pr: `https://github.com/o/r/pull/${number}`, quietHours: 0, ...(priority ? { priority } : {}) });
    const rows = [row("PLAIN-1", 1, "P2"), row("BROKEN", 2, "P0"), row("NAMED", 3, "P1"), row("PLAIN-2", 4, "P2")];
    const prCi = new Map(tasks.map(t => [t.branch, { state: "green", sha: "a".repeat(40) }]));
    expect(autoLandCandidates({ rows, tasks, prCi }).map(c => c.id)).toEqual(["BROKEN", "NAMED", "PLAIN-1", "PLAIN-2"]);
    // Rows that carry no level keep the board's order, as before.
    expect(autoLandCandidates({ rows: rows.map(({ priority, ...rest }) => rest), tasks, prCi }).map(c => c.id)).toEqual(["PLAIN-1", "BROKEN", "NAMED", "PLAIN-2"]);
  });
});

describe("the live queue (docs/plans/rows/)", () => {
  const real = readRowRegister(path.join(root, "docs/plans/rows"));
  const register = parseDecisionRegister(readFileSync(path.join(root, "docs/DECISIONS.md"), "utf8"));
  const later = laterRowsOf(readFileSync(path.join(root, "docs/plans/ROADMAP-versions.md"), "utf8"));

  it("gives every open row exactly one level and the rule that set it", () => {
    const found = computePriorities({ tasks: real.tasks, register, later, now: NOW });
    const open = real.tasks.filter((t: Row) => t.status !== "done");
    expect([...found.keys()].sort()).toEqual(open.map((t: Row) => t.id).sort());
    for (const [id, p] of found) {
      expect(PRIORITY_LEVELS, id).toContain(p.level);
      expect(p.rule, id).toBeTruthy();
    }
    for (const t of open) if (/^P0(?![A-Za-z0-9])/.test(t.title)) expect(found.get(t.id)?.level, t.id).toBe("P0");
    const counts = priorityCounts(found.values());
    expect(counts.P0 + counts.P1 + counts.P2 + counts.P3).toBe(open.length);
  });
});

describe("the picker reads the roadmap with the list (D-509, CLI)", () => {
  const CLI = fileURLToPath(new URL("./next-task.mjs", import.meta.url));

  function fixture() {
    const dir = mkdtempSync(path.join(os.tmpdir(), "picker-priority-cli-"));
    const work = path.join(dir, "work"), remote = path.join(dir, "origin.git"), mock = path.join(dir, "mock.mjs");
    mkdirSync(path.join(work, "docs/plans"), { recursive: true });
    const git = (...args: string[]) => execFileSync("git", args, { cwd: work, encoding: "utf8", stdio: "pipe" }).trim();
    execFileSync("git", ["init", "--bare", remote], { stdio: "pipe" });
    git("init", "-b", "main");
    git("config", "user.name", "Fixture");
    git("config", "user.email", "fixture@example.test");
    git("remote", "add", "origin", remote);
    const row = (id: string, extra: Record<string, unknown> = {}) => ({
      id, title: `${id} title`, row: id, packet: "docs/plans/test.md", tier: 2, lane: id,
      branch: `agent/queue/${id.toLowerCase()}`, status: "todo", dependsOn: [], syncedTo: "D-001", owns: [`scripts/${id}.mjs`], ...extra,
    });
    writeFileSync(path.join(work, "docs/plans/test.md"), "# Fixture\n");
    writeFileSync(path.join(work, "docs/plans/ROADMAP-versions.md"), roadmap([], ["LATER"]));
    writeSplit({
      version: 1, repo: "o/r", tasks: [row("LATER"), row("PLAIN"), row("BROKEN", { title: "P0: sign-in is broken on live" })],
    }, path.join(work, "docs/plans/rows"));
    writeFileSync(path.join(work, "docs/DECISIONS.md"), [
      "# Decisions", "| ID | Date | Decision | Evidence | Notes | Status |",
      "|---|---|---|---|---|---|", "| D-001 | 2026-11-17 | Fixture | e | Affects tasks: none. | adopted |", "",
    ].join("\n"));
    git("add", "docs");
    git("commit", "-m", "fixture");
    git("push", "-u", "origin", "main");
    const head = git("rev-parse", "HEAD");
    writeFileSync(mock, `
const response = body => ({ ok: true, status: 200, json: async () => body });
globalThis.fetch = async input => {
  const url = String(input);
  if (url.includes('/runs?branch=main') && url.includes('/ci.yml/')) return response({ workflow_runs: [{
    status: 'completed', conclusion: 'success', head_sha: '${head}', updated_at: '2026-12-10T12:00:00Z' }] });
  if (url.includes('/pulls?state=open') || url.includes('/pulls?state=closed') || url.includes('/issues?')) return response([]);
  if (url.includes('/runs?')) return response({ workflow_runs: [] });
  if (url.includes('/git/ref/tags/')) return response({});
  if (url.startsWith('https://skipwait.me/')) return { ok: false, status: 503, text: async () => '' };
  throw Error('unexpected fetch: ' + url);
};
`);
    const run = (...args: string[]) => spawnSync(process.execPath, ["--import", mock, CLI, ...args], {
      cwd: work, encoding: "utf8", env: { ...process.env, NEXT_TASK_LIST_REF: "origin/main", NODE_USE_ENV_PROXY: "1", GH_TOKEN: "fixture-only" },
    });
    return { dir, run };
  }

  it("previews the P0 row first and prints the levels on --status, from the committed roadmap", () => {
    const { dir, run } = fixture();
    try {
      const preview = run("--as", ME);
      expect(preview.stderr + preview.stdout).toContain("NEXT: BUILD BROKEN — P0: sign-in is broken on live");
      expect(preview.stdout).toContain('Priority P0 (title starts with "P0").');
      expect(preview.stdout).toContain("Priority (D-509): P0 1 · P1 0 · P2 1 · P3 1 open.");
      expect(preview.status).toBe(0);
      const status = run("--status");
      expect(status.stdout).toContain("Priority (D-509): P0 1 · P1 0 · P2 1 · P3 1 open.");
      expect(status.stdout).toMatch(/LATER — LATER title · CTO · Tier 2 · P3 \(v1\.1 or v2 in the roadmap\)/);
      expect(status.stdout).toMatch(/BROKEN — P0: sign-in is broken on live · CTO · Tier 2 · P0 \(title starts with "P0"\)/);
      expect(status.status).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});

describe("a named row never beats the order (D-509, owner Dec 21 2026: \"No p0 then p1 then p2\")", () => {
  it("refuses --task on a P2 row while a P0 row is claimable, and names the P0 to take instead", () => {
    const tasks = [p0("URGENT"), task("LATER")];
    const picked = pick(tasks, { only: "LATER" });
    expect(picked.kind).toBe("ineligible");
    expect(picked.task?.id).toBe("LATER");
    expect((picked as { takeInstead?: unknown }).takeInstead).toEqual({ id: "URGENT", level: "P0" });
    expect(String((picked as { reason?: string }).reason)).toContain("URGENT");
    expect(String((picked as { reason?: string }).reason)).toContain("P2");
  });

  it("refuses --task on a P1 row while a P0 row is claimable", () => {
    const tasks = [p0("URGENT"), task("MID")];
    const picked = pick(tasks, { only: "MID", register: [recent("D-600", ["MID"])] });
    expect(picked.kind).toBe("ineligible");
    expect((picked as { takeInstead?: unknown }).takeInstead).toEqual({ id: "URGENT", level: "P0" });
  });

  it("hands the named P2 row out once every P0 and P1 row is not claimable", () => {
    const tasks = [p0("HELD"), task("LATER")];
    const picked = pick(tasks, { only: "LATER", branches: [["agent/queue/held", claimBy(OTHER, "HELD")]] });
    expect(picked.kind).toBe("build");
    expect(picked.task?.id).toBe("LATER");
  });

  it("still hands out a named P0 row, and a P2 row named while no higher row exists", () => {
    const tasks = [p0("URGENT"), task("LATER")];
    expect(pick(tasks, { only: "URGENT" }).task?.id).toBe("URGENT");
    expect(pick([task("ONLY")], { only: "ONLY" }).task?.id).toBe("ONLY");
  });
});
