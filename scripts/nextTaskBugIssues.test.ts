// @vitest-environment node
// PICKER-bug-issues (D-409, D-418): live QA issues enter the ordinary picker lifecycle without
// becoming static assignment rows or closing themselves when a fix merges.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  bugIssueBranch,
  bugIssueFixEvidence,
  bugIssueTask,
  bugIssueTasks,
  collectOpenIssues,
  pickNextTask,
  postFixFailureProven,
  qaStillFailingRelease,
  statusBoard,
} from "./nextTaskCore.mjs";
import { queueGateViolation } from "./queue-gate.mjs";
import { renderBoard, renderPick } from "./nextTaskText.mjs";
import { findGateRow } from "./review-gate.mjs";

const issue = (number: number, title: string, labels: string[], createdAt: string, extra: Record<string, unknown> = {}) => ({
  number,
  title,
  labels: labels.map(name => ({ name })),
  state: "open",
  created_at: createdAt,
  html_url: `https://github.com/example/repo/issues/${number}`,
  ...extra,
});

const mainCi = { state: "green", sha: "a".repeat(40), url: "https://ci.example/main" };

describe("PICKER-bug-issues: issue discovery and hydration", () => {
  it("reads every full page and fails closed on an unreadable page", async () => {
    const first = Array.from({ length: 100 }, (_, index) => issue(index + 1, `bug ${index}`, ["bug", "automated"], `2026-11-01T00:${String(index).padStart(2, "0")}:00Z`));
    const second = [issue(101, "last", ["bug", "automated"], "2026-11-02T00:00:00Z")];
    const complete = await collectOpenIssues({ firstPage: first, fetchPage: async page => page === 2 ? second : [] });
    expect(complete.complete).toBe(true);
    expect(complete.issues).toHaveLength(101);

    const unreadable = await collectOpenIssues({ firstPage: first, fetchPage: async () => { throw new Error("502"); } });
    expect(unreadable.complete).toBe(false);
    expect(unreadable.reason).toContain("502");
  });

  it("uses one oldest-first pool for bug and UX-gap classes, deduplicating labels", () => {
    const tasks = bugIssueTasks([
      issue(9, "new bug", ["bug", "automated"], "2026-11-02T00:00:00Z"),
      issue(7, "the gap", ["ux-gap", "ai-tester"], "2026-11-01T00:00:00Z"),
      issue(7, "the gap", ["bug", "ai-tester", "ux-gap"], "2026-11-01T00:00:00Z"),
      issue(8, "not routed", ["bug"], "2026-10-31T00:00:00Z"),
      issue(10, "closed", ["bug", "automated"], "2026-10-30T00:00:00Z", { state: "closed" }),
    ]);
    expect(tasks.map(task => task.issueNumber)).toEqual([7, 9]);
    expect(tasks[0].issueKind).toBe("bug");
    expect(tasks[0].branch).toMatch(/^agent\/bug\/7-the-gap$/);
  });

  it("keeps a stable branch slug and excludes closed issues", () => {
    const open = issue(42, "Parser placeholder: N/A", ["bug", "ai-tester"], "2026-11-30T00:00:00Z");
    const closed = { ...open, state: "closed" };
    expect(bugIssueBranch(open)).toBe("agent/bug/42-parser-placeholder-n-a");
    expect(bugIssueTask(closed)).toBeNull();
  });
});

describe("PICKER-bug-issues: normal lifecycle and priority", () => {
  const live = issue(12, "Fix the visible failure", ["bug", "automated"], "2026-11-01T00:00:00Z");
  const bug = bugIssueTask(live)!;
  const normal = {
    id: "NORMAL",
    title: "normal task",
    row: "NORMAL",
    packet: "docs/plans/QA-automated-testers.md",
    tier: 2,
    lane: "normal",
    branch: "agent/queue/normal",
    status: "todo",
    dependsOn: [],
  };
  type SyntheticTask = typeof bug | typeof normal;
  type SyntheticBranch = { tipMs: number; tipSha: string; merged: boolean; markers: Array<{ verb: string; id: string; who: string }> };
  const input = (tasks: SyntheticTask[], branches: [string, SyntheticBranch][] = [], extra: Record<string, unknown> = {}) => pickNextTask({
    tasks,
    mainCi,
    branches: new Map(branches),
    openPrs: new Map(),
    mergedHeads: new Map(),
    reports: [],
    now: Date.parse("2026-12-01T00:00:00Z"),
    claimant: "Kimi · test",
    register: [],
    ...extra,
  });

  it("hands the oldest live issue before an ordinary new build", () => {
    expect(input([bug, normal])).toMatchObject({ kind: "build", task: { id: "BUG-12" } });
  });

  it("returns the claimant's own unfinished work before the issue pool", () => {
    const now = Date.parse("2026-12-01T00:00:00Z");
    const branch = {
      tipMs: now - 5 * 60_000,
      tipSha: "b".repeat(40),
      merged: false,
      markers: [{ verb: "Claim", id: "NORMAL", who: "Kimi · test" }],
    };
    expect(input([bug, normal], [[normal.branch, branch]])).toMatchObject({ kind: "continue", task: { id: "NORMAL" } });
  });

  it("does not hand an already claimed issue to a second session", () => {
    const now = Date.parse("2026-12-01T00:00:00Z");
    const branch = {
      tipMs: now - 5 * 60_000,
      tipSha: "b".repeat(40),
      merged: false,
      markers: [{ verb: "Claim", id: bug.id, who: "Other · holder" }],
    };
    expect(input([bug], [[bug.branch, branch]])).toMatchObject({ kind: "none" });
  });
});

describe("PICKER-bug-issues: non-closing queue gate", () => {
  const live = issue(99, "Safe issue", ["bug", "automated"], "2026-11-01T00:00:00Z");
  const task = bugIssueTask(live)!;
  const base = { tasks: [], branch: task.branch, changed: ["server/example.ts"], issues: [live] };

  it("accepts the exact stable branch and Refs association", () => {
    expect(queueGateViolation({ ...base, pullRequestBody: "Fixes are tested here. Refs #99" })).toBeNull();
  });

  it.each(["Fixes #99", "Closes #99", "Resolves #99"])("rejects closing keyword %s", closing => {
    expect(queueGateViolation({ ...base, pullRequestBody: closing })).toContain("closing");
  });

  it("rejects closing commit text and a GitHub closing association", () => {
    expect(queueGateViolation({ ...base, pullRequestBody: "Refs #99", commitMessages: ["Fixes #99"] })).toContain("closing");
    expect(queueGateViolation({ ...base, pullRequestBody: "Refs #99", closingIssues: [99] })).toContain("closing");
  });

  it("rejects a wrong branch slug, closed issue and unreadable issue pool", () => {
    expect(queueGateViolation({ ...base, branch: "agent/bug/99-other-slug", pullRequestBody: "Refs #99" })).toContain("slug");
    expect(queueGateViolation({ ...base, issues: [{ ...live, state: "closed" }], pullRequestBody: "Refs #99" })).toContain("could not be verified");
    expect(queueGateViolation({ ...base, issues: null, pullRequestBody: "Refs #99" })).toContain("could not be verified");
  });
});

describe("PICKER-bug-issues: CI consumers recognize synthetic branches", () => {
  it("keeps review-gate task classification and scope lookup on the normal branch lifecycle", () => {
    const branch = "agent/bug/99-safe-issue";
    expect(findGateRow([], branch)).toMatchObject({ id: "BUG-99", branch, tier: 2, bugIssue: true });
  });
});

describe("PICKER-bug-issues: assignment text", () => {
  it("prints FIX BUG and tells the fixer to keep the issue open", () => {
    const task = bugIssueTask(issue(123, "A visible defect", ["bug", "ai-tester"], "2026-11-01T00:00:00Z"))!;
    const rendered = renderPick({ kind: "build", task, ciRunning: false }, { who: "Kimi · text", date: "2026-12-01", claimed: false });
    expect(rendered).toContain("FIX BUG #123");
    expect(rendered).toContain("Refs #123");
    expect(rendered).toContain("Keep the issue open");
  });
});

describe("PICKER-bug-issues: superseded carrier and post-fix round (D-548)", () => {
  const live = issue(2661, "Live QA: network-public /explore — LCP over 4000 ms", ["bug", "automated"], "2026-12-17T03:00:00Z");
  const bug = bugIssueTask(live)!;
  const NOW = Date.parse("2026-12-17T16:00:00Z");
  const pick = (tasks: unknown[], extra: Record<string, unknown> = {}) => pickNextTask({
    tasks, mainCi, branches: new Map(), openPrs: new Map(), mergedHeads: new Map(), reports: [], now: NOW, claimant: "Kimi · test", register: [], ...extra,
  });
  const merged = { number: 2877, headRef: "agent/queue/perf-explore-lcp", mergeSha: "c".repeat(40), body: "PERF-explore-lcp (D-521, Refs #2566)" };

  it("counts a merged PR from another branch only when it names the issue or the superseded note names it", () => {
    expect(bugIssueFixEvidence({ issueNumber: 2661, branch: bug.branch, mergedPulls: [merged], supersededBy: null })).toBeNull();
    expect(bugIssueFixEvidence({ issueNumber: 2661, branch: bug.branch, mergedPulls: [merged], supersededBy: 2877 })).toEqual({ state: "merged", number: 2877, mergeSha: "c".repeat(40) });
    expect(bugIssueFixEvidence({ issueNumber: 2661, branch: bug.branch, mergedPulls: [{ ...merged, body: "Refs #2661" }], supersededBy: null })).toEqual({ state: "merged", number: 2877, mergeSha: "c".repeat(40) });
  });

  it("does not reopen or pick a closed superseded carrier, and an open superseded PR is never the carrier", () => {
    const fix = { state: "merged", number: 2877, mergeSha: "c".repeat(40) };
    const closed = new Map([[bug.branch, { prState: "closed", superseded: true, fix }]]);
    expect(pick([bug], { prFacts: closed })).toMatchObject({ kind: "none" });
    const open = new Map([[bug.branch, { prState: "open", superseded: true, fix }]]);
    const board = statusBoard({ tasks: [bug], branches: new Map(), openPrs: new Map([[bug.branch, "https://github.com/example/repo/pull/2887"]]), prFacts: open, reports: [], now: NOW });
    expect(board[0].pr).toBeNull();
    expect(board[0].state).toBe("done");
  });

  it("hands a proven post-fix QA failure the fresh round branch agent/bug/<n>-r1-<slug>", () => {
    const comments = [{ user: { login: "github-actions[bot]" }, created_at: "2026-12-17T14:18:55Z", body: "Still failing in https://github.com/example/repo/actions/runs/50073538696\n\nRelease: API `73162b3b` · web `c3254be3`" }];
    expect(qaStillFailingRelease(comments)).toEqual({ api: "73162b3b", web: "c3254be3" });
    expect(postFixFailureProven({ comments, changedPaths: ["client/src/pages/Explore.tsx"], mergeSha: "c".repeat(40), descends: release => release === "c3254be3" })).toBe(true);
    expect(postFixFailureProven({ comments, changedPaths: ["client/src/pages/Explore.tsx"], mergeSha: "c".repeat(40), descends: () => false })).toBe(false);
    expect(postFixFailureProven({ comments: [...comments, { user: { login: "github-actions[bot]" }, created_at: "2026-12-17T15:00:00Z", body: "Passed in run; closing (D-409)." }], changedPaths: ["client/src/pages/Explore.tsx"], mergeSha: "c".repeat(40), descends: () => true })).toBe(false);
    const fresh = bugIssueTask(live, { round: 1 });
    expect(fresh.branch).toBe(bug.branch.replace(/^agent\/bug\/2661-/, "agent/bug/2661-r1-"));
    expect(pick([fresh])).toMatchObject({ kind: "build", task: { branch: fresh.branch } });
  });

  it("prints the open state of an open PR even when the latest report says closed", () => {
    const rows = statusBoard({
      tasks: [bug], branches: new Map(), prFacts: new Map([[bug.branch, { prState: "open", superseded: false }]]),
      openPrs: new Map([[bug.branch, "https://github.com/example/repo/pull/2887"]]),
      reports: [{ id: bug.id, status: "green", who: "X · s1", at: NOW - 60_000, note: "Superseded and closed PR #2887; no duplicate carrier left" }], now: NOW,
    });
    expect(rows[0].prState).toBe("open");
    expect(renderBoard(rows)).toContain("pr open");
  });
});

// PICKER-bug-issue-claim-reread (D-324, D-409): the live QA closer closes issues after the run's
// open-issue scan; the real CLI must re-read the issue before writing its claim marker.
const CLI = fileURLToPath(new URL("./next-task.mjs", import.meta.url));
const ISSUE_BRANCH = "agent/bug/7-closed-mid-scan";

type IssueFixture = {
  number: number;
  title: string;
  labels: { name: string }[];
  state: string;
  created_at: string;
  html_url: string;
};
const liveIssue = (number: number, labels: string[], state = "open"): IssueFixture => ({
  number, title: "Closed mid-scan", labels: labels.map(name => ({ name })), state,
  created_at: "2026-12-17T00:00:00Z", html_url: `https://github.com/example/repo/issues/${number}`,
});

function claimFixture() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "bug-claim-reread-"));
  const work = path.join(dir, "work"), remote = path.join(dir, "origin.git"), mock = path.join(dir, "mock.mjs");
  const reads = path.join(dir, "reads.json");
  mkdirSync(path.join(work, "docs/plans"), { recursive: true });
  const git = (...args: string[]) => execFileSync("git", args, { cwd: work, encoding: "utf8", stdio: "pipe" }).trim();
  execFileSync("git", ["init", "--bare", remote], { stdio: "pipe" });
  git("init", "-b", "main");
  git("config", "user.name", "Fixture");
  git("config", "user.email", "fixture@example.test");
  git("remote", "add", "origin", remote);
  const task = { id: "W", title: "W title", row: "W", packet: "docs/plans/test.md", tier: 2,
    lane: "w", branch: "agent/queue/w", status: "todo", dependsOn: [], syncedTo: "D-001" };
  writeFileSync(path.join(work, "docs/plans/test.md"), "# Fixture\n");
  writeFileSync(path.join(work, "docs/plans/assignments.json"), JSON.stringify({ version: 1, repo: "o/r", tasks: [task] }));
  writeFileSync(path.join(work, "docs/DECISIONS.md"), ["# Decisions", "| ID | Date | Decision | Evidence | Notes | Status |",
    "|---|---|---|---|---|---|", "| D-001 | 2026-11-20 | Fixture | e | Affects tasks: none. | adopted |", ""].join("\n"));
  git("add", "docs"); git("commit", "-m", "fixture"); git("push", "-u", "origin", "main");
  const head = git("rev-parse", "HEAD");
  writeFileSync(mock, `
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
const setup = JSON.parse(process.env.REF_FIXTURE);
const record = key => writeFileSync(setup.reads, JSON.stringify([...(existsSync(setup.reads) ? JSON.parse(readFileSync(setup.reads, 'utf8')) : []), key]));
const response = body => ({ ok: true, status: 200, json: async () => body });
let lists = 0;
globalThis.fetch = async input => {
  const url = String(input);
  if (url.includes('/issues?')) { record('list'); return response(lists++ === 0 ? setup.openIssues : setup.nextOpenIssues); }
  if (/\\/issues\\/\\d+$/.test(url)) {
    record('issue');
    if (setup.issueError) return { ok: false, status: 404, json: async () => ({}) };
    return response(setup.liveIssue);
  }
  if (url.includes('/actions/workflows/ci.yml/runs?branch=main')) return response({ workflow_runs: [{ status: 'completed', conclusion: 'success', head_sha: setup.head, updated_at: new Date().toISOString() }] });
  if (url.includes('/pulls?state=open') || url.includes('/pulls?state=closed')) return response([]);
  throw Error('unexpected fixture fetch: ' + url);
};
`);
  const run = (setup: { liveIssue?: IssueFixture; issueError?: boolean; openIssues?: IssueFixture[] }) => spawnSync(process.execPath, ["--import", mock, CLI, "--claim", "Fixture · bugclaim"], {
    cwd: work, encoding: "utf8", timeout: 25_000, env: { ...process.env,
      NEXT_TASK_LIST_REF: "origin/main", NODE_USE_ENV_PROXY: "1", GH_TOKEN: "fixture-only",
      REF_FIXTURE: JSON.stringify({ head, reads, openIssues: [liveIssue(7, ["bug", "automated"])], nextOpenIssues: [], ...setup }) },
  });
  const remoteHas = (branch: string) => spawnSync("git", ["--git-dir", remote, "rev-parse", "--verify", "-q", `refs/heads/${branch}`]).status === 0;
  const readLog = () => existsSync(reads) ? JSON.parse(readFileSync(reads, "utf8")) as string[] : [];
  return { dir, run, remoteHas, readLog };
}
const output = (r: ReturnType<typeof spawnSync>) => `${r.stdout ?? ""}\n${r.stderr ?? ""}`;

describe("PICKER-bug-issue-claim-reread: the real CLI never claims a closed bug issue", () => {
  const withFixture = (test: (f: ReturnType<typeof claimFixture>) => void) => {
    const f = claimFixture();
    try { test(f); } finally { rmSync(f.dir, { recursive: true, force: true }); }
  };

  it("re-picks instead of claiming when the issue closed after the open-issue scan", () => withFixture(f => {
    const result = f.run({ liveIssue: liveIssue(7, ["bug", "automated"], "closed") });
    expect(result.status, output(result)).toBe(0);
    expect(f.readLog()).toContain("issue");
    expect(f.remoteHas(ISSUE_BRANCH)).toBe(false);
    expect(f.remoteHas("agent/queue/w")).toBe(true);
    expect(result.stdout).toContain("NEXT: BUILD W");
  }));

  it("re-picks when the issue lost its eligible labels mid-run", () => withFixture(f => {
    const result = f.run({ liveIssue: liveIssue(7, ["question"]) });
    expect(result.status, output(result)).toBe(0);
    expect(f.remoteHas(ISSUE_BRANCH)).toBe(false);
    expect(f.remoteHas("agent/queue/w")).toBe(true);
  }));

  it("fails closed without a claim when the issue re-read is unreadable", () => withFixture(f => {
    const result = f.run({ issueError: true });
    expect(result.status, output(result)).toBe(2);
    expect(f.remoteHas(ISSUE_BRANCH)).toBe(false);
    expect(f.remoteHas("agent/queue/w")).toBe(false);
    expect(output(result)).toContain("issue #7");
  }));

  it("claims an open eligible issue exactly as before", () => withFixture(f => {
    const result = f.run({ liveIssue: liveIssue(7, ["bug", "automated"]) });
    expect(result.status, output(result)).toBe(0);
    expect(result.stdout).toContain("NEXT: FIX BUG #7");
    expect(f.remoteHas(ISSUE_BRANCH)).toBe(true);
    expect(f.remoteHas("agent/queue/w")).toBe(false);
  }));

  it("makes no single-issue read for a static task", () => withFixture(f => {
    const result = f.run({ openIssues: [] });
    expect(result.status, output(result)).toBe(0);
    expect(result.stdout).toContain("NEXT: BUILD W");
    expect(f.readLog()).not.toContain("issue");
    expect(f.remoteHas("agent/queue/w")).toBe(true);
  }));
});

// PICKER-bug-fix-lookup (D-548): the loaded closed-PR page misses #3271 for issue #2665, so the picker must look
// the issue's own branch up by head, take #3271 as its fix and hand out the fresh round branch.
function bugFixLookupFixture() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "picker-bug-lookup-"));
  const work = path.join(dir, "work"), remote = path.join(dir, "origin.git"), mock = path.join(dir, "mock.mjs");
  mkdirSync(path.join(work, "docs/plans"), { recursive: true });
  mkdirSync(path.join(work, "client/src/pages/explore"), { recursive: true });
  mkdirSync(path.join(work, "scripts"), { recursive: true });
  const git = (...args: string[]) => execFileSync("git", args, { cwd: work, encoding: "utf8", stdio: "pipe" }).trim();
  execFileSync("git", ["init", "--bare", remote], { stdio: "pipe" });
  git("init", "-b", "main");
  git("config", "user.name", "Fixture");
  git("config", "user.email", "fixture@example.test");
  git("remote", "add", "origin", remote);
  const task = { id: "W", title: "W title", row: "W", packet: "docs/plans/test.md", tier: 2,
    lane: "w", branch: "agent/queue/w", status: "todo", dependsOn: [], syncedTo: "D-001" };
  writeFileSync(path.join(work, "docs/plans/test.md"), "# Fixture\n");
  writeFileSync(path.join(work, "docs/plans/assignments.json"), JSON.stringify({ version: 1, repo: "o/r", tasks: [task] }));
  writeFileSync(path.join(work, "docs/DECISIONS.md"), ["# Decisions", "| ID | Date | Decision | Evidence | Notes | Status |",
    "|---|---|---|---|---|---|", "| D-001 | 2026-11-20 | Fixture | e | Affects tasks: none. | adopted |", ""].join("\n"));
  git("add", "docs"); git("commit", "-m", "fixture"); git("push", "-u", "origin", "main");
  const base = git("rev-parse", "HEAD");
  git("switch", "-c", "agent/queue/qa-scheduled-capture-starvation");
  writeFileSync(path.join(work, "scripts/capture.ts"), "export const capture = 1;\n");
  git("add", "scripts/capture.ts"); git("commit", "-m", "QA-scheduled-capture-starvation"); git("push", "origin", "HEAD");
  const mention = git("rev-parse", "HEAD");
  git("switch", "main"); git("merge", "--no-ff", "-m", "QA-scheduled-capture-starvation", "agent/queue/qa-scheduled-capture-starvation");
  const mentionMerge = git("rev-parse", "HEAD");
  const live = { ...liveIssue(2665, ["bug", "automated"]), title: "Live QA: network-seeker /requests — LCP 4096 ms exceeds 4000 ms" };
  const fixBranch = "agent/bug/2665-live-qa-network-seeker-requests-lcp-4096-ms-exceeds-4000-ms";
  git("switch", "-c", fixBranch);
  writeFileSync(path.join(work, "client/src/pages/explore/Requests.tsx"), "export const requests = 1;\n");
  git("add", "client/src/pages/explore/Requests.tsx"); git("commit", "-m", "BUG-2665: speed up /requests"); git("push", "origin", "HEAD");
  const fixHead = git("rev-parse", "HEAD");
  git("switch", "main"); git("merge", "--no-ff", "-m", "BUG-2665: speed up /requests", fixBranch);
  const fixMerge = git("rev-parse", "HEAD");
  git("commit", "--allow-empty", "-m", "release web");
  const web = git("rev-parse", "HEAD");
  git("push", "origin", "main");
  const closedPage = [{ number: 3987, state: "closed", merged_at: "2026-12-20T11:06:00Z", merge_commit_sha: mentionMerge,
    head: { ref: "agent/queue/qa-scheduled-capture-starvation", sha: mention }, body: "Refs #2665" }];
  const fixPull = { number: 3271, state: "closed", merged_at: "2026-12-18T00:00:00Z", merge_commit_sha: fixMerge,
    head: { ref: fixBranch, sha: fixHead }, body: "Refs #2665" };
  const failing = `Still failing in https://github.com/example/repo/actions/runs/50073538696\n\nSigned-in live QA as the demo seeker found problems on \`/requests\`.\n\n- **390px** (document 200):\n  - LCP 7748 ms exceeds 4000 ms\n\nRelease: API \`${"a".repeat(8)}\` · web \`${web.slice(0, 8)}\``;
  writeFileSync(mock, `
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
const setup = JSON.parse(process.env.REF_FIXTURE);
const record = key => writeFileSync(setup.reads, JSON.stringify([...(existsSync(setup.reads) ? JSON.parse(readFileSync(setup.reads, 'utf8')) : []), key]));
const response = body => ({ ok: true, status: 200, json: async () => body });
let lists = 0;
globalThis.fetch = async input => {
  const url = String(input);
  if (url.includes('/issues?')) { record('list'); return response(lists++ === 0 ? setup.openIssues : setup.nextOpenIssues); }
  if (url.includes('/issues/2665/comments')) { record('comments'); return response(setup.comments); }
  if (url.includes('head=')) {
    record('head');
    if (setup.headError) return { ok: false, status: 500, json: async () => ({}) };
    return response(setup.headPulls);
  }
  if (/\\/issues\\/\\d+$/.test(url)) {
    record('issue');
    if (setup.issueError) return { ok: false, status: 404, json: async () => ({}) };
    return response(setup.liveIssue);
  }
  if (url.includes('/actions/workflows/ci.yml/runs?branch=main')) return response({ workflow_runs: [{ status: 'completed', conclusion: 'success', head_sha: setup.head, updated_at: new Date().toISOString() }] });
  if (url.includes('/pulls?state=open')) return response([]);
  if (url.includes('/pulls?state=closed')) return response(setup.closedPulls);
  throw Error('unexpected fixture fetch: ' + url);
};
`);
  const run = (setup: { headError?: boolean; closedPulls?: unknown[]; headPulls?: unknown[] }) => spawnSync(process.execPath, ["--import", mock, CLI, "--claim", "Fixture · bugclaim"], {
    cwd: work, encoding: "utf8", timeout: 25_000, env: { ...process.env,
      NEXT_TASK_LIST_REF: "origin/main", NODE_USE_ENV_PROXY: "1", GH_TOKEN: "fixture-only",
      REF_FIXTURE: JSON.stringify({ head: web, reads: path.join(dir, "reads.json"), openIssues: [live], nextOpenIssues: [],
        liveIssue: live, comments: [{ user: { login: "github-actions[bot]" }, created_at: "2026-12-20T12:33:00Z", body: failing }],
        headPulls: [fixPull], closedPulls: closedPage, ...setup }) },
  });
  const remoteHas = (branch: string) => spawnSync("git", ["--git-dir", remote, "rev-parse", "--verify", "-q", `refs/heads/${branch}`]).status === 0;
  return { dir, run, remoteHas, fixBranch, base, mentionMerge, fixMerge, web };
}

describe("PICKER-bug-fix-lookup: the issue's own branch PR is looked up by head (D-548)", () => {
  it("re-offers #2665 on the fresh round branch when #3271 is missing from the loaded closed page", () => {
    const f = bugFixLookupFixture();
    try {
      const round = f.fixBranch.replace("agent/bug/2665-", "agent/bug/2665-r1-");
      const result = f.run({});
      expect(result.status, output(result)).toBe(0);
      expect(result.stdout).toContain("NEXT: FIX BUG #2665");
      expect(result.stdout).toContain(round);
      expect(result.stdout).toContain("Round 1 fix");
      expect(f.remoteHas(round)).toBe(true);
      expect(f.remoteHas(f.fixBranch)).toBe(true);
    } finally { rmSync(f.dir, { recursive: true, force: true }); }
  });

  it("keeps today's done state when the by-head lookup is unreadable", () => {
    const f = bugFixLookupFixture();
    try {
      const round = f.fixBranch.replace("agent/bug/2665-", "agent/bug/2665-r1-");
      const result = f.run({ headError: true });
      expect(result.status, output(result)).toBe(0);
      expect(result.stdout).toContain("NEXT: BUILD W");
      expect(result.stdout).not.toContain("FIX BUG #2665");
      expect(f.remoteHas(round)).toBe(false);
    } finally { rmSync(f.dir, { recursive: true, force: true }); }
  });
});

// PICKER-bug-post-fix-evidence (D-993): a merged PR is fix evidence only when it changed a deployed path; an
// own-branch or superseded PR that changed only docs/scripts with a still-failing newest QA comment re-offers the
// fresh round branch instead of reading done, and a mentioning non-deployed PR never marks an issue landed.
function bugPostFixEvidenceFixture(setup: {
  ownPaths?: string[] | null;
  mentionPaths?: string[] | null;
  supersededPaths?: string[] | null;
  qa: "failing" | "passing" | "ambiguous" | "pre-fix";
  issuesAlwaysOpen?: boolean;
}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "picker-bug-evidence-"));
  const work = path.join(dir, "work"), remote = path.join(dir, "origin.git"), mock = path.join(dir, "mock.mjs");
  mkdirSync(path.join(work, "docs/plans"), { recursive: true });
  const git = (...args: string[]) => execFileSync("git", args, { cwd: work, encoding: "utf8", stdio: "pipe" }).trim();
  execFileSync("git", ["init", "--bare", remote], { stdio: "pipe" });
  git("init", "-b", "main");
  git("config", "user.name", "Fixture");
  git("config", "user.email", "fixture@example.test");
  git("remote", "add", "origin", remote);
  const task = { id: "W", title: "W title", row: "W", packet: "docs/plans/test.md", tier: 2,
    lane: "w", branch: "agent/queue/w", status: "todo", dependsOn: [], syncedTo: "D-001" };
  writeFileSync(path.join(work, "docs/plans/test.md"), "# Fixture\n");
  writeFileSync(path.join(work, "docs/plans/assignments.json"), JSON.stringify({ version: 1, repo: "o/r", tasks: [task] }));
  writeFileSync(path.join(work, "docs/DECISIONS.md"), ["# Decisions", "| ID | Date | Decision | Evidence | Notes | Status |",
    "|---|---|---|---|---|---|", "| D-001 | 2026-11-20 | Fixture | e | Affects tasks: none. | adopted |", ""].join("\n"));
  git("add", "docs"); git("commit", "-m", "fixture"); git("push", "-u", "origin", "main");
  const writePath = (file: string, content: string) => {
    mkdirSync(path.dirname(path.join(work, file)), { recursive: true });
    writeFileSync(path.join(work, file), content);
  };
  const mergeBranch = (branch: string, files: string[]) => {
    git("switch", "-c", branch);
    for (const file of files) writePath(file, `export const fixture = ${JSON.stringify(file)};\n`);
    git("add", "-A"); git("commit", "-m", branch); git("push", "origin", "HEAD");
    const head = git("rev-parse", "HEAD");
    git("switch", "main"); git("merge", "--no-ff", "-m", branch, branch);
    return { head, merge: git("rev-parse", "HEAD") };
  };
  const number = 2665;
  const title = "Live QA: network-seeker /requests — LCP 4096 ms exceeds 4000 ms";
  const baseBranch = bugIssueBranch({ number, title });
  let preWeb: string | null = null;
  if (setup.qa === "pre-fix") { git("commit", "--allow-empty", "-m", "release web (pre-fix)"); preWeb = git("rev-parse", "HEAD"); }
  const own = setup.ownPaths ? mergeBranch(baseBranch, setup.ownPaths) : null;
  const mention = setup.mentionPaths ? mergeBranch("agent/queue/qa-scheduled-capture-starvation", setup.mentionPaths) : null;
  const superseded = setup.supersededPaths ? mergeBranch("agent/queue/perf-requests-usable", setup.supersededPaths) : null;
  if (setup.qa !== "pre-fix") git("commit", "--allow-empty", "-m", "release web (post-fix)");
  const web = setup.qa === "pre-fix" ? preWeb! : git("rev-parse", "HEAD");
  git("push", "origin", "main");
  const live = { ...liveIssue(number, ["bug", "automated"]), title };
  const release8 = web.slice(0, 8);
  const body = setup.qa === "failing" || setup.qa === "pre-fix"
    ? `Still failing in https://github.com/example/repo/actions/runs/50073538696\n\nSigned-in live QA as the demo seeker found problems on \`/requests\`.\n\n- **390px** (document 200):\n  - LCP 7748 ms exceeds 4000 ms\n\nRelease: API \`${release8}\` · web \`${release8}\``
    : setup.qa === "passing"
      ? `Passed in https://github.com/example/repo/actions/runs/50073538696. Closing (D-409).`
      : `Still failing in https://github.com/example/repo/actions/runs/50073538696\n\nNo release line.`;
  const comments = [{ user: { login: "github-actions[bot]" }, created_at: "2026-12-20T12:33:00Z", body }];
  const closedPulls: unknown[] = [];
  if (mention) closedPulls.push({ number: 3987, state: "closed", merged_at: "2026-12-20T11:06:00Z", merge_commit_sha: mention.merge,
    head: { ref: "agent/queue/qa-scheduled-capture-starvation", sha: mention.head }, body: `Refs #${number}` });
  const headPulls: unknown[] = own ? [{ number: 3271, state: "closed", merged_at: "2026-12-18T00:00:00Z", merge_commit_sha: own.merge,
    head: { ref: baseBranch, sha: own.head }, body: `Refs #${number}` }] : [];
  const openPulls: unknown[] = superseded ? [{ number: 3644, state: "open", html_url: "https://github.com/o/r/pull/3644",
    body: "Superseded: PR #3641 (BUG-3629)", head: { ref: baseBranch, sha: "f".repeat(40), repo: { full_name: "o/r" } } }] : [];
  const supersededPull = superseded ? { number: 3641, state: "closed", merged_at: "2026-12-17T00:00:00Z",
    merge_commit_sha: superseded.merge, head: { ref: "agent/queue/perf-requests-usable", sha: superseded.head }, body: "" } : null;
  writeFileSync(mock, `
import { readFileSync } from 'node:fs';
const setup = JSON.parse(process.env.REF_FIXTURE);
const response = body => ({ ok: true, status: 200, json: async () => body });
let lists = 0;
globalThis.fetch = async input => {
  const url = String(input);
  if (url.includes('/issues?')) return response(lists++ === 0 || setup.issuesAlwaysOpen ? setup.openIssues : []);
  if (url.includes('/issues/2665/comments')) return response(setup.comments);
  if (/\\/issues\\/\\d+\\/comments/.test(url)) return response([]);
  if (url.includes('/issues/3644/events')) return response([]);
  if (url.includes('/pulls/3641')) return response(setup.supersededPull);
  if (url.includes('head=')) return response(setup.headPulls);
  if (/\\/issues\\/\\d+$/.test(url)) return response(setup.liveIssue);
  if (url.includes('/actions/workflows/ci.yml/runs?branch=main')) return response({ workflow_runs: [{ status: 'completed', conclusion: 'success', head_sha: setup.mainHead, updated_at: new Date().toISOString() }] });
  if (url.includes('/actions/workflows/ci.yml/runs?')) return response({ workflow_runs: [] });
  if (url.includes('/pulls?state=open')) return response(setup.openPulls);
  if (url.includes('/pulls?state=closed')) return response(setup.closedPulls);
  throw Error('unexpected fixture fetch: ' + url);
};
`);
  const run = () => spawnSync(process.execPath, ["--import", mock, CLI, "--claim", "Fixture · bugclaim"], {
    cwd: work, encoding: "utf8", timeout: 25_000, env: { ...process.env,
      NEXT_TASK_LIST_REF: "origin/main", NODE_USE_ENV_PROXY: "1", GH_TOKEN: "fixture-only",
      REF_FIXTURE: JSON.stringify({ mainHead: web, openIssues: [live], liveIssue: live, comments, headPulls, closedPulls, openPulls, supersededPull, issuesAlwaysOpen: Boolean(setup.issuesAlwaysOpen) }) },
  });
  const remoteHas = (branch: string) => spawnSync("git", ["--git-dir", remote, "rev-parse", "--verify", "-q", `refs/heads/${branch}`]).status === 0;
  return { dir, run, remoteHas, baseBranch, round: bugIssueBranch({ number, title }, { round: 1 }) };
}

describe("PICKER-bug-post-fix-evidence: a non-deployed merge never counts as a fix (D-993)", () => {
  const withFixture = (setup: Parameters<typeof bugPostFixEvidenceFixture>[0], test: (f: ReturnType<typeof bugPostFixEvidenceFixture>) => void) => {
    const f = bugPostFixEvidenceFixture(setup);
    try { test(f); } finally { rmSync(f.dir, { recursive: true, force: true }); }
  };

  it("re-offers the fresh round branch when the own-branch merge changed only docs/scripts and QA still fails", () => withFixture({ ownPaths: ["scripts/live-qa-network.mjs"], qa: "failing" }, f => {
    const result = f.run();
    expect(result.status, output(result)).toBe(0);
    expect(result.stdout).toContain("NEXT: FIX BUG #2665");
    expect(result.stdout).toContain(f.round);
    expect(result.stdout).toContain("Round 1 fix");
    expect(f.remoteHas(f.round)).toBe(true);
  }));

  it("never lets a mentioning docs/scripts PR mark the issue landed", () => withFixture({ mentionPaths: ["scripts/live-qa-network.mjs"], qa: "failing" }, f => {
    const result = f.run();
    expect(result.status, output(result)).toBe(0);
    expect(result.stdout).toContain("NEXT: FIX BUG #2665");
    expect(result.stdout).toContain(f.baseBranch);
    expect(result.stdout).not.toContain(f.round);
    expect(f.remoteHas(f.round)).toBe(false);
  }));

  it("is not fix evidence when a Superseded note names a merged docs/scripts PR, and re-offers the fresh round branch", () => withFixture({ supersededPaths: ["docs/plans/x.md", "scripts/live-qa-network.mjs"], qa: "failing" }, f => {
    const result = f.run();
    expect(result.status, output(result)).toBe(0);
    expect(result.stdout).toContain("NEXT: FIX BUG #2665");
    expect(result.stdout).toContain(f.round);
    expect(result.stdout).toContain("Round 1 fix");
    expect(f.remoteHas(f.round)).toBe(true);
  }));

  it("still counts a Superseded note naming a merged deployed fix, and re-offers the round on a proven post-fix failure", () => withFixture({ supersededPaths: ["client/src/pages/requests.tsx"], qa: "failing" }, f => {
    const result = f.run();
    expect(result.status, output(result)).toBe(0);
    expect(result.stdout).toContain("NEXT: FIX BUG #2665");
    expect(result.stdout).toContain(f.round);
    expect(f.remoteHas(f.round)).toBe(true);
  }));

  it("keeps today's state for a pre-fix, passing or ambiguous QA comment on a non-deployed own-branch merge", () => {
    for (const qa of ["pre-fix", "passing", "ambiguous"] as const) {
      withFixture({ ownPaths: ["scripts/live-qa-network.mjs"], qa }, f => {
        const result = f.run();
        expect(result.status, `${qa}: ${output(result)}`).toBe(0);
        expect(result.stdout, qa).toContain("NEXT: BUILD W");
        expect(result.stdout, qa).not.toContain("FIX BUG #2665");
        expect(f.remoteHas(f.round), qa).toBe(false);
      });
    }
  });
});

// PICKER-bug-round-branch-claim: a fresh round branch (agent/bug/<n>-r<k>-<slug>) is chosen only by the bug-issue
// augmentation, after the branch map was loaded. Before the fix the view had no entry for the round branch, so an
// active claim on it read as no claim: every picker run offered the round build and its claim push always failed
// non-fast-forward ("another agent pushed first" six times), jamming the queue on the first open round issue.
describe("PICKER-bug-round-branch-claim: a fresh round branch that already carries a claim is in progress", () => {
  it("reads the round branch's claim and hands the next eligible row instead of failing to claim it", () => {
    const f = bugPostFixEvidenceFixture({ ownPaths: ["client/src/pages/requests.tsx"], qa: "failing", issuesAlwaysOpen: true });
    try {
      const work = path.join(f.dir, "work");
      const g = (...args: string[]) => execFileSync("git", args, { cwd: work, encoding: "utf8" }).trim();
      g("switch", "-c", f.round);
      g("commit", "--allow-empty", "-m", "Claim BUG-2665: Other session · z9z9");
      g("push", "origin", "HEAD");
      const claimedTip = g("rev-parse", "HEAD");
      g("switch", "main");
      const result = f.run();
      expect(result.status, output(result)).toBe(0);
      expect(result.stdout).toContain("NEXT: BUILD W");
      expect(result.stdout).not.toContain("FIX BUG #2665");
      expect(output(result)).not.toContain("another agent pushed first");
      const tip = execFileSync("git", ["--git-dir", path.join(f.dir, "origin.git"), "rev-parse", f.round], { encoding: "utf8" }).trim();
      expect(tip).toBe(claimedTip);
    } finally { rmSync(f.dir, { recursive: true, force: true }); }
  });
});
