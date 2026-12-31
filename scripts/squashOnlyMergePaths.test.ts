// DEPLOY-squash-only (31 Dec 2026): a merge commit never qualifies as a deploy target - the resolver accepts only a
// commit whose tree a pull-request run tested, and it steps over a merge commit - so every path that lands code has
// to squash. Three did not: the dependabot auto-merge job, autoLand's REST auto-merge route, and the picker's
// auto-merge and merge-now calls. This test reads those sources rather than calling them, because the failure it
// guards against is a literal in a call nobody runs in a unit test.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

describe("every landing path squashes", () => {
  it("the dependabot auto-merge job asks gh to squash", () => {
    const source = read(".github/workflows/dependabot-auto-merge.yml");
    expect(source).toContain("gh pr merge --squash --match-head-commit");
    expect(source).not.toMatch(/gh pr merge --merge/);
  });

  it("autoLand's REST auto-merge route asks for a squash", () => {
    const source = read("scripts/autoLand.mjs");
    expect(source).toContain('body: { merge_method: "squash" }');
    expect(source).not.toContain('merge_method: "merge"');
  });

  it("the picker's auto-merge and merge-now calls ask for a squash", () => {
    const source = read("scripts/next-task.mjs");
    expect(source).toContain("mergeMethod:SQUASH");
    expect(source).not.toContain("mergeMethod:MERGE");
    expect(source).toContain('merge_method: "squash", sha }');
    expect(source).not.toContain('merge_method: "merge"');
  });
});
