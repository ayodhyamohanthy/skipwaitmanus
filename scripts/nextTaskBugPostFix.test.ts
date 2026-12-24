// @vitest-environment node
// PICKER-bug-post-fix-failure (D-512, D-548): a bug issue whose merged fix still fails matching live QA on a
// release containing the landed merge commit is handed out again on the fresh round branch
// agent/bug/<n>-r<k>-<slug>; a pending, pre-fix, unreadable or ambiguous comment keeps today's done state.
import { describe, expect, it } from "vitest";
import {
  bugIssueBranch,
  bugIssueBranchHeadQuery,
  bugIssueOwnBranchPull,
  bugIssueBranchMatches,
  bugIssueTask,
  bugIssueTaskFromBranch,
  bugIssueTasks,
  collectIssueComments,
  hasDeployedPath,
  isDeployedPath,
  parseBugIssueBranch,
  pickNextTask,
  postFixFailureOnRelease,
  postFixFailureProven,
  qaStillFailingRelease,
} from "./nextTaskCore.mjs";
import { queueGateViolation } from "./queue-gate.mjs";
import { findGateRow } from "./review-gate.mjs";
import { renderPick } from "./nextTaskText.mjs";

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
const RUN_URL = "https://github.com/ayodhyamohanthy/skipwaitmanus/actions/runs/48665561920";
const stillFailing = (web: string, api = "07a59a07") =>
  `Still failing in ${RUN_URL}\n\nSigned-in live QA as the demo referrer-journey found problems on \`/inbox#slow-4g\`.\n\n- **390px** (document 200):\n  - Commit usable 5305 ms exceeds 5000 ms\n\nRelease: API \`${api}\` · web \`${web}\``;
const mainCi = { state: "green", sha: "a".repeat(40), url: "https://ci.example/main" };
const normal = {
  id: "NORMAL", title: "normal task", row: "NORMAL", packet: "docs/plans/QA-automated-testers.md", tier: 2,
  lane: "normal", branch: "agent/queue/normal", status: "todo", dependsOn: [],
};
const pick = (tasks: unknown[], branches: [string, unknown][] = [], mergedHeads: [string, Set<string>][] = [], extra: Record<string, unknown> = {}) => pickNextTask({
  tasks, mainCi, branches: new Map(branches), openPrs: new Map(), mergedHeads: new Map(mergedHeads), reports: [],
  now: Date.parse("2026-12-17T00:00:00Z"), claimant: "Kimi · test", register: [], ...extra,
});

describe("PICKER-bug-post-fix-failure: the QA filer comment decides", () => {
  it("reads the newest QA filer Still failing comment with its release line", () => {
    const older = comment(QA_FILER, stillFailing("11111111"), "2026-12-10T22:41:47Z");
    const newest = comment(QA_FILER, stillFailing("de49a69c"), "2026-12-10T22:47:11Z");
    const human = comment("ayodhyamohanthy", "a later human note", "2026-12-11T01:00:00Z");
    expect(qaStillFailingRelease([older, newest, human])).toEqual({ api: "07a59a07", web: "de49a69c" });
  });

  it("keeps today's state when the newest filer comment is unreadable, ambiguous or not Still failing", () => {
    const good = comment(QA_FILER, stillFailing("de49a69c"));
    expect(qaStillFailingRelease(null)).toBeNull();
    expect(qaStillFailingRelease([])).toBeNull();
    expect(qaStillFailingRelease([comment("someone", stillFailing("de49a69c"))])).toBeNull();
    expect(qaStillFailingRelease([comment(QA_FILER, "Passed in https://example.test; closing (D-409).")])).toBeNull();
    expect(qaStillFailingRelease([comment(QA_FILER, "Still failing in https://example.test/actions/runs/1\n\nNo release line.")])).toBeNull();
    expect(qaStillFailingRelease([comment(QA_FILER, "Still failing in https://example.test/actions/runs/1\n\nRelease: API `xyz` · web `de49a69c`")])).toBeNull();
    // Two filer comments at the same newest instant are ambiguous.
    expect(qaStillFailingRelease([good, comment(QA_FILER, stillFailing("aaaaaaaa"), good.created_at)])).toBeNull();
    // An unreadable timestamp is ambiguous, never guessed into newest.
    expect(qaStillFailingRelease([{ user: { login: QA_FILER }, created_at: "not-a-date", body: stillFailing("de49a69c") }])).toBeNull();
  });
});

describe("PICKER-bug-post-fix-failure: the failure must be on a release containing the fix", () => {
  const MERGE = "d".repeat(40);
  const failure = (web = "de49a69c", api = "07a59a07") => [
    comment(QA_FILER, stillFailing(web, api)),
  ];

  it("requires the side the fix changed: client needs the web release, server the API release", () => {
    const seen: string[] = [];
    const webOnly = (release: string) => { seen.push(release); return release === "de49a69c"; };
    expect(postFixFailureProven({ comments: failure(), changedPaths: ["client/src/pages/Explore.tsx"], mergeSha: MERGE, descends: webOnly })).toBe(true);
    expect(seen).toEqual(["de49a69c"]);
    seen.length = 0;
    // The comment names web de49a69c and api 07a59a07; a server fix must descend on the API side.
    expect(postFixFailureProven({ comments: failure(), changedPaths: ["server/db.ts"], mergeSha: MERGE, descends: webOnly })).toBe(false);
    expect(seen).toEqual(["07a59a07"]);
    // A fix that changed neither deployed side (docs or scripts only) proves nothing.
    expect(postFixFailureProven({ comments: failure(), changedPaths: ["scripts/next-task.mjs"], mergeSha: MERGE, descends: () => true })).toBe(false);
  });

  it("stays done when QA is still pending, the failure is pre-fix or the fix changed both sides with one before it", () => {
    expect(postFixFailureProven({ comments: [], changedPaths: ["client/src/pages/Explore.tsx"], mergeSha: MERGE, descends: () => true })).toBe(false);
    expect(postFixFailureProven({ comments: failure(), changedPaths: ["client/src/pages/Explore.tsx"], mergeSha: MERGE, descends: () => false })).toBe(false);
    expect(postFixFailureProven({ comments: failure(), changedPaths: ["client/src/pages/Explore.tsx", "server/db.ts"], mergeSha: MERGE, descends: (release: string) => release === "de49a69c" })).toBe(false);
    expect(postFixFailureProven({ comments: failure(), changedPaths: ["client/src/pages/Explore.tsx", "server/db.ts"], mergeSha: MERGE, descends: () => true })).toBe(true);
  });

  it("reads issue comments completely and fails closed on an unreadable page", async () => {
    const first = Array.from({ length: 100 }, (_, index) => comment(QA_FILER, `note ${index}`));
    const complete = await collectIssueComments({ firstPage: first, fetchPage: async page => page === 2 ? [comment(QA_FILER, stillFailing("de49a69c"))] : [] });
    expect(complete.complete).toBe(true);
    expect(complete.comments).toHaveLength(101);
    const unreadable = await collectIssueComments({ firstPage: first, fetchPage: async () => { throw new Error("502"); } });
    expect(unreadable.complete).toBe(false);
    expect(unreadable.reason).toContain("502");
    expect((await collectIssueComments({ firstPage: null, fetchPage: async () => [] })).complete).toBe(false);
  });
});

describe("PICKER-bug-post-fix-failure: the fresh round branch and hand-out", () => {
  const open = issue();
  const baseTask = bugIssueTask(open)!;
  const MERGE = "d".repeat(40);
  const TASK_MERGE = "b".repeat(40);

  it("names round 0 as the base branch and round k as agent/bug/<n>-r<k>-<slug>", () => {
    expect(bugIssueBranch(open)).toBe(baseTask.branch);
    expect(bugIssueBranch(open, { round: 1 })).toBe(baseTask.branch.replace(/^agent\/bug\/2178-/, "agent/bug/2178-r1-"));
    expect(bugIssueBranch(open, { round: 2 })).toBe(baseTask.branch.replace(/^agent\/bug\/2178-/, "agent/bug/2178-r2-"));
    expect(parseBugIssueBranch(baseTask.branch)).toMatchObject({ number: 2178, round: 0 });
    expect(parseBugIssueBranch(bugIssueBranch(open, { round: 1 }))).toMatchObject({ number: 2178, round: 1 });
    expect(parseBugIssueBranch("agent/bug/2178-")).toBeNull();
    expect(parseBugIssueBranch("agent/bug/0-r1-x")).toBeNull();
  });

  it("matches the base branch or a round branch only for the same live issue and title slug", () => {
    const roundOne = bugIssueBranch(open, { round: 1 });
    expect(bugIssueBranchMatches(baseTask.branch, open)).toBe(true);
    expect(bugIssueBranchMatches(roundOne, open)).toBe(true);
    expect(bugIssueBranchMatches(bugIssueBranch(open, { round: 2 }), open)).toBe(true);
    expect(bugIssueBranchMatches(roundOne, issue(2178, "another title"))).toBe(false);
    expect(bugIssueBranchMatches(roundOne, issue(9999))).toBe(false);
    // A base slug that begins "r1-" is still the issue's base branch.
    const baseOnly = issue(77, "R1 broken layout");
    expect(bugIssueBranch(baseOnly)).toBe("agent/bug/77-r1-broken-layout");
    expect(bugIssueBranchMatches("agent/bug/77-r1-broken-layout", baseOnly)).toBe(true);
  });

  it("hands a proven post-fix failure out on -r1 and never hands the same round out twice", () => {
    const fresh = bugIssueTask(open, { round: 1 })!;
    expect(fresh).toMatchObject({ id: "BUG-2178", branch: bugIssueBranch(open, { round: 1 }), round: 1 });
    const merged = [[baseTask.branch, new Set([TASK_MERGE])]] as [string, Set<string>][];
    expect(pick([fresh, normal], [], merged)).toMatchObject({ kind: "build", task: { id: "BUG-2178", branch: fresh.branch } });
    // An existing claim on -r1 stays its holder's work.
    const claimed = { tipMs: Date.parse("2026-12-17T00:00:00Z"), tipSha: "c".repeat(40), merged: false, markers: [{ verb: "Claim", id: "BUG-2178", who: "Other · holder" }] };
    expect(pick([fresh, normal], [[fresh.branch, claimed]], merged)).toMatchObject({ kind: "build", task: { id: "NORMAL" } });
    // Its own holder resumes it there.
    const mine = { ...claimed, markers: [{ verb: "Claim", id: "BUG-2178", who: "Kimi · test" }] };
    expect(pick([fresh, normal], [[fresh.branch, mine]], merged)).toMatchObject({ kind: "continue", task: { id: "BUG-2178" } });
    // A second landing moves the issue to -r2.
    const roundTwo = bugIssueTask(open, { round: 2 })!;
    const mergedAfterSecond: [string, Set<string>][] = [[bugIssueBranch(open, { round: 1 }), new Set(["c".repeat(40)])]];
    expect(pick([roundTwo, normal], [], mergedAfterSecond)).toMatchObject({ kind: "build", task: { id: "BUG-2178", branch: roundTwo.branch } });
  });

  it("hands a closed issue to no one", () => {
    expect(bugIssueTasks([issue(2178, TITLE, { state: "closed" })])).toEqual([]);
    expect(bugIssueTask(issue(2178, TITLE, { state: "closed" }))).toBeNull();
  });
});

describe("PICKER-bug-post-fix-failure: the gates and the text accept the round branch", () => {
  const open = issue();
  const baseTask = bugIssueTask(open)!;
  const roundOne = bugIssueBranch(open, { round: 1 });
  const roundTwo = bugIssueBranch(open, { round: 2 });

  it("accepts the base or -r<k> branch in the queue gate for the same issue, and nothing looser", () => {
    const gate = (branch: string, body = "Refs #2178", extra: Record<string, unknown> = {}) =>
      queueGateViolation({ tasks: [], branch, changed: ["client/src/pages/Explore.tsx"], issues: [open], pullRequestBody: body, ...extra });
    expect(gate(baseTask.branch)).toBeNull();
    expect(gate(roundOne)).toBeNull();
    expect(gate(roundTwo)).toBeNull();
    expect(gate("agent/bug/2178-r1-another-slug")).toContain("slug");
    expect(gate("agent/bug/9999-r1-live-qa-referrer-journey-inbox-slow-4g-commit-usable-5305-ms-exceeds-5000")).toContain("could not be verified");
    expect(gate(roundOne, "Fixes #2178")).toContain("closing");
    expect(gate(roundOne, "Refs #2178", { closingIssues: [2178] })).toContain("closing");
    expect(gate(roundOne, "Refs #2178", { issues: [{ ...open, state: "closed" }] })).toContain("could not be verified");
  });

  it("keeps review-gate and scope recognition on the round branch for the same issue", () => {
    expect(bugIssueTaskFromBranch(roundOne)).toMatchObject({ id: "BUG-2178", branch: roundOne, bugIssue: true, issueNumber: 2178, bugRound: 1 });
    expect(bugIssueTaskFromBranch(baseTask.branch)).toMatchObject({ id: "BUG-2178", bugIssue: true, bugRound: 0 });
    expect(findGateRow([], roundOne)).toMatchObject({ id: "BUG-2178", branch: roundOne, tier: 2, bugIssue: true });
    expect(findGateRow([], `agent/review/${roundOne.slice("agent/bug/".length)}`)).toMatchObject({ id: "BUG-2178", bugIssue: true });
  });

  it("prints the round in the assignment and keeps Refs and the keep-open rule", () => {
    const task = bugIssueTask(open, { round: 1 })!;
    const rendered = renderPick({ kind: "build", task, ciRunning: false }, { who: "Kimi · text", date: "2026-12-17", claimed: false });
    expect(rendered).toContain("FIX BUG #2178");
    expect(rendered).toContain("Round 1 fix");
    expect(rendered).toContain(task.branch);
    expect(rendered).toContain("Refs #2178");
    expect(rendered).toContain("Keep the issue open");
  });
});

describe("PICKER-bug-fix-lookup: the issue's own branch pull request is looked up by head", () => {
  const base = "agent/bug/2665-live-qa-network-seeker-requests-lcp-4096-ms-exceeds-4000-ms";
  const head = `ayodhyamohanthy:${base}`;
  const pull = (number: number, ref: string, extra: Record<string, unknown> = {}) => ({
    number, state: "closed", merged_at: "2026-12-18T00:00:00Z", head: { ref }, merge_commit_sha: "e".repeat(40), body: "", ...extra,
  });

  it("builds the by-head closed query from the repo owner and branch, and null when it cannot", () => {
    expect(bugIssueBranchHeadQuery({ repo: "ayodhyamohanthy/skipwaitmanus", branch: base }))
      .toBe(`/pulls?state=closed&head=${encodeURIComponent(head)}&sort=updated&direction=desc&per_page=100`);
    expect(bugIssueBranchHeadQuery({ repo: "ayodhyamohanthy/skipwaitmanus", branch: "agent/bug/x+y" }))
      .toContain(encodeURIComponent("ayodhyamohanthy:agent/bug/x+y"));
    expect(bugIssueBranchHeadQuery({ repo: "no-owner", branch: base })).toBeNull();
    expect(bugIssueBranchHeadQuery({ repo: "o/r", branch: "" })).toBeNull();
  });

  it("takes the issue's own branch PR from the loaded page first, then the by-head lookup; an unreadable lookup is never an empty page", () => {
    const mention = pull(3987, "agent/queue/qa-scheduled-capture-starvation");
    const own = pull(3271, base);
    expect(bugIssueOwnBranchPull({ branch: base, loaded: [mention, own] })).toEqual({ pull: own, unreadable: false });
    expect(bugIssueOwnBranchPull({ branch: base, loaded: [mention], lookup: [own] })).toEqual({ pull: own, unreadable: false });
    expect(bugIssueOwnBranchPull({ branch: base, loaded: [mention], lookup: null })).toEqual({ pull: null, unreadable: true });
    expect(bugIssueOwnBranchPull({ branch: base, loaded: [mention], lookup: { message: "Bad credentials" } })).toEqual({ pull: null, unreadable: true });
    expect(bugIssueOwnBranchPull({ branch: base, loaded: [mention], lookup: [] })).toEqual({ pull: null, unreadable: false });
    // GitHub's head filter may return a prefix match; only the exact branch counts.
    expect(bugIssueOwnBranchPull({ branch: base, lookup: [pull(3271, `${base}-2`)] })).toEqual({ pull: null, unreadable: false });
  });
});

// PICKER-bug-post-fix-evidence (D-993): a merged PR is fix evidence only when it changed a deployed path, and a
// non-deployed own-branch merge still re-offers the fresh round branch when the newest QA comment proves a post-fix failure.
describe("PICKER-bug-post-fix-evidence: only a deployed path is fix evidence (D-993)", () => {
  it("tells deployed web and API paths from docs, scripts and workflow files", () => {
    for (const path of ["client/src/pages/Requests.tsx", "shared/jobsResults.ts", "server/db.ts", "functions/jobs/[id].ts"]) {
      expect(isDeployedPath(path), path).toBe(true);
      expect(hasDeployedPath(["docs/plans/PICKER-bug-post-fix-evidence.md", path]), path).toBe(true);
    }
    for (const path of ["docs/plans/PICKER-bug-post-fix-evidence.md", "scripts/live-qa-network.mjs", ".github/workflows/ci.yml", "README.md", ""]) {
      expect(isDeployedPath(path), path).toBe(false);
    }
    expect(hasDeployedPath(["scripts/a.mjs", "docs/b.md"])).toBe(false);
    expect(hasDeployedPath([])).toBe(false);
    expect(hasDeployedPath(null)).toBe(false);
  });

  it("proves a post-fix failure only when both release SHAs descend from the merge", () => {
    const mergeSha = "d".repeat(40);
    const comments = [comment(QA_FILER, stillFailing("de49a69c", "07a59a07"))];
    expect(postFixFailureOnRelease({ comments, mergeSha, descends: release => release === "de49a69c" || release === "07a59a07" })).toBe(true);
    // A release built before the merge (one side does not descend) is pre-fix: keep today's state.
    expect(postFixFailureOnRelease({ comments, mergeSha, descends: release => release === "de49a69c" })).toBe(false);
    expect(postFixFailureOnRelease({ comments, mergeSha, descends: () => false })).toBe(false);
  });

  it("keeps today's state for pending, passing, unreadable or ambiguous QA comments", () => {
    const mergeSha = "d".repeat(40);
    const descends = () => true;
    expect(postFixFailureOnRelease({ comments: [], mergeSha, descends })).toBe(false);
    expect(postFixFailureOnRelease({ comments: null, mergeSha, descends })).toBe(false);
    expect(postFixFailureOnRelease({ comments: [comment(QA_FILER, "Passed in https://example.test; closing (D-409).")], mergeSha, descends })).toBe(false);
    expect(postFixFailureOnRelease({ comments: [comment(QA_FILER, stillFailing("de49a69c"))], mergeSha: "not-a-sha", descends })).toBe(false);
    expect(postFixFailureOnRelease({ comments: [comment("someone", stillFailing("de49a69c"))], mergeSha, descends })).toBe(false);
  });
});

// PICKER-bug-post-fix-evidence (D-993): a re-offered round branch is new work. The earlier round's landed report on the
// same issue id must not mark the fresh round done (D-942), or the issue stays stale and is never handed out again.
describe("PICKER-bug-post-fix-evidence: an old landed report never hides a fresh round (D-993)", () => {
  it("hands the fresh round branch even when the issue's earlier fix has a landed report", () => {
    const open = issue();
    const base = bugIssueTask(open)!;
    const round = bugIssueTask(open, { round: 1 })!;
    const landed = { id: base.id, status: "landed", who: "Other · prior", at: Date.parse("2026-12-16T00:00:00Z"), note: "PR #3271 merged" };
    // Today's round 0 row stays done through its landed report.
    expect(pick([base, normal], [], [], { reports: [landed] })).toMatchObject({ kind: "build", task: { id: "NORMAL" } });
    // The fresh round branch is new work, never marked done by the old round's landed report.
    expect(pick([round, normal], [], [], { reports: [landed] })).toMatchObject({ kind: "build", task: { id: base.id, branch: round.branch } });
  });
});
