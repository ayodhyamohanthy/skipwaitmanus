// One question before a merge: is the tree GitHub is about to build one that a run tested?
//
// A merge commit's tree is merge(base tip, head), and GitHub builds it at merge time. So it is the tree the
// pull request's own run tested only while the base has not moved since that run. Auto-merge fires when the
// required checks pass, which says nothing about the base: main moving in between produces a tree no run saw,
// and the deploy walk then refuses it (docs/DEPLOY.md, "Rebase immediately before merging"). This is that
// question answered from the pull request itself, so a merge step can ask instead of assume.
//
// It is deliberately the same job list the release gate uses (REQUIRED_JOBS): "a run tested this tree" means
// the same thing at merge time as it does at deploy time, and two answers to it is how the resolver and the
// gate drifted apart before scripts/journeyEvidence.mjs.
import { REQUIRED_JOBS } from "./require-green-release.mjs";

export const MERGE_TREE = Object.freeze({
  /** The base is the tip and the merge tree's required jobs are green: merging now ships a tested tree. */
  TESTED: "tested",
  /** The base moved, so the tree GitHub would build is not the one any run tested. Update the branch first. */
  STALE: "stale",
  /** The base is the tip, but the merge tree has no green run of the required jobs yet. Wait. */
  UNTESTED: "untested",
});

export const MERGE_TREE_REQUIRED = REQUIRED_JOBS;

const ZERO_SHA = /^0+$/;

/**
 * `pull` is GitHub's pull object: `{ base: { sha }, merge_commit_sha, head: { sha } }`.
 * `tip` is main's current tip, read at merge time. `checks` are the check runs on `pull.merge_commit_sha`.
 * Returns `{ verdict, reason, mergeSha }`; the reason is written to be read in a log line as-is.
 */
export function mergeTreeVerdict({ pull, tip, checks = [], required = MERGE_TREE_REQUIRED } = {}) {
  const base = pull?.base?.sha;
  const mergeSha = pull?.merge_commit_sha;
  if (!base || !tip) return { verdict: MERGE_TREE.UNTESTED, reason: "the pull request or main has no sha to compare", mergeSha };
  if (base !== tip) {
    return { verdict: MERGE_TREE.STALE, reason: `base ${short(base)} is not the tip ${short(tip)}: the merge tree no run tested`, mergeSha };
  }
  if (!mergeSha || ZERO_SHA.test(mergeSha)) {
    return { verdict: MERGE_TREE.UNTESTED, reason: "GitHub has not built the merge tree yet", mergeSha };
  }
  const byName = new Map();
  for (const check of Array.isArray(checks) ? checks : []) {
    if (!check || typeof check.name !== "string") continue;
    byName.set(check.name, check);
  }
  const missing = required.filter(name => !byName.has(name));
  if (missing.length) return { verdict: MERGE_TREE.UNTESTED, reason: `the merge tree has not run ${missing.join(", ")}`, mergeSha };
  const notGreen = required.filter(name => {
    const check = byName.get(name);
    return check.status !== "completed" || check.conclusion !== "success";
  });
  if (notGreen.length) return { verdict: MERGE_TREE.UNTESTED, reason: `the merge tree is not green on ${notGreen.join(", ")}`, mergeSha };
  return { verdict: MERGE_TREE.TESTED, reason: `the merge tree ${short(mergeSha)} is green on every required job`, mergeSha };
}

const short = sha => String(sha ?? "").slice(0, 9);

/** The merge tree's check runs, through whatever reader the caller has (one GitHub read per merge attempt). */
export async function mergeTreeChecks(readChecks, pull) {
  const mergeSha = pull?.merge_commit_sha;
  if (!mergeSha || ZERO_SHA.test(mergeSha)) return [];
  const runs = await readChecks(mergeSha);
  return Array.isArray(runs) ? runs : [];
}

/** One call for a merge step: read the merge tree's checks and answer. `readChecks(sha)` returns the check runs. */
export async function readMergeTreeVerdict({ pull, tip, readChecks, required = MERGE_TREE_REQUIRED }) {
  const base = pull?.base?.sha;
  const mergeSha = pull?.merge_commit_sha;
  // The cheap answers first: a moved base or a merge tree GitHub has not built needs no API read.
  if (!base || !tip || base !== tip || !mergeSha || ZERO_SHA.test(mergeSha)) {
    return mergeTreeVerdict({ pull, tip, checks: [], required });
  }
  const checks = await mergeTreeChecks(readChecks, pull);
  return mergeTreeVerdict({ pull, tip, checks, required });
}
