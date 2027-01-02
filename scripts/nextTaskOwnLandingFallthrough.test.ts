// @vitest-environment node
// PICKER-own-landing-fallthrough (owner, 3 Jan 2027: "Why are the agents ending like this"). A session whose own
// pull request is green and waiting to land, while another session holds the landing slot, used to be answered with
// the slot WAIT. The picker then handed it the CEO review, and the run ended after 24 minutes with no code changed.
// The wait is now the last-resort answer: the session takes the next eligible row and the landing is handed back as
// soon as the slot frees, the same way a red main already lets a session build instead of landing (D-324).
//
// The second half is the other ending: a row held by a lane that is no longer running. A claim that has not moved in
// 2 hours is free (D-085), and the picker must hand that row out rather than answer "nothing to pick".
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

const OTHER = "Kimi · s1";
const ME = "Codex · c1";

// ME's own row: built, idle for 3 hours, with a green open pull request, so its next stage is LAND.
const mineBuilt = (id: string): [string, Branch] => [
  `agent/queue/${id.toLowerCase()}`,
  { tipSha: "a".repeat(40), tipMs: NOW - 3 * HOUR, merged: false, markers: [{ verb: "Claim", id, who: ME }] },
];
const pr = (id: string): [string, string] => [`agent/queue/${id.toLowerCase()}`, `https://github.com/o/r/pull/${id.length + 100}`];
const greenPr = (id: string): [string, string] => [`agent/queue/${id.toLowerCase()}`, "green"];
// Another live session holding the landing slot: the marker is fresh (12 minutes), so the slot is not free.
const slotHeld = (id = "Z", who = OTHER, hoursAgo = 0.2): [string, Branch] => [
  "agent/queue/landing",
  { tipSha: "a".repeat(40), tipMs: NOW - hoursAgo * HOUR, merged: false, markers: [{ verb: "Land claim", id, who }] },
];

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

describe("PICKER-own-landing-fallthrough", () => {
  it("control: with the slot free the own green pull request is handed back as the landing", () => {
    expect(pick([task("M"), task("N")], { branches: [mineBuilt("M")], prs: [pr("M")], prCi: [greenPr("M")] }))
      .toMatchObject({ kind: "continue", of: "land", task: { id: "M" } });
  });

  it("slot held by another live session: the own landing no longer ends the pick, the next eligible row is built", () => {
    // The 3 Jan run: green pull request, slot held by another lane, a build row sitting open, and the session was
    // sent to a CEO review instead. It must get the build row.
    const result = pick([task("M"), task("N")], { branches: [mineBuilt("M"), slotHeld()], prs: [pr("M")], prCi: [greenPr("M")] });
    expect(result).toMatchObject({ kind: "build", task: { id: "N" } });
    expect(result).not.toHaveProperty("landing");
  });

  it("slot held and nothing else eligible: the honest wait naming the holder is still the answer", () => {
    expect(pick([task("M")], { branches: [mineBuilt("M"), slotHeld()], prs: [pr("M")], prCi: [greenPr("M")] }))
      .toMatchObject({ kind: "wait", landing: true, holder: OTHER, task: "Z", reason: expect.stringContaining(OTHER) });
  });

  it("red main outranks the slot wait: the build is handed out and the note says nothing lands", () => {
    const result = pick([task("M"), task("N")], {
      branches: [mineBuilt("M"), slotHeld()],
      prs: [pr("M")],
      prCi: [greenPr("M")],
      mainCi: { state: "red", sha: "c".repeat(40), url: "https://ci/red" },
    });
    expect(result.kind).not.toBe("land");
    expect(result.kind).not.toBe("wait");
    expect(["build", "fix-main"]).toContain(result.kind);
  });

  it("a row held by a lane that is no longer running is handed out, not answered with nothing to pick", () => {
    // D-085: a claim nobody pushed to and nobody heartbeated for 2 hours is free. The holder's last marker is 3 hours
    // old and its branch has not moved, so the picker must give ME the row.
    const deadLane: [string, Branch] = [
      "agent/queue/d",
      { tipSha: "b".repeat(40), tipMs: NOW - 3 * HOUR, merged: false, markers: [{ verb: "Claim", id: "D", who: OTHER }] },
    ];
    const result = pick([task("D")], { branches: [deadLane] });
    expect(result).not.toMatchObject({ kind: "none" });
    expect(result).not.toMatchObject({ kind: "ceo" });
    expect(result.task).toMatchObject({ id: "D" });
    expect(["takeover", "build", "continue"]).toContain(result.kind);
  });
});
