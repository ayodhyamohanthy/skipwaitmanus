// @vitest-environment node
// PICKER-landing-wait-fallthrough (D-200): a pending landing that cannot start because another session holds the
// landing slot no longer ends pass 1. The claimant is handed the next eligible work instead (overlapping files too,
// D-314/D-315); the slot is never touched, no concurrent landing is handed out, and with nothing else eligible the
// answer is an honest WAIT naming the slot holder. An own LAND still waiting on the slot stays a wait.
import { describe, expect, it } from "vitest";
import { pickNextTask } from "./nextTaskCore.mjs";

const NOW = Date.parse("2026-11-06T22:00:00+05:30");
const HOUR = 3_600_000;
const green = { state: "green", sha: "a".repeat(40), url: "https://ci/run/1" };

type Marker = { verb: string; id: string; who: string; verdict?: string };
type Branch = { tipSha?: string; tipMs: number; merged: boolean; markers: Marker[] };
const task = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  title: `${id} title`,
  row: id,
  packet: "docs/plans/FND-1-toolchain-and-test-collection.md",
  tier: 2,
  lane: id.toLowerCase(),
  branch: `agent/queue/${id.toLowerCase()}`,
  status: "todo",
  dependsOn: [] as string[],
  owns: [`scripts/${id.toLowerCase()}.mjs`],
  ...extra,
});

const BUILDER = "DeepSeek · b1";
const HOLDER = "Kimi · s1"; // holds the landing slot
const ME = "Hark · me1";

// A Tier 2 task built by BUILDER, idle for 3 hours, with a green open pull request: its next stage is LAND.
const built = (id: string, hoursAgo = 3): [string, Branch] => [`agent/queue/${id.toLowerCase()}`, { tipSha: "a".repeat(40), tipMs: NOW - hoursAgo * HOUR, merged: false, markers: [{ verb: "Claim", id, who: BUILDER }] }];
const pr = (id: string): [string, string] => [`agent/queue/${id.toLowerCase()}`, `https://github.com/o/r/pull/${id.length + 100}`];
const slotHeld = (id = "Z", who = HOLDER, hoursAgo = 0.1): [string, Branch] => ["agent/queue/landing", { tipSha: "a".repeat(40), tipMs: NOW - hoursAgo * HOUR, merged: false, markers: [{ verb: "Land claim", id, who }] }];

const pick = (tasks: ReturnType<typeof task>[], opts: {
  branches?: [string, Branch][];
  prs?: [string, string][];
  prCi?: [string, string][];
  mainCi?: { state: string; sha?: string; url?: string };
  claimant?: string;
}) => pickNextTask({
  tasks,
  mainCi: opts.mainCi ?? green,
  branches: new Map(opts.branches ?? []),
  openPrs: new Map(opts.prs ?? []),
  prCi: new Map((opts.prCi ?? []).map(([b, state]) => [b, { state, ...(state === "green" ? { sha: "a".repeat(40) } : {}) }])),
  mergedHeads: new Map(),
  reports: [],
  now: NOW,
  claimant: opts.claimant ?? ME,
  avoid: new Set(),
  register: null,
});

const greenPr = (id: string): [string, string] => [`agent/queue/${id.toLowerCase()}`, "green"];

describe("PICKER-landing-wait-fallthrough", () => {
  it("control: with the slot free, the pending green pull request L is handed out as a LAND", () => {
    expect(pick([task("L"), task("N")], { branches: [built("L")], prs: [pr("L")], prCi: [greenPr("L")] }))
      .toMatchObject({ kind: "land", task: { id: "L" } });
  });

  it("slot held by another session: the pending landing L does not end pass 1; disjoint eligible N is built", () => {
    const result = pick([task("L"), task("N")], { branches: [built("L"), slotHeld()], prs: [pr("L")], prCi: [greenPr("L")] });
    expect(result).toMatchObject({ kind: "build", task: { id: "N" } });
    expect(result).not.toHaveProperty("holds");
  });

  it("never hands a concurrent landing: two pending landings and a held slot still pass over both", () => {
    const result = pick([task("L"), task("L2"), task("N")], {
      branches: [built("L"), built("L2"), slotHeld()],
      prs: [pr("L"), pr("L2")],
      prCi: [greenPr("L"), greenPr("L2")],
    });
    expect(result).toMatchObject({ kind: "build", task: { id: "N" } });
    expect(result.kind).not.toBe("land");
  });

  it("other pending work below the blocked landing (a red pull request to make green) is handed out", () => {
    const result = pick([task("L"), task("G")], {
      branches: [built("L"), built("G", 5), slotHeld()],
      prs: [pr("L"), pr("G")],
      prCi: [greenPr("L"), ["agent/queue/g", "red"]],
    });
    expect(result).toMatchObject({ kind: "green", task: { id: "G" } });
  });

  it("control: nothing else eligible returns an honest WAIT naming the slot holder, the landing and the reason", () => {
    expect(pick([task("L")], { branches: [built("L"), slotHeld("Z")], prs: [pr("L")], prCi: [greenPr("L")] }))
      .toMatchObject({ kind: "wait", landing: true, holder: HOLDER, task: "Z", reason: expect.stringContaining(HOLDER) });
  });

  it("D-314/D-315/D-399: a same-files task is built naming the overlap, a dependent only ahead, a same-lane task too", () => {
    const opts = { branches: [built("L"), slotHeld()] as [string, Branch][], prs: [pr("L")] as [string, string][], prCi: [greenPr("L")] as [string, string][] };
    const F = task("F", { lane: "f", owns: ["scripts/l.mjs"] });
    const D = task("D", { dependsOn: ["L"] });
    const S = task("S", { lane: "l", owns: [] });
    // D-399: the same-lane S is free now and comes first (oldest first); without it F is built naming the overlap.
    expect(pick([task("L"), D, S, F], opts)).toMatchObject({ kind: "build", task: { id: "S" } });
    expect(pick([task("L"), D, F], opts)).toMatchObject({ kind: "build", task: { id: "F" }, overlaps: ["L"] });
    // Free work comes before work ahead of a dependency: S first, and D is built ahead only when nothing else is free.
    expect(pick([task("L"), D, S], opts)).toMatchObject({ kind: "build", task: { id: "S" } });
    expect(pick([task("L"), D], opts)).toMatchObject({ kind: "build", task: { id: "D" }, ahead: ["L"] });
    // D-399: a busy lane no longer holds a build; the landing still waits for the slot and is never handed.
    expect(pick([task("L"), S], opts)).toMatchObject({ kind: "build", task: { id: "S" } });
  });

  it("D-315: work with no declared owns is handed out too; it names no overlap", () => {
    const result = pick([task("L"), task("U", { owns: undefined })], { branches: [built("L"), slotHeld()], prs: [pr("L")], prCi: [greenPr("L")] });
    expect(result).toMatchObject({ kind: "build", task: { id: "U" } });
    expect(result).not.toHaveProperty("overlaps");
  });

  it("D-314/D-315: work whose owns overlap the pending landing's is handed out, naming the overlap; the landing is not", () => {
    const result = pick([task("L"), task("O", { lane: "o", owns: ["scripts/l.mjs"] })], { branches: [built("L"), slotHeld()], prs: [pr("L")], prCi: [greenPr("L")] });
    expect(result).toMatchObject({ kind: "build", task: { id: "O" }, overlaps: ["L"] });
  });

  it("D-324: red main holds every landing, never the branch work: N is built, L is not landed, and alone it is the wait", () => {
    const opts = { branches: [built("L")] as [string, Branch][], prs: [pr("L")] as [string, string][], prCi: [greenPr("L")] as [string, string][], mainCi: { state: "running-after-red" } };
    const result = pick([task("L"), task("N")], opts);
    expect(result).toMatchObject({ kind: "build", task: { id: "N" }, mainRedNote: true });
    // With the slot free and main green L would be a LAND (the control above); under red main it is never handed out.
    expect(pick([task("L")], opts)).toMatchObject({ kind: "wait", mainRed: true });
    expect(pick([task("L"), task("N")], { ...opts, branches: [built("L"), slotHeld()] })).toMatchObject({ kind: "build", task: { id: "N" } });
  });

  it("keeps blocked-lane holds: a red task above the landing still holds its own lane while N is handed out", () => {
    const result = pick([task("R"), task("R2", { lane: "r" }), task("L"), task("N")], {
      branches: [built("R", 0.5), built("L"), slotHeld()],
      prs: [pr("R"), pr("L")],
      prCi: [["agent/queue/r", "red"], greenPr("L")],
    });
    expect(result).toMatchObject({ kind: "build", task: { id: "N" } });
    expect(JSON.stringify(result)).not.toContain('"id":"R2"');
  });

  it("an own LAND waiting on the slot falls through to N like everyone else's, and is the wait only when nothing is eligible (3 Jan 2027)", () => {
    // Ported: this used to assert the WAIT with N sitting eligible beside it, which is the shape that sent a live run
    // to a CEO review for 24 minutes. The own landing now behaves as another session's landing already did: N is built,
    // the slot is untouched, and with nothing else eligible the wait naming the holder is unchanged (the case below).
    const own: [string, Branch] = ["agent/queue/m", { tipSha: "a".repeat(40), tipMs: NOW - 3 * HOUR, merged: false, markers: [{ verb: "Claim", id: "M", who: ME }] }];
    expect(pick([task("M"), task("N")], { branches: [own, slotHeld()], prs: [pr("M")], prCi: [greenPr("M")] }))
      .toMatchObject({ kind: "build", task: { id: "N" } });
    expect(pick([task("M")], { branches: [own, slotHeld()], prs: [pr("M")], prCi: [greenPr("M")] }))
      .toMatchObject({ kind: "wait", landing: true, holder: HOLDER });
  });

  it("D-315: own unfinished work ranked below a pending landing that waits for the slot is continued, not a wait", () => {
    const own: [string, Branch] = ["agent/queue/m", { tipSha: "a".repeat(40), tipMs: NOW - 0.2 * HOUR, merged: false, markers: [{ verb: "Claim", id: "M", who: ME }] }];
    expect(pick([task("L"), task("M"), task("N")], { branches: [built("L"), own, slotHeld()], prs: [pr("L")], prCi: [greenPr("L")] }))
      .toMatchObject({ kind: "continue", task: { id: "M" } });
  });

  it("the quiet slot (idle past the landing timeout) is not a wait: the pending landing is handed out as before", () => {
    expect(pick([task("L"), task("N")], { branches: [built("L"), slotHeld("Z", HOLDER, 5)], prs: [pr("L")], prCi: [greenPr("L")] }))
      .toMatchObject({ kind: "land", task: { id: "L" } });
  });
});
