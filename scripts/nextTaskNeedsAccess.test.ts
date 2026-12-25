// @vitest-environment node
// D-1028 (owner, 21 Dec 2026): a row whose closure needs a credential or an admin session no agent holds is
// modelled as a blocker kind (needsAccess + needsAccessReason) rather than remembered. The picker ranks it
// owner-held for hand-out purposes, says what it waits for, keeps it open and counted, and hands it out
// again once the field is cleared with no other change.
import { readFileSync } from "node:fs";
import { readRowRegister } from "./nextTaskCore.mjs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { pickNextTask, statusBoard, validateAssignments } from "./nextTaskCore.mjs";
import { renderBoard, renderPick } from "./nextTaskText.mjs";

const root = path.resolve(__dirname, "..");
const NOW = Date.parse("2026-12-21T12:00:00Z");
const HOUR = 3_600_000;
const green = { state: "green", sha: "a".repeat(40), url: "https://ci/run/1" };
const ME = "Qwen 3 · aa11";

type Task = ReturnType<typeof task>;
const task = (id: string, extra: Record<string, unknown> = {}) => ({
  id, title: `${id} title`, row: id, packet: "docs/plans/PICKER-closure-needs-access.md",
  tier: 2, lane: id.toLowerCase(), branch: `agent/queue/${id.toLowerCase()}`, status: "todo", dependsOn: [] as string[], ...extra,
});
const claimBy = (who: string, id: string, hoursAgo = 0.5) =>
  ({ tipMs: NOW - hoursAgo * HOUR, tipSha: "a".repeat(40), merged: false, markers: [{ verb: "Claim", id, who }] });
type Opts = { branches?: [string, object][]; claimant?: string | null; only?: string; register?: object[] };
const pick = (tasks: Task[], opts: Opts = {}) =>
  pickNextTask({
    tasks, mainCi: green, branches: new Map(opts.branches ?? []), openPrs: new Map(), prCi: new Map(),
    reports: [], mergedHeads: new Map(), now: NOW, claimant: opts.claimant ?? null, register: opts.register ?? [],
    ...(opts.only ? { only: opts.only } : {}),
  });
const outcome = (picked: ReturnType<typeof pickNextTask>) =>
  ("task" in picked ? { kind: picked.kind, id: picked.task.id } : { kind: picked.kind, id: null });
const ctx = (who: string) => ({ who, date: "2026-12-21", claimed: false });
const needs = {
  needsAccess: "admin-session",
  needsAccessReason: "one admin session must request a code and read the row back; the owner holds it",
};
const exists = () => true;

describe("D-1028 needsAccess: the field and its validation", () => {
  it("accepts a row that names what its closure needs and who is expected to have it", () => {
    const doc = { version: 1, repo: "o/r", tasks: [task("A", needs)] };
    expect(validateAssignments(doc, exists)).toEqual([]);
  });

  it("refuses a kind without a reason, a reason without a kind, and blank or oversized values", () => {
    const errorsOf = (extra: Record<string, unknown>) =>
      validateAssignments({ version: 1, repo: "o/r", tasks: [task("A", extra)] }, exists).join("\n");
    expect(errorsOf({ needsAccess: "admin-session" })).toContain("needsAccess needs needsAccessReason");
    expect(errorsOf({ needsAccessReason: "the owner holds it" })).toContain("needsAccessReason needs needsAccess");
    expect(errorsOf({ needsAccess: "   ", needsAccessReason: "x" })).toContain("needsAccess must name what the closure needs");
    expect(errorsOf({ needsAccess: "a".repeat(81), needsAccessReason: "x" })).toContain("needsAccess must be at most 80 characters");
    expect(errorsOf({ needsAccess: "admin-session", needsAccessReason: "a".repeat(501) })).toContain("needsAccessReason must be at most 500 characters");
  });
});

describe("D-1028 needsAccess: owner-held for hand-out purposes", () => {
  it("is not handed out as ordinary work, and the pick says what it waits for", () => {
    const picked = pick([task("A", needs)]);
    expect(outcome(picked)).toEqual({ kind: "none", id: null });
    expect(picked).toMatchObject({ skipped: [{ id: "A", reason: `waits for ${needs.needsAccess}: ${needs.needsAccessReason}` }] });
    const text = renderPick(picked, ctx(ME));
    expect(text).toContain(`- A: waits for ${needs.needsAccess}: ${needs.needsAccessReason}`);
  });

  it("hands out the next eligible row instead of the needs-access one", () => {
    const picked = pick([task("A", needs), task("B")]);
    expect(outcome(picked)).toEqual({ kind: "build", id: "B" });
  });

  it("is handed out again once the field is cleared, with no other change", () => {
    const cleared = task("A");
    expect(outcome(pick([cleared]))).toEqual({ kind: "build", id: "A" });
    expect(outcome(pick([task("A", needs)]))).toEqual({ kind: "none", id: null });
  });

  it("is not built ahead when its dependency is unfinished, nor when it is parked at owner", () => {
    const withDep = task("A", { ...needs, dependsOn: ["D"] });
    const dep = task("D", { status: "done" });
    // D is done, so A is ordinary work and the field alone keeps it owner-held.
    expect(outcome(pick([withDep, dep]))).toEqual({ kind: "none", id: null });
    // An unfinished dependency would normally make A build-ahead work (D-315); needsAccess keeps it owner-held.
    expect(outcome(pick([task("A", { ...needs, dependsOn: ["OPEN"] }), task("OPEN", { status: "in-review" })]))).toEqual({ kind: "none", id: null });
    // A row parked at owner would normally be built ahead when nothing else is free (D-399).
    expect(outcome(pick([task("A", { ...needs, status: "owner" })]))).toEqual({ kind: "none", id: null });
  });

  it("--task on a needs-access row refuses it and says what it waits for", () => {
    const picked = pick([task("A", needs)], { only: "A" });
    expect(outcome(picked)).toEqual({ kind: "ineligible", id: "A" });
    expect(picked).toMatchObject({ reason: `waits for ${needs.needsAccess}: ${needs.needsAccessReason}` });
  });

  it("a holder does not continue it either", () => {
    const held = task("A", needs);
    const picked = pick([held], { branches: [["agent/queue/a", claimBy(ME, "A")]], claimant: ME });
    expect(outcome(picked)).toEqual({ kind: "none", id: null });
  });
});

describe("D-1028 needsAccess: the board keeps it open and names what it waits for", () => {
  it("shows the row as needs-access, owner-held, still counted, with its reason", () => {
    const tasks = [task("A", needs), task("B")];
    const rows = statusBoard({ tasks, branches: new Map(), openPrs: new Map(), now: NOW });
    const row = rows.find(r => r.id === "A");
    expect(row).toMatchObject({ state: "needs-access", health: "owner", needsAccess: needs.needsAccess, needsAccessReason: needs.needsAccessReason });
    // Still open and still counted: it keeps its priority level like any other open row.
    expect(row?.priority).toBeTruthy();
    const text = renderBoard(rows);
    expect(text).toContain(`needs ${needs.needsAccess}: ${needs.needsAccessReason}`);
    expect(text).toContain("waits for the owner");
  });
});

describe("D-1028 needsAccess: the live example carries the field", () => {
  it("P0-email-code-server names the admin session its closure needs", () => {
    const real = readRowRegister(path.join(root, "docs/plans/rows"));
    const row = real.tasks.find((t: { id: string }) => t.id === "P0-email-code-server");
    expect(row?.needsAccess).toBe("admin-session");
    expect(typeof row?.needsAccessReason).toBe("string");
    expect(row.needsAccessReason.length).toBeGreaterThan(0);
  });
});
