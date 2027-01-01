// @vitest-environment node
// PICKER-never-idle (owner, Dec 13 2026: "no matter what no waiting. every agent should have work"). The core picker
// keeps its honest answer; a named session that would have been told WAIT or NOTHING TO PICK gets the CEO review
// instead, with the hold attached. A STOP, a --task request and an unnamed preview keep the core answer, and nothing
// held (a landing on red main, the landing slot, a block) is handed out.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { pickNextTask } from "./nextTaskCore.mjs";
import { STAND_IN_FOCUS, neverIdle, standInFocus } from "./nextTaskStandIn.mjs";
import { renderPick } from "./nextTaskText.mjs";

const NOW = Date.parse("2026-12-13T09:00:00Z");
const HOUR = 3_600_000;
const green = { state: "green", sha: "a".repeat(40), url: "https://ci/main" };
type Marker = { verb: string; id: string; who: string };
type Branch = { tipSha?: string; tipMs: number; merged: boolean; markers: Marker[] };
const task = (id: string, extra: Record<string, unknown> = {}) => ({
  id, title: `${id} title`, row: id, packet: "docs/plans/FND-1-toolchain-and-test-collection.md", tier: 2,
  lane: id.toLowerCase(), branch: `agent/queue/${id.toLowerCase()}`, status: "todo", dependsOn: [] as string[],
  owns: [`scripts/${id.toLowerCase()}.mjs`], ...extra,
});
const ME = "Hark · me1";
const core = (tasks: ReturnType<typeof task>[], opts: { branches?: [string, Branch][]; prs?: [string, string][]; prCi?: [string, string][]; mainCi?: object; claimant?: string | null; only?: string } = {}) =>
  pickNextTask({
    tasks, mainCi: opts.mainCi ?? green, branches: new Map(opts.branches ?? []), openPrs: new Map(opts.prs ?? []),
    prCi: new Map((opts.prCi ?? []).map(([b, state]) => [b, { state, sha: "a".repeat(40) }])),
    mergedHeads: new Map(), reports: [], now: NOW, claimant: opts.claimant === undefined ? ME : opts.claimant,
    avoid: new Set(), register: null, ...(opts.only ? { only: opts.only } : {}),
  });
const built = (id: string): [string, Branch] => [`agent/queue/${id.toLowerCase()}`, { tipSha: "a".repeat(40), tipMs: NOW - 3 * HOUR, merged: false, markers: [{ verb: "Claim", id, who: "DeepSeek · b1" }] }];
const slotHeld: [string, Branch] = ["agent/queue/landing", { tipSha: "a".repeat(40), tipMs: NOW - 0.1 * HOUR, merged: false, markers: [{ verb: "Land claim", id: "Z", who: "Kimi · s1" }] }];
const busy = (id: string, who = "Qwen · q1"): [string, Branch] => [`agent/queue/${id.toLowerCase()}`, { tipMs: NOW - 0.1 * HOUR, merged: false, markers: [{ verb: "Claim", id, who }] }];
const text = (pick: object) => renderPick(pick, { who: ME, date: "2026-12-13", claimed: false, register: null });

describe("PICKER-never-idle", () => {
  it("the landing slot held and nothing else eligible: the CEO review, naming the slot holder, never WAIT", () => {
    const held = core([task("L")], { branches: [built("L"), slotHeld], prs: [["agent/queue/l", "https://pr/1"]], prCi: [["agent/queue/l", "green"]] });
    expect(held).toMatchObject({ kind: "wait", landing: true });
    const got = neverIdle(held, { claimant: ME });
    expect(got).toMatchObject({ kind: "ceo", standIn: { from: "wait" } });
    expect(got.standIn.held).toContain("Kimi · s1");
    const out = text(got);
    expect(out).toContain("NEXT: CEO REVIEW (D-085)");
    expect(out).toContain("Kimi · s1");
    expect(out).not.toContain("NEXT: WAIT");
  });

  it("main's CI running again after red: the CEO review, and the hold says nothing lands until main is green", () => {
    const held = core([task("A", { status: "owner", packet: null })], { mainCi: { state: "running-after-red" } });
    expect(held).toMatchObject({ kind: "wait", mainRed: true });
    const got = neverIdle(held, { claimant: ME });
    expect(got.kind).toBe("ceo");
    expect(got.standIn.held).toMatch(/Nothing lands while main is red/);
  });

  it("every task taken by other sessions: a named session gets the CEO review with the queue listed", () => {
    const pick = core([task("A"), task("B")], { branches: [busy("A"), busy("B", "GLM · g1")] });
    const got = neverIdle(pick, { claimant: ME });
    expect(got.kind).toBe("ceo");
    expect(text(got)).not.toMatch(/NEXT: (WAIT|NOTHING TO PICK)/);
  });

  it("NOTHING TO PICK becomes the CEO review for a named session", () => {
    const got = neverIdle({ kind: "none", skipped: [{ id: "A", reason: "claimed by Qwen · q1" }] }, { claimant: ME });
    expect(got).toMatchObject({ kind: "ceo", skipped: [{ id: "A" }], standIn: { from: "none" } });
    expect(text(got)).toContain("- A: claimed by Qwen · q1");
  });

  it("your own blocked task: push it, tell the owner, then the CEO review", () => {
    const got = neverIdle({ kind: "wait", own: true, gate: "A", blocked: true, work: "agent/queue/a", reason: "your task A is blocked" }, { claimant: ME });
    expect(got.kind).toBe("ceo");
    expect(got.standIn.held).toContain("Push your work on agent/queue/a");
  });

  it("real work, STOP, --task and an unnamed preview keep the core answer", () => {
    const build = core([task("A")]);
    expect(build.kind).toBe("build");
    expect(neverIdle(build, { claimant: ME })).toBe(build);
    const stop = { kind: "stop", reason: "GitHub answered 500" };
    expect(neverIdle(stop, { claimant: ME })).toBe(stop);
    const wait = { kind: "wait", reason: "x", gate: "A" };
    expect(neverIdle(wait, { claimant: ME, only: "A" })).toBe(wait);
    expect(neverIdle(wait, { claimant: null })).toBe(wait);
    expect(neverIdle(wait, { claimant: "  " })).toBe(wait);
  });

  it("the CEO review the core picker already gives is unchanged (no stand-in note)", () => {
    const ceo = { kind: "ceo", skipped: [] };
    expect(neverIdle(ceo, { claimant: ME })).toBe(ceo);
    expect(text(ceo)).toContain("Nothing is left for you");
  });

  it("each session keeps one focus within an hour, and sessions spread over the focus list", () => {
    const now = new Date(NOW);
    expect(standInFocus(ME, now)).toBe(standInFocus(ME, now));
    const seen = new Set(Array.from({ length: 64 }, (_, i) => standInFocus(`Session · s${i}`, now)));
    expect(seen.size).toBeGreaterThan(1);
  });

  it("one session visits all 8 focuses over 8 consecutive UTC hours", () => {
    const seen = new Set(Array.from({ length: 8 }, (_, h) => standInFocus(ME, new Date(NOW + h * HOUR))));
    expect(seen.size).toBe(STAND_IN_FOCUS.length);
  });

  it("two calls in the same UTC hour return the same focus, and another hour can return a different one", () => {
    expect(standInFocus(ME, new Date(NOW))).toBe(standInFocus(ME, new Date(NOW + 60_000)));
    expect(standInFocus(ME, new Date(NOW + HOUR))).not.toBe(standInFocus(ME, new Date(NOW)));
  });

  it("accepts the picker CLI's numeric epoch clock for none and held wait, with the same-hour and next-hour rule", () => {
    const focus = standInFocus(ME, NOW);
    expect(focus).toBe(standInFocus(ME, new Date(NOW)));
    const none = neverIdle({ kind: "none", skipped: [] }, { claimant: ME, now: NOW });
    expect(none).toMatchObject({ kind: "ceo", standIn: { from: "none", focus } });
    const held = neverIdle({ kind: "wait", landing: true, reason: "landing slot held by Kimi · s1" }, { claimant: ME, now: NOW });
    expect(held).toMatchObject({ kind: "ceo", standIn: { from: "wait", focus } });
    expect(text(none)).toContain(focus);
    expect(standInFocus(ME, NOW + 60_000)).toBe(focus);
    expect(standInFocus(ME, NOW + HOUR)).not.toBe(focus);
    expect(standInFocus(ME, NOW + HOUR)).toBe(standInFocus(ME, new Date(NOW + HOUR)));
  });

  it("one session visits all 8 focuses over 8 consecutive UTC hours with the CLI's numeric clock", () => {
    const seen = new Set(Array.from({ length: 8 }, (_, h) => standInFocus(ME, NOW + h * HOUR)));
    expect(seen.size).toBe(STAND_IN_FOCUS.length);
  });

  it("the default clock still works when no clock is passed", () => {
    expect(STAND_IN_FOCUS).toContain(standInFocus(ME));
    expect(neverIdle({ kind: "none" }, { claimant: ME }).standIn.focus).toBe(standInFocus(ME));
  });

  it("the CEO review text says a clean review lands nothing", () => {
    const ceo = { kind: "ceo", skipped: [] };
    expect(text(ceo)).toContain("If the review found nothing to register, unblock, re-sync or change, land nothing");
  });

  it("the picker CLI applies it to every pick it prints, with its own clock", () => {
    const src = readFileSync(new URL("./next-task.mjs", import.meta.url), "utf8");
    expect(src).toMatch(/const pick = neverIdle\(\s*pickNextTask\(/);
    expect(src).toContain("const now = Date.now();");
    expect(src).toContain("{ claimant: who, only: args.task, now }");
  });
});
