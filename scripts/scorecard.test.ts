import { describe, expect, it, vi } from "vitest";
import {
  classifyMerge, classifyPath, isRevert, kindOf, liveLine, median, mergedInWindow, reportCounts, sampleSpan, scorecardLines,
} from "./scorecard.mjs";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-10-30T00:00:00Z");

describe("PROCESS-scorecard: path rules (§0)", () => {
  it.each([
    ["docs/DECISIONS.md", "docs"],
    ["docs/plans/assignments.json", "docs"],
    ["app/docs/guide.md", "docs"],
    ["README.md", "docs"],
    [".github/copilot-instructions.md", "docs"],
    ["server/routes.test.ts", "test"],
    ["client/src/pages/Home.test.tsx", "test"],
    ["server/foo.spec.ts", "test"],
    ["scripts/nextTask.test.ts", "test"],
    ["scripts/scorecard.mjs", "script"],
    [".github/workflows/ci.yml", "script"],
    ["server/db.ts", "product"],
    ["client/src/App.tsx", "product"],
    ["shared/moneyCopy.ts", "product"],
    ["drizzle/deploy/0120_jobs.sql", "product"],
    ["package.json", "product"],
    ["server/docs.ts", "product"],
  ])("%s is %s", (path, kind) => {
    expect(classifyPath(path)).toBe(kind);
  });

  it("a merge with any product file is product code, even with tests and docs beside it", () => {
    expect(kindOf(["docs/BRIEF.md", "server/db.test.ts", "server/db.ts"])).toBe("product");
  });

  it("tests with docs or scripts beside them count as tests only when no product file changed", () => {
    expect(kindOf(["server/db.test.ts", "docs/BRIEF.md"])).toBe("tests");
    expect(kindOf(["scripts/next-task.mjs", "scripts/nextTask.test.ts"])).toBe("scripts");
  });

  it("documents alone are docs only; an unreadable diff is unknown, never docs", () => {
    expect(kindOf(["docs/BRIEF.md", "AGENTS.md"])).toBe("docs");
    expect(kindOf([])).toBe("unknown");
    expect(kindOf(null)).toBe("unknown");
  });
});

describe("PROCESS-scorecard: numbers", () => {
  it("median of odd and even samples, null for none", () => {
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeNull();
  });

  it("a revert is a pull request whose title starts with Revert", () => {
    expect(isRevert({ title: 'Revert "Per-credit range on /premium"' })).toBe(true);
    expect(isRevert({ title: "revert: drop pack copy" })).toBe(true);
    expect(isRevert({ title: "Add reverting guide" })).toBe(false);
  });

  it("keeps only merged pull requests from the window", () => {
    const prs = [
      { number: 1, merged_at: new Date(NOW - 1 * DAY).toISOString() },
      { number: 2, merged_at: null },
      { number: 3, merged_at: new Date(NOW - 8 * DAY).toISOString() },
    ];
    expect(mergedInWindow(prs, NOW, 7).map(p => p.number)).toEqual([1]);
  });

  it("states how many days the 100-item sample covers, and whether it is cut short", () => {
    const full = Array.from({ length: 100 }, (_, i) => ({ updated_at: new Date(NOW - i * 0.03 * DAY).toISOString() }));
    expect(sampleSpan(full, NOW)).toEqual({ days: 3, truncated: true });
    expect(sampleSpan([{ updated_at: new Date(NOW - 9 * DAY).toISOString() }], NOW)).toEqual({ days: 9, truncated: false });
    expect(sampleSpan([], NOW)).toEqual({ days: 0, truncated: false });
  });

  it("counts board reports in the window by status, and blocked reports per task", () => {
    const reports = [
      { id: "A", status: "blocked", at: NOW - DAY },
      { id: "A", status: "blocked", at: NOW - 2 * DAY },
      { id: "B", status: "blocked", at: NOW - DAY },
      { id: "B", status: "landed", at: NOW - DAY },
      { id: "C", status: "green", at: NOW - 10 * DAY },
    ];
    expect(reportCounts(reports, NOW, 7)).toEqual({
      total: 4,
      byStatus: { blocked: 3, landed: 1 },
      blockedByTask: [["A", 2], ["B", 1]],
    });
  });

  it("the live line says whether each surface serves main's head", () => {
    expect(liveLine("API", "abc1234567", "abc1234567", 0)).toBe("Live API: abc12345 = main");
    expect(liveLine("web", "def0000000", "abc1234567", 3)).toBe("Live web: def00000, main is abc12345 (3 commits ahead)");
    expect(liveLine("web", null, "abc1234567", null)).toBe("Live web: unknown (probe failed)");
  });
});

describe("PROCESS-scorecard: product merges after D-370", () => {
  const task = {
    id: "GROUP-provider", tier: 1, branch: "agent/queue/group-provider",
    owns: ["server/group/", "shared/group*.ts"],
  };
  const files = ["server/group/provider.ts", "shared/groupPlan.ts"];
  const current = { tasks: [task], files, loadBaseTasks: () => [] };
  const pr = (number: number, ref = task.branch, body = "private-body") => ({
    number, head: { ref }, merge_commit_sha: number.toString(16).padStart(40, "0"),
    created_at: "2026-12-17T08:00:00Z", merged_at: "2026-12-17T10:00:00Z",
    body, title: "private-title", user: { login: "private-author" },
  });
  const render = (...merged: ReturnType<typeof classifyMerge>[]) => scorecardLines({
    days: 7, sample: { days: 7, truncated: false }, merged,
    reports: { total: 0, byStatus: {}, blockedByTask: [] }, live: [],
  });
  const noneMissing = "Product-code merges with no queue row: 0";

  it.each(["Refs #99", "Fixes #99"])("counts a numbered bug branch with %s without claiming eligibility", body => {
    const lines = render(classifyMerge({ ...current, pr: pr(2824, "agent/bug/99-fix", body) }));
    expect(lines).toContain(noneMissing);
    expect(lines).toContain("Bug-fix branches (eligibility not verified): 1 (#2824)");
    expect(lines.join("\n")).not.toMatch(/private-|Refs #99|Fixes #99/);
  });

  it("reports a nonstandard bug branch separately even with a reference", () => {
    const lines = render(classifyMerge({ ...current, pr: pr(2832, "agent/bug/legacy-name", "Refs #99") }));
    expect(lines).toContain(noneMissing);
    expect(lines).toContain("Nonstandard bug branches: 1 (#2832)");
    expect(lines.join("\n")).not.toMatch(/Bug-fix branches.*#2832|Refs #99/);
  });

  it("needs neither a review nor a history read for a registered Tier 1 merge on Dec 17", () => {
    const loadBaseTasks = vi.fn(() => null);
    const lines = render(classifyMerge({ ...current, pr: pr(11), loadBaseTasks }));
    expect(loadBaseTasks).not.toHaveBeenCalled();
    expect(lines).toContain(noneMissing);
    expect(lines).toContain("Open-to-merge: median 2.0 h, longest 2.0 h (#11)");
    expect(lines.join("\n")).not.toMatch(/Tier 1|independent pass|outside declared owns|private-/i);
  });

  it("notices assignments.json outside declared owns, not folder or glob matches or a gate failure", () => {
    const changed = [...files, "docs/plans/assignments.json"];
    const lines = render(classifyMerge({ ...current, pr: pr(2748), files: changed }));
    expect(lines).toContain(noneMissing);
    expect(lines.filter(line => /outside declared owns/i.test(line))).toEqual([
      "Outside declared owns (notice): #2748 GROUP-provider: docs/plans/assignments.json",
    ]);
    expect(lines.join("\n")).not.toMatch(/failed|violation|private-/i);
  });

  it("uses the first parent's row and owns when today's row points to another branch", () => {
    const original = pr(41);
    const tasks = [{ ...task, branch: "agent/queue/group-provider-v2", owns: ["shared/other.ts"] }];
    const loadBaseTasks = vi.fn(() => [task]);
    const lines = render(classifyMerge({ pr: original, tasks, files: [...files, "shared/other.ts"], loadBaseTasks }));
    expect(loadBaseTasks).toHaveBeenCalledWith(original.merge_commit_sha);
    expect(lines).toContain(noneMissing);
    expect(lines).toContain("Outside declared owns (notice): #41 GROUP-provider: shared/other.ts");
    expect(lines.join("\n")).not.toMatch(/queue row unknown.*#41/i);
  });

  it("counts only a branch missing from both registries, not an unreadable base", () => {
    const lines = render(
      classifyMerge({ ...current, pr: pr(42, "outside/unregistered") }),
      classifyMerge({ ...current, pr: pr(43, "agent/queue/old"), loadBaseTasks: () => null }),
    );
    expect(lines).toContain("Product-code merges with no queue row: 1 (#42)");
    expect(lines).toContain("Queue row unknown (base registry unreadable): 1 (#43)");
    expect(lines.join("\n")).not.toContain("private-");
  });

  it("respects owner-direct and dependabot exemptions without loading history", () => {
    const loadBaseTasks = vi.fn(() => null);
    const direct = { ...pr(51, "outside/patch"), labels: [{ name: "owner-direct" }] };
    const lines = render(
      classifyMerge({ ...current, pr: direct, loadBaseTasks }),
      classifyMerge({ ...current, pr: pr(52, "dependabot/npm_and_yarn/update"), loadBaseTasks }),
    );
    expect(loadBaseTasks).not.toHaveBeenCalled();
    expect(lines).toContain(noneMissing);
    expect(lines.join("\n")).not.toMatch(/queue row unknown.*#5[12]/i);
  });

  it("limits queue and scope notices to product merges and keeps unreadable diffs unknown", () => {
    const loadBaseTasks = vi.fn(() => null);
    const cases = [
      { pr: pr(61), files: ["docs/BRIEF.md"] },
      { pr: pr(62, "agent/bug/99-fix"), files: ["server/db.test.ts"] },
      { pr: pr(63, "outside/tool"), files: ["scripts/scorecard.mjs"] },
      { pr: pr(64, "outside/unknown"), files: null },
    ];
    const lines = render(...cases.map(input => classifyMerge({ ...input, tasks: [task], loadBaseTasks })));
    expect(loadBaseTasks).not.toHaveBeenCalled();
    expect(lines).toContain("Merged PRs: 4 (product code 0, tests only 1, scripts 1, docs only 1, unknown 1)");
    expect(lines).toContain(noneMissing);
    expect(lines.join("\n")).not.toMatch(/(bug.*branches|outside declared owns|queue row unknown).*#6[1-4]/i);
  });
});

describe("PROCESS-scorecard: output", () => {
  const card = scorecardLines({
    days: 7,
    sample: { days: 12, truncated: false },
    merged: [
      { number: 10, kind: "product", hours: 0.3, untracked: true, tier1: "n/a", revert: false },
      { number: 11, kind: "product", hours: 5, untracked: false, tier1: "none", revert: false },
      { number: 12, kind: "docs", hours: 1, untracked: false, tier1: "n/a", revert: true },
      { number: 13, kind: "tests", hours: 2, untracked: false, tier1: null, revert: false },
      { number: 14, kind: "scripts", hours: 3, untracked: false, tier1: "unpinned", revert: false },
      { number: 15, kind: "product", hours: 4, untracked: false, tier1: "pass", revert: false },
    ],
    reports: { total: 2, byStatus: { blocked: 1, landed: 1 }, blockedByTask: [["X", 1]] },
    live: ["Live API: abc12345 = main"],
  });

  it("prints one number per line, in plain text", () => {
    expect(card).toContain("Merged PRs: 6 (product code 3, tests only 1, scripts 1, docs only 1, unknown 0)");
    expect(card).toContain("Product-code merges with no queue row: 1 (#10)");
    expect(card).toContain("Open-to-merge: median 2.5 h, longest 5.0 h (#11)");
    expect(card).toContain("Reverts: 1 (#12)");
    expect(card).toContain("Board reports: 2 (blocked 1, landed 1)");
    expect(card).toContain("Blocked reports per task: X 1");
    expect(card).toContain("Live API: abc12345 = main");
    expect(card[0]).toMatch(/^Scorecard: last 7 days; the PR sample covers 12 days$/);
  });

  it("omits the retired Tier 1 metrics even when old rows carry review data", () => {
    expect(card.filter(line => /Tier 1|independent pass|head-pinned verdicts/i.test(line))).toEqual([]);
  });

  it("says plainly when the sample is shorter than the window", () => {
    const short = scorecardLines({ days: 7, sample: { days: 3, truncated: true }, merged: [], reports: { total: 0, byStatus: {}, blockedByTask: [] }, live: [] });
    expect(short[0]).toBe("Scorecard: last 7 days; the PR sample covers only 3 days (100-item page), so the counts below are a floor");
    expect(short).toContain("Open-to-merge: none merged");
    expect(short).toContain("Blocked reports per task: none");
    expect(short).toContain("Product-code merges with no queue row: 0");
    expect(short.filter(line => /Tier 1|independent pass|head-pinned verdicts/i.test(line))).toEqual([]);
  });
});
