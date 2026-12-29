import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { addedDecisionIds, checkMergeGroup, contestedIds, entriesInGroup, mergeGroupCollisions, github, READ_ATTEMPTS } from "./decisionIdCollision.mjs";

// The rule this enforces, from docs/decisions/README.md: a decision is a file, so a claimed id is an added
// docs/decisions/D-<id>.md. Two branches taking the same next free id must fail on the branch that loses,
// before merge - on 22 Dec 2026 that collision was caught only when the second merge collided.
const at = (n: number) => `2026-12-22T0${n}:00:00Z`;

describe("what a pull request claims", () => {
  it("reads the ids its added decision files claim", () => {
    expect(addedDecisionIds([
      { filename: "docs/decisions/D-1094.md", status: "added" },
      { filename: "docs/decisions/D-1095.md", status: "added" },
      { filename: "docs/decisions/D-1090.md", status: "modified" },
      { filename: "docs/DECISIONS.md", status: "modified" },
    ])).toEqual(["D-1094", "D-1095"]);
  });
  it("claims nothing when it only edits an existing decision", () => {
    expect(addedDecisionIds([{ filename: "docs/decisions/D-1090.md", status: "modified" }])).toEqual([]);
  });
});

describe("who keeps a contested id", () => {
  const mine = (createdAt: string, added: string[]) => ({ number: 2, createdAt, added });
  it("passes the earlier claimant", () => {
    expect(contestedIds({ mine: mine(at(1), ["D-1094"]), others: [{ number: 1, createdAt: at(5), added: ["D-1094"] }] })).toEqual([]);
  });
  it("fails the later claimant and names the one that keeps it", () => {
    expect(contestedIds({ mine: mine(at(5), ["D-1094"]), others: [{ number: 1, createdAt: at(1), added: ["D-1094"] }] }))
      .toEqual([{ id: "D-1094", against: 1, keep: 1 }]);
  });
  it("fails both when they were opened at the same time, so a person breaks the tie", () => {
    expect(contestedIds({ mine: mine(at(1), ["D-1094"]), others: [{ number: 1, createdAt: at(1), added: ["D-1094"] }] }))
      .toEqual([{ id: "D-1094", against: 1, keep: null }]);
  });
  it("ignores ids only one side claims", () => {
    expect(contestedIds({ mine: mine(at(5), ["D-1094"]), others: [{ number: 1, createdAt: at(1), added: ["D-1095"] }] })).toEqual([]);
  });
  it("never loses to itself", () => {
    expect(contestedIds({ mine: mine(at(5), ["D-1094"]), others: [{ number: 2, createdAt: at(1), added: ["D-1094"] }] })).toEqual([]);
  });
});

describe("a merge group's entries", () => {
  const shas = {
    base: "1".repeat(40),
    entryA: "a".repeat(40),
    entryB: "b".repeat(40),
    alreadyInBase: "d".repeat(40),
    outside: "e".repeat(40),
    merged: "c".repeat(40),
  };
  const open = [
    { number: 10, created_at: at(1), head: { sha: shas.entryA } },
    { number: 11, created_at: at(2), head: { sha: shas.entryB } },
    { number: 12, created_at: at(3), head: { sha: shas.alreadyInBase } },
    { number: 13, created_at: at(4), head: { sha: shas.outside } },
  ];
  const headAncestors = new Set([shas.base, shas.entryA, shas.entryB, shas.alreadyInBase]);
  const baseAncestors = new Set([shas.alreadyInBase]);
  const isAncestor = (ancestor: string, descendant: string) => {
    if (descendant === shas.merged) return headAncestors.has(ancestor);
    if (descendant === shas.base) return baseAncestors.has(ancestor);
    return false;
  };

  it("finds the open pull requests whose heads the group combined, not ones already in base or outside it", () => {
    expect(entriesInGroup({ open, baseSha: shas.base, headSha: shas.merged, isAncestor }).map(pr => pr.number)).toEqual([10, 11]);
  });

  it("returns no entries for an unreadable group range", () => {
    expect(entriesInGroup({ open, baseSha: "nope", headSha: shas.merged, isAncestor })).toEqual([]);
  });
});

describe("merge-group decision-id collisions", () => {
  const entry = (number: number, createdAt: string, added: string[]) => ({ number, createdAt, added });

  it("fails when two entries in the same group claim one id, naming the later one as the loser", () => {
    expect(mergeGroupCollisions({ entries: [entry(10, at(1), ["D-1094"]), entry(11, at(2), ["D-1094"])] }))
      .toEqual([{ id: "D-1094", loser: 11, against: 10, keep: 10 }]);
  });

  it("fails both entries when two entries in one group claim an id at the same moment", () => {
    expect(mergeGroupCollisions({ entries: [entry(10, at(1), ["D-1094"]), entry(11, at(1), ["D-1094"])] }))
      .toEqual([
        { id: "D-1094", loser: 10, against: 11, keep: null },
        { id: "D-1094", loser: 11, against: 10, keep: null },
      ]);
  });

  it("passes two entries that claim different ids", () => {
    expect(mergeGroupCollisions({ entries: [entry(10, at(1), ["D-1094"]), entry(11, at(2), ["D-1095"])] })).toEqual([]);
  });

  it("fails an entry against an earlier open pull request outside the group", () => {
    expect(mergeGroupCollisions({ entries: [entry(10, at(5), ["D-1094"])], others: [entry(7, at(1), ["D-1094"])] }))
      .toEqual([{ id: "D-1094", loser: 10, against: 7, keep: 7 }]);
  });

  it("passes an entry opened before an outside claimant, which loses on its own pull request", () => {
    expect(mergeGroupCollisions({ entries: [entry(10, at(1), ["D-1094"])], others: [entry(7, at(5), ["D-1094"])] })).toEqual([]);
  });

  it("never treats an entry as a rival to itself", () => {
    expect(mergeGroupCollisions({ entries: [entry(10, at(5), ["D-1094"])], others: [entry(10, at(1), ["D-1094"])] })).toEqual([]);
  });
});

describe("the merge_group check on a real group commit range", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /** A temp repo whose queue ref merges one or two entries (each adding D-1094.md) into base. */
  function groupRepo(twoEntries: boolean) {
    const dir = mkdtempSync(join(tmpdir(), "decision-collision-"));
    dirs.push(dir);
    const git = (...args: string[]) => {
      const result = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
      if (result.status !== 0) throw new Error(result.stderr || result.stdout);
      return result.stdout.trim();
    };
    git("init", "-q", "-b", "main");
    git("config", "user.email", "t@t");
    git("config", "user.name", "t");
    mkdirSync(join(dir, "docs/decisions"), { recursive: true });
    writeFileSync(join(dir, "docs/DECISIONS.md"), "row-1\n");
    git("add", "-A");
    git("commit", "-qm", "base");
    const base = git("rev-parse", "HEAD");
    git("checkout", "-qb", "p1");
    writeFileSync(join(dir, "docs/decisions/D-1094.md"), "same content\n");
    git("add", "-A");
    git("commit", "-qm", "p1");
    const entryA = git("rev-parse", "HEAD");
    let entryB = "";
    if (twoEntries) {
      git("checkout", "-qb", "p2", base);
      mkdirSync(join(dir, "docs/decisions"), { recursive: true });
      writeFileSync(join(dir, "docs/decisions/D-1094.md"), "same content\n");
      git("add", "-A");
      git("commit", "-qm", "p2");
      entryB = git("rev-parse", "HEAD");
    }
    git("checkout", "-qb", "group", base);
    git("merge", "-q", "--no-ff", "p1", "-m", "merge p1");
    if (twoEntries) git("merge", "-q", "--no-ff", "p2", "-m", "merge p2");
    const head = git("rev-parse", "HEAD");
    const eventPath = join(dir, "event.json");
    writeFileSync(eventPath, JSON.stringify({ merge_group: { base_sha: base, head_sha: head } }));
    return { dir, base, head, entryA, entryB, eventPath };
  }

  const decisionFile = [{ filename: "docs/decisions/D-1094.md", status: "added" }];

  /** Stub the GitHub API list + file reads the check uses; returns the requested URLs. */
  function serve(open: unknown[], files: Record<number, unknown[]>) {
    const requested: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      requested.push(url);
      const parsed = new URL(url);
      const path = `${parsed.pathname}${parsed.search}`;
      if (/\/pulls\?state=open&per_page=100&page=1$/.test(path)) return { ok: true, json: async () => open };
      const match = /\/pulls\/(\d+)\/files\?per_page=100&page=1$/.exec(path);
      if (match) return { ok: true, json: async () => files[Number(match[1])] ?? [] };
      return { ok: false, status: 404, json: async () => ({ message: "Not Found" }) };
    });
    return requested;
  }

  async function runCheck(dir: string, eventPath: string) {
    const cwd = process.cwd();
    const saved = process.env.GITHUB_EVENT_PATH;
    const errors: string[] = [];
    vi.spyOn(console, "error").mockImplementation((...args) => void errors.push(args.join(" ")));
    try {
      process.chdir(dir);
      process.env.GITHUB_EVENT_PATH = eventPath;
      const collisions = await checkMergeGroup("fixture/repo", "token");
      return { collisions, out: errors.join("\n") };
    } finally {
      process.chdir(cwd);
      if (saved === undefined) delete process.env.GITHUB_EVENT_PATH; else process.env.GITHUB_EVENT_PATH = saved;
    }
  }

  it("fails when two entries in one merge group claim one id", async () => {
    const { dir, entryA, entryB, eventPath } = groupRepo(true);
    serve([
      { number: 10, created_at: at(1), head: { sha: entryA } },
      { number: 11, created_at: at(2), head: { sha: entryB } },
    ], { 10: decisionFile, 11: decisionFile });
    const result = await runCheck(dir, eventPath);
    expect(result.collisions).toBe(1);
    expect(result.out).toContain("::error::D-1094 is also added by #10 and #10 was opened first and keeps it. Renumber #11's D-1094");
  });

  it("passes a merge group whose single entry claims an unclaimed id", async () => {
    const { dir, entryA, eventPath } = groupRepo(false);
    serve([{ number: 10, created_at: at(1), head: { sha: entryA } }], { 10: decisionFile });
    const result = await runCheck(dir, eventPath);
    expect(result.collisions).toBe(0);
    expect(result.out).toContain("not claimed by another entry or an earlier open pull request");
  });

  it("fails an entry whose id an earlier open pull request outside the group already claims", async () => {
    const { dir, entryA, eventPath } = groupRepo(false);
    serve([
      { number: 10, created_at: at(5), head: { sha: entryA } },
      { number: 7, created_at: at(1), head: { sha: "9".repeat(40) } },
    ], { 10: decisionFile, 7: decisionFile });
    const result = await runCheck(dir, eventPath);
    expect(result.collisions).toBe(1);
    expect(result.out).toContain("::error::D-1094 is also added by #7 and #7 was opened first and keeps it. Renumber #10's D-1094");
  });
});

describe("the CI workflow", () => {
  it("runs the duplicate-id check on pull_request and merge_group with full history", () => {
    const ci = readFileSync(fileURLToPath(new URL("../.github/workflows/ci.yml", import.meta.url)), "utf8");
    const job = ci.split("\n  queue-decision-ids:\n")[1]?.split(/\n  [a-z][\w-]*:\n/)[0] ?? "";
    expect(job).toContain("if: ${{ github.event_name == 'pull_request' || github.event_name == 'merge_group' }}");
    expect(job).toContain("fetch-depth: 0");
  });
});

describe("a GitHub refusal is not a verdict about the code", () => {
  const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => ({
    ok: status >= 200 && status < 300, status,
    headers: { get: (name: string) => headers[name.toLowerCase()] ?? null },
    json: async () => body, text: async () => JSON.stringify(body),
  });
  const sleeps: number[] = [];
  const sleep = async (ms: number) => { sleeps.push(ms); };

  it("retries an exhausted limit with backoff and returns the answer when it clears", async () => {
    sleeps.length = 0;
    const answers = [json({ message: "API rate limit exceeded" }, 403, { "x-ratelimit-remaining": "0" }), json([{ number: 1 }])];
    const fetchImpl = async () => answers.shift()!;
    const got = await github("/repos/o/r/pulls", "t", { fetchImpl, sleep });
    expect(got).toEqual([{ number: 1 }]);
    expect(sleeps).toEqual([500]);
  });

  it("does not retry a permission refusal, and says which it was", async () => {
    sleeps.length = 0;
    const fetchImpl = async () => json({ message: "Resource not accessible by integration" }, 403, { "x-ratelimit-remaining": "4000" });
    await expect(github("/repos/o/r/pulls/1", "t", { fetchImpl, sleep })).rejects.toThrow(/permission denied, not a limit/);
    expect(sleeps).toEqual([]);
  });

  it("fails at once, with the reset named, when the exhausted limit is further out than a job can wait", async () => {
    sleeps.length = 0;
    const nowMs = Date.UTC(2026, 11, 28, 10, 10);
    const resetSeconds = Math.floor((nowMs + 20 * 60_000) / 1000);
    const fetchImpl = async () => json({ message: "API rate limit exceeded" }, 403, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(resetSeconds) });
    await expect(github("/repos/o/r/pulls/1", "t", { fetchImpl, sleep, now: () => nowMs })).rejects.toThrow(/the limit is exhausted, it resets at 2026-12-28T10:30:00.000Z/);
    expect(sleeps).toEqual([]);
  });

  it("waits to a nearby reset and tries once, rather than laddering against it", async () => {
    sleeps.length = 0;
    const nowMs = Date.UTC(2026, 11, 28, 10, 10);
    const resetSeconds = Math.floor((nowMs + 60_000) / 1000);
    const answers = [json({ message: "API rate limit exceeded" }, 403, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(resetSeconds) }), json([{ number: 7 }])];
    const fetchImpl = async () => answers.shift()!;
    const got = await github("/repos/o/r/pulls", "t", { fetchImpl, sleep, now: () => nowMs });
    expect(got).toEqual([{ number: 7 }]);
    expect(sleeps).toEqual([62_000]);
  });

  it("ladders a 429 with no reset header", async () => {
    sleeps.length = 0;
    let calls = 0;
    const fetchImpl = async () => { calls += 1; return calls === 1 ? json({ message: "slow down" }, 429) : json([]); };
    expect(await github("/repos/o/r/pulls", "t", { fetchImpl, sleep })).toEqual([]);
    expect(sleeps).toEqual([500]);
  });

  it("retries a dropped connection too", async () => {
    sleeps.length = 0;
    let calls = 0;
    const fetchImpl = async () => { calls += 1; if (calls === 1) throw new Error("ECONNRESET"); return json([]); };
    expect(await github("/repos/o/r/pulls", "t", { fetchImpl, sleep })).toEqual([]);
    expect(calls).toBe(2);
  });
});
