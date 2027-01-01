// PICKER-git-queue (coordinator, 22:57 22 Dec 2026): "the picker reads its task queue from GitHub over the API, so
// when the allowance is gone every agent waits. Point that read at git instead, which costs nothing and cannot run
// out." These are the rules that make the git-only pick safe to hand out: it may only offer a row nobody has pushed a
// branch for, because git alone cannot tell a claimed branch from one in review or already landed.
import { describe, expect, it } from "vitest";
import { gitOnlyMergedBranches, pickGitOnly } from "./nextTaskCore.mjs";

const row = (id, extra = {}) => ({ id, title: id, status: "todo", tier: 1, branch: `agent/queue/${id.toLowerCase()}`, dependsOn: [], ...extra });
const branches = refs => new Map(refs.map(ref => [ref, { tipSha: "0".repeat(40), markers: [] }]));

describe("pickGitOnly", () => {
  it("hands out an open row that has no branch on origin", () => {
    const pick = pickGitOnly({ tasks: [row("A")], branches: branches([]) });
    expect(pick.kind).toBe("build");
    expect(pick.task.id).toBe("A");
    expect(pick.work).toBe("agent/queue/a");
    expect(pick.gitOnly).toBe(true);
  });

  it("never offers a row whose branch is already on origin, because git cannot tell a claim from a review", () => {
    const pick = pickGitOnly({ tasks: [row("A")], branches: branches(["agent/queue/a"]) });
    expect(pick.kind).toBe("none");
  });

  it("skips done rows, owner rows, and rows waiting on an unfinished dependency", () => {
    const tasks = [row("DONE", { status: "done" }), row("OWN", { status: "owner" }), row("WAITS", { dependsOn: ["LATER"] }), row("LATER")];
    const pick = pickGitOnly({ tasks, branches: branches([]) });
    expect(pick.task.id).toBe("LATER");
  });

  it("orders by tier then list order, and never hands out a landing, review or fix-main", () => {
    const pick = pickGitOnly({ tasks: [row("P2", { tier: 2 }), row("P0", { tier: 1 })], branches: branches([]) });
    expect(pick.task.id).toBe("P0");
    expect(["build", "none"]).toContain(pick.kind);
  });

  it("refuses a named row with the reason, rather than handing it out", () => {
    const pick = pickGitOnly({ tasks: [row("A")], branches: branches(["agent/queue/a"]), only: "A" });
    expect(pick.kind).toBe("none");
    expect(pick.reason).toMatch(/already has agent\/queue\/a on origin/);
  });

  it("skips a row whose exact branch merged before it was deleted, without marking the row done", () => {
    const tasks = [row("A"), row("B")];
    const mergedBranches = new Set(["agent/queue/a", "agent/queue/b-extra"]);
    expect(pickGitOnly({ tasks, branches: branches([]), mergedBranches }).task.id).toBe("B");
    const explicit = pickGitOnly({ tasks, branches: branches([]), mergedBranches, only: "A" });
    expect(explicit.kind).toBe("none");
    expect(explicit.reason).toMatch(/merge.*origin\/main/);
    expect(tasks[0].status).toBe("todo");
  });

  it("reads only canonical same-owner merge subjects from main's merge commits", () => {
    const subjects = [
      "Merge pull request #1644 from owner/agent/queue/a",
      "Merge pull request #999 from another-owner/agent/queue/b",
      "Merge pull request #1000 from owner/agent/queue/b-extra",
      "Not a merge: Merge pull request #1001 from owner/agent/queue/b",
    ].join("\n");
    expect([...gitOnlyMergedBranches(subjects, "owner/repo")]).toEqual(["agent/queue/a", "agent/queue/b-extra"]);
  });

  it("honours an avoid list", () => {
    const pick = pickGitOnly({ tasks: [row("A"), row("B")], branches: branches([]), avoid: new Set(["A"]) });
    expect(pick.task.id).toBe("B");
  });
});
