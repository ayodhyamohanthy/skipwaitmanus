// @vitest-environment node
// D-50000000000000000000000000 / PICKER-verify-wait-until: a row waiting on a known future UTC readback says so
// with waitUntil; the picker skips it until then, holds no lane or dependent, and --status shows the wait.
import { describe, expect, it } from "vitest";
import { pickNextTask, statusBoard, validateAssignments } from "./nextTaskCore.mjs";
import { renderBoard } from "./nextTaskText.mjs";

const NOW = Date.parse("2026-12-31T16:00:00Z");
const HOUR = 3_600_000;
const green = { state: "green", sha: "a".repeat(40), url: "https://ci/run/1" };
const FUTURE = new Date(NOW + 11 * HOUR).toISOString().replace(".000Z", "Z");
const PAST = new Date(NOW - HOUR).toISOString().replace(".000Z", "Z");
const task = (id: string, extra: Record<string, unknown> = {}) => ({
  id, title: `${id} title`, row: id, packet: "docs/plans/PICKER-verify-wait-until.md",
  tier: 2, lane: id, branch: `agent/queue/${id.toLowerCase()}`, status: "todo", dependsOn: [] as string[], ...extra,
});
const pick = (tasks: ReturnType<typeof task>[]) =>
  pickNextTask({
    tasks, mainCi: green, branches: new Map(), openPrs: new Map(), prCi: new Map(),
    reports: [], mergedHeads: new Map(), prFacts: new Map(), now: NOW, claimant: null, register: [],
  });
const pickedId = (tasks: ReturnType<typeof task>[]) => {
  const outcome = pick(tasks);
  return "task" in outcome ? outcome.task.id : null;
};

describe("waitUntil (D-50000000000000000000000000, PICKER-verify-wait-until)", () => {
  it("skips a row whose waitUntil is in the future, names the time, and hands the next eligible row", () => {
    expect(pickedId([task("A", { waitUntil: FUTURE }), task("B")])).toBe("B");
    const none = pick([task("A", { waitUntil: FUTURE })]);
    expect(none.kind).toBe("none");
    expect(none.kind === "none" && none.skipped.find(entry => entry.id === "A")?.reason).toContain(FUTURE);
  });

  it("hands the same row normally once waitUntil is in the past or absent", () => {
    expect(pickedId([task("A", { waitUntil: PAST }), task("B")])).toBe("A");
    expect(pickedId([task("A"), task("B")])).toBe("A");
  });

  it("holds no lane while it waits, and a dependent keeps only its ordinary dependency wait", () => {
    expect(pickedId([task("A", { waitUntil: FUTURE, lane: "shared" }), task("B", { lane: "shared" })])).toBe("B");
    const none = pick([task("A", { waitUntil: FUTURE }), task("B", { dependsOn: ["A"] })]);
    expect(none.kind).toBe("none");
    expect(none.kind === "none" && none.skipped.find(entry => entry.id === "B")?.reason).toBe("waits for A");
  });

  it("shows waits until the time on --status and returns to todo after it", () => {
    const board = statusBoard({ tasks: [task("A", { waitUntil: FUTURE }), task("B")], branches: new Map(), openPrs: new Map(), reports: [], now: NOW });
    const rowA = board.find(row => row.id === "A");
    expect(rowA?.state).toBe(`waits until ${FUTURE}`);
    expect(rowA?.health).toBe("open");
    expect(renderBoard(board)).toContain(`waits until ${FUTURE}`);
    const after = statusBoard({ tasks: [task("C", { waitUntil: PAST })], branches: new Map(), openPrs: new Map(), reports: [], now: NOW });
    expect(after.find(row => row.id === "C")?.state).toBe("todo");
  });

  it("validates waitUntil as a strict UTC ISO-8601 instant", () => {
    const doc = (waitUntil: unknown) => ({ version: 1, repo: "owner/name", tasks: [task("A", { waitUntil })] });
    const errors = (waitUntil: unknown) => validateAssignments(doc(waitUntil), () => true, []);
    expect(errors(FUTURE)).toEqual([]);
    expect(errors(PAST)).toEqual([]);
    expect(errors("tomorrow").some(error => error.includes("waitUntil"))).toBe(true);
    expect(errors("2027-01-01 03:00:00").some(error => error.includes("waitUntil"))).toBe(true);
    expect(errors("2027-01-01T03:00:00+05:30").some(error => error.includes("waitUntil"))).toBe(true);
    expect(errors(123).some(error => error.includes("waitUntil"))).toBe(true);
  });
});
