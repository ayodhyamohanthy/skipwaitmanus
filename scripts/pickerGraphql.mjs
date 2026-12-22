// PICKER-graphql (owner, 22 Dec 2026): the picker's whole read in one GraphQL query.
//
// Why: the shared GitHub token has stopped every lane four times today. The picker's share of that is REST reads
// of issue and PR state, repeated per run, on a quota every lane shares. GraphQL has its own quota, and one query
// returns the state the picker needs for the whole eligible queue at once. Commit, branch and ancestry questions
// stay on git, which costs nothing.
//
// This module is pure: it builds the query and normalises the answer. Nothing here calls GitHub, so the shape is
// testable without a token or a network.

/** The check states GraphQL reports for a commit's status rollup. */
export const ROLLUP_STATES = ["SUCCESS", "FAILURE", "PENDING", "ERROR", "EXPECTED"];

/**
 * One query for the eligible queue: every open issue the picker might hand out, and every open pull request with
 * its head branch and its newest commit's rollup. `first` is bounded so a huge repository cannot make one run
 * expensive: the picker only ever needs the head of each list.
 */
export function eligibleQueueQuery({ owner, name, limit = 100 } = {}) {
  if (typeof owner !== "string" || !owner.trim()) throw new Error("eligibleQueueQuery: owner is required");
  if (typeof name !== "string" || !name.trim()) throw new Error("eligibleQueueQuery: name is required");
  const first = Math.max(1, Math.min(100, Number.isSafeInteger(limit) ? limit : 100));
  return {
    query: `query PickerQueue($owner: String!, $name: String!, $first: Int!) {
  repository(owner: $owner, name: $name) {
    issues(states: OPEN, first: $first, orderBy: { field: UPDATED_AT, direction: DESC }) {
      nodes {
        number
        title
        updatedAt
        labels(first: 20) { nodes { name } }
        assignees(first: 5) { nodes { login } }
      }
    }
    pullRequests(states: OPEN, first: $first, orderBy: { field: UPDATED_AT, direction: DESC }) {
      nodes {
        number
        title
        isDraft
        mergeable
        reviewDecision
        headRefName
        updatedAt
        commits(last: 1) { nodes { commit { oid statusCheckRollup { state } } } }
      }
    }
  }
}`,
    variables: { owner, name, first },
  };
}

/**
 * The normalised answer. A malformed or partial response never reads as "nothing open": issues and pulls come back
 * as null with a reason, so a caller refuses to pick rather than picking from an empty queue it did not really see.
 */
export function parseEligibleQueue(payload) {
  const repository = payload?.data?.repository;
  if (!repository) {
    const reason = Array.isArray(payload?.errors) && payload.errors.length
      ? String(payload.errors[0]?.message ?? "graphql error")
      : "no repository in the answer";
    return { issues: null, pulls: null, reason };
  }
  const issues = Array.isArray(repository.issues?.nodes) ? repository.issues.nodes.map(issue => ({
    number: Number(issue?.number),
    title: typeof issue?.title === "string" ? issue.title : "",
    updatedAt: typeof issue?.updatedAt === "string" ? issue.updatedAt : null,
    labels: Array.isArray(issue?.labels?.nodes) ? issue.labels.nodes.map(label => String(label?.name ?? "")).filter(Boolean) : [],
    assignees: Array.isArray(issue?.assignees?.nodes) ? issue.assignees.nodes.map(who => String(who?.login ?? "")).filter(Boolean) : [],
  })).filter(issue => Number.isSafeInteger(issue.number) && issue.number > 0) : null;
  const pulls = Array.isArray(repository.pullRequests?.nodes) ? repository.pullRequests.nodes.map(pull => ({
    number: Number(pull?.number),
    title: typeof pull?.title === "string" ? pull.title : "",
    draft: pull?.isDraft === true,
    mergeable: typeof pull?.mergeable === "string" ? pull.mergeable : "UNKNOWN",
    reviewDecision: typeof pull?.reviewDecision === "string" ? pull.reviewDecision : null,
    headRef: typeof pull?.headRefName === "string" ? pull.headRefName : "",
    updatedAt: typeof pull?.updatedAt === "string" ? pull.updatedAt : null,
    headSha: typeof pull?.commits?.nodes?.[0]?.commit?.oid === "string" ? pull.commits.nodes[0].commit.oid : null,
    checkState: typeof pull?.commits?.nodes?.[0]?.commit?.statusCheckRollup?.state === "string"
      ? pull.commits.nodes[0].commit.statusCheckRollup.state
      : null,
  })).filter(pull => Number.isSafeInteger(pull.number) && pull.number > 0) : null;
  return { issues, pulls, reason: null };
}

/** A pull request the picker may merge: open, not a draft, mergeable, and its newest commit green. */
export function pullIsGreen(pull) {
  return Boolean(pull) && pull.draft !== true && pull.mergeable === "MERGEABLE" && pull.checkState === "SUCCESS";
}

/**
 * The preflight (owner, 22 Dec 2026): read the REST allowance once and refuse a REST-hungry path when it is low,
 * with the reason, so a lane degrades instead of dying halfway through. `remaining` is what the token has left and
 * `resetAt` is when it comes back, both from GET /rate_limit.
 */
export const REST_PREFLIGHT_FLOOR = 200;

export function restPreflight({ remaining, resetAt, floor = REST_PREFLIGHT_FLOOR } = {}) {
  if (!Number.isFinite(remaining)) {
    return { ok: false, reason: "allowance unknown: GET /rate_limit did not answer with a number", remaining: null, resetAt: resetAt ?? null };
  }
  if (remaining < floor) {
    const when = typeof resetAt === "string" && resetAt ? ` (resets ${resetAt})` : "";
    return { ok: false, reason: `REST allowance is ${remaining}, below the ${floor} a REST-hungry path needs${when}`, remaining, resetAt: resetAt ?? null };
  }
  return { ok: true, reason: null, remaining, resetAt: resetAt ?? null };
}

/** GET /rate_limit's core bucket, as the preflight wants it. */
export function restPreflightFromRateLimit(payload) {
  const core = payload?.resources?.core;
  const resetSeconds = Number(core?.reset);
  return restPreflight({
    remaining: Number(core?.remaining),
    resetAt: Number.isFinite(resetSeconds) ? new Date(resetSeconds * 1000).toISOString() : null,
  });
}
