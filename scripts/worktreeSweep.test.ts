// OPS-worktree-sweep: the sweeper may only remove a checkout whose work is already in main and
// whose tree is clean. Every other state is a keep, because each one it could destroy is worse
// than the disk it saves.
import { describe, expect, it } from "vitest";
import { decideWorktrees, mergedPullRequestFor, parseRepoSlug, parseWorktrees } from "./worktreeSweep.mjs";

const worktree = (overrides = {}) => ({
  path: "/Users/owner/skipwait-wt-1",
  head: "a".repeat(40),
  branch: "refs/heads/fix/thing",
  locked: false,
  missing: false,
  isMain: false,
  isCurrent: false,
  dirty: false,
  inMain: true,
  ...overrides,
});

const actionOf = entry => decideWorktrees([entry])[0];

describe("parseWorktrees", () => {
  it("reads one record per block, with locked, prunable and detached", () => {
    const porcelain = [
      "worktree /repo",
      "HEAD 1111111111111111111111111111111111111111",
      "branch refs/heads/main",
      "",
      "worktree /repo-wt",
      "HEAD 2222222222222222222222222222222222222222",
      "detached",
      "locked someone is using it",
      "",
      "worktree /repo-gone",
      "HEAD 3333333333333333333333333333333333333333",
      "branch refs/heads/old",
      "prunable gitdir file points to non-existent location",
      "",
    ].join("\n");
    const parsed = parseWorktrees(porcelain);
    expect(parsed).toHaveLength(3);
    expect(parsed[0]).toMatchObject({ path: "/repo", branch: "refs/heads/main", locked: false, prunable: false });
    expect(parsed[1]).toMatchObject({ path: "/repo-wt", branch: null, locked: true });
    expect(parsed[2]).toMatchObject({ path: "/repo-gone", prunable: true });
  });
});

describe("decideWorktrees", () => {
  it("removes a clean worktree whose HEAD is already in main", () => {
    const decision = actionOf(worktree());
    expect(decision.action).toBe("remove");
    expect(decision.reason).toContain("is in main and the tree is clean");
  });

  it("never removes the repository's own checkout or the one it is running in", () => {
    expect(actionOf(worktree({ isMain: true }))).toMatchObject({ action: "keep", reason: "the repository's own checkout" });
    expect(actionOf(worktree({ isCurrent: true }))).toMatchObject({ action: "keep", reason: "this process is running in it" });
  });

  it("never removes a locked worktree", () => {
    expect(actionOf(worktree({ locked: true }))).toMatchObject({ action: "keep", reason: "locked" });
  });

  it("never removes a worktree holding uncommitted changes", () => {
    expect(actionOf(worktree({ dirty: true }))).toMatchObject({ action: "keep", reason: "uncommitted changes" });
  });

  it("never removes a worktree holding commits that are not in main, even when the tree is clean", () => {
    expect(actionOf(worktree({ inMain: false }))).toMatchObject({ action: "keep", reason: "commits not in main" });
  });

  it("leaves a missing directory to git worktree prune rather than guessing", () => {
    expect(actionOf(worktree({ missing: true }))).toMatchObject({ action: "keep", reason: "directory is gone; git worktree prune clears the record" });
  });

  it("keeps a worktree with no HEAD at all", () => {
    expect(actionOf(worktree({ head: null }))).toMatchObject({ action: "keep", reason: "no HEAD" });
  });

  it("reports the dirty reason before the unmerged one, so the harder problem is named first", () => {
    expect(actionOf(worktree({ dirty: true, inMain: false }))).toMatchObject({ action: "keep", reason: "uncommitted changes" });
  });

  it("decides each worktree on its own evidence", () => {
    const decided = decideWorktrees([
      worktree({ path: "/repo", isMain: true }),
      worktree({ path: "/clean-merged" }),
      worktree({ path: "/dirty", dirty: true }),
      worktree({ path: "/unmerged", inMain: false }),
    ]);
    expect(decided.map(entry => [entry.path, entry.action])).toEqual([
      ["/repo", "keep"],
      ["/clean-merged", "remove"],
      ["/dirty", "keep"],
      ["/unmerged", "keep"],
    ]);
  });
});

describe("a head that belongs to a merged pull request", () => {
  const slug = { owner: "ayodhyamohanthy", repo: "skipwaitmanus" };
  const answer = (status: number, body: unknown) => async () => ({ ok: status >= 200 && status < 300, status, json: async () => body });

  it("counts a merged pull request's head as represented, and says which one", () => {
    const decision = decideWorktrees([worktree({ inMain: false, mergedPr: 7536 })])[0];
    expect(decision.action).toBe("remove");
    expect(decision.reason).toContain("merged pull request (#7536)");
  });

  it("still keeps that worktree when its tree is dirty", () => {
    expect(decideWorktrees([worktree({ inMain: false, mergedPr: 7536, dirty: true })])[0]).toMatchObject({ action: "keep", reason: "uncommitted changes" });
  });

  it("keeps a worktree whose pull request was closed without merging", async () => {
    const number = await mergedPullRequestFor("a".repeat(40), slug, "token", answer(200, [{ number: 9001, merged_at: null, state: "closed" }]));
    expect(number).toBeNull();
    expect(decideWorktrees([worktree({ inMain: false, mergedPr: number })])[0]).toMatchObject({ action: "keep", reason: "commits not in main" });
  });

  it("reads the merged pull request's number", async () => {
    expect(await mergedPullRequestFor("a".repeat(40), slug, "token", answer(200, [{ number: 7536, merged_at: "2026-12-31T20:43:28Z" }]))).toBe(7536);
  });

  it("treats an empty answer as not represented rather than as proof", async () => {
    expect(await mergedPullRequestFor("a".repeat(40), slug, "token", answer(200, []))).toBeNull();
  });

  it("fails loudly when GitHub does not answer, so a 403 is not read as 'not merged'", async () => {
    await expect(mergedPullRequestFor("a".repeat(40), slug, "token", answer(403, { message: "rate limited" }))).rejects.toThrow("answered 403");
  });
});

describe("parseRepoSlug", () => {
  it("reads both remote forms and refuses anything else", () => {
    expect(parseRepoSlug("git@github.com:ayodhyamohanthy/skipwaitmanus.git")).toEqual({ owner: "ayodhyamohanthy", repo: "skipwaitmanus" });
    expect(parseRepoSlug("https://github.com/ayodhyamohanthy/skipwaitmanus.git")).toEqual({ owner: "ayodhyamohanthy", repo: "skipwaitmanus" });
    expect(parseRepoSlug("https://github.com/ayodhyamohanthy/skipwaitmanus")).toEqual({ owner: "ayodhyamohanthy", repo: "skipwaitmanus" });
    expect(parseRepoSlug("/tmp/somewhere/local.git")).toBeNull();
  });
});
