// @vitest-environment node
import { describe, expect, it } from "vitest";
import { MERGE_TREE, mergeTreeVerdict, readMergeTreeVerdict } from "./mergeTreeGate.mjs";

const TIP = "a".repeat(40);
const BASE = "b".repeat(40);
const MERGE = "c".repeat(40);
const green = (names = ["typecheck", "unit + component + route tests", "production build"]) =>
  names.map(name => ({ name, status: "completed", conclusion: "success" }));

describe("mergeTreeVerdict: is the tree GitHub would merge one a run tested", () => {
  it("says tested only when the base is the tip and every required job on the merge tree is green", () => {
    const verdict = mergeTreeVerdict({ pull: { base: { sha: TIP }, merge_commit_sha: MERGE }, tip: TIP, checks: green() });
    expect(verdict.verdict).toBe(MERGE_TREE.TESTED);
    expect(verdict.mergeSha).toBe(MERGE);
  });

  it("says stale when the base moved, whatever the merge tree's checks say", () => {
    const verdict = mergeTreeVerdict({ pull: { base: { sha: BASE }, merge_commit_sha: MERGE }, tip: TIP, checks: green() });
    expect(verdict.verdict).toBe(MERGE_TREE.STALE);
    expect(verdict.reason).toContain("is not the tip");
  });

  it("says untested when the base is the tip but the merge tree has not run a required job", () => {
    const checks = green().filter(check => check.name !== "typecheck");
    const verdict = mergeTreeVerdict({ pull: { base: { sha: TIP }, merge_commit_sha: MERGE }, tip: TIP, checks });
    expect(verdict.verdict).toBe(MERGE_TREE.UNTESTED);
    expect(verdict.reason).toContain("has not run typecheck");
  });

  it("says untested when a required job is red, running or skipped rather than passed", () => {
    for (const conclusion of ["failure", null, "skipped"]) {
      const checks = [...green().filter(check => check.name !== "production build"), { name: "production build", status: conclusion === null ? "in_progress" : "completed", conclusion }];
      const verdict = mergeTreeVerdict({ pull: { base: { sha: TIP }, merge_commit_sha: MERGE }, tip: TIP, checks });
      expect(verdict.verdict, String(conclusion)).toBe(MERGE_TREE.UNTESTED);
      expect(verdict.reason).toContain("not green on production build");
    }
  });

  it("says untested when GitHub has not built the merge tree, including the all-zero placeholder", () => {
    for (const mergeSha of [undefined, "0".repeat(40)]) {
      const verdict = mergeTreeVerdict({ pull: { base: { sha: TIP }, merge_commit_sha: mergeSha }, tip: TIP, checks: [] });
      expect(verdict.verdict).toBe(MERGE_TREE.UNTESTED);
      expect(verdict.reason).toContain("has not built the merge tree");
    }
  });

  it("never says tested from a missing pull or tip", () => {
    for (const input of [{}, { pull: { base: { sha: TIP } } }, { tip: TIP }]) {
      expect(mergeTreeVerdict(input).verdict).toBe(MERGE_TREE.UNTESTED);
    }
  });

  it("reads the merge tree's own checks, not the head's", async () => {
    const asked = [];
    const verdict = await readMergeTreeVerdict({
      pull: { base: { sha: TIP }, merge_commit_sha: MERGE },
      tip: TIP,
      readChecks: async sha => { asked.push(sha); return green(); },
    });
    expect(asked).toEqual([MERGE]);
    expect(verdict.verdict).toBe(MERGE_TREE.TESTED);
  });

  it("does not read checks at all when the base already moved", async () => {
    let reads = 0;
    const verdict = await readMergeTreeVerdict({
      pull: { base: { sha: BASE }, merge_commit_sha: MERGE },
      tip: TIP,
      readChecks: async () => { reads += 1; return green(); },
    });
    expect(verdict.verdict).toBe(MERGE_TREE.STALE);
    expect(reads).toBe(0);
  });
});
