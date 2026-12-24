// @vitest-environment node
// PICKER-speed-dec16 (D-520, owner Dec 16 2026: "Fix all issues"): documentation lands through a red live release,
// a takeover never stops on another worktree's unsaved work, and a merged pull request needs no "mark done" follow-up.
import { describe, expect, it } from "vitest";
import * as core from "./nextTaskCore.mjs";
import { documentationOnly, isDocumentPath } from "./nextTaskCore.mjs";
import * as text from "./nextTaskText.mjs";
import { autoLandCandidates } from "./autoLand.mjs";
import { queueGateViolation } from "./queue-gate.mjs";
import { releaseLights } from "./nextTaskReleaseCore.mjs";

const SHA = "a".repeat(40), API = "b".repeat(40), TIP = "d".repeat(40);
const NOW = Date.parse("2026-12-16T08:00:00Z");
const run = () => ({ head_sha: SHA, status: "completed", conclusion: "success" });
const redRelease = () => releaseLights({
  mainCi: { state: "green", sha: SHA }, checks: run(), landed: "green", deployApi: run(), deployWeb: run(),
  expectedApi: API, expectedWeb: SHA, liveApi: API, liveWeb: SHA, verified: { state: "success", sha: SHA },
  downIssues: [], incidents: [{ number: 2509 }], jobs: { ok: true },
});
const task = (id: string, extra = {}) => ({ id, title: id, row: id, packet: "docs/plans/GATE-delivery.md", tier: 2,
  lane: id, branch: `agent/queue/${id}`, status: "todo", dependsOn: [], ...extra });
const docsRow = task("docs-row");
const codeRow = task("code-row");
const branchOf = (t: { id: string }) => ({ tipMs: NOW - 4 * 3_600_000, tipSha: TIP, merged: false, work: true,
  markers: [{ verb: "Claim", id: t.id, who: "GPT · builder" }] });
const facts = (paths: string[] | null, tipSha = TIP) => ({ tipSha, paths, gateClear: true });
const input = (row: ReturnType<typeof task>, paths: string[] | null, extra = {}) => ({
  tasks: [row], mainCi: { state: "green", sha: SHA }, now: NOW, claimant: "Claude Code · newcomer",
  branches: new Map([[row.branch, branchOf(row)]]),
  openPrs: new Map([[row.branch, "https://github.com/example/repo/pull/1"]]),
  prCi: new Map([[row.branch, { state: "green", sha: TIP }]]), mergedHeads: new Map(),
  prFacts: new Map([[row.branch, facts(paths)]]), release: redRelease(), ...extra,
});

describe("D-520 (5): one documentation rule for CI and the picker", () => {
  it("classifies documentation exactly as the queue gate always did", () => {
    for (const p of ["docs/DECISIONS.md", "docs/plans/assignments.json", "AGENTS.md", "app/docs/x.md", ".github/pull_request_template.md"]) expect(isDocumentPath(p)).toBe(true);
    for (const p of ["scripts/a.mjs", "server/x.ts", ".github/workflows/ci.yml", "client/README.md", "", null]) expect(isDocumentPath(p as string)).toBe(false);
    expect(documentationOnly([])).toBe(false);
    expect(documentationOnly(null)).toBe(false);
    expect(documentationOnly(["docs/a.md", "server/x.ts"])).toBe(false);
  });

  it("the queue gate still admits a documentation-only change from any branch and refuses code", () => {
    const tasks = [task("t")];
    expect(queueGateViolation({ tasks, branch: "claude/any", changed: ["docs/DECISIONS.md", "AGENTS.md"] })).toBeNull();
    expect(queueGateViolation({ tasks, branch: "claude/any", changed: ["docs/a.md", "scripts/a.mjs"] })).toMatch(/matches no queue row/);
  });
});

describe("D-520 (5): documentation lands through a red live release; runtime stays held", () => {
  it("the picker hands out the landing of a documentation-only pull request while light 7 is red", () => {
    const picked = core.pickNextTask(input(docsRow, ["docs/plans/x.md", "docs/plans/assignments.json"]));
    expect(picked).toMatchObject({ kind: "land", task: { id: "docs-row" } });
  });

  it("holds a runtime landing, a mixed one, unknown paths and paths read on another tip", () => {
    for (const paths of [["server/x.ts"], ["docs/a.md", "client/src/a.tsx"], null, []]) {
      expect(core.pickNextTask(input(codeRow, paths)).kind).not.toBe("land");
    }
    const stale = input(docsRow, ["docs/a.md"], { prFacts: new Map([[docsRow.branch, facts(["docs/a.md"], SHA)]]) });
    expect(core.pickNextTask(stale).kind).not.toBe("land");
    expect(core.pickNextTask(input(codeRow, ["server/x.ts"], { only: codeRow.id }))).toMatchObject({ kind: "ineligible" });
  });

  it("red main still holds even documentation", () => {
    expect(core.pickNextTask(input(docsRow, ["docs/a.md"], { mainCi: { state: "red", sha: SHA } })).kind).toBe("fix-main");
  });

  it("auto-land takes a documentation-only pull request through the hold, never a runtime one", () => {
    const rows = [docsRow, codeRow].map((t, i) => ({ id: t.id, state: "pr-green", health: "green", pr: `https://github.com/example/repo/pull/${i + 1}` }));
    const prCi = new Map([[docsRow.branch, { state: "green", sha: TIP }], [codeRow.branch, { state: "green", sha: TIP }]]);
    const branches = new Map([[docsRow.branch, branchOf(docsRow)], [codeRow.branch, branchOf(codeRow)]]);
    const prFacts = new Map([[docsRow.branch, facts(["docs/plans/a.md"])], [codeRow.branch, facts(["scripts/a.mjs"])]]);
    const ids = (extra = {}) => autoLandCandidates({ rows, tasks: [docsRow, codeRow], prCi, branches, release: redRelease(), ...extra }).map(c => c.id);
    expect(ids({ prFacts })).toEqual(["docs-row"]);
    expect(ids()).toEqual([]);
    expect(ids({ prFacts: new Map([[docsRow.branch, facts(["docs/plans/a.md"], SHA)]]) })).toEqual([]);
  });

  it("the hold line names the documentation exception", () => {
    const picked = core.pickNextTask(input(codeRow, ["server/x.ts"], { tasks: [codeRow, task("next")] }));
    expect(text.renderPick(picked, { who: "Claude Code · newcomer", date: "2026-12-16" })).toContain("documentation-only pull requests");
  });
});

describe("D-520 (3) and (4): the hand-outs", () => {
  const t = task("t");
  const render = (pick: object) => text.renderPick(pick, { who: "Alpha · aa11", date: "2026-12-16", claimed: true });

  it("a build or takeover tells the session to salvage another worktree's work and continue, never to report it blocked", () => {
    for (const pick of [{ kind: "build", task: t }, { kind: "takeover", task: t, work: t.branch, since: 0, from: "Old · 0000" }]) {
      const out = render(pick);
      expect(out).toContain('node scripts/salvage-worktree.mjs <that worktree\'s folder> --as "Alpha · aa11"');
      expect(out).toContain("never report the row blocked");
      expect(out).toContain(`git worktree add --detach ../skipwaitmanus-wt/t-aa11 origin/${t.branch}`);
      expect(out).toContain(`git push origin HEAD:${t.branch}`);
    }
  });

  it("a build says the merged pull request is already done, with no follow-up pull request to mark it", () => {
    expect(render({ kind: "build", task: t })).toContain("never open a follow-up pull request only to mark this row done");
  });

  it("the picker already counts a todo row whose branch merged as done", () => {
    const row = task("merged");
    const picked = core.pickNextTask({
      tasks: [row, task("after")], mainCi: { state: "green", sha: SHA }, now: NOW, claimant: "Claude Code · x",
      branches: new Map([[row.branch, { ...branchOf(row), merged: true }]]), openPrs: new Map(), prCi: new Map(), mergedHeads: new Map(),
    });
    expect(picked).toMatchObject({ kind: "build", task: { id: "after" } });
  });
});
