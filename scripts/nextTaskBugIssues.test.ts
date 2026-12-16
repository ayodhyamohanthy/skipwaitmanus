// @vitest-environment node
// PICKER-bug-issues (D-409, D-418): live QA issues enter the ordinary picker lifecycle without
// becoming static assignment rows or closing themselves when a fix merges.
import { describe, expect, it } from "vitest";
import {
  bugIssueBranch,
  bugIssueTask,
  bugIssueTasks,
  collectOpenIssues,
  pickNextTask,
} from "./nextTaskCore.mjs";
import { queueGateViolation } from "./queue-gate.mjs";
import { renderPick } from "./nextTaskText.mjs";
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
