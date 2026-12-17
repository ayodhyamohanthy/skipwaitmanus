// @vitest-environment node
// PICKER-bug-post-fix-failure (D-512, D-548): a bug issue whose merged fix still fails matching live QA on a
// release that contains the landed merge commit is handed out again on a fresh round branch
// agent/bug/<n>-r<k>-<slug>; a pending, pre-fix, unreadable or ambiguous comment keeps today's done state.
import { describe, expect, it } from "vitest";
import {
  bugIssueBranch,
  bugIssueBranchMatches,
  bugIssueRoundBranch,
  bugIssueTask,
  bugIssueTaskFromBranch,
  bugIssueTasks,
  collectIssueComments,
  fixReleaseSides,
  latestStillFailingComment,
  parseBugIssueBranch,
  pickNextTask,
  postFixReoffer,
  withPostFixRound,
} from "./nextTaskCore.mjs";
import { queueGateViolation } from "./queue-gate.mjs";
import { findGateRow } from "./review-gate.mjs";
import { renderPick } from "./nextTaskText.mjs";
import { bugPostFixReoffers } from "./next-task.mjs";

const TITLE = "Live QA: referrer-journey /inbox#slow-4g — Commit usable 5305 ms exceeds 5000 ms";
const issue = (number = 2178, title = TITLE, extra: Record<string, unknown> = {}) => ({
  number,
  title,
  labels: [{ name: "bug" }, { name: "automated" }],
  state: "open",
  created_at: "2026-12-01T00:00:00Z",
  html_url: `https://github.com/example/repo/issues/${number}`,
  ...extra,
});
const QA_FILER = "github-actions[bot]";
const comment = (login: string, body: string, at = "2026-12-10T22:47:11Z") => ({ user: { login }, created_at: at, body });
const runUrl = "https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/48665561920";
const stillFailing = (web: string, api = "07a59a07") =>
  `Still failing in ${runUrl}\n\nSigned-in live QA as the demo referrer-journey found problems on \`/inbox#slow-4g\`.\n\n- **390px** (document 200):\n  - LCP 4100 ms exceeds 4000 ms\n\nRelease: API \`${api}\` · web \`${web}\``;
const MERGE = "d".repeat(40);
const OTHER_MERGE = "e".repeat(40);
const landedFix = (round: number, paths: string[], mergeSha = MERGE) => ({ round, mergeSha, paths });
const mainCi = { state: "green", sha: "a".repeat(40), url: "https://ci.example/main" };
const normal = {
  id: "NORMAL", title: "normal task", row: "NORMAL", packet: "docs/plans/QA-automated-testers.md", tier: 2,
  lane: "normal", branch: "agent/queue/normal", status: "todo", dependsOn: [],
};
const claiming = (tasks: unknown[], branches: [string, unknown][] = [], mergedHeads: [string, Set<string>][] = []) => pickNextTask({
  tasks, mainCi, branches: new Map(branches), openPrs: new Map(), mergedHeads: new Map(mergedHeads), reports: [],
  now: Date.parse("2026-12-17T00:00:00Z"), claimant: "Kimi · test", register: [],
});
const base = (open = issue()) => bugIssueTask(open)!;

describe("PICKER-bug-post-fix-failure: the QA comment and the landed fix", () => {
  it("reads the newest QA filer Still failing comment with its release line", () => {
    const older = comment(QA_FILER, stillFailing("11111111"), "2026-12-10T22:41:47Z");
    const newest = comment(QA_FILER, stillFailing("de49a69c"), "2026-12-10T22:47:11Z");
    const human = comment("ayodhyamohanthy", "a later human note", "2026-12-11T01:00:00Z");
    expect(latestStillFailingComment([older, newest, human])).toEqual({ runUrl, apiSha: "07a59a07", webSha: "de49a69c" });
  });

  it("keeps today's state when the newest filer comment is unreadable or ambiguous", () => {
    const good = comment(QA_FILER, stillFailing("de49a69c"), "2026-12-10T22:47:11Z");
    expect(latestStillFailingComment(null)).toBeNull();
    expect(latestStillFailingComment([])).toBeNull();
    expect(latestStillFailingComment([comment("someone", stillFailing("de49a69c"))])).toBeNull();
    expect(latestStillFailingComment([comment(QA_FILER, "Passed in https://example.test; closing (D-409).")])).toBeNull();
    expect(latestStillFailingComment([comment(QA_FILER, "Still failing in https://example.test/actions/runs/1\n\nNo release line.")])).toBeNull();
    expect(latestStillFailingComment([comment(QA_FILER, "Still failing in https://example.test/actions/runs/1\n\nRelease: API `xyz` · web `de49a69c`")])).toBeNull();
    // Two filer comments at the same newest instant are ambiguous.
    expect(latestStillFailingComment([good, comment(QA_FILER, stillFailing("aaaaaaaa"), "2026-12-10T22:47:11Z")])).toBeNull();
    // An unreadable timestamp is ambiguous, never guessed into newest.
    expect(latestStillFailingComment([{ user: { login: QA_FILER }, created_at: "not-a-date", body: stillFailing("de49a69c") }])).toBeNull();
  });

  it("names the side each changed path deploys to; other paths alone name none", () => {
    expect(fixReleaseSides(["client/src/pages/Explore.tsx", "shared/moneyCopy.ts"])).toEqual(new Set(["web"]));
    expect(fixReleaseSides(["server/db.ts", "shared/x.ts"])).toEqual(new Set(["api"]));
    expect(fixReleaseSides(["client/src/a.tsx", "server/b.ts"])).toEqual(new Set(["web", "api"]));
    expect(fixReleaseSides(["docs/plans/x.md", "scripts/next-task.mjs"])).toBeNull();
    expect(fixReleaseSides([])).toBeNull();
    expect(fixReleaseSides(null)).toBeNull();
  });

  it("reads issue comments completely and fails closed on an unreadable page", async () => {
    const first = Array.from({ length: 100 }, (_, index) => comment(QA_FILER, `note ${index}`, `2026-12-01T00:${String(index % 60).padStart(2, "0")}:00Z`));
    const complete = await collectIssueComments({ firstPage: first, fetchPage: async page => page === 2 ? [comment(QA_FILER, stillFailing("de49a69c"))] : [] });
    expect(complete.complete).toBe(true);
    expect(complete.comments).toHaveLength(101);
    const unreadable = await collectIssueComments({ firstPage: first, fetchPage: async () => { throw new Error("502"); } });
    expect(unreadable.complete).toBe(false);
    expect(unreadable.reason).toContain("502");
    expect((await collectIssueComments({ firstPage: null, fetchPage: async () => [] })).complete).toBe(false);
  });
});

describe("PICKER-bug-post-fix-failure: when the issue is handed out again", () => {
  const open = issue();
  const failure = latestStillFailingComment([comment(QA_FILER, stillFailing("de49a69c"))]);
  const descendsFrom = (mergeSha: string) => (from: string, release: string) => from === mergeSha && release === "de49a69c";

  it("stays done while QA is still pending: no Still failing comment proves nothing", () => {
    expect(postFixReoffer({ issue: open, landed: [landedFix(0, ["client/src/pages/Explore.tsx"])], failure: null, isAncestor: descendsFrom(MERGE) })).toBeNull();
    const task = base(open);
    const branch = { tipMs: Date.parse("2026-12-10T22:28:00Z"), tipSha: "b".repeat(40), merged: true, markers: [] };
    expect(claiming([task, normal], [[task.branch, branch]], [[task.branch, new Set(["b".repeat(40)])]])).toMatchObject({ kind: "build", task: { id: "NORMAL" } });
  });

  it("stays done when the failure ran on a release before the landed fix", () => {
    const preFix = latestStillFailingComment([comment(QA_FILER, stillFailing("00000000"))]);
    expect(postFixReoffer({ issue: open, landed: [landedFix(0, ["client/src/pages/Explore.tsx"])], failure: preFix, isAncestor: descendsFrom(MERGE) })).toBeNull();
    expect(postFixReoffer({ issue: open, landed: [landedFix(0, ["client/src/pages/Explore.tsx"])], failure, isAncestor: () => false })).toBeNull();
  });

  it("requires the side the fix changed: client needs the web release, server the API release", () => {
    const seen: string[] = [];
    const spy = (from: string, release: string) => { seen.push(`${from}:${release}`); return from === MERGE && release === "de49a69c"; };
    expect(postFixReoffer({ issue: open, landed: [landedFix(0, ["client/src/pages/Explore.tsx"])], failure, isAncestor: spy })).not.toBeNull();
    expect(seen).toEqual([`${MERGE}:de49a69c`]);
    seen.length = 0;
    // The comment names web de49a69c and api 07a59a07; a server fix must descend on the API side.
    expect(postFixReoffer({ issue: open, landed: [landedFix(0, ["server/db.ts"])], failure, isAncestor: spy })).toBeNull();
    expect(seen).toEqual([`${MERGE}:07a59a07`]);
    // A fix that changed neither deployed side (docs or scripts only) proves nothing.
    expect(postFixReoffer({ issue: open, landed: [landedFix(0, ["scripts/next-task.mjs"])], failure, isAncestor: () => true })).toBeNull();
  });

  it("handles a fix that changed both sides only when both releases descend from it", () => {
    const both = latestStillFailingComment([comment(QA_FILER, stillFailing("de49a69c", "07a59a07"))]);
    const calls: string[] = [];
    const isAncestor = (from: string, release: string) => { calls.push(release); return from === MERGE && (release === "de49a69c" || release === "07a59a07"); };
    expect(postFixReoffer({ issue: open, landed: [landedFix(0, ["client/src/pages/Explore.tsx", "server/db.ts"])], failure: both, isAncestor })).toMatchObject({ round: 1 });
    expect(calls.sort()).toEqual(["07a59a07", "de49a69c"]);
    // One side before the fix keeps it done.
    expect(postFixReoffer({ issue: open, landed: [landedFix(0, ["client/src/pages/Explore.tsx", "server/db.ts"])], failure: both, isAncestor: (from: string, release: string) => from === MERGE && release === "de49a69c" })).toBeNull();
  });

  it("re-offers once on -r1 and hands the issue out on that fresh branch", () => {
    const task = base(open);
    const reoffer = postFixReoffer({ issue: open, landed: [landedFix(0, ["client/src/pages/Explore.tsx"])], failure, isAncestor: descendsFrom(MERGE) });
    expect(reoffer).toEqual({ round: 1, branch: bugIssueRoundBranch(open, 1) });
    expect(reoffer!.branch).toMatch(/^agent\/bug\/2178-r1-live-qa-referrer-journey-inbox-slow-4g-/);
    const reoffered = withPostFixRound(task, reoffer);
    expect(reoffered).toMatchObject({ id: "BUG-2178", branch: reoffer!.branch, bugRound: 1 });
    const merged: [string, Set<string>][] = [[task.branch, new Set(["b".repeat(40)])]];
    expect(claiming([reoffered, normal], [], merged)).toMatchObject({ kind: "build", task: { id: "BUG-2178", branch: reoffer!.branch } });
    // Never handed out twice: an existing claim on -r1 stays its holder's work.
    const claimed = { tipMs: Date.parse("2026-12-17T00:00:00Z"), tipSha: "c".repeat(40), merged: false, markers: [{ verb: "Claim", id: "BUG-2178", who: "Other · holder" }] };
    expect(claiming([reoffered, normal], [[reoffer!.branch, claimed]], merged)).toMatchObject({ kind: "build", task: { id: "NORMAL" } });
    // Its own holder resumes it there.
    const mine = { ...claimed, markers: [{ verb: "Claim", id: "BUG-2178", who: "Kimi · test" }] };
    expect(claiming([reoffered, normal], [[reoffer!.branch, mine]], merged)).toMatchObject({ kind: "continue", task: { id: "BUG-2178" } });
  });

  it("after a second landing re-offers on -r2, and a failure before that fix stays done", () => {
    const second = withPostFixRound(base(open), { round: 1, branch: bugIssueRoundBranch(open, 1) });
    const landed = [landedFix(0, ["client/src/pages/Explore.tsx"], MERGE), landedFix(1, ["client/src/pages/Explore.tsx"], OTHER_MERGE)];
    const reoffer = postFixReoffer({ issue: open, landed, failure, isAncestor: (from: string, release: string) => release === "de49a69c" && (from === MERGE || from === OTHER_MERGE) });
    expect(reoffer).toEqual({ round: 2, branch: bugIssueRoundBranch(open, 2) });
    expect(reoffer!.branch).toMatch(/^agent\/bug\/2178-r2-/);
    const next = withPostFixRound(second, reoffer);
    expect(claiming([next, normal], [], [[bugIssueRoundBranch(open, 1), new Set(["c".repeat(40)])]])).toMatchObject({ kind: "build", task: { id: "BUG-2178", branch: reoffer!.branch } });
    // A QA failure on a release that does not descend from the newest landed fix is not that fix's failure.
    expect(postFixReoffer({ issue: open, landed, failure, isAncestor: (from: string) => from === MERGE })).toBeNull();
    // Gaps, duplicates or unreadable rounds are ambiguous and stay done.
    expect(postFixReoffer({ issue: open, landed: [landedFix(0, ["client/src/a.tsx"]), landedFix(2, ["client/src/a.tsx"])], failure, isAncestor: () => true })).toBeNull();
    expect(postFixReoffer({ issue: open, landed: [landedFix(0, ["client/src/a.tsx"]), landedFix(1, ["client/src/a.tsx"])], failure, isAncestor: () => true })).not.toBeNull();
    expect(postFixReoffer({ issue: open, landed: [landedFix(0, ["client/src/a.tsx"]), landedFix(0, ["client/src/a.tsx"])], failure, isAncestor: () => true })).toBeNull();
    expect(postFixReoffer({ issue: open, landed: [landedFix(0, ["client/src/a.tsx"], "not-a-sha")], failure, isAncestor: () => true })).toBeNull();
  });

  it("a closed issue is never dispatched again", () => {
    const closed = issue(2178, TITLE, { state: "closed" });
    expect(bugIssueTasks([closed])).toEqual([]);
    expect(bugIssueTask(closed)).toBeNull();
    const failure = latestStillFailingComment([comment(QA_FILER, stillFailing("de49a69c"))]);
    expect(postFixReoffer({ issue: closed, landed: [landedFix(0, ["client/src/pages/Explore.tsx"])], failure, isAncestor: () => true })).toBeNull();
  });
});

describe("PICKER-bug-post-fix-failure: round branches in the gates and the text", () => {
  const open = issue();
  const roundOne = bugIssueRoundBranch(open, 1);
  const roundTwo = bugIssueRoundBranch(open, 2);

  it("parses every stable branch shape and matches only the same live issue and slug", () => {
    expect(parseBugIssueBranch(bugIssueBranch(open))).toMatchObject({ number: 2178, round: 0 });
    expect(parseBugIssueBranch(roundOne)).toMatchObject({ number: 2178, round: 1 });
    expect(parseBugIssueBranch(roundTwo)).toMatchObject({ number: 2178, round: 2 });
    expect(parseBugIssueBranch("agent/bug/2178-")).toBeNull();
    expect(parseBugIssueBranch("agent/bug/0-r1-x")).toBeNull();
    expect(bugIssueBranchMatches(bugIssueBranch(open), open)).toBe(true);
    expect(bugIssueBranchMatches(roundOne, open)).toBe(true);
    expect(bugIssueBranchMatches(roundTwo, open)).toBe(true);
    expect(bugIssueBranchMatches(roundOne, issue(2178, "another title"))).toBe(false);
    expect(bugIssueBranchMatches(roundOne, issue(9999))).toBe(false);
    // A base slug that begins "r1-" is still the issue's base branch.
    const baseOnly = issue(77, "R1 broken layout");
    expect(bugIssueBranch(baseOnly)).toBe("agent/bug/77-r1-broken-layout");
    expect(bugIssueBranchMatches("agent/bug/77-r1-broken-layout", baseOnly)).toBe(true);
    expect(bugIssueRoundBranch(baseOnly, 1)).toBe("agent/bug/77-r1-r1-broken-layout");
  });

  it("accepts the -r<k> branch in the queue gate for the same issue, and nothing looser", () => {
    const gate = (branch: string, body = "Refs #2178", extra: Record<string, unknown> = {}) => queueGateViolation({ tasks: [], branch, changed: ["client/src/pages/Explore.tsx"], issues: [open], pullRequestBody: body, ...extra });
    expect(gate(roundOne)).toBeNull();
    expect(gate(roundTwo)).toBeNull();
    expect(gate(bugIssueBranch(open))).toBeNull();
    expect(gate("agent/bug/2178-r1-another-slug")).toContain("slug");
    expect(gate("agent/bug/9999-r1-live-qa-referrer-journey-inbox-slow-4g-commit-usable-5305-ms-exceeds-5000")).toContain("could not be verified");
    expect(gate(roundOne, "Fixes #2178")).toContain("closing");
    expect(gate(roundOne, "Refs #2178", { closingIssues: [2178] })).toContain("closing");
    expect(gate(roundOne, "Refs #2178", { issues: [{ ...open, state: "closed" }] })).toContain("could not be verified");
  });

  it("keeps review-gate and scope recognition on the round branch for the same issue", () => {
    expect(bugIssueTaskFromBranch(roundOne)).toMatchObject({ id: "BUG-2178", branch: roundOne, bugIssue: true, issueNumber: 2178, bugRound: 1 });
    expect(bugIssueTaskFromBranch(bugIssueBranch(open))).toMatchObject({ id: "BUG-2178", bugIssue: true, bugRound: 0 });
    expect(findGateRow([], roundOne)).toMatchObject({ id: "BUG-2178", branch: roundOne, tier: 2, bugIssue: true });
    expect(findGateRow([], `agent/review/${roundOne.slice("agent/bug/".length)}`)).toMatchObject({ id: "BUG-2178", bugIssue: true });
  });

  it("prints the round in the assignment and keeps Refs and the keep-open rule", () => {
    const task = withPostFixRound(base(open), { round: 1, branch: roundOne });
    const rendered = renderPick({ kind: "build", task, ciRunning: false }, { who: "Kimi · text", date: "2026-12-17", claimed: false });
    expect(rendered).toContain("FIX BUG #2178");
    expect(rendered).toContain("Round 1 fix");
    expect(rendered).toContain(roundOne);
    expect(rendered).toContain("Refs #2178");
    expect(rendered).toContain("Keep the issue open");
  });
});

type Landing = { branch: string; headSha: string; mergeSha: string; baseSha: string };

function fakeGit(input: { landings: Landing[]; paths: Record<string, string[]>; releases: Record<string, string>; descends: (mergeSha: string, release: string) => boolean }) {
  const { landings, paths, releases, descends } = input;
  const byMerge = new Map(landings.map(l => [l.mergeSha, l]));
  const heads = new Set(landings.map(l => l.headSha));
  const shortByFull = new Map(Object.entries(releases).map(([short, full]) => [full, short]));
  return (...args: string[]): string | null => {
    const [cmd, ...rest] = args;
    if (cmd === "cat-file" && rest[0] === "-e") {
      const target = rest[1] ?? "";
      const sha = target.endsWith("^{commit}") ? target.slice(0, -"^{commit}".length) : target;
      return target.endsWith("^{commit}") && (byMerge.has(sha) || heads.has(sha)) ? "" : null;
    }
    if (cmd === "merge-base" && rest[0] === "--is-ancestor") {
      const [, from, to] = rest;
      if (to === "origin/main") return byMerge.has(from) ? "" : null;
      const short = shortByFull.get(to) ?? (to in releases ? to : null);
      return short && byMerge.has(from) && descends(from, short) ? "" : null;
    }
    if (cmd === "rev-list" && rest[0] === "--parents") {
      const landing = byMerge.get(rest[3] ?? "");
      return landing ? `${landing.mergeSha} ${landing.baseSha} ${landing.headSha}` : null;
    }
    if (cmd === "rev-parse" && rest[0] === "--verify") {
      const target = rest[2] ?? "";
      if (target.endsWith("^1^{tree}")) {
        const landing = byMerge.get(target.slice(0, -"^1^{tree}".length));
        return landing ? `${landing.baseSha}-tree` : null;
      }
      if (target.endsWith("^{tree}")) {
        const landing = byMerge.get(target.slice(0, -"^{tree}".length));
        return landing ? `${landing.mergeSha}-tree` : null;
      }
      if (target.endsWith("^1^{commit}")) {
        const landing = byMerge.get(target.slice(0, -"^1^{commit}".length));
        return landing ? landing.baseSha : null;
      }
      if (target.endsWith("^{commit}")) return releases[target.slice(0, -"^{commit}".length)] ?? null;
      return null;
    }
    if (cmd === "diff" && rest[0] === "--name-only") {
      const landing = byMerge.get(rest[3] ?? "");
      return landing ? (paths[landing.branch] ?? []).join("\n") : null;
    }
    if (cmd === "log" && rest.includes("--no-merges")) {
      const range = rest[rest.length - 1] ?? "";
      const landing = landings.find(l => range === `${l.baseSha}..${l.headSha}`);
      return landing ? (paths[landing.branch] ?? []).join("\n") : null;
    }
    return null;
  };
}

describe("PICKER-bug-post-fix-failure: the loader re-offers only landed issues whose release descends", () => {
  const REPO = "ayodhyamohanthy/skipwaitmanus";
  const open = issue();
  const task = base(open);
  const other = bugIssueTasks([issue(3001, "Live QA: seeker /agents — account menu: button Account menu is not visible", "2026-12-16T00:00:00Z")])[0];
  const base0: Landing = { branch: task.branch, mergeSha: MERGE, headSha: "b".repeat(40), baseSha: "a".repeat(40) };
  const releases = { de49a69c: "1".repeat(40), "07a59a07": "2".repeat(40), "00000000": "3".repeat(40) };
  const readGithubReturning = (comments: Record<number, unknown[] | Error>, allPulls: unknown[] = []) => {
    const calls: string[] = [];
    const read = async (_repo: string, path: string) => {
      calls.push(path);
      const match = /^\/issues\/(\d+)\/comments\?per_page=100&page=(\d+)$/.exec(path);
      if (match) {
        const entry = comments[Number(match[1])];
        if (entry instanceof Error) throw entry;
        if (!entry) throw new Error(`unexpected comment read for issue ${match[1]}`);
        return match[2] === "1" ? entry : [];
      }
      if (path.startsWith("/pulls?state=all&head=")) return allPulls;
      throw new Error(`unexpected path ${path}`);
    };
    return { calls, read };
  };

  it("re-offers a landed issue on -r1, then on -r2 after the second landing, and reads no unlanded issue", async () => {
    const readGit = fakeGit({ landings: [base0], paths: { [task.branch]: ["client/src/pages/Explore.tsx"] }, releases, descends: (merge, release) => merge === MERGE && release === "de49a69c" });
    const { calls, read } = readGithubReturning({ 2178: [comment(QA_FILER, stillFailing("de49a69c"))] });
    const next = await bugPostFixReoffers({
      repo: REPO, tasks: [task, other], closedPulls: [], readGit, readGithub: read,
      landedEvidence: new Map([[task.branch, { state: "merged", number: 2479, mergeSha: MERGE }]]),
    });
    expect(next[0]).toMatchObject({ id: "BUG-2178", branch: bugIssueRoundBranch(open, 1), bugRound: 1 });
    expect(next[1]).toBe(other);
    expect(calls).toContain("/issues/2178/comments?per_page=100&page=1");
    expect(calls.some(path => path.includes("/issues/3001/"))).toBe(false);
    expect(calls.some(path => path.startsWith("/pulls?state=all&head="))).toBe(true);

    // The first round lands: its merge is on the closed list and the QA failure is on a release containing it.
    const roundOne = bugIssueRoundBranch(open, 1);
    const second: Landing = { branch: roundOne, mergeSha: OTHER_MERGE, headSha: "c".repeat(40), baseSha: "d".repeat(40) };
    const pull = { number: 2999, merged_at: "2026-12-17T01:00:00Z", base: { ref: "main" }, head: { ref: roundOne, sha: "c".repeat(40), repo: { full_name: REPO } }, merge_commit_sha: OTHER_MERGE };
    const readGit2 = fakeGit({ landings: [base0, second], paths: { [task.branch]: ["client/src/pages/Explore.tsx"], [roundOne]: ["client/src/pages/Explore.tsx"] }, releases, descends: (_merge, release) => release === "de49a69c" });
    const again = await bugPostFixReoffers({
      repo: REPO, tasks: [withPostFixRound(task, { round: 1, branch: roundOne }), other], closedPulls: [pull], readGit: readGit2, readGithub: readGithubReturning({ 2178: [comment(QA_FILER, stillFailing("de49a69c"))] }).read,
      landedEvidence: new Map([[task.branch, { state: "merged", number: 2479, mergeSha: MERGE }]]),
    });
    expect(again[0]).toMatchObject({ id: "BUG-2178", branch: bugIssueRoundBranch(open, 2), bugRound: 2 });
  });

  it("keeps the task as it was when comments are unreadable, the failure is pre-fix, or the next round already merged", async () => {
    const paths = { [task.branch]: ["client/src/pages/Explore.tsx"] };
    const landedEvidence = new Map([[task.branch, { state: "merged", number: 2479, mergeSha: MERGE }]]);
    const readGit = fakeGit({ landings: [base0], paths, releases, descends: (merge, release) => merge === MERGE && release === "de49a69c" });
    const run = async (comments: unknown[] | Error, allPulls: unknown[] = [], git = readGit) => bugPostFixReoffers({
      repo: REPO, tasks: [task, other], closedPulls: [], readGit: git, readGithub: readGithubReturning({ 2178: comments, 3001: comments instanceof Error ? comments : [] }, allPulls).read, landedEvidence,
    });
    expect(await run(new Error("502"))).toEqual([task, other]);
    expect(await run([comment(QA_FILER, stillFailing("00000000"))])).toEqual([task, other]);
    expect(await run([comment(QA_FILER, "Passed in https://example.test; closing (D-409).")])).toEqual([task, other]);
    // A merged pull request on the next round means that round already ran: never handed out twice.
    const roundOne = bugIssueRoundBranch(open, 1);
    const mergedNext = [{ number: 3000, state: "closed", merged_at: "2026-12-17T01:00:00Z", head: { ref: roundOne } }];
    expect(await run([comment(QA_FILER, stillFailing("de49a69c"))], mergedNext)).toEqual([task, other]);
    // The round branch's own unreadable check fails closed too.
    const unreadableRound = async () => { throw new Error("403"); };
    const readMissingRound = async (_repo: string, path: string) => {
      if (path.startsWith("/issues/2178/comments")) return path.includes("page=1") ? [comment(QA_FILER, stillFailing("de49a69c"))] : [];
      if (path.startsWith("/pulls?state=all&head=")) return unreadableRound();
      throw new Error(`unexpected path ${path}`);
    };
    expect(await bugPostFixReoffers({ repo: REPO, tasks: [task, other], closedPulls: [], readGit, readGithub: readMissingRound, landedEvidence })).toEqual([task, other]);
    // A failure on a release before the landed fix keeps today's state.
    const preFixGit = fakeGit({ landings: [base0], paths, releases, descends: () => false });
    expect(await run([comment(QA_FILER, stillFailing("de49a69c"))], [], preFixGit)).toEqual([task, other]);
  });
});
