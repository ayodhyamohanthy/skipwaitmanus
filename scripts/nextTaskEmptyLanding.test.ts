// PICKER-empty-landing (docs/plans/PICKER-empty-landing.md).
// A merged pull request whose own commits change no file landed nothing: PR #2418 (Dec 9 2026) carried ten picker
// markers and a merge of main from the D-057 `.routes` branch, merged with 0 files, and the board has read `.routes`
// as landed ever since while its runtime was never built. These tests pin that such a merge is never landing
// evidence (the newest-100 read, the verified older read and a surviving branch), that auto-land never turns
// auto-merge on for a pull request whose branch carries no file change, and the controls that keep every real
// landing landed. Git facts come from disposable local repositories; nothing reaches a real remote.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import * as core from "./nextTaskCore.mjs";
import { autoLandCandidates } from "./autoLand.mjs";

const { statusBoard, markerSubject, verifyMergedPull } = core;
// The new helper; undefined before the fix, so every test that needs it fails for that reason.
const { emptyLandingOf } = core as Record<string, any>;

const NOW = Date.parse("2026-12-10T20:00:00Z");
const B = "Builder · b1";
const dirs: string[] = [];
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

function repo() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "next-task-empty-"));
  dirs.push(dir);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Fixture");
  git("config", "user.email", "fixture@example.test");
  writeFileSync(path.join(dir, "a.txt"), "one\n");
  git("add", ".");
  git("commit", "-q", "-m", "root");
  const tryGit = (...args: string[]) => { try { return git(...args); } catch { return null; } };
  return { dir, git, tryGit };
}

/** Main moves on while the branch holds markers; the branch merges main in, then merges into main (#2418's shape). */
function markerOnlyMerge() {
  const r = repo();
  r.git("switch", "-q", "-c", "agent/queue/x");
  r.git("commit", "-q", "--allow-empty", "-m", markerSubject("Claim", "X", B));
  r.git("commit", "-q", "--allow-empty", "-m", markerSubject("Takeover", "X", "Other · o2"));
  r.git("switch", "-q", "main");
  writeFileSync(path.join(r.dir, "m.txt"), "main moved\n");
  r.git("add", ".");
  r.git("commit", "-q", "-m", "someone else's work on main");
  r.git("switch", "-q", "agent/queue/x");
  r.git("merge", "-q", "--no-ff", "--no-edit", "main");
  const head = r.git("rev-parse", "HEAD");
  r.git("switch", "-q", "main");
  r.git("merge", "-q", "--no-ff", "-m", "Merge pull request #7 from o/agent/queue/x", "agent/queue/x");
  return { r, head, mergeSha: r.git("rev-parse", "HEAD") };
}

/** A normal landing: one commit that changes a file, then markers. */
function workMerge() {
  const r = repo();
  r.git("switch", "-q", "-c", "agent/queue/x");
  r.git("commit", "-q", "--allow-empty", "-m", markerSubject("Claim", "X", B));
  writeFileSync(path.join(r.dir, "x.txt"), "x\n");
  r.git("add", ".");
  r.git("commit", "-q", "-m", "X: the work");
  r.git("switch", "-q", "main");
  r.git("merge", "-q", "--no-ff", "-m", "Merge pull request #7 from o/agent/queue/x", "agent/queue/x");
  return { r, head: r.git("rev-parse", "HEAD^2"), mergeSha: r.git("rev-parse", "HEAD") };
}

const pull = (o: Record<string, any>) => ({ number: 7, merged_at: "2026-12-09T17:03:04Z", base: { ref: "main" }, head: { ref: "agent/queue/x", sha: o.head, repo: { full_name: "o/r" } }, merge_commit_sha: o.mergeSha });

describe("adapter: an empty landing is provable from local git", () => {
  it("markers plus a merge of main, merged with no change: empty", () => {
    const { r, head, mergeSha } = markerOnlyMerge();
    expect(emptyLandingOf({ mergeSha, headSha: head }, r.tryGit)).toBe(true);
  });

  it("control: a merge that brought a file change is not empty", () => {
    const { r, head, mergeSha } = workMerge();
    expect(emptyLandingOf({ mergeSha, headSha: head }, r.tryGit)).toBe(false);
  });

  it("control: a file-changing commit whose change main already had is not empty (the work landed another way)", () => {
    const r = repo();
    r.git("switch", "-q", "-c", "agent/queue/x");
    writeFileSync(path.join(r.dir, "x.txt"), "x\n");
    r.git("add", ".");
    r.git("commit", "-q", "-m", "X: the work");
    r.git("switch", "-q", "main");
    writeFileSync(path.join(r.dir, "x.txt"), "x\n");
    r.git("add", ".");
    r.git("commit", "-q", "-m", "the same change, landed by another pull request");
    r.git("merge", "-q", "--no-ff", "-m", "Merge pull request #7 from o/agent/queue/x", "agent/queue/x");
    expect(emptyLandingOf({ mergeSha: r.git("rev-parse", "HEAD"), headSha: r.git("rev-parse", "HEAD^2") }, r.tryGit)).toBe(false);
  });

  it("control: an unreadable merge commit or head is never proven empty", () => {
    const { r, head, mergeSha } = markerOnlyMerge();
    expect(emptyLandingOf({ mergeSha: "d".repeat(40), headSha: head }, r.tryGit)).toBe(false);
    expect(emptyLandingOf({ mergeSha, headSha: "e".repeat(40) }, r.tryGit)).toBe(false);
    expect(emptyLandingOf({ mergeSha: "not a sha", headSha: head }, r.tryGit)).toBe(false);
  });

  it("verifyMergedPull: an empty landing is no evidence; a real landing still is", () => {
    const empty = markerOnlyMerge();
    expect(verifyMergedPull(pull(empty), { repo: "o/r", tryGit: empty.r.tryGit, mainRef: "main" }).state).toBe("none");
    const real = workMerge();
    expect(verifyMergedPull(pull(real), { repo: "o/r", tryGit: real.r.tryGit, mainRef: "main" }).state).toBe("merged");
  });
});

const row = (id: string, extra: Record<string, unknown> = {}) => ({
  id, title: `Fixture ${id}`, row: id, packet: "docs/plans/test.md", tier: 2, lane: `lane-${id}`,
  branch: `agent/queue/${id.toLowerCase()}`, status: "todo", dependsOn: [], syncedTo: "D-001", ...extra,
});
const tasks = [row("X"), row("Y", { dependsOn: ["X"] })];
const base = { tasks, mainCi: { state: "green" }, openPrs: new Map(), prCi: new Map(), reports: [], now: NOW, claimant: "Picker · p1", mergedHeads: new Map(), landedEvidence: new Map() };
const stateOf = (args: Record<string, unknown>, id = "X") => statusBoard({ ...base, ...args } as any).find((x: any) => x.id === id)?.state;

describe("core: a surviving branch whose only landing was empty is not landed", () => {
  const mergedTip = (extra: Record<string, unknown> = {}) => ({ tipMs: NOW - 60_000, tipSha: "f".repeat(40), merged: true, work: false, markerOnly: false, markers: [], ...extra });

  it("merged into main through an empty landing: not done", () => {
    expect(stateOf({ branches: new Map([["agent/queue/x", mergedTip({ emptyLanding: true })]]) })).not.toBe("done");
  });

  it("control: merged into main without that mark is still done", () => {
    expect(stateOf({ branches: new Map([["agent/queue/x", mergedTip()]]) })).toBe("done");
  });
});

describe("auto-land: a pull request whose branch changes no file never qualifies", () => {
  const sha = "c".repeat(40);
  const board = [{ id: "X", state: "pr-green", health: "green", pr: "https://github.com/o/r/pull/7", quietHours: 1 }];
  const prCi = new Map([["agent/queue/x", { state: "green", sha }]]);

  it("a green marker-only pull request is not a candidate", () => {
    const branches = new Map([["agent/queue/x", { tipSha: sha, merged: false, work: false, markerOnly: true, markers: [] }]]);
    expect(autoLandCandidates({ rows: board, tasks, prCi, branches })).toEqual([]);
  });

  it("control: a green pull request whose branch carries work is a candidate", () => {
    const branches = new Map([["agent/queue/x", { tipSha: sha, merged: false, work: true, markerOnly: false, markers: [] }]]);
    expect(autoLandCandidates({ rows: board, tasks, prCi, branches })).toMatchObject([{ id: "X", number: 7, sha }]);
  });

  it("control: without branch facts the existing rule is unchanged", () => {
    expect(autoLandCandidates({ rows: board, tasks, prCi })).toMatchObject([{ id: "X", number: 7 }]);
  });
});
