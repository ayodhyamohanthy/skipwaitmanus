// @vitest-environment node
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import * as picker from "./next-task.mjs";
import { validateAssignments } from "./nextTaskCore.mjs";
import { writeSplit } from "./splitAssignments.mjs";

const CLI = fileURLToPath(new URL("./next-task.mjs", import.meta.url));
const SHA = "a".repeat(40), NEXT_SHA = "b".repeat(40);
const ROWS = "docs/plans/rows", REGISTER = "docs/DECISIONS.md";
const PACKET = "docs/plans/shared.md", OTHER_PACKET = "docs/plans/other.md";
const task = (id: string, packet = PACKET) => ({ id, title: `${id} title`, row: id, packet, tier: 2,
  lane: id, branch: `agent/queue/${id.toLowerCase()}`, status: "todo", dependsOn: [] as string[], syncedTo: "D-001" });
const assignments = (...tasks: ReturnType<typeof task>[]) => ({ version: 1, repo: "o/r", tasks });
const missing = (id: string) => `task ${id}: packet ${PACKET} does not exist under docs/plans/`;

describe("immutable, per-validation packet reads", () => {
  // PICKER-speed-dec16: a row's packet is answered from one `git ls-tree -r` listing of the commit, read once on the
  // first question, instead of one `git cat-file -e` per row. The invariants are unchanged: one read per commit per
  // validation however many rows share a path, no successful answer carried into another validation or another
  // commit, and a listing that cannot be read falls back to the per-path check rather than guessing.
  const listing = (...paths: string[]) => paths.join("\n");
  const missingPath = (id: string, packet: string) => `task ${id}: packet ${packet} does not exist under docs/plans/`;

  it("validates every row from one listing of the commit, however many rows share a path", () => {
    const read = vi.fn((..._args: string[]): string | null => listing(PACKET, OTHER_PACKET));
    expect(validateAssignments(assignments(task("A"), task("B"), task("C", OTHER_PACKET)), picker.packetExistsAt(SHA, read))).toEqual([]);
    expect(read.mock.calls).toEqual([["ls-tree", "-r", "--name-only", SHA]]);
    const partial = vi.fn((..._args: string[]): string | null => listing(PACKET));
    expect(validateAssignments(assignments(task("A"), task("C", OTHER_PACKET)), picker.packetExistsAt(SHA, partial)))
      .toEqual([missingPath("C", OTHER_PACKET)]);
    expect(partial).toHaveBeenCalledTimes(1);
  });

  it("preserves separate row errors for shared valid and missing packets", () => {
    const read = vi.fn((..._args: string[]): string | null => listing(PACKET, OTHER_PACKET));
    const doc = assignments({ ...task("A"), tier: 0 }, { ...task("B"), tier: 0 });
    expect(validateAssignments(doc, picker.packetExistsAt(SHA, read))).toEqual([
      "task A: tier must be 1, 2 or 3", "task B: tier must be 1, 2 or 3",
    ]);
    expect(read).toHaveBeenCalledTimes(1);
    // A listing that cannot be read falls back to one exact-path check per row, so each row keeps its own error.
    read.mockReturnValue(null);
    expect(validateAssignments(assignments(task("A"), task("B")), picker.packetExistsAt(SHA, read))).toEqual([missing("A"), missing("B")]);
    expect(read.mock.calls).toEqual([
      ["ls-tree", "-r", "--name-only", SHA], ["ls-tree", "-r", "--name-only", SHA],
      ["cat-file", "-e", `${SHA}:${PACKET}`], ["cat-file", "-e", `${SHA}:${PACKET}`],
    ]);
  });

  it("does not turn a failed listing into a cached miss, so a later validation can recover", () => {
    let listingFails = true;
    const read = vi.fn((...args: string[]): string | null =>
      args[0] === "ls-tree" ? (listingFails ? null : listing(PACKET)) : null);
    const doc = assignments(task("A"), task("B"));
    expect(validateAssignments(doc, picker.packetExistsAt(SHA, read))).toEqual([missing("A"), missing("B")]);
    listingFails = false;
    expect(validateAssignments(doc, picker.packetExistsAt(SHA, read))).toEqual([]);
    expect(read.mock.calls).toEqual([
      ["ls-tree", "-r", "--name-only", SHA], ["cat-file", "-e", `${SHA}:${PACKET}`], ["cat-file", "-e", `${SHA}:${PACKET}`],
      ["ls-tree", "-r", "--name-only", SHA],
    ]);
  });

  it("starts a new reader for the same commit after a failed check", () => {
    const read = vi.fn((..._args: string[]): string | null => null), doc = assignments(task("A"));
    expect(validateAssignments(doc, picker.packetExistsAt(SHA, read))).toEqual([missing("A")]);
    read.mockReturnValue(listing(PACKET));
    expect(validateAssignments(doc, picker.packetExistsAt(SHA, read))).toEqual([]);
    expect(read.mock.calls).toEqual([
      ["ls-tree", "-r", "--name-only", SHA], ["cat-file", "-e", `${SHA}:${PACKET}`], ["ls-tree", "-r", "--name-only", SHA],
    ]);
  });

  it("never carries a successful check into a new instance or a commit with a deleted packet", () => {
    const read = vi.fn((...args: string[]): string | null => args[0] === "ls-tree" && args[3] === SHA ? listing(PACKET) : null);
    const doc = assignments(task("A"));
    expect(validateAssignments(doc, picker.packetExistsAt(SHA, read))).toEqual([]);
    expect(validateAssignments(doc, picker.packetExistsAt(SHA, read))).toEqual([]);
    expect(validateAssignments(doc, picker.packetExistsAt(NEXT_SHA, read))).toEqual([missing("A")]);
    expect(read.mock.calls).toEqual([
      ["ls-tree", "-r", "--name-only", SHA], ["ls-tree", "-r", "--name-only", SHA],
      ["ls-tree", "-r", "--name-only", NEXT_SHA], ["cat-file", "-e", `${NEXT_SHA}:${PACKET}`],
    ]);
  });

  it.each(["origin/main", "HEAD", "", "abc1234", "a".repeat(39), "a".repeat(41), "A".repeat(40), "g".repeat(40), `${SHA}\n`])(
    "rejects a symbolic or malformed commit key: %j", commit => {
      const read = vi.fn((..._args: string[]): string | null => "");
      expect(() => picker.packetExistsAt(commit, read)).toThrow(/lowercase 40-hex commit SHA/);
      expect(read).not.toHaveBeenCalled();
    },
  );
});

describe("bounded independent work", () => {
  it("runs at most four items concurrently and processes every item once", async () => {
    const items = Array.from({ length: 12 }, (_, index) => index);
    const started: number[] = [];
    const seen = new Map<number, number>();
    let active = 0, maxActive = 0;
    let signalStarted: () => void = () => {};
    let releaseFirstBatch: () => void = () => {};
    const firstFourStarted = new Promise<void>(resolve => { signalStarted = resolve; });
    const firstBatch = new Promise<void>(resolve => { releaseFirstBatch = resolve; });

    const run = picker.mapConcurrent(items, 4, async (item: number) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      started.push(item);
      seen.set(item, (seen.get(item) ?? 0) + 1);
      if (started.length === 4) signalStarted();
      if (item < 4) await firstBatch;
      active -= 1;
      return item * 2;
    });

    await firstFourStarted;
    expect(started).toEqual([0, 1, 2, 3]);
    expect(active).toBe(4);
    releaseFirstBatch();

    expect(await run).toEqual(items.map(item => item * 2));
    expect(maxActive).toBe(4);
    expect(started).toEqual(items);
    expect([...seen.entries()]).toEqual(items.map(item => [item, 1]));
  });
  it("waits for active reads to settle before propagating a failure", async () => {
    let releaseRead: () => void = () => {};
    const pending = new Promise<void>(resolve => { releaseRead = resolve; });
    const failure = new Error("read failed");
    let settled = false;
    const started: number[] = [];
    const run = picker.mapConcurrent([0, 1, 2], 2, async (item: number) => {
      started.push(item);
      if (item === 0) throw failure;
      await pending;
      return item;
    });
    const outcome = run.then(() => "success", error => { settled = true; return error; });
    await Promise.resolve();
    expect(started).toEqual([0, 1]);
    expect(settled).toBe(false);
    releaseRead();
    expect(await outcome).toBe(failure);
    expect(started).toEqual([0, 1, 2]);
  });
});

type FixtureMode = "unchanged" | "move-list-ref" | "missing-commit" | "malformed-commit";

// A real bare origin and real Git, with all HTTP mocked like nextTaskAuthoritativeRefs.test.ts.
// No official checkout/ref, network request or claim is touched by these previews.
function fixture(mode: FixtureMode) {
  const dir = mkdtempSync(path.join(tmpdir(), "claim-cost-")), work = path.join(dir, "work");
  const remote = path.join(dir, "origin.git"), mock = path.join(dir, "mock.mjs"), trace = path.join(dir, "reads.jsonl");
  mkdirSync(path.join(work, "docs/plans"), { recursive: true });
  const git = (...args: string[]) => execFileSync("git", args, { cwd: work, encoding: "utf8", stdio: "pipe" }).trim();
  execFileSync("git", ["init", "--bare", remote], { stdio: "pipe" });
  git("init", "-b", "main"); git("config", "user.name", "Fixture"); git("config", "user.email", "fixture@example.test");
  git("remote", "add", "origin", remote);
  const writeSnapshot = (decision: string) => {
    writeSplit(assignments(...[task("A"), task("B"), task("C", OTHER_PACKET)]
      .map(t => ({ ...t, syncedTo: decision }))), path.join(work, ROWS));
    writeFileSync(path.join(work, REGISTER), ["# Decisions", "| ID | Date | Decision | Evidence | Notes | Status |",
      "|---|---|---|---|---|---|", `| ${decision} | 2026-11-20 | Fixture | e | Affects tasks: none. | adopted |`, ""].join("\n"));
  };
  writeSnapshot("D-001");
  for (const packet of [PACKET, OTHER_PACKET]) writeFileSync(path.join(work, packet), "# Fixture\n");
  git("add", "docs"); git("commit", "-m", "fixture"); git("push", "-u", "origin", "main");
  const head = git("rev-parse", "HEAD");
  let next = head;
  if (mode === "move-list-ref") {
    writeSnapshot("D-002"); rmSync(path.join(work, PACKET));
    git("add", "docs"); git("commit", "-m", "changed list, register and deleted packet"); next = git("rev-parse", "HEAD");
    git("checkout", "--detach", head);
  }
  writeFileSync(trace, "");
  writeFileSync(mock, `
import cp from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const setup = ${JSON.stringify({ mode, trace, head, next, rows: ROWS, register: REGISTER })};
const spawn = cp.spawnSync, exec = cp.execFileSync;
let changed = false;
cp.spawnSync = (command, args, options) => {
  if (command !== 'git') return spawn(command, args, options);
  const pin = args[0] === 'rev-parse' && args.at(-1) === 'origin/main^{commit}';
  const rowsList = args[0] === 'ls-tree' && args[1] === '-r' && args[2] === '--name-only' && args[4] === setup.rows;
  const rowsBatch = args[0] === 'cat-file' && args[1] === '--batch';
  const register = args[0] === 'show' && args[1].endsWith(':' + setup.register);
  const packet = (args[0] === 'cat-file' && args[1] === '-e' && args[2].endsWith('.md'))
    || (args[0] === 'ls-tree' && args[1] === '-r' && args.length === 4);
  if (pin || rowsList || rowsBatch || register || packet) appendFileSync(setup.trace, JSON.stringify(args) + '\\n');
  if (pin && ['missing-commit', 'malformed-commit'].includes(setup.mode)) {
    const stdout = setup.mode === 'missing-commit' ? '' : 'origin/main\\n';
    return { pid: 0, output: [null, stdout, ''], stdout, stderr: '', status: stdout ? 0 : 128, signal: null };
  }
  const result = spawn(command, args, options);
  if (rowsList && !changed && setup.mode === 'move-list-ref') {
    changed = true;
    exec('git', ['update-ref', 'refs/remotes/origin/main', setup.next]);
  }
  return result;
};
syncBuiltinESMExports();
const response = body => ({ ok: true, status: 200, json: async () => body });
globalThis.fetch = async input => {
  const url = String(input);
  if (url.includes('/runs?branch=main')) return response({ workflow_runs: [
    { status: 'completed', conclusion: 'success', head_sha: setup.head, updated_at: new Date().toISOString() }
  ] });
  if (url.includes('/pulls?state=open') || url.includes('/pulls?state=closed')) return response([]);
  throw Error('unexpected fixture fetch: ' + url);
};
`);
  const run = () => spawnSync(process.execPath, ["--import", mock, CLI, "--as", "Fixture · cost"], {
    cwd: work, encoding: "utf8", timeout: 30_000, env: { ...process.env, NODE_OPTIONS: "", NODE_USE_ENV_PROXY: "1",
      NEXT_TASK_LIST_REF: "origin/main", GH_TOKEN: "fixture-only", GITHUB_TOKEN: "fixture-only", CI: "true" },
  });
  const reads = () => readFileSync(trace, "utf8").split("\n").filter(Boolean).map(line => z.array(z.string()).parse(JSON.parse(line)));
  return { dir, head, next, git, run, reads };
}

function check(mode: FixtureMode, test: (f: ReturnType<typeof fixture>) => void) {
  const f = fixture(mode);
  try { test(f); } finally { rmSync(f.dir, { recursive: true, force: true }); }
}
const output = (r: ReturnType<typeof spawnSync>) => `${r.stdout}\n${r.stderr}`;
// The register itself is read with one `cat-file --batch` (docs/plans/rows/), so that read is not a packet read.
const packetReads = (reads: string[][]) => reads.filter(args => (args[0] === "cat-file" && args[1] !== "--batch") || (args[0] === "ls-tree" && args.length === 4));

describe("packet cost and snapshot wiring in the real picker CLI", () => {
  it("reads each shared packet once on an unchanged snapshot without changing the pick", () => check("unchanged", f => {
    const result = f.run();
    expect(result.status, output(result)).toBe(0);
    expect(result.stdout).toContain("NEXT: BUILD A");
    expect(packetReads(f.reads())).toEqual([["ls-tree", "-r", "--name-only", f.head]]);
    expect(f.reads().filter(args => args[0] === "show")).toEqual([["show", `${f.head}:${REGISTER}`]]);
    expect(f.reads().filter(args => args[0] === "ls-tree" && args[4] === ROWS || args[0] === "cat-file" && args[1] === "--batch")).toEqual([
      ["ls-tree", "-r", "--name-only", f.head, ROWS], ["cat-file", "--batch"],
    ]);
    expect(f.reads().filter(args => args[0] === "rev-parse")).toEqual([["rev-parse", "--verify", "origin/main^{commit}"]]);
  }), 60_000);

  it("cannot mix list, register or packet commits when the symbolic list ref moves mid-validation", () => check("move-list-ref", f => {
    const result = f.run();
    expect(f.git("rev-parse", "origin/main")).toBe(f.next);
    expect(result.status, output(result)).toBe(0);
    expect(result.stdout).toContain("NEXT: BUILD A");
    expect(f.reads().filter(args => args[0] !== "rev-parse")).toEqual([
      ["ls-tree", "-r", "--name-only", f.head, ROWS], ["cat-file", "--batch"],
      ["show", `${f.head}:${REGISTER}`],
      ["ls-tree", "-r", "--name-only", f.head],
    ]);
  }), 60_000);

  it.each(["missing-commit", "malformed-commit"] as const)("stops before reading content for a %s resolution", mode => check(mode, f => {
    const result = f.run();
    expect(result.status, output(result)).toBe(2);
    expect(result.stderr).toContain("STOP: task-list ref origin/main did not resolve to a lowercase 40-hex commit SHA");
    expect(f.reads()).toEqual([["rev-parse", "--verify", "origin/main^{commit}"]]);
  }), 60_000);
});
