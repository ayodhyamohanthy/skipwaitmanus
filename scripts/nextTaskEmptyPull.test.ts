// PICKER-empty-landing, issue #3164 (docs/plans/PICKER-empty-landing.md).
// On Dec 18 2026 at 04:19 UTC the picker handed `Claude Code · db76` the task LAND GROUP-send for pull request
// #1666 ("built, but nobody has landed it for 2 hours"), the board read the row GREEN · pr-green, and auto-land had
// already queued it. GitHub reported changed_files: 0: every commit on the branch beyond main was a claim or takeover
// marker, a merge of main or an empty status commit. PICKER-empty-landing already proved that for a MERGED pull
// request; these tests pin the same rule for an OPEN one: it is handed out as a build takeover, never as LAND or MAKE
// GREEN, never reads pr-green, and is never queued by auto-land, with controls that keep a real pull request landing.
import { describe, expect, it } from "vitest";
import * as core from "./nextTaskCore.mjs";
import { renderPick } from "./nextTaskText.mjs";
import { autoLandCandidates } from "./autoLand.mjs";

const NOW = Date.parse("2026-12-18T04:30:00Z");
const HOUR = 3_600_000;
const SHA = "b".repeat(40);
const mainGreen = { state: "green", sha: "a".repeat(40), url: "https://ci/main" };
const ROW = "GROUP-send";
const BRANCH = "agent/queue/group-send";
const PR = "https://github.com/o/r/pull/1666";

const task = (extra: Record<string, unknown> = {}) => ({
  id: ROW, title: "Group send", row: ROW, packet: "docs/plans/GROUP-plan-split.md", tier: 2, lane: "group",
  branch: BRANCH, status: "todo", dependsOn: [] as string[], syncedTo: "D-001", ...extra,
});
// The loader's branch facts for #1666: markers, merges of main and empty status commits, so no commit changes a file.
const emptyBranch = (extra: Record<string, unknown> = {}) => ({
  tipMs: NOW - 3 * HOUR, tipSha: SHA, merged: false, work: false, noFileCommits: true,
  markerOnly: false, markers: [{ verb: "Claim", id: ROW, who: "Claude Code · db76" }], ...extra,
});
const workBranch = (extra: Record<string, unknown> = {}) => ({
  tipMs: NOW - 3 * HOUR, tipSha: SHA, merged: false, work: true, noFileCommits: false,
  markerOnly: false, markers: [{ verb: "Claim", id: ROW, who: "Claude Code · db76" }], ...extra,
});

type Opts = {
  branches?: [string, Record<string, unknown>][]; pr?: string | null; ci?: string | null;
  claimant?: string; task?: ReturnType<typeof task>;
};
const input = (opts: Opts = {}) => ({
  tasks: [opts.task ?? task()], mainCi: mainGreen,
  branches: new Map(opts.branches ?? [[BRANCH, emptyBranch()]]),
  openPrs: new Map(opts.pr === null ? [] : [[BRANCH, opts.pr ?? PR]]),
  prCi: new Map(opts.ci === null ? [] : [[BRANCH, { state: opts.ci ?? "green", sha: SHA }]]),
  mergedHeads: new Map(), reports: [], now: NOW, claimant: opts.claimant ?? "Claude Opus 5.5 · b967", register: [] as object[],
});
const pick = (opts: Opts = {}) => core.pickNextTask(input(opts) as any);
const ctx = { who: "Claude Opus 5.5 · b967", date: "2026-12-18", claimed: false };

describe("issue #3164: an open pull request that changes no file is never landed", () => {
  it("hands a quiet empty pull request out as a build takeover, never LAND", () => {
    const got = pick();
    expect(got).toMatchObject({ kind: "takeover", task: { id: ROW }, emptyPull: true });
    expect(got.why).toContain("changes no file");
    expect(renderPick(got, ctx)).toContain("AN EMPTY PULL REQUEST IS NOT THE BUILD (issue #3164)");
  });

  it("never hands it out as MAKE GREEN (a landing is one of them)", () => {
    const got = pick();
    expect(got.kind).not.toBe("land");
    expect(got.kind).not.toBe("green");
  });

  it("never shows it pr-green or pr-red on the board, so auto-land never queues it", () => {
    for (const ci of ["green", "red"]) {
      const i = input({ ci });
      const rows = core.statusBoard(i as any);
      expect(rows[0].state).not.toBe("pr-green");
      expect(rows[0].state).not.toBe("pr-red");
      expect(rows[0].health).not.toBe("green");
      expect(autoLandCandidates({ rows, tasks: i.tasks, prCi: i.prCi })).toEqual([]);
      // The branch facts alone already refuse it, and so does the board row when they are missing.
      expect(autoLandCandidates({ rows, tasks: i.tasks, prCi: i.prCi, branches: i.branches })).toEqual([]);
    }
  });

  it("tells its own builder to keep building, not to land", () => {
    const own = pick({ claimant: "Claude Code · db76" });
    expect(own).toMatchObject({ kind: "continue", of: "build", task: { id: ROW }, emptyPull: true });
    expect(renderPick(own, { ...ctx, who: "Claude Code · db76" })).toContain("AN EMPTY PULL REQUEST IS NOT THE BUILD (issue #3164)");
  });

  it("leaves an active builder's empty pull request alone", () => {
    const active = input({ claimant: "Kimi · k1", branches: [[BRANCH, emptyBranch({ tipMs: NOW - 0.5 * HOUR })]] });
    expect(core.pickNextTask(active as any)).not.toMatchObject({ task: { id: ROW } });
  });
});

describe("issue #3164 controls: a pull request that carries work lands as before", () => {
  it("still hands out LAND for a quiet branch whose commits change a file", () => {
    expect(pick({ branches: [[BRANCH, workBranch()]] })).toMatchObject({ kind: "land", task: { id: ROW }, pr: PR });
  });

  it("still shows that pull request pr-green and still lets auto-land queue it", () => {
    const i = input({ branches: [[BRANCH, workBranch()]] });
    const rows = core.statusBoard(i as any);
    expect(rows[0]).toMatchObject({ state: "pr-green", health: "green" });
    expect(rows[0].emptyPull).toBeUndefined();
    expect(autoLandCandidates({ rows, tasks: i.tasks, prCi: i.prCi, branches: i.branches })).toMatchObject([{ id: ROW, number: 1666 }]);
  });

  it("keeps today's LAND when the branch facts are unknown (no commits read)", () => {
    // A failed or empty read lists no commit: unknown is never proof of emptiness.
    expect(pick({ branches: [[BRANCH, emptyBranch({ noFileCommits: false })]] })).toMatchObject({ kind: "land", task: { id: ROW } });
    expect(pick({ branches: [[BRANCH, { tipMs: NOW - 3 * HOUR, tipSha: SHA, merged: false }]] })).toMatchObject({ kind: "land", task: { id: ROW } });
  });

  it("keeps a docs-only status pull request on its own D-412 path", () => {
    // statusOnly is decided from the tip's changed paths; an empty pull request is the stronger case and takes it first.
    const got = pick({ task: task({ owns: ["server/db.ts", "docs/plans/GROUP-plan-split.md"] }) });
    expect(got).toMatchObject({ kind: "takeover", emptyPull: true });
  });

  it("does not let an empty pull request make a dependency about-to-land for a draft refresh", () => {
    const dep = task({ id: "GROUP-dep", row: "GROUP-dep", branch: "agent/queue/group-dep" });
    const draft = task({ id: "GROUP-draft", row: "GROUP-draft", branch: "agent/queue/group-draft", dependsOn: ["GROUP-dep"] });
    const depBranch = (empty: boolean) => ({
      ...(empty ? emptyBranch({ tipMs: NOW - 0.5 * HOUR }) : workBranch({ tipMs: NOW - 0.5 * HOUR })),
      markers: [{ verb: "Claim", id: "GROUP-dep", who: "Qwen · q1" }],
    });
    const draftBranch = { ...workBranch({ tipMs: NOW - 5 * HOUR }), markers: [{ verb: "Claim", id: "GROUP-draft", who: "Gemini · g1" }] };
    const call = (empty: boolean) => core.pickNextTask({
      tasks: [dep, draft], mainCi: mainGreen,
      branches: new Map([["agent/queue/group-dep", depBranch(empty)], ["agent/queue/group-draft", draftBranch]]),
      openPrs: new Map([["agent/queue/group-dep", "https://github.com/o/r/pull/200"], ["agent/queue/group-draft", "https://github.com/o/r/pull/201"]]),
      prCi: new Map([["agent/queue/group-dep", { state: "green", sha: SHA }], ["agent/queue/group-draft", { state: "green", sha: SHA }]]),
      prBehind: new Map([["agent/queue/group-draft", 40]]),
      mergedHeads: new Map(), reports: [], now: NOW, claimant: "Kimi · k1", register: [] as object[],
    } as any);
    expect(call(true)).not.toMatchObject({ kind: "takeover", task: { id: "GROUP-draft" } });
    expect(call(false)).toMatchObject({ kind: "takeover", task: { id: "GROUP-draft" }, refresh: "its draft is 40 commits behind main" });
  });

  it("does not touch a done row or a merged landing", () => {
    const done = core.statusBoard(input({ task: task({ status: "done" }) }) as any);
    expect(done[0].state).toBe("done");
    const merged = core.statusBoard(input({ branches: [[BRANCH, emptyBranch({ merged: true })]] }) as any);
    expect(merged[0].state).toBe("done");
  });
});
