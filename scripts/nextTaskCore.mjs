import { readFileSync, readdirSync } from "node:fs";
// Keep the legacy standalone core usable by queue/scope fixture consumers.
// Missing provenance support may NEVER admit an external claim or history.
let resolveTaskProvenance;
try { ({ resolveTaskProvenance } = await import("./modelProvenance.mjs")); }
catch (error) {
  if (error.code !== "ERR_MODULE_NOT_FOUND") throw error;
  resolveTaskProvenance = ({ taskId, registry, routeId, workMarkers = [], lockMarkers = [] }) => {
    const active = Boolean(routeId) || registry?.routes?.some(r => r.taskId === taskId) || [...workMarkers, ...lockMarkers].some(m => /(?:^|\n)(?:provenance|execution)(?: |$)/.test(m.body ?? ""));
    return active ? { active: true, ok: false, reason: "external provenance support unavailable" } : { active: false, ok: true };
  };
}
// PICKER-path-tier-review (D-353 (1)): the CI review gate's path classifier. A standalone copy of this core without it
// falls back to each row's declared tier, exactly as the gate does when it has no classifier.
// D-370: the review and model switches; a standalone copy without scripts/sessionPolicy.mjs reads the same
// test-only variable, so production (variable unset) has both rules off either way.
let INDEPENDENT_REVIEW_REQUIRED = globalThis.process?.env?.SKIPWAIT_LEGACY_REVIEW_RULES === "on", MODEL_ROUTES_ENFORCED = INDEPENDENT_REVIEW_REQUIRED;
try { ({ INDEPENDENT_REVIEW_REQUIRED, MODEL_ROUTES_ENFORCED } = await import("./sessionPolicy.mjs")); }
catch (error) { if (error.code !== "ERR_MODULE_NOT_FOUND") throw error; }
let classifyTier = null;
try { ({ classifyTier } = await import("./tierClassifyCore.mjs")); }
catch (error) { if (error.code !== "ERR_MODULE_NOT_FOUND") throw error; }
// PICKER-priority (D-509): the P0/P1/P2/P3 rules. A standalone copy of this core without scripts/nextTaskPriority.mjs
// has no levels: it hands out in list order, as it did before D-509, and shows none on the board.
let priorityRules = null;
try { priorityRules = await import("./nextTaskPriority.mjs"); }
catch (error) { if (error.code !== "ERR_MODULE_NOT_FOUND") throw error; }
// D-083: the queue picker's pure logic. `scripts/next-task.mjs` does the git
// and GitHub I/O and passes plain data in; everything here is deterministic,
// so `scripts/nextTask.test.ts` can pin each decision.
//
// A claim is a branch on origin. Every state change is one empty "marker"
// commit pushed as a fast-forward, so two agents racing for the same task
// cannot both win: the second push is rejected as non-fast-forward. A holder
// that comes back to a quiet claim re-takes it on the same ref a takeover
// pushes to, so the holder and a taker race on one ref too (D-085).
//
// D-085 (owner, Oct 20): `build`, `resume`, `continue` and `next` all run the
// picker. Red main comes first. Then an agent's own unfinished work, unless
// pending work ranked above it has nobody on it; then pending work (a review,
// findings to fix, a red pull request, a landing, a half-built claim nobody has
// pushed to for 2 hours, a blocked priority any other session clears), top down; then new
// work, top down. A red or blocked priority holds its own lane and the tasks that depend on it; red `main` holds everything (D-109).
// D-200 (owner, Oct 24): no step waits for one model or session; Claude Code sessions build too.

export const IDLE_MS = 2 * 60 * 60 * 1000;
/** D-407 (4): a built-ahead draft at least this many commits behind main is handed out to be kept current. */
export const REFRESH_BEHIND = 20;
/** A holder whose claim has been quiet this long re-takes it on the takeover ref instead of a side heartbeat. */
export const RECLAIM_MS = 90 * 60 * 1000;
export const STATUSES = ["todo", "in-review", "done", "architect", "owner"];
// D-509 (3): `priority` (P0 to P3) is an override and needs `priorityBy`, the decision that set it.
// D-1028: `needsAccess` names the thing a row's closure needs that no agent holds (an admin session, a password, a
// second person's account) and `needsAccessReason` says what is needed and who is expected to have it.
const TASK_KEYS = ["id", "title", "row", "packet", "tier", "lane", "branch", "status", "dependsOn", "note", "epic", "owns", "syncedTo", "priority", "priorityBy", "verification", "needsAccess", "needsAccessReason", "waitUntil"];
// PICKER-verify-wait-until (D-50000000000000000000000000): `waitUntil` names a UTC instant before which a row is
// waiting on a known future readback; it is never handed out before then and holds no lane or dependent.
const WAIT_UNTIL_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
export function parseWaitUntil(value) {
  if (typeof value !== "string" || !WAIT_UNTIL_PATTERN.test(value)) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}
export function isWaitingUntil(task, nowMs) {
  const at = parseWaitUntil(task?.waitUntil);
  return at !== null && nowMs < at;
}
/**
 * D-1031 (owner, 21 Dec 2026): a row records what proves it, of what kind, and when, so "is it done" stops being an
 * argument. `kind` is the sort of evidence a person can go and check: a live read of the running product, a named
 * test, a measured number, or a screenshot. An absent field means **unknown**, never "unverified by inference" and
 * never backfilled: rows that closed before this field existed stay unknown on purpose.
 */
export const VERIFICATION_KINDS = ["live-read", "test", "measurement", "screenshot"];
export const VERIFICATION_MAX_PROOF = 500;

/** D-134 / PICKER-owns-scope: a task may declare the files it will touch, so two lanes cannot edit the same file unseen. */
const SWITCH_ONLY_SUFFIX = " (switch only)";

/**
 * PICKER-owns-scope: parse one `owns` entry. An entry is a repository path, a folder
 * prefix ending in "/", a glob using "*" or "**", and may carry " (switch only)" to say
 * the task may only flip a switch there (the scope check bounds how many lines it edits).
 */
/**
 * QUEUE-row-on-branch (D-166 stays, the round trip goes): a row may travel on the same branch as
 * its code, so an agent does not spend a whole CI cycle landing paperwork before its code can be
 * judged. Only rows whose id does not already exist on main are read from the branch, so a branch
 * can never rewrite another row's branch or owns to claim that row's work.
 */
export function tasksWithHeadRows(mainTasks, headTasks) {
  if (!Array.isArray(mainTasks)) return mainTasks;
  if (!Array.isArray(headTasks)) return mainTasks;
  const known = new Set(mainTasks.map(task => task?.id).filter(id => typeof id === "string"));
  const fresh = headTasks.filter(task => task && typeof task.id === "string" && typeof task.branch === "string" && task.branch.length > 0 && !known.has(task.id));
  if (!fresh.length) return mainTasks;
  const byBranch = new Set(mainTasks.map(task => task?.branch));
  return [...mainTasks, ...fresh.filter(task => !byBranch.has(task.branch))];
}

export function ownsEntry(raw) {
  const text = String(raw ?? "").trim();
  const switchOnly = text.endsWith(SWITCH_ONLY_SUFFIX);
  const bare = (switchOnly ? text.slice(0, -SWITCH_ONLY_SUFFIX.length) : text).trim();
  return { pattern: bare.replace(/^\.\//, ""), switchOnly };
}

const GLOB_SPECIALS = "\\^$.|?+()[]{}";

/** Translate one pattern to a regular expression: "**" spans folders, "*" stays inside one. */
function ownsRegExp(pattern) {
  let out = "^";
  for (let i = 0; i < pattern.length; i++) {
    const char = pattern[i];
    if (char === "*") {
      if (pattern[i + 1] === "*") { out += ".*"; i += 1; if (pattern[i + 1] === "/") i += 1; }
      else out += "[^/]*";
    } else if (GLOB_SPECIALS.includes(char)) out += `\\${char}`;
    else out += char;
  }
  return new RegExp(`${out}$`);
}

/** Does one `owns` entry cover this repository path? */
export function ownsMatches(entry, path) {
  const { pattern } = ownsEntry(entry);
  const target = String(path ?? "").replace(/^\.\//, "");
  if (!pattern) return false;
  if (pattern.endsWith("/")) return target === pattern.slice(0, -1) || target.startsWith(pattern);
  if (pattern.includes("*")) return ownsRegExp(pattern).test(target);
  return target === pattern;
}

/** The part of a pattern before its first wildcard — what it can possibly touch. */
export function ownsPrefix(entry) {
  const { pattern } = ownsEntry(entry);
  const cut = pattern.indexOf("*");
  return (cut === -1 ? pattern : pattern.slice(0, cut)).replace(/\/$/, "");
}

const under = (child, parent) => !parent || child === parent || child.startsWith(`${parent}/`);

/**
 * Do two `owns` lists overlap? Compared by the literal part of each pattern, so exact
 * paths, folder prefixes and globs that share a folder are caught. Two globs with
 * unrelated prefixes are treated as disjoint. Since D-309/D-314 an overlap holds no build and needs
 * no dependency: it is reported with the build hand-out, and scripts/scope-check.mjs still keeps
 * each pull request inside its own owns.
 */
export function ownsOverlap(a, b) {
  const left = Array.isArray(a) ? a : [];
  const right = Array.isArray(b) ? b : [];
  // Two switch-only claims on one file are a few wiring lines each (scope-check caps every
  // switch-only change at SWITCH_ONLY_LINE_LIMIT lines), which git merges, so neither waits (D-200).
  const bothSwitches = (x, y) => ownsEntry(x).switchOnly && ownsEntry(y).switchOnly;
  return left.some(x => right.some(y => !bothSwitches(x, y) && (under(ownsPrefix(x), ownsPrefix(y)) || under(ownsPrefix(y), ownsPrefix(x)))));
}

const DOC_KEYS = ["version", "repo", "decidedBy", "updated", "rules", "tasks"];
const MARKER = /^(Review claim|Fix claim|Land claim|Claim|Takeover|Unblock|Verdict|Fixed|Heartbeat|Report|Landed) (\S+): (.+)$/;
/** What an agent reports to the CEO about its task (D-085). */
export const REPORT_STATUSES = ["green", "red", "blocked", "review", "landed"];
/** The executive who owns a lane; the open models play these roles (D-085). */
const ROLE_BY_LANE = { design: "CDO", "d048-": "CDO" };
const RED = new Set(["failure", "timed_out", "startup_failure", "action_required"]);
export const LAND_SLOT = "agent/queue/landing";
export const LAND_IDLE_MS = 30 * 60 * 1000;
const RESERVED = ["agent/review/", "agent/heartbeat/", "agent/architect/", "agent/reports/", LAND_SLOT];
/** Marker-only refs nobody commits work to; local copies of them are never "your work". */
const MARKER_ONLY = ["agent/review/", "agent/heartbeat/", "agent/reports/", LAND_SLOT];

/** PICKER-bug-issues: issue rows are live GitHub work, not rows persisted in docs/plans/rows/. */
export const BUG_ISSUE_PAGE_SIZE = 100;
export const BUG_ISSUE_PACKET = "docs/plans/QA-automated-testers.md";
export const BUG_ISSUE_LANE = "picker-bug-issues";
const BUG_ISSUE_ID = number => `BUG-${number}`;

const issueLabelNames = issue => (Array.isArray(issue?.labels) ? issue.labels : [])
  .map(label => typeof label === "string" ? label : label?.name)
  .filter(label => typeof label === "string");

/** The only issue classes that enter the picker. Pull requests and malformed issues are excluded. */
export function eligibleBugIssue(issue) {
  if (!issue || issue.state !== "open" || !Number.isSafeInteger(issue.number) || issue.number < 1) return null;
  const labels = new Set(issueLabelNames(issue));
  const bug = labels.has("bug") && (labels.has("automated") || labels.has("ai-tester"));
  const ux = labels.has("ux-gap");
  if (!bug && !ux) return null;
  return { kind: bug ? "bug" : "ux-gap", labels: [...labels].sort() };
}

/** Complete-page reader shared by the picker tests and its GitHub REST loader. */
export async function collectOpenIssues({ firstPage, fetchPage, maxPages = 20 }) {
  if (!Array.isArray(firstPage)) return { issues: [], complete: false, reason: "the first issue page is not a list" };
  const issues = [...firstPage];
  let page = firstPage, read = 1;
  while (page.length === BUG_ISSUE_PAGE_SIZE) {
    if (read >= maxPages) return { issues, complete: false, reason: `issue page ${read} of ${maxPages} is still full` };
    read += 1;
    let next;
    try { next = await fetchPage(read); }
    catch (error) { return { issues, complete: false, reason: `issue page ${read} unreadable: ${error?.message ?? String(error)}` }; }
    if (!Array.isArray(next)) return { issues, complete: false, reason: `issue page ${read} is not a list` };
    issues.push(...next);
    page = next;
  }
  return { issues, complete: true };
}

const issueSlug = title => String(title ?? "issue")
  .normalize("NFKD").replace(/[^\x00-\x7F]/g, "")
  .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "issue";

/**
 * D-548 / D-512 (PICKER-bug-post-fix-failure): the issue's stable branch for one round. No round (or round 0) is the
 * first fix branch agent/bug/<n>-<slug>; round k >= 1 is the fresh re-offer branch agent/bug/<n>-r<k>-<slug>.
 */
export function bugIssueBranch(issue, { round = null } = {}) {
  if (!Number.isSafeInteger(issue?.number) || issue.number < 1) throw new TypeError("bug issue number is required");
  if (round !== null && round !== undefined && (!Number.isSafeInteger(round) || round < 1)) throw new TypeError("bug issue round must be a positive integer");
  return `agent/bug/${issue.number}${round === null || round === undefined ? "" : `-r${round}`}-${issueSlug(issue.title)}`;
}

/** A stable issue branch split into its issue number, round (0 for the base branch) and slug; null for anything else. */
export function parseBugIssueBranch(branch) {
  const match = /^agent\/bug\/([1-9][0-9]*)(?:-r([1-9][0-9]*))?-([a-z0-9.-]+)$/.exec(String(branch ?? ""));
  if (!match) return null;
  return { number: Number(match[1]), round: match[2] ? Number(match[2]) : 0, slug: match[3] };
}

/** True when branch is the live issue's base branch or a -r<k> round branch for its exact title slug (PICKER-bug-post-fix-failure). */
export function bugIssueBranchMatches(branch, issue) {
  if (!Number.isSafeInteger(issue?.number) || issue.number < 1) return false;
  if (branch === bugIssueBranch(issue)) return true;
  const parsed = parseBugIssueBranch(branch);
  return Boolean(parsed && parsed.round >= 1 && parsed.number === issue.number && parsed.slug === issueSlug(issue.title));
}

/** Static CI consumers can recognize a claimed issue branch before fetching the live issue body. */
export function bugIssueTaskFromBranch(branch) {
  const parsed = parseBugIssueBranch(branch);
  if (!parsed) return null;
  const number = parsed.number;
  return {
    id: BUG_ISSUE_ID(number),
    title: `Issue #${number}`,
    row: BUG_ISSUE_LANE,
    packet: BUG_ISSUE_PACKET,
    tier: 2,
    lane: `${BUG_ISSUE_LANE}-${number}`,
    branch,
    status: "todo",
    dependsOn: [],
    note: `Live GitHub issue #${number}`,
    bugIssue: true,
    issueNumber: number,
    bugRound: parsed.round,
  };
}

/** Convert a fetched issue into the normal task shape consumed by buildView and claim(). */
export function bugIssueTask(issue, { round = null } = {}) {
  const eligibility = eligibleBugIssue(issue);
  if (!eligibility) return null;
  return {
    id: BUG_ISSUE_ID(issue.number),
    title: issue.title || `Issue #${issue.number}`,
    row: "PICKER-bug-issues",
    packet: BUG_ISSUE_PACKET,
    tier: 2,
    lane: `${BUG_ISSUE_LANE}-${issue.number}`,
    branch: bugIssueBranch(issue, { round }),
    ...(round === null || round === undefined ? {} : { round }),
    status: "todo",
    dependsOn: [],
    note: `GitHub issue #${issue.number}: ${eligibility.kind}`,
    bugIssue: true,
    issueNumber: issue.number,
    issueUrl: typeof issue.html_url === "string" ? issue.html_url : null,
    issueCreatedAt: typeof issue.created_at === "string" ? issue.created_at : null,
    issueKind: eligibility.kind,
    issueLabels: eligibility.labels,
  };
}

/** Deduplicate dual-labelled issues and preserve the oldest-created-first dispatch order. */
export function bugIssueTasks(issues) {
  if (!Array.isArray(issues)) return [];
  const unique = new Map();
  for (const issue of issues) {
    if (!Number.isSafeInteger(issue?.number)) continue;
    if (unique.has(issue.number)) {
      const prior = unique.get(issue.number);
      prior.labels = [...(prior.labels ?? []), ...issueLabelNames(issue).map(name => ({ name }))];
      continue;
    }
    unique.set(issue.number, { ...issue, labels: issueLabelNames(issue).map(name => ({ name })) });
  }
  return [...unique.values()].map(bugIssueTask).filter(Boolean).sort((a, b) => {
    const at = Date.parse(a.issueCreatedAt ?? "");
    const bt = Date.parse(b.issueCreatedAt ?? "");
    return (Number.isFinite(at) ? at : Number.MAX_SAFE_INTEGER) - (Number.isFinite(bt) ? bt : Number.MAX_SAFE_INTEGER)
      || a.issueNumber - b.issueNumber;
  });
}

const isBugIssueTask = task => task?.bugIssue === true && Number.isSafeInteger(task.issueNumber);

/** True when `body` names issue `n` as a reference (`Refs #n`, `Fixes #n`, a bare `#n`). */
function issueMentionedIn(body, issueNumber) {
  return typeof body === "string" && new RegExp(`(^|[^0-9A-Za-z_])#${issueNumber}(?![0-9])`).test(body);
}

/**
 * D-548 (PICKER-superseded-bug-pr): a merged fix for a bug issue. The issue's own branch's merged pull request
 * counts; a merged pull request from another branch counts only when it names the issue or the row's own superseded
 * note names it (`Superseded: PR #2877 ...`). An open superseded pull request is never evidence and never the carrier.
 */
export function bugIssueFixEvidence({ issueNumber, branch = null, mergedPulls = [], supersededBy = null }) {
  if (!Number.isSafeInteger(issueNumber) || issueNumber < 1) return null;
  const merged = (Array.isArray(mergedPulls) ? mergedPulls : [])
    .filter(p => p && Number.isSafeInteger(p.number) && /^[0-9a-f]{40}$/.test(String(p.mergeSha ?? "")))
    .map(p => ({ number: p.number, headRef: typeof p.headRef === "string" ? p.headRef : "", mergeSha: p.mergeSha, body: typeof p.body === "string" ? p.body : "" }));
  const hit = (branch && merged.find(p => p.headRef === branch))
    ?? merged.find(p => p.headRef !== branch && issueMentionedIn(p.body, issueNumber))
    ?? (Number.isSafeInteger(supersededBy) ? merged.find(p => p.number === supersededBy) : null);
  return hit ? { state: "merged", number: hit.number, mergeSha: hit.mergeSha } : null;
}

/**
 * D-548 (PICKER-bug-fix-lookup): the by-head closed pull request query for one branch. GitHub's head filter
 * needs the repo owner, so a repo without owner/name has no query. A query is a read; nothing is written.
 */
export function bugIssueBranchHeadQuery({ repo, branch, state = "closed" } = {}) {
  const [owner, name] = typeof repo === "string" ? repo.split("/") : [];
  if (!owner || !name || typeof branch !== "string" || !branch.trim()) return null;
  return `/pulls?state=${encodeURIComponent(state)}&head=${encodeURIComponent(`${owner}:${branch}`)}&sort=updated&direction=desc&per_page=100`;
}

/**
 * D-548: the issue's own branch pull request. The loaded closed page is read first; when it does not carry
 * the branch, the by-head lookup page is used. Only the exact `head.ref === branch` counts (GitHub's head
 * filter may return a prefix match). A missing lookup (`undefined`) is not unreadable; a failed or malformed
 * one (`null` or a non-array) is, and is never read as an empty page.
 */
export function bugIssueOwnBranchPull({ branch, loaded = [], lookup } = {}) {
  const page = Array.isArray(loaded) ? loaded : [];
  const exact = page.find(p => p && p.head?.ref === branch) ?? null;
  if (exact) return { pull: exact, unreadable: false };
  if (lookup === undefined) return { pull: null, unreadable: false };
  if (!Array.isArray(lookup)) return { pull: null, unreadable: true };
  return { pull: lookup.find(p => p && p.head?.ref === branch) ?? null, unreadable: false };
}

/**
 * D-1348 (PICKER-verify-merged-done): the own-branch pull fact for a todo row whose branch is already known
 * merged. The merged pull request from the branch (the loaded closed page, else the exact by-head lookup) is
 * recorded as `{ state: "merged", number, mergeSha }` so D-986 can hand a verification re-sync; a readable
 * lookup with no pull request at all (batch-merged into main) is `{ state: "landed-branch" }`; a failed
 * lookup is `{ unreadable: true }`. Never invents a merged pull request.
 */
export function mergedBranchPullFact({ branch, pagePull = null, lookup } = {}) {
  const mergedPullOf = pull => pull?.merged_at && typeof pull?.head?.ref === "string" && /^[0-9a-f]{40}$/.test(String(pull.merge_commit_sha ?? "")) && Number.isSafeInteger(pull.number)
    ? { state: "merged", number: pull.number, mergeSha: pull.merge_commit_sha }
    : null;
  const merged = mergedPullOf(pagePull)
    ?? (Array.isArray(lookup) ? lookup.filter(p => p && p.head?.ref === branch).map(mergedPullOf).find(Boolean) ?? null : null);
  if (merged) return merged;
  return lookup === null ? { unreadable: true } : { state: "landed-branch" };
}

/** The newest QA filer comment on an issue when it is a "Still failing" report; its exact release SHAs or null. */
export function qaStillFailingRelease(comments = []) {
  if (!Array.isArray(comments)) return null;
  const filer = comments
    .filter(c => c && (c.user?.login === "github-actions[bot]" || c.user === "github-actions[bot]"))
    .map(c => ({ at: Date.parse(c.created_at ?? c.createdAt ?? ""), body: typeof c.body === "string" ? c.body : "" }));
  if (!filer.length || filer.some(c => !Number.isFinite(c.at))) return null;
  const newestAt = Math.max(...filer.map(c => c.at));
  const newest = filer.filter(c => c.at === newestAt);
  if (newest.length !== 1) return null;
  if (!/^Still failing in\s+\S+/m.test(newest[0].body)) return null;
  const match = /Release: API `([0-9a-f]{7,40})` · web `([0-9a-f]{7,40})`/.exec(newest[0].body);
  return match ? { api: match[1], web: match[2] } : null;
}

/**
 * D-548/D-512: true only when the newest QA comment proves a failure on a release that contains the merged fix. Each
 * side the fix changed (client/shared -> web; server/functions/shared -> API) must have a release SHA that descends
 * from the merge commit (`descends(releaseSha)` is that git ancestry check). Pre-fix, unreadable or ambiguous
 * evidence is false, so the issue stays done and awaiting QA.
 */
export function postFixFailureProven({ comments = [], changedPaths = [], mergeSha, descends }) {
  if (!/^[0-9a-f]{40}$/.test(String(mergeSha ?? "")) || typeof descends !== "function") return false;
  const release = qaStillFailingRelease(comments);
  if (!release) return false;
  const paths = Array.isArray(changedPaths) ? changedPaths.filter(p => typeof p === "string") : [];
  const web = paths.some(p => p.startsWith("client/") || p.startsWith("shared/"));
  const api = paths.some(p => p.startsWith("server/") || p.startsWith("functions/") || p.startsWith("shared/"));
  if (!web && !api) return false;
  const side = sha => typeof sha === "string" && /^[0-9a-f]{7,40}$/.test(sha) && descends(sha) === true;
  return (!web || side(release.web)) && (!api || side(release.api));
}

/** D-993: a path whose merge changes shipped web or API behaviour (client/, shared/, server/, functions/). */
export function isDeployedPath(path) {
  return typeof path === "string"
    && (path.startsWith("client/") || path.startsWith("shared/") || path.startsWith("server/") || path.startsWith("functions/"));
}

/** D-993: true when any changed path is deployed; a docs, scripts or workflow-only PR proves no fix. */
export function hasDeployedPath(paths) {
  return Array.isArray(paths) && paths.some(isDeployedPath);
}

/**
 * D-993: true only when the newest QA comment proves a Still failing run on a release that descends from the merge,
 * when the merge changed no deployed path (so postFixFailureProven's changed-path sides cannot apply). Both release
 * SHAs must descend; pre-fix, pending, unreadable or ambiguous comments are false and keep today's state.
 */
export function postFixFailureOnRelease({ comments = [], mergeSha, descends }) {
  if (!/^[0-9a-f]{40}$/.test(String(mergeSha ?? "")) || typeof descends !== "function") return false;
  const release = qaStillFailingRelease(comments);
  if (!release) return false;
  const side = sha => typeof sha === "string" && /^[0-9a-f]{7,40}$/.test(sha) && descends(sha) === true;
  return side(release.web) && side(release.api);
}

export const ISSUE_COMMENT_PAGE_SIZE = 100;
/**
 * PICKER-bug-post-fix-failure: complete pages of one issue's comments (oldest first, as GitHub returns them), with the
 * same fail-closed rules as the open-issue reads: a failed or malformed page is incomplete, never an empty list.
 */
export async function collectIssueComments({ firstPage, fetchPage, maxPages = 20 }) {
  if (!Array.isArray(firstPage)) return { comments: [], complete: false, reason: "the first comment page is not a list" };
  const comments = [...firstPage];
  let page = firstPage, read = 1;
  while (page.length === ISSUE_COMMENT_PAGE_SIZE) {
    if (read >= maxPages) return { comments, complete: false, reason: `comment page ${read} of ${maxPages} is still full` };
    read += 1;
    let next;
    try { next = await fetchPage(read); }
    catch (error) { return { comments, complete: false, reason: `comment page ${read} unreadable: ${error?.message ?? String(error)}` }; }
    if (!Array.isArray(next)) return { comments, complete: false, reason: `comment page ${read} is not a list` };
    comments.push(...next);
    page = next;
  }
  return { comments, complete: true };
}

export const slugOf = branch => branch.split("/").pop();
export const reviewLockOf = task => `agent/review/${slugOf(task.branch)}`;
export const architectLockOf = task => `agent/architect/${slugOf(task.branch)}`;
/** The side heartbeat of a work branch or fix-main lock; marker-only locks take heartbeats directly. */
export const heartbeatOf = slug => `agent/heartbeat/${slug}`;
export const fixMainLockOf = sha => `agent/queue/fix-main-${sha.slice(0, 8)}`;
export const fixMainIdOf = sha => `fix-main-${sha.slice(0, 8)}`;
/**
 * D-085 as amended by D-370 (owner, Nov 20: "remove model dependency"): any named session takes the CEO review
 * when nothing else, build-ahead included, is eligible, and may report on any task. No rule reads the model name.
 */
export const isArchitect = who => (MODEL_ROUTES_ENFORCED ? /^claude/i.test((who ?? "").trim()) : Boolean((who ?? "").trim()));
export const modelOf = who => (who ?? "").split(" · ")[0];

/** "Claim GO-LIVE-1: Qwen 3 · s1" -> { verb: "Claim", id: "GO-LIVE-1", who: "Qwen 3 · s1" }. */
export function parseMarker(subject) {
  const m = MARKER.exec(subject);
  if (!m) return null;
  if (m[1] === "Verdict") {
    const v = /^(pass|findings) — (.+)$/.exec(m[3]);
    return v ? { verb: "Verdict", id: m[2], verdict: v[1], who: sanitizeName(v[2]) } : null;
  }
  if (m[1] === "Report") {
    const r = /^(\S+) — (.+)$/.exec(m[3]);
    return r && REPORT_STATUSES.includes(r[1]) ? { verb: "Report", id: m[2], status: r[1], who: sanitizeName(r[2]) } : null;
  }
  // Names on origin are written by any agent: clean them on read too, so the board prints no control characters.
  return { verb: m[1], id: m[2], who: sanitizeName(m[3]) };
}

/**
 * D-237: one commit per record from the loader's `git log --reverse --no-merges --format=%x1e%s%x1f
 * --name-only` read of `origin/main..<ref>`. A commit that lists files is work; an empty list is a marker.
 * The core stays pure: the loader does the git call and passes the text, so this rule is testable.
 */
export function parseBranchLog(raw) {
  return String(raw ?? "").split("\x1e").filter(Boolean).map(rec => {
    const [subject, files = ""] = rec.split("\x1f");
    return { subject: subject.trim(), files: files.split("\n").map(f => f.trim()).filter(Boolean) };
  });
}

/** D-237: the loader's `git log --format` for `origin/main..<ref>` (with --reverse --no-merges --name-only); parseBranchLog reads it. */
export const BRANCH_LOG_FORMAT = "%x1e%s%x1f";

/**
 * PICKER-landed-marker-continuity S2: a branch is marker-only when it has at least one commit beyond main, no merge
 * commit, and every commit changes no file AND parses as a picker marker. An empty commit with any other subject is
 * not a marker merely because it is empty; a marker subject on a commit that changes files is work (D-190).
 * commits: parseBranchLog of the loader's read (merges excluded); merges: the merge commits in the same range.
 */
export function markerOnlyOf(commits, merges) {
  if (!Array.isArray(commits) || !commits.length || merges !== 0) return false;
  return commits.every(c => c.files.length === 0 && parseMarker(c.subject) !== null);
}

/**
 * PICKER-landed-marker-continuity: one closed pull request as landed evidence, checked against local git.
 * merged: GitHub says it merged into main from this repository, its merge commit is on main, and for a normal
 * (two-parent) merge the pull request's head is one of its parents; a one-parent merge commit is GitHub's squash or
 * rebase merge, which only the merged pull request vouches for. unknown: the merge commit is missing from local
 * history (never converted into done). none: anything else. A commit subject alone is never evidence.
 * tryGit(...args) returns the output, or null when git fails.
 */
export function verifyMergedPull(pull, { repo, tryGit, mainRef = "origin/main" }) {
  const none = { state: "none" };
  const mergeSha = pull?.merge_commit_sha;
  if (!pull?.merged_at || pull.base?.ref !== "main" || pull.head?.repo?.full_name !== repo || !pull.head?.sha || !mergeSha) return none;
  if (!/^[0-9a-f]{40}$/.test(mergeSha) || tryGit("cat-file", "-e", `${mergeSha}^{commit}`) === null) {
    return { state: "unknown", reason: `merge commit ${String(mergeSha).slice(0, 8)} of #${pull.number} is not in local history` };
  }
  if (tryGit("merge-base", "--is-ancestor", mergeSha, mainRef) === null) return none;
  const parents = (tryGit("rev-list", "--parents", "-n", "1", mergeSha) ?? "").split(/\s+/).filter(Boolean).slice(1);
  if (parents.length >= 2 && !parents.slice(1).includes(pull.head.sha)) return none;
  if (!parents.length) return none;
  // PICKER-empty-landing: a merge that carried only markers and merges of main landed nothing.
  if (emptyLandingOf({ mergeSha, headSha: pull.head.sha }, tryGit)) return none;
  return { state: "merged", number: pull.number, mergeSha };
}

/**
 * PICKER-empty-landing: a merged pull request whose own commits change no file is no landing. PR #2418 (Dec 9 2026)
 * merged ten picker markers and a merge of main from the D-057 `.routes` branch with 0 files, and the board read
 * `.routes` as landed while its runtime was never built. Empty only when provable from local git: the merge commit's
 * tree equals its first parent's (main before the merge) AND no non-merge commit the head adds beyond that parent
 * changes a file. A file-changing commit whose change main already had stays a landing (the work landed another way).
 * Anything unreadable is not proven empty, so the existing evidence stands. tryGit(...args) returns output or null.
 */
export function emptyLandingOf({ mergeSha, headSha }, tryGit) {
  const sha = /^[0-9a-f]{40}$/;
  if (!sha.test(String(mergeSha ?? "")) || !sha.test(String(headSha ?? ""))) return false;
  const tree = tryGit("rev-parse", "--verify", "--quiet", `${mergeSha}^{tree}`);
  const before = tryGit("rev-parse", "--verify", "--quiet", `${mergeSha}^1^{tree}`);
  if (!tree || !before || tree.trim() !== before.trim()) return false;
  if (tryGit("cat-file", "-e", `${headSha}^{commit}`) === null) return false;
  const files = tryGit("log", "--no-merges", "--format=", "--name-only", `${mergeSha}^1..${headSha}`);
  return files !== null && files.trim() === "";
}

const PAGE_SIZE = 100;

/**
 * PICKER-landed-marker-continuity S1: landed evidence for the candidate branches beyond the newest-100 closed window.
 * Pages of closed pull requests (newest updated first) are read until every candidate has a merged pull request, a
 * short page proves the list is complete, the page reaches back to a complete cache, a read fails, or maxPages.
 * Merged pull requests never change, so they are cached; the cache is complete only after a full read, and a
 * window that reaches back to its completeAt covers everything merged since. Per candidate: { state: "merged",
 * number, mergeSha } | { state: "unknown", reason } | absent (no merged pull request: none). Unknown is never done,
 * and evidence already found is kept when a later read fails.
 * PICKER-landed-scan-depth: the cap is 60 pages (6,000 closed pull requests). At 12 the repository outgrew it
 * (about 1,650 closed by Nov 30 2026), so no clone's cache could ever complete and rows that landed long ago were
 * unknown and handed out again. A clone now reads every page once, then one page per run as before.
 */
export async function collectLandedEvidence({ repo, candidates, firstPage, fetchPage, verify, cache = null, now, maxPages = 60 }) {
  const usable = cache && cache.repo === repo && cache.completeAt && cache.merged && typeof cache.merged === "object" ? cache : null;
  const found = new Map();
  const add = (ref, entry) => {
    const list = found.get(ref) ?? [];
    if (!list.some(e => e.number === entry.number)) list.push(entry);
    found.set(ref, list);
  };
  const cached = cache && cache.repo === repo && cache.merged && typeof cache.merged === "object" ? cache.merged : {};
  for (const [ref, list] of Object.entries(cached)) {
    for (const e of Array.isArray(list) ? list : []) if (e && Number.isSafeInteger(e.number) && e.headSha && e.mergeSha) add(ref, e);
  }
  const take = page => {
    for (const p of page ?? []) {
      if (!p?.merged_at || p.base?.ref !== "main" || p.head?.repo?.full_name !== repo || !p.head?.ref || !p.head?.sha || !p.merge_commit_sha) continue;
      add(p.head.ref, { number: p.number, headSha: p.head.sha, mergeSha: p.merge_commit_sha });
    }
  };
  const since = usable ? Date.parse(usable.completeAt) : NaN;
  const covers = page => Number.isFinite(since) && (page ?? []).some(p => Date.parse(p.updated_at) <= since);
  const want = [...new Set(candidates)];
  const resolved = () => want.every(ref => found.has(ref));
  let page = firstPage ?? [], read = 1, complete = page.length < PAGE_SIZE || covers(page), failed = null;
  take(page);
  while (!complete && !resolved() && read < maxPages) {
    read++;
    try { page = await fetchPage(read); } catch (e) { failed = e?.message ?? String(e); break; }
    take(page);
    if (!Array.isArray(page) || page.length < PAGE_SIZE || covers(page)) complete = true;
  }
  const evidence = new Map();
  for (const ref of want) {
    const list = found.get(ref);
    if (list) {
      const results = list.map(e => ({ number: e.number, mergeSha: e.mergeSha, ...verify({ number: e.number, merged_at: true, base: { ref: "main" }, head: { ref, sha: e.headSha, repo: { full_name: repo } }, merge_commit_sha: e.mergeSha }) }));
      const hit = results.find(r => r.state === "merged");
      if (hit) { evidence.set(ref, hit); continue; }
      const unsure = results.find(r => r.state === "unknown");
      if (unsure) { evidence.set(ref, unsure); continue; }
    }
    if (!complete) evidence.set(ref, { state: "unknown", reason: failed ? `closed pull requests unreadable: ${failed}` : `not in the newest ${read} pages of closed pull requests` });
  }
  const merged = {};
  for (const [ref, list] of found) merged[ref] = list;
  const prior = usable?.completeAt ?? null;
  return { evidence, complete, pages: read, cache: { repo, completeAt: complete ? new Date(now).toISOString() : prior, merged } };
}

/**
 * BRANCH-HYGIENE "See every pull request": one page of 100 open pull requests hides the oldest rows
 * (186 were open on Nov 9, so PR #632 sat on page 2), and a row whose pull request is invisible looks
 * half-built: the picker hands a TAKEOVER on finished work and never its REVIEW or LAND. Pages are read
 * until one is short. An unreadable or still-full last page is unknown, never "no pull request" (D-085).
 */
export const OPEN_PR_PAGE_SIZE = PAGE_SIZE;

export async function collectOpenPulls({ firstPage, fetchPage, maxPages = 20 }) {
  if (!Array.isArray(firstPage)) return { pulls: [], complete: false, reason: "the first page is not a list" };
  const pulls = [...firstPage];
  let page = firstPage, read = 1;
  while (page.length === OPEN_PR_PAGE_SIZE) {
    if (read >= maxPages) return { pulls, complete: false, reason: `page ${read} of ${maxPages} is still full` };
    read += 1;
    let next;
    try { next = await fetchPage(read); } catch (e) { return { pulls, complete: false, reason: `page ${read} unreadable: ${e?.message ?? String(e)}` }; }
    if (!Array.isArray(next)) return { pulls, complete: false, reason: `page ${read} is not a list` };
    pulls.push(...next);
    page = next;
  }
  return { pulls, complete: true };
}

/** `extra` is the verdict (pass|findings) for a Verdict and the status for a Report. */
export function markerSubject(verb, id, who, extra) {
  return verb === "Verdict" || verb === "Report" ? `${verb} ${id}: ${extra} — ${who}` : `${verb} ${id}: ${who}`;
}

export const roleOf = task => Object.entries(ROLE_BY_LANE).find(([prefix]) => task.lane?.startsWith(prefix))?.[1] ?? "CTO";

export function landingSlot(branches, now = 0) {
  const branch = branches?.get?.(LAND_SLOT);
  if (!branch) return { holder: null, task: null, quiet: true, at: 0 };
  const last = branch.markers?.at?.(-1);
  if (!last || last.verb === "Landed") return { holder: null, task: null, quiet: true, at: branch.tipMs ?? 0 };
  const at = branch.tipMs ?? 0;
  const quiet = now > 0 && at > 0 ? (now - at) >= LAND_IDLE_MS : false;
  return { holder: last.who, task: last.id, quiet, at, verb: last.verb };
}

export function releaseLandingSlotError({ branches, task, claimant, now = 0 }) {
  const slot = landingSlot(branches, now);
  if (!slot.holder) return `landing slot ${LAND_SLOT} is not held by anyone`;
  if (slot.holder !== claimant) return `only the lander holding ${LAND_SLOT} releases it (held by ${slot.holder})`;
  if (task && slot.task !== task.id) return `landing slot ${LAND_SLOT} is held for ${slot.task}, not ${task.id}`;
  return null;
}

const CONTROL = /[\p{Cc}\p{Cf}\u2028\u2029]+/gu;
const SECRETS = [
  /\bgh[pousr]_[A-Za-z0-9]{16,}/g, /\bgithub_pat_[A-Za-z0-9_]{16,}/g, /x-access-token:[^@\s]+@?/gi, /\bBearer\s+\S+/gi,
  /\bsk-[A-Za-z0-9_-]{16,}/g, /\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/g, /\/\/[^/\s:@]+:[^/\s@]+@/g, /[\w.+-]+@[\w-]+(\.[\w-]+)+/g,
];
/** A session name for markers: one line, no control characters, at most 60 characters. */
export const sanitizeName = raw => String(raw ?? "").replace(CONTROL, " ").replace(/\s+/g, " ").trim().slice(0, 60);
/** A report note goes to a public repo (D-059): one line, tokens and email addresses redacted, at most 500 characters. */
export function sanitizeNote(raw) {
  let text = String(raw ?? "").replace(CONTROL, " ");
  for (const re of SECRETS) text = text.replace(re, "[redacted]");
  return text.replace(/\s+/g, " ").trim().slice(0, 500);
}
/** D-085: a name without a session part gets a unique tag, so two sessions of one model never share a claim. */
export function sessionName(raw, tag) {
  const name = sanitizeName(raw);
  // The tag must survive the 60-character cut every later read applies, or the name could never be reused.
  return name.includes(" · ") ? name : `${name.slice(0, 60 - 3 - tag.length).trimEnd()} · ${tag}`;
}

/**
 * PICKER-short-session (D-401): a session whose client ended the conversation (a 20-turn cap, say) is continued under
 * its name by the next bare `--claim "<model>"` on this clone, once its claim has been quiet this long. A claim that
 * moved more recently may belong to a live session, and two live sessions never share a name.
 */
export const RESUME_QUIET_MS = 20 * 60 * 1000;
/** The model part of a session name: everything before " · <tag>" (the whole name when it has no tag). */
export const modelOfSession = raw => sanitizeName(raw).split(" · ")[0].trim();

/**
 * D-401: the clone's session record (`<git common dir>/skipwait-sessions.json`): { [model]: { model, name, at } }.
 * Anything malformed is dropped on read, so a damaged file only means a new tag, never a wrong name. A name must
 * carry a tag and belong to its model (its model part equals the model, or is the model cut to fit the tag).
 */
export function parseSessionRecords(text) {
  let raw;
  try { raw = JSON.parse(String(text ?? "")); } catch { return {}; }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out = {};
  for (const [key, entry] of Object.entries(raw)) {
    if (!entry || typeof entry !== "object") continue;
    const { model, name, at } = entry;
    if (typeof model !== "string" || typeof name !== "string" || typeof at !== "string") continue;
    if (!model || key !== model || sanitizeName(model) !== model || sanitizeName(name) !== name || !name.includes(" · ")) continue;
    const head = modelOfSession(name);
    if (!head || !(head === model || model.startsWith(head)) || !Number.isFinite(Date.parse(at))) continue;
    out[model] = { model, name, at };
  }
  return out;
}

/** D-401: one entry per model, the newest wins. Returns a new record; the input is not changed. */
export function recordSession(records, { model, name, at }) {
  const prev = records?.[model];
  if (prev && Date.parse(prev.at) > Date.parse(at)) return { ...records };
  return { ...records, [model]: { model, name, at } };
}

/**
 * D-401: when a claim `name` holds (one of heldAllBy's picks) last moved: a push to its branch or lock, or a heartbeat
 * whose last marker is that name. A stage this does not know counts as moving now, so it is never resumed.
 */
export function claimMovedAt(pick, branches, name) {
  const tipOf = ref => (ref ? branches.get(ref)?.tipMs ?? 0 : 0);
  const beat = ref => {
    const hb = ref ? branches.get(heartbeatOf(slugOf(ref))) : null;
    return hb && hb.markers.at(-1)?.who === name ? hb.tipMs : 0;
  };
  const workLike = () => Math.max(tipOf(pick.work ?? pick.task?.branch), beat(pick.task?.branch));
  switch (pick.of) {
    case "fix-main": return Math.max(tipOf(pick.lock), beat(pick.lock));
    case "build": case "green": return workLike();
    case "land": return pick.tier1 ? Math.max(tipOf(pick.lock), tipOf(pick.work)) : workLike();
    case "fix": return Math.max(tipOf(pick.lock), tipOf(pick.work));
    case "review": case "architect": case "resync": case "unblock": case "landing-slot": return tipOf(pick.lock);
    default: return Number.POSITIVE_INFINITY;
  }
}

/**
 * D-401: the session name for a claim. A bare model name reuses the name this clone recorded for that exact model
 * only when that session holds an unfinished claim (claims: [{ id, movedAt }], queue order) and every one of them has
 * been quiet at least RESUME_QUIET_MS; `--new-session`, a tagged name, no record or a recent move mint as before.
 * -> { name, resumed: false } | { name, resumed: true, task, quietMin }
 */
export function resumeDecision({ requested, newSession = false, records = {}, claims = [], tag, now }) {
  const model = sanitizeName(requested);
  const fresh = { name: sessionName(requested, tag), resumed: false };
  if (newSession || model.includes(" · ")) return fresh;
  const rec = records?.[model];
  if (!rec || rec.model !== model || !claims.length) return fresh;
  const movedAt = Math.max(...claims.map(c => c.movedAt));
  if (!(now - movedAt >= RESUME_QUIET_MS)) return fresh;
  return { name: rec.name, resumed: true, task: claims[0].id, quietMin: Math.floor((now - movedAt) / 60_000) };
}

/** D-401: resumeDecision over the loaded picker state: what the recorded session holds (heldAllBy) and when each moved. */
export function chooseSessionName({ requested, newSession = false, records = {}, tag, now, mainSha = null, ...state }) {
  const model = sanitizeName(requested);
  const rec = !newSession && !model.includes(" · ") ? records?.[model] ?? null : null;
  const claims = rec
    ? heldAllBy({ ...state, claimant: rec.name, mainSha, now }).map(pick => ({ id: pick.task?.id ?? slugOf(pick.lock), movedAt: claimMovedAt(pick, state.branches, rec.name) }))
    : [];
  return resumeDecision({ requested, newSession, records, claims, tag, now });
}

/**
 * PICKER-durable-session (D-415 (4)(a)): `scripts/agent-loop.mjs --session "<model>"` keeps one name for the loop's
 * whole life and passes it to every run in this variable. Only that loop runs under the name, so a bare claim of the
 * same model takes it as its own at once (no D-401 quiet wait) and is handed that name's unfinished claims.
 */
export const LOOP_SESSION_ENV = "SKIPWAIT_SESSION_NAME";
const LOOP_TAG = /^[0-9A-Za-z_-]{1,16}$/;
const D401 = "so this claim picks its name as usual (D-401)";

/**
 * The loop's name for a bare `--claim "<model>"`, from the variable's value `env`. It is used only when it is exactly
 * what sessionName mints for that model and its tag; anything else is ignored with one line, never partly used.
 * -> null (unset, or the claim names its session) | { name, line } | { ignored }
 */
export function loopSessionName({ requested, newSession = false, env }) {
  if (env === undefined || env === null || env === "") return null;
  const model = sanitizeName(requested);
  if (model.includes(" · ")) return null;
  const raw = String(env), shown = sanitizeName(raw);
  if (newSession) return { ignored: `${LOOP_SESSION_ENV} "${shown}" ignored: --new-session asks for a separate session.` };
  const at = raw.lastIndexOf(" · "), tag = at < 0 ? "" : raw.slice(at + 3);
  if (shown !== raw || !LOOP_TAG.test(tag) || raw.indexOf(" · ") !== at) {
    return { ignored: `${LOOP_SESSION_ENV} "${shown}" is not a session name of the form "<model> · <tag>"; ignored, ${D401}.` };
  }
  if (sessionName(model, tag) !== raw) return { ignored: `${LOOP_SESSION_ENV} "${raw}" is not a session of "${model}"; ignored, ${D401}.` };
  return {
    name: raw,
    line: `Session name "${raw}" from this agent loop (${LOOP_SESSION_ENV}): its unfinished claims stay yours. Use exactly this name for --heartbeat, --report, --verdict and --fixed.\n`,
  };
}
/** A refused marker push: lost to another agent ("race"), or anything else ("error", which must stop the run). */
export function classifyPushError(stderr) {
  const text = stderr ?? "";
  if (/GH013|denied|permission|authenticat|could not read|unable to access/i.test(text)) return "error";
  return /\[rejected\]|fetch first|non-fast-forward|stale info|cannot lock ref|failed to update ref/i.test(text) ? "race" : "error";
}

/** Newest-first CI runs (main, or one pull request's branch) -> green | red | running | running-after-red | unknown. */
export function ciStateFromRuns(runs) {
  const newest = runs[0];
  const done = runs.find(r => r.status === "completed" && r.conclusion !== "cancelled" && r.conclusion !== "skipped");
  if (!newest || !done) return { state: "unknown" };
  const red = RED.has(done.conclusion);
  const running = newest.status !== "completed";
  const state = running ? (red ? "running-after-red" : "running") : (red ? "red" : "green");
  const at = Date.parse(done.updated_at ?? "");
  // PICKER-gate-red-review-route (D-291): the run id rides along so the picker can read a red run's jobs.
  return { state, sha: done.head_sha, url: done.html_url, ...(Number.isSafeInteger(done.id) ? { runId: done.id } : {}), ...(Number.isFinite(at) ? { at } : {}) };
}

/**
 * PICKER-main-ci-backlog: a queued GitHub Actions backlog can push the last completed main run past
 * the first page (measured 20 Dec 2026: 11 queued main CI runs, oldest 47 min), so the newest page
 * alone holds no completed run and ciStateFromRuns reads main's CI as unknown, stopping every
 * session. A run list is complete enough for ciStateFromRuns once it holds a completed run that is
 * not cancelled or skipped.
 */
export function ciRunsHaveCompleted(runs) {
  return Array.isArray(runs) && runs.some(r => r?.status === "completed" && r?.conclusion !== "cancelled" && r?.conclusion !== "skipped");
}

/**
 * PICKER-land-exact-head (D-293): LAND requires green CI on the exact tip.
 * Fails closed: green on an older sha, unknown with an open pull request, or a missing tipSha
 * becomes "no-tip-ci". Red, running, running-after-red and error are returned unchanged.
 */
export function ciOnTip(rawCi, tipSha) {
  const ci = rawCi ?? { state: "unknown" };
  if (ci.state === "red" || ci.state === "running" || ci.state === "running-after-red" || ci.state === "error") {
    return ci;
  }
  if (ci.state === "green") {
    if (typeof ci.sha === "string") {
      if (Boolean(tipSha) && ci.sha === tipSha) return ci;
      return {
        ...ci,
        state: "no-tip-ci",
        ...(typeof tipSha === "string" ? { tipSha } : {}),
      };
    }
    // Missing head_sha is unknown, never evidence that this tip passed.
    return { ...ci, state: "no-tip-ci", ...(typeof tipSha === "string" ? { tipSha } : {}) };
  }
  return {
    ...ci,
    state: "no-tip-ci",
    ...(typeof tipSha === "string" ? { tipSha } : {}),
  };
}

/**
 * PICKER-gate-red-review-route (D-286): the step in the `typecheck` job that runs the review gate
 * (`node scripts/review-gate.mjs`, the same script and exit code scope-check runs) under its own name,
 * so a red that is nothing but the missing independent review can be told from every other red.
 */
export const GATE_STEP = "Review gate (independent Tier 1 pass)";
const JOB_OK = new Set(["success", "skipped"]);

/**
 * True only on a positive identification: the failed run's job list (an array, or GitHub's `{ jobs }`)
 * shows the `typecheck` job failed at exactly one step, the review gate step, and every other job and
 * step finished `success` or `skipped`. An unreadable, empty, stepless or cancelled list is false, so the
 * picker keeps handing MAKE GREEN (fail closed).
 */
export function gateOnlyRedFromJobs(jobs) {
  return onlyTypecheckStepRed(jobs, GATE_STEP);
}

/**
 * D-314: before REVIEW-GATE-fetch-parity (D-292) named the review gate's own step, CI ran it inside this
 * step. A run older than that, red at exactly this step, cannot be told apart from a real scope failure,
 * so it is never treated as gate-only; the picker still hands MAKE GREEN, but says the cure first: merge
 * origin/main so CI re-runs with the current workflow, where a review-only red shows on its own.
 */
export const LEGACY_SCOPE_STEP = "Scope check (declared file ownership)";
export function legacyScopeRedFromJobs(jobs) {
  return onlyTypecheckStepRed(jobs, LEGACY_SCOPE_STEP);
}

function onlyTypecheckStepRed(jobs, stepName) {
  const list = Array.isArray(jobs) ? jobs : Array.isArray(jobs?.jobs) ? jobs.jobs : null;
  if (!list?.length) return false;
  let failed = 0;
  for (const job of list) {
    if (!job || typeof job.name !== "string") return false;
    if (JOB_OK.has(job.conclusion)) continue;
    if (job.conclusion !== "failure" || job.name !== "typecheck") return false;
    failed += 1;
    const steps = job.steps;
    if (!Array.isArray(steps) || !steps.length) return false;
    let stepsFailed = 0;
    for (const step of steps) {
      if (!step || typeof step.name !== "string") return false;
      if (JOB_OK.has(step.conclusion)) continue;
      if (step.conclusion !== "failure" || step.name !== stepName) return false;
      stepsFailed += 1;
    }
    if (stepsFailed !== 1) return false;
  }
  return failed === 1;
}

// D-202: the decision register is data too. A row is `| D-nnn | date | decision | ...`;
// its title is the first bold span (or the cell, cut to 160), and `Affects tasks:` names
// the tasks a decision changes. The last trailer wins: a decision's own prose may quote
// the rule. Parenthetical glosses and trailing sentences never become ids.
const REGISTER_ROW = /^\s*\|\s*D-/;
const REGISTER_DATE = /^\d{4}-\d{2}(?:-\d{2})?$/;
const AFFECTS_TRAILER = "Affects tasks:";
const TITLE_MAX = 160;

/** Keep the text outside balanced parentheses; a gloss carries names, never task ids. */
function withoutGlosses(text) {
  let depth = 0, out = "";
  for (const char of text) {
    if (char === "(") depth += 1;
    else if (char === ")") depth = Math.max(0, depth - 1);
    else if (depth === 0) out += char;
  }
  return out;
}

function stripInlineMarkdown(text) {
  return String(text)
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/`/g, "")
    .replace(/\*\*/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** The ids after the last `Affects tasks:` trailer: null when there is none, [] for "none". */
function parseAffects(row) {
  const at = row.lastIndexOf(AFFECTS_TRAILER);
  if (at < 0) return null;
  let text = withoutGlosses(row.slice(at + AFFECTS_TRAILER.length)).replace(/`/g, "");
  if (/^\s*none\b/i.test(text)) return [];
  // One plain sentence is the trailer; a period followed by a space (or the end) stops it,
  // while a dot inside an id (D-100.csp-report) does not.
  const stop = text.search(/\.(?=\s|$)/);
  if (stop >= 0) text = text.slice(0, stop);
  const ids = [];
  for (const segment of text.split(",")) {
    const token = (segment.trim().split(/\s+/)[0] ?? "").replace(/^[([*\]]+/, "").replace(/[.,;:`)\]]+$/, "");
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(token)) continue;
    // An id carries an uppercase letter or a digit; a dotted file name never is one.
    if (!/[A-Z0-9]/.test(token) || /\.(md|markdown|json|ya?ml|ts|tsx|mjs|js|css|sh)$/i.test(token)) continue;
    ids.push(token);
  }
  return ids;
}

/**
 * D-202: read `docs/DECISIONS.md` into [{ id, number, date, title, affects }] in register order.
 * A malformed row or a duplicate id throws with the line number: the picker must stop,
 * never guess which entry is real.
 */
export function parseDecisionRegister(markdown) {
  const entries = [], seen = new Set();
  String(markdown ?? "").split(/\r?\n/).forEach((row, i) => {
    if (!REGISTER_ROW.test(row)) return;
    const line = i + 1;
    const cells = row.split(/(?<!\\)\|/).slice(1).map(c => c.trim());
    // D-024 is a real row that lost its trailing pipe and some cells; read what is there.
    if (cells.at(-1) === "") cells.pop();
    const id = cells[0] ?? "";
    // PROCESS-id-assign (owner, 22 Dec 2026): an unassigned row is not a decision yet; the id is given at merge.
    if (id === "D-PENDING") return;
    if (!/^D-\d{3,}$/.test(id)) throw new Error(`DECISIONS.md:${line}: row id "${id}" is not D-nnn or D-nnnn`);
    if (seen.has(id)) throw new Error(`DECISIONS.md:${line}: duplicate ${id}`);
    const date = cells[1] ?? "";
    if (!REGISTER_DATE.test(date)) throw new Error(`DECISIONS.md:${line}: date "${date}" is not YYYY-MM or YYYY-MM-DD`);
    const cell = cells[2] ?? "";
    const bold = /\*\*([\s\S]+?)\*\*/.exec(cell)?.[1];
    const title = stripInlineMarkdown(bold ?? cell).slice(0, TITLE_MAX);
    if (!title) throw new Error(`DECISIONS.md:${line}: ${id} has no title`);
    seen.add(id);
    entries.push({ id, number: Number(id.slice(2)), date, title, affects: parseAffects(row) });
  });
  if (!entries.length) throw new Error("DECISIONS.md: no decision rows found");
  return entries;
}

/**
 * decisions files (docs/decisions/README.md, 22 Dec 2026): a decision is `docs/decisions/D-<id>.md` with four
 * front-matter fields (id, date, status, affects) and a bold title on the first body line. Read one into the
 * same entry shape parseDecisionRegister returns, so the table and the files are one register.
 */
export function parseDecisionFile(text) {
  const raw = String(text ?? "");
  const front = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(raw);
  if (!front) throw new Error("decision file has no front matter");
  const field = key => new RegExp(`^${key}:\\s*(.*)$`, "m").exec(front[1])?.[1]?.trim() ?? "";
  const id = field("id");
  if (!/^D-\d{3,}$/.test(id)) throw new Error(`decision file id "${id}" is not D-nnn or D-nnnn`);
  const date = field("date");
  if (!REGISTER_DATE.test(date)) throw new Error(`${id}: date "${date}" is not YYYY-MM or YYYY-MM-DD`);
  const body = raw.slice(front[0].length);
  const bold = /\*\*([\s\S]+?)\*\*/.exec(body.split(/\r?\n/)[0] ?? "")?.[1];
  const title = stripInlineMarkdown(bold ?? "").slice(0, TITLE_MAX);
  if (!title) throw new Error(`${id} has no title`);
  return { id, number: Number(id.slice(2)), date, title, affects: parseAffectsField(field("affects")) };
}

/** The task ids in a decision file's `affects:` front matter: a clean comma list of task ids, else none. */
function parseAffectsField(text) {
  const clean = String(text ?? "").trim();
  if (!clean || clean === "—") return null;
  if (/^none\b/i.test(clean)) return [];
  const tokens = clean.split(",").map(segment => segment.trim()).filter(Boolean);
  if (!tokens.length) return null;
  const isTaskId = token => /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(token) && /[A-Z0-9]/.test(token) && !/\.(md|markdown|json|ya?ml|ts|tsx|mjs|js|css|sh)$/i.test(token);
  return tokens.every(isTaskId) ? tokens : null;
}

/** The table rows and the moved decision files as one register, in id order; a duplicate id throws. */
/**
 * The decision files in `dir`, parsed. The picker reads the same files at a pinned commit
 * (scripts/next-task.mjs readDecisionRegister); this is the working-tree reader the id scripts share, so what a
 * decision file is has one definition.
 */
export function decisionFilesIn(dir = "docs/decisions") {
  let names;
  try { names = readdirSync(dir); } catch (error) { if (error.code === "ENOENT") return []; throw error; }
  return names.filter(name => decisionIdFromFileName(name) !== null).sort().map(name => parseDecisionFile(readFileSync(`${dir}/${name}`, "utf8")));
}

/**
 * BUG-7994: Linux and macOS cap one path component at 255 bytes (NAME_MAX), and `D-` + 250 digits + `.md` is
 * already 255. A decision file is `D-<id>.md` while that fits; past it the same id is spelled in base 36 as
 * `D-z<base36>.md` (about 387 decimal digits fit), so the assigner keeps giving max + 1 instead of failing at land
 * with ENAMETOOLONG. Each id has exactly one name: the base-36 spelling is read only for an id whose decimal name
 * would not fit, and never with a leading zero. Every reader of docs/decisions goes through these two functions.
 */
export const DECISION_FILE_NAME_MAX = 255;
const BASE36_DECISION_FILE = /^D-z([1-9a-z][0-9a-z]*)\.md$/;

/** The one file name for decision `id`: `D-<id>.md` while it fits in 255 bytes, otherwise `D-z<base36>.md`. */
export function decisionFileName(id) {
  const digits = decisionIdDigits(id);
  if (digits === null || !/^D-\d{3,}$/.test(String(id))) throw new Error(`"${id}" is not a decision id`);
  const decimal = `${id}.md`;
  if (decimal.length <= DECISION_FILE_NAME_MAX) return decimal;
  const compact = `D-z${BigInt(digits).toString(36)}.md`;
  if (compact.length > DECISION_FILE_NAME_MAX) throw new Error(`${id.slice(0, 12)}… (${digits.length} digits) has no file name within ${DECISION_FILE_NAME_MAX} bytes`);
  return compact;
}

/** The decision id a docs/decisions file name holds, or null when the name is not a decision file (README, a D-PENDING placeholder, a non-canonical spelling). */
export function decisionIdFromFileName(name) {
  const text = String(name ?? "");
  const decimal = /^(D-\d{3,})\.md$/.exec(text);
  if (decimal) return decimal[1];
  const compact = BASE36_DECISION_FILE.exec(text);
  if (!compact) return null;
  let value = 0n;
  for (const char of compact[1]) value = value * 36n + BigInt(Number.parseInt(char, 36));
  const id = `D-${value.toString()}`;
  return `${id}.md`.length > DECISION_FILE_NAME_MAX ? id : null;
}

/**
 * D-7663: a decision id's canonical digits (no leading zeros), or null when it is not D-<digits>. Above 2^53
 * Number() collapses distinct ids (Number("5000000000000000000001") === Number("5000000000000000000000")), so
 * every decision-id comparison goes through the helpers below, never through `entry.number`.
 */
export function decisionIdDigits(id) {
  const match = /^D-(\d+)$/.exec(String(id ?? ""));
  return match ? match[1].replace(/^0+(?=\d)/, "") : null;
}

/** D-7663: exact order of two decision ids for any length: more digits is larger, equal length compares lexically. */
export function compareDecisionIds(a, b) {
  const left = decisionIdDigits(a);
  const right = decisionIdDigits(b);
  if (left === null || right === null) return left === right ? 0 : left === null ? -1 : 1;
  return left.length - right.length || (left < right ? -1 : left > right ? 1 : 0);
}

/** D-7663: the next free D-<id> `step` (default 1) above the largest of `ids`, computed with BigInt so ids past 2^53 stay exact. */
export function nextDecisionId(ids, step = 1) {
  let max = null;
  for (const id of ids) if (compareDecisionIds(id, max) > 0) max = id;
  const digits = max === null ? "0" : decisionIdDigits(max) ?? "0";
  return `D-${(BigInt(digits) + BigInt(step)).toString().padStart(3, "0")}`;
}

/** D-7663: a decision magnitude (a BigInt, a safe number, a digit string or a D-<id>) as a non-negative BigInt; 0n when unreadable. */
export function decisionIdMagnitude(value) {
  if (typeof value === "bigint") return value > 0n ? value : 0n;
  if (typeof value === "number") return Number.isSafeInteger(value) && value > 0 ? BigInt(value) : 0n;
  const text = String(value ?? "");
  const digits = /^D-/.test(text) ? decisionIdDigits(text) : (/^\d+$/.test(text) ? text.replace(/^0+(?=\d)/, "") : null);
  return digits === null ? 0n : BigInt(digits);
}

export function mergeDecisionRegister(entries) {
  const seen = new Set();
  for (const entry of entries) {
    if (seen.has(entry.id)) throw new Error(`duplicate ${entry.id} in the decision register`);
    seen.add(entry.id);
  }
  // D-7663: order by the id's exact digit order, not by the float `number` two large ids can share.
  return [...entries].sort((a, b) => compareDecisionIds(a.id, b.id));
}

/**
 * PROCESS-assignments-per-row (D-1267): the row register is a directory, one file per row, the way decisions
 * became one file per decision on 22 Dec 2026. `docs/plans/rows/<number>-<row-id>.json` holds one row object
 * verbatim; `docs/plans/rows/_meta.json` holds the register's top-level fields. The number prefix keeps the
 * queue's FIFO order (the old array order) and keeps two ids that differ only by case apart on a
 * case-insensitive filesystem; two lanes adding rows still write different files and never conflict.
 */
export const ROWS_DIR = "docs/plans/rows";
export const ROWS_META = "docs/plans/rows/_meta.json";

/** One row file's canonical bytes: literal Unicode, two-space indent, one final newline. */
export const canonicalRowJson = row => `${JSON.stringify(row, null, 2)}\n`;

export const ROW_FILE_NAME_MAX = 255;
const ROW_FILE_ID = /^[A-Za-z0-9.-]+$/;

/**
 * Exact positive register positions. Unsafe Numbers have already lost information, so callers must
 * supply those as decimal strings or bigint instead. Ordinary four-digit filenames stay unchanged.
 * BUG-8383: a decimal prefix can fill NAME_MAX on its own; z<base36> retains the exact position and
 * the full id when decimal does not fit. Refuse even the compact form if the whole name is too long.
 */
export function rowFileName(index, id) {
  if (!((typeof index === "number" && Number.isSafeInteger(index)) || typeof index === "bigint" ||
      (typeof index === "string" && /^\d+$/.test(index))) || BigInt(index) < 1n) {
    throw new Error("row position must be an exact positive integer (use a decimal string or bigint for large positions)");
  }
  if (typeof id !== "string" || !ROW_FILE_ID.test(id)) throw new Error("row id must be letters, digits, dots or dashes");
  const position = BigInt(index);
  const decimal = `${position.toString().padStart(4, "0")}-${id}.json`;
  if (Buffer.byteLength(decimal, "utf8") <= ROW_FILE_NAME_MAX) return decimal;
  const compact = `z${position.toString(36)}-${id}.json`;
  if (Buffer.byteLength(compact, "utf8") > ROW_FILE_NAME_MAX) {
    throw new Error(`row filename has no encoding within ${ROW_FILE_NAME_MAX} bytes`);
  }
  return compact;
}

/** Decode historical decimal names and canonical compact names; unsupported names have no position. */
export function rowPositionFromFileName(name) {
  if (typeof name !== "string" || Buffer.byteLength(name, "utf8") > ROW_FILE_NAME_MAX) return null;
  const decimal = /^(\d+)-([A-Za-z0-9.-]+)\.json$/.exec(name);
  if (decimal) {
    const position = BigInt(decimal[1]);
    return position > 0n ? position : null;
  }
  const compact = /^z([1-9a-z][0-9a-z]*)-([A-Za-z0-9.-]+)\.json$/.exec(name);
  if (!compact) return null;
  let position = 0n;
  for (const char of compact[1]) position = position * 36n + BigInt(Number.parseInt(char, 36));
  return rowFileName(position, compact[2]) === name ? position : null;
}

/** The next position after the complete register; never silently skip an unsupported filename. */
export function nextRowNumber(rows) {
  let max = 0n;
  for (const { name } of rows) {
    const position = rowPositionFromFileName(name);
    if (position === null) throw new Error(`${name} has no supported row position`);
    if (position > max) max = position;
  }
  return max + 1n;
}

/** Row files sort by their number prefix, then by name; a file without a number sorts after numbered ones. */
export function rowFileOrder(a, b) {
  const left = rowPositionFromFileName(a), right = rowPositionFromFileName(b);
  if (left === null && right !== null) return 1;
  if (left !== null && right === null) return -1;
  if (left !== null && right !== null && left !== right) return left < right ? -1 : 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

/** One row file parsed: a JSON object carrying a non-empty string id. */
export function parseRowFile(text, name = "row file") {
  let row;
  try { row = JSON.parse(text); } catch (error) { throw new Error(`${name} is not valid JSON: ${error.message}`); }
  if (!row || typeof row !== "object" || Array.isArray(row)) throw new Error(`${name} must hold one task row object`);
  if (typeof row.id !== "string" || row.id.trim() === "") throw new Error(`${name} has no "id"`);
  return row;
}

/** The row files in `dir`, in register order. A missing directory is an empty register. */
export function rowFilesIn(dir = ROWS_DIR) {
  let names;
  try { names = readdirSync(dir); } catch (error) { if (error.code === "ENOENT") return []; throw error; }
  return names
    .filter(name => name.endsWith(".json") && !name.startsWith("_"))
    .sort(rowFileOrder)
    .map(name => {
      if (rowPositionFromFileName(name) === null) throw new Error(`${dir}/${name} has no supported row position`);
      return { name, row: parseRowFile(readFileSync(`${dir}/${name}`, "utf8"), `${dir}/${name}`) };
    });
}

/** The register's top-level fields from `_meta.json`; a missing file is an empty object. */
export function rowMetaIn(dir = ROWS_DIR) {
  let raw;
  try { raw = readFileSync(`${dir}/_meta.json`, "utf8"); } catch (error) { if (error.code === "ENOENT") return {}; throw error; }
  let meta;
  try { meta = JSON.parse(raw); } catch (error) { throw new Error(`${dir}/_meta.json is not valid JSON: ${error.message}`); }
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) throw new Error(`${dir}/_meta.json must hold the register's top-level fields`);
  return meta;
}

/** The register as the old single-file document shape: top-level fields plus `tasks` in file order. */
export function rowRegisterFromFiles(metaText, files) {
  let meta;
  try { meta = JSON.parse(metaText); } catch (error) { throw new Error(`_meta.json is not valid JSON: ${error.message}`); }
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) throw new Error("_meta.json must hold the register's top-level fields");
  const rows = [...files].sort((a, b) => rowFileOrder(a.name, b.name)).map(file => {
    if (rowPositionFromFileName(file.name) === null) throw new Error(`${file.name} has no supported row position`);
    return parseRowFile(file.text, file.name);
  });
  return { ...meta, tasks: rows };
}

/** The working-tree register: `_meta.json` plus every row file, in register order. */
export function readRowRegister(dir = ROWS_DIR) {
  return { ...rowMetaIn(dir), tasks: rowFilesIn(dir).map(file => file.row) };
}

/** Every problem with the task list, or [] when it is valid. register: parseDecisionRegister output. */
export function validateAssignments(doc, packetExists, register = null) {
  const errors = [];
  if (!doc || typeof doc !== "object") return ["the task list is not a JSON object"];
  for (const k of Object.keys(doc)) if (!DOC_KEYS.includes(k)) errors.push(`unknown top-level key "${k}"`);
  if (doc.version !== 1) errors.push("version must be 1");
  if (!/^[\w.-]+\/[\w.-]+$/.test(doc.repo ?? "")) errors.push("repo must be owner/name");
  if (!Array.isArray(doc.tasks) || doc.tasks.length === 0) return [...errors, "tasks must be a non-empty array"];
  const ids = new Set(), branches = new Set(), slugs = new Set();
  for (const t of doc.tasks) {
    const at = `task ${t?.id ?? "?"}`;
    for (const k of Object.keys(t ?? {})) if (!TASK_KEYS.includes(k)) errors.push(`${at}: unknown key "${k}"`);
    if (!/^[A-Za-z0-9.-]+$/.test(t.id ?? "")) errors.push(`${at}: id must be letters, digits, dots or dashes`);
    if (ids.has(t.id)) errors.push(`${at}: duplicate id`);
    ids.add(t.id);
    for (const k of ["title", "row", "lane"]) if (typeof t[k] !== "string" || !t[k].trim()) errors.push(`${at}: ${k} is required`);
    if (![1, 2, 3].includes(t.tier)) errors.push(`${at}: tier must be 1, 2 or 3`);
    if (!STATUSES.includes(t.status)) errors.push(`${at}: status must be one of ${STATUSES.join(", ")}`);
    // D-202: every task that is not done names the newest decision its packet was checked against;
    // done rows keep the stamp they landed under (and may omit it). An unknown entry is a defect.
    if (t.syncedTo !== undefined && (typeof t.syncedTo !== "string" || !/^D-\d{3,}$/.test(t.syncedTo))) errors.push(`${at}: syncedTo must be D-nnn or D-nnnn`);
    else if (register) {
      if (t.syncedTo === undefined) {
        if (t.status !== "done") errors.push(`${at}: syncedTo is required (the newest decision its packet was checked against)`);
      } else if (!register.some(e => e.id === t.syncedTo)) errors.push(`${at}: syncedTo ${t.syncedTo} is not an entry in docs/DECISIONS.md`);
    }
    if (t.waitUntil !== undefined && parseWaitUntil(t.waitUntil) === null) errors.push(`${at}: waitUntil must be an ISO-8601 UTC instant (for example 2027-01-01T03:00:00Z)`);
    if (!/^agent\/[a-z0-9-]+\/[a-z0-9.-]+$/.test(t.branch ?? "")) errors.push(`${at}: branch must be agent/<owner>/<slug>`);
    else {
      const prefix = RESERVED.find(p => t.branch.startsWith(p));
      if (prefix) errors.push(`${at}: ${prefix} is reserved for review locks, heartbeats, reports, landing slot and architect claims`);
    }
    if (branches.has(t.branch)) errors.push(`${at}: duplicate branch`);
    branches.add(t.branch);
    const slug = slugOf(t.branch ?? "");
    if (slugs.has(slug)) errors.push(`${at}: branch slug "${slug}" is used twice (review locks need unique slugs)`);
    slugs.add(slug);
    if (t.packet === null) {
      if (t.status === "todo") errors.push(`${at}: a todo task needs a packet`);
    } else if (typeof t.packet !== "string" || !t.packet.startsWith("docs/plans/") || !packetExists(t.packet)) {
      errors.push(`${at}: packet ${t.packet} does not exist under docs/plans/`);
    }
    if (!Array.isArray(t.dependsOn)) errors.push(`${at}: dependsOn must be an array`);
    if (t.verification !== undefined && t.verification !== null) {
      const v = t.verification;
      if (typeof v !== "object" || Array.isArray(v)) errors.push(`${at}: verification must be an object`);
      else {
        if (typeof v.proof !== "string" || !v.proof.trim()) errors.push(`${at}: verification.proof must be text`);
        else if (v.proof.length > VERIFICATION_MAX_PROOF) errors.push(`${at}: verification.proof must be at most ${VERIFICATION_MAX_PROOF} characters`);
        if (!VERIFICATION_KINDS.includes(v.kind)) errors.push(`${at}: verification.kind must be one of ${VERIFICATION_KINDS.join(", ")}`);
        if (typeof v.at !== "string" || !/^\d{4}-\d{2}-\d{2}(T[\d:.]+Z?)?$/.test(v.at)) errors.push(`${at}: verification.at must be an ISO date`);
      }
    }
    // D-1028: a row whose closure needs something no agent holds names the kind and the reason, so the picker ranks
    // it owner-held instead of handing it out; a reason without the kind (or the reverse) is refused.
    if (t.needsAccess !== undefined) {
      if (typeof t.needsAccess !== "string" || !t.needsAccess.trim()) errors.push(`${at}: needsAccess must name what the closure needs (a non-empty string)`);
      else if (t.needsAccess.length > 80) errors.push(`${at}: needsAccess must be at most 80 characters`);
      if (typeof t.needsAccessReason !== "string" || !t.needsAccessReason.trim()) errors.push(`${at}: needsAccess needs needsAccessReason naming what is needed and who is expected to have it`);
      else if (t.needsAccessReason.length > 500) errors.push(`${at}: needsAccessReason must be at most 500 characters`);
    } else if (t.needsAccessReason !== undefined) {
      errors.push(`${at}: needsAccessReason needs needsAccess`);
    }
    if (t.note !== undefined && typeof t.note !== "string") errors.push(`${at}: note must be text`);
    if (t.epic !== undefined && (typeof t.epic !== "string" || !/^[A-Za-z0-9][A-Za-z0-9.-]*$/.test(t.epic))) errors.push(`${at}: epic must be a non-empty identifier (letters, digits, dots or dashes)`);
    if (t.owns !== undefined) {
      if (!Array.isArray(t.owns) || t.owns.length === 0) errors.push(`${at}: owns must be a non-empty array of paths`);
      else if (t.owns.some(o => typeof o !== "string" || !o.trim())) errors.push(`${at}: owns must hold path strings`);
    }
    // D-509 (3): an override without the decision that set it is refused.
    if (priorityRules) errors.push(...priorityRules.priorityOverrideErrors(t, register));
  }
  for (const t of doc.tasks) for (const d of t.dependsOn ?? []) {
    if (!ids.has(d)) errors.push(`task ${t.id}: depends on unknown task ${d}`);
    if (d === t.id) errors.push(`task ${t.id}: depends on itself`);
  }
  const byId = new Map(doc.tasks.map(t => [t.id, t]));
  const visiting = new Set(), seen = new Set();
  const visit = id => {
    if (seen.has(id)) return;
    if (visiting.has(id)) { errors.push(`dependency cycle through ${id}`); return; }
    visiting.add(id);
    for (const d of byId.get(id)?.dependsOn ?? []) if (byId.has(d)) visit(d);
    visiting.delete(id); seen.add(id);
  };
  for (const t of doc.tasks) visit(t.id);
  // D-309, D-314: two unfinished tasks may own overlapping paths without a dependency between
  // them. Each builds on its own branch; the second to land merges main and resolves the overlap.
  // A `dependsOn` edge means "needs that task's output" (D-223 rule 9), never "shares a file".
  return errors;
}

/**
 * branches: Map<name, { tipMs, tipSha?, merged, markers: parsed markers oldest first }>,
 * only for branches under agent/. The work branch of a task is its own branch,
 * or a legacy agent/<model>/<slug> branch someone started from the packet.
 */
function workBranchOf(task, branches) {
  if (branches.has(task.branch)) return task.branch;
  const slug = slugOf(task.branch);
  for (const name of branches.keys()) {
    if (name.endsWith(`/${slug}`) && !RESERVED.some(p => name.startsWith(p))) return name;
  }
  return null;
}

/** The markers that decide a stage: never heartbeats, and only those naming this task. */
const stageMarkers = (info, id) => (info?.markers ?? []).filter(m => m.verb !== "Heartbeat" && (id === undefined || m.id === id));
const lastBy = (markers, verbs) => [...markers].reverse().find(m => verbs.includes(m.verb)) ?? null;
const everyone = (markers, verbs) => [...new Set(markers.filter(m => verbs.includes(m.verb)).map(m => m.who))];
const holderOf = (info, id) => (info ? lastBy(stageMarkers(info, id), ["Claim", "Takeover"])?.who ?? null : null);
/**
 * D-378: every session that took this task's unblock lock; their report clears an evidence-backed block.
 * D-412 (2): a lock's markers are read only beyond main (`origin/main..<lock>`), so once the ruling's pull request from
 * the lock merges, its `Unblock` marker is in main and vanished from the lock (or the merged lock was deleted), and the
 * unblocker's later report no longer cleared the block. `landed` (task id -> sessions) carries the `Unblock` markers
 * the loader found in main's own history, so an unblocker still counts after its ruling lands.
 */
const unblockersOf = (arch, id, landed) => [...new Set([...(landed?.get?.(id) ?? []), ...everyone(stageMarkers(arch, id), ["Unblock"])])];

/**
 * D-412 (2): the loader's read of `Unblock` marker commits that reached main (parsed markers, any order) as task id ->
 * the sessions that took each task's unblock lock. Only empty marker commits count, as on a lock branch (D-190).
 */
export function landedUnblocksOf(markers) {
  const out = new Map();
  for (const m of markers ?? []) {
    if (m?.verb !== "Unblock" || typeof m.id !== "string" || typeof m.who !== "string" || !m.who) continue;
    if (!out.has(m.id)) out.set(m.id, []);
    if (!out.get(m.id).includes(m.who)) out.get(m.id).push(m.who);
  }
  return out;
}

function latestFindings(lock, id) {
  const marker = stageMarkers(lock, id).at(-1);
  return marker?.verb === "Verdict" && marker.verdict === "findings" ? marker : null;
}

/** D-334: only the writer of an open packet addresses another session's outstanding findings. */
export function packetFixHead({ task, branches, openPrs, claimant }) {
  if (task.status !== "architect" || !claimant) return null;
  const branch = architectLockOf(task), packet = branches.get(branch);
  if (!openPrs?.has(branch) || !packet?.work || packet.merged || holderOf(packet, task.id) !== claimant) return null;
  const finding = latestFindings(branches.get(reviewLockOf(task)), task.id);
  return finding && finding.who !== claimant ? packet.tipSha ?? null : null;
}

/** Server-side code a declared Tier 1 row keeps its review for: scripts/review-gate.mjs's #1219 backstop, kept identical. */
export const REVIEW_SERVER_SIDE = /^(?:server\/|shared\/|drizzle\/|functions\/|src\/worker\.ts$)/;
const changePath = change => (typeof change === "string" ? change : typeof change?.path === "string" ? change.path : "");

/**
 * PICKER-path-tier-review (D-352, D-353 (1)): whether a pull request needs an independent review, by the CI review
 * gate's own rule. It does when its changed paths compute Tier 1 (money, sign-in, privacy, migrations, secrets), or
 * when its row is declared Tier 1 and it touches server-side code. With no paths (unread, unreadable or empty) or no
 * classifier, the declared tier stands in, as it does in the gate. `paths` holds strings and `server/db.ts` hunk objects.
 */
export function reviewNeeded({ tier, paths }) {
  const declared = Number(tier);
  if (!Array.isArray(paths) || !paths.length || typeof classifyTier !== "function") return declared === 1;
  if (Number(classifyTier(paths).tier) === 1) return true;
  return declared === 1 && paths.some(change => REVIEW_SERVER_SIDE.test(changePath(change)));
}

/** A view's review need: its pull request's changed paths when the loader read them for this tip, else its declared tier. */
export const needsReview = v => INDEPENDENT_REVIEW_REQUIRED && reviewNeeded({ tier: v.task.tier, paths: v.reviewPaths });

/** D-412 (3): a documentation path for one row: its packet, the row register under docs/plans/rows/, anything under docs/, or any Markdown file. */
const isDocPath = (path, task) => typeof path === "string" && path !== ""
  && (path === task.packet || path.startsWith("docs/") || /\.md$/i.test(path));

/**
 * D-412 (3) (owner, Nov 27): a pull request whose every changed path is documentation, on a row whose `owns` names at
 * least one non-documentation path, holds only status notes: the implementation is not built. Landing it would let the
 * row read as done with no code (PR #1665). Unknown or empty paths never count (the picker keeps today's behaviour).
 */
export function statusOnlyPull({ task, paths }) {
  if (!task || !Array.isArray(paths) || !paths.length) return false;
  const owns = Array.isArray(task.owns) ? task.owns.map(entry => ownsEntry(entry).pattern).filter(Boolean) : [];
  if (!owns.some(pattern => !isDocPath(pattern, task))) return false;
  return paths.every(change => isDocPath(changePath(change), task));
}

/** Where a Tier 1 pull request stands, read from its review lock's markers (heartbeats never count). */
export function reviewStateOf(lock, id) {
  const last = stageMarkers(lock, id).at(-1);
  if (!last || last.verb === "Fixed") return "needs-review";
  if (last.verb === "Review claim") return "in-review";
  if (last.verb === "Verdict") return last.verdict === "pass" ? "passed" : "needs-fix";
  if (last.verb === "Fix claim") return "fixing";
  if (last.verb === "Land claim") return "landing";
  return "needs-review";
}

/** Who holds a review lock's current stage (the reviewer, fixer or lander), or null. */
export const stageHolderOf = (lock, id) => stageMarkers(lock, id).at(-1)?.who ?? null;

/** One task's reports, newest first as they arrive (log order, never sorted by an agent's clock). */
const reportsByTask = reports => {
  const byTask = new Map();
  for (const r of reports) {
    if (!byTask.has(r.id)) byTask.set(r.id, []);
    byTask.get(r.id).push(r);
  }
  return byTask;
};

/**
 * The report that stands for one task: the newest, except that a block stands until a newer report clears
 * it (D-200). A green or landed report clears it from anyone; any other report clears it only from a session
 * that neither raised a block still open on the task nor holds the task, so nobody rules on their own
 * question or their own work. A standing block carries `blockers` (every session whose block is still open)
 * and `newer`: the reports after it that did not clear it, oldest first, for the board and the unblock step (D-162).
 * A block that carries D-346 evidence ignores an unrelated session's report, but `unblockers` (the sessions that
 * took the task's unblock lock) clear it with the report the UNBLOCK hand-out tells them to send (D-378).
 */
const standingReport = (reports, holder, unblockers = []) => {
  let latest = null, block = null, blockers = [], newer = [];
  for (let i = reports.length - 1; i >= 0; i--) {
    const r = reports[i];
    if (r.status === "blocked") {
      block = r;
      newer = [];
      if (!blockers.includes(r.who)) blockers.push(r.who);
      continue;
    }
    if (block?.evidence && r.status !== "green" && r.status !== "landed" && !unblockers.includes(r.who)) {
      newer.push(r);
      continue;
    }
    if (block && r.status !== "green" && r.status !== "landed" && (blockers.includes(r.who) || r.who === holder)) {
      newer.push(r);
      continue;
    }
    block = null;
    blockers = [];
    newer = [];
    latest = r;
  }
  return block ? { ...block, blockers, newer } : latest && { ...latest, newer: [] };
};

/** D-346: public, non-secret evidence bound to one blocked report. */
export const BLOCK_RETRY_MS = 24 * 60 * 60 * 1000;
const BLOCK_EVIDENCE_PREFIX = "block-evidence ";
const evidenceId = value => typeof value === "string" && /^[A-Za-z0-9.-]+$/.test(value);
function parseBlockEvidence(value) {
  const invalid = () => { throw new Error("Invalid block evidence in report"); };
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalid();
  if (Object.keys(value).sort().join(",") !== "decisions,doneDependencies,version,work" || value.version !== 1) return invalid();
  if (!Array.isArray(value.work) || !Array.isArray(value.decisions) || !Array.isArray(value.doneDependencies)) return invalid();
  if (!value.decisions.every(id => typeof id === "string" && /^D-\d{3,}$/.test(id)) || !value.doneDependencies.every(evidenceId)) return invalid();
  const refs = new Set();
  for (const row of value.work) {
    if (!row || typeof row !== "object" || Array.isArray(row) || Object.keys(row).sort().join(",") !== "branch,sha") return invalid();
    if (typeof row.branch !== "string" || !/^agent\/[A-Za-z0-9._/-]+$/.test(row.branch) || typeof row.sha !== "string" || !/^[a-f0-9]{40}$/.test(row.sha) || refs.has(row.branch)) return invalid();
    refs.add(row.branch);
  }
  if (new Set(value.decisions).size !== value.decisions.length || new Set(value.doneDependencies).size !== value.doneDependencies.length) return invalid();
  return value;
}

export function parseReportBody(body) {
  const lines = String(body ?? "").trim().split(/\r?\n/);
  const metadata = lines.filter(line => line.startsWith(BLOCK_EVIDENCE_PREFIX));
  if (!metadata.length) return { note: sanitizeNote(body), evidence: null };
  if (metadata.length !== 1 || lines.length > 2 || lines.at(-1) !== metadata[0]) throw new Error("Invalid block evidence in report");
  let value;
  try { value = JSON.parse(metadata[0].slice(BLOCK_EVIDENCE_PREFIX.length)); }
  catch { throw new Error("Invalid block evidence JSON in report"); }
  return { note: lines.length === 1 ? "" : sanitizeNote(lines[0]), evidence: parseBlockEvidence(value) };
}

export function blockedReportBody(note, evidence) {
  const text = sanitizeNote(note);
  return `${text ? `${text}\n` : ""}${BLOCK_EVIDENCE_PREFIX}${JSON.stringify(parseBlockEvidence(evidence))}`;
}

export function blockEvidenceFor({ task, tasks, branches, openPrs = new Map(), register = [], mergedHeads = new Map(), landedEvidence = new Map() }) {
  const carriers = new Set([task.branch]);
  const work = workBranchOf(task, branches);
  if (work) carriers.add(work);
  const arch = architectLockOf(task);
  // An unblock/heartbeat marker is not new task evidence. A packet PR is.
  if (openPrs.has(arch)) carriers.add(arch);
  const done = id => {
    const dependency = tasks.find(row => row.id === id);
    if (!dependency) return false;
    const info = branches.get(workBranchOf(dependency, branches) ?? dependency.branch);
    return dependency.status === "done" || Boolean(info?.merged)
      || Boolean(info?.tipSha && mergedHeads.get(dependency.branch)?.has(info.tipSha))
      || landedEvidence.get(dependency.branch)?.state === "merged";
  };
  return parseBlockEvidence({
    version: 1,
    work: [...carriers].sort().flatMap(branch => {
      const sha = branches.get(branch)?.tipSha;
      return sha ? [{ branch, sha }] : [];
    }),
    decisions: (register ?? []).filter(row => row.affects?.includes(task.id)).map(row => row.id).sort(),
    doneDependencies: task.dependsOn.filter(done).sort(),
  });
}

function blockHasNewEvidence(report, evidence, now) {
  if (now - report.at >= BLOCK_RETRY_MS) return true;
  // Old reports predate snapshots. Their first reassessment remains possible;
  // the next blocked report binds the evidence and cannot repeat unchanged.
  if (!report.evidence) return true;
  const previous = parseBlockEvidence(report.evidence);
  return evidence.work.some(row => !previous.work.some(old => old.branch === row.branch && old.sha === row.sha))
    || evidence.decisions.some(id => !previous.decisions.includes(id))
    || evidence.doneDependencies.some(id => !previous.doneDependencies.includes(id));
}

export function blockedReportError(input) {
  const { task, reports = [], branches, now } = input;
  const owner = holderOf(branches.get(workBranchOf(task, branches) ?? task.branch), task.id);
  const report = standingReport(reports.filter(row => row.id === task.id), owner, unblockersOf(branches.get(architectLockOf(task)), task.id, input.landedUnblocks));
  if (report?.status !== "blocked" || blockHasNewEvidence(report, blockEvidenceFor(input), now)) return null;
  return `already reported; nothing changed since ${new Date(report.at).toISOString()}`;
}

/**
 * D-1042: a CEO review session reports its docs-only registration pull request as landed on the new row
 * ("registered D-1021 and Tier 2 row ..."). That is not the row's build landing, so it never closes the row
 * or hands its landed-report re-sync. A malformed or missing note is not a registration landing.
 */
export const isRegistrationLanding = report =>
  report?.status === "landed" && typeof report.note === "string" && /\bregistered D-\d+\b/i.test(report.note);

/**
 * D-1125: the merge commit a landed report names ("PR #4705 merged as 07441e860", "PR #5124 merged
 * bfd6d78da", "PR #5113 merged (5afa0151a", "PR #5100 (merge `7acbfee44`, ...)"), and since D-1212 the
 * same forms with "into main" or "to main" after the verb ("PR #5324 merged into main as c6b04863d").
 * Null when the note names no merge; the caller then keeps today's state (fail-open).
 */
export function reportMergeSha(note) {
  if (typeof note !== "string") return null;
  const match = /\bmerged?\s+(?:(?:into|to)\s+main\s+)?(?:as\s+)?\(?`?([0-9a-f]{7,40})\b/i.exec(note)
    ?? /\bmerge\s+commit\s+`?([0-9a-f]{7,40})\b/i.exec(note);
  return match ? match[1] : null;
}

/**
 * D-1330: the pull request number a landed note names ("PR #5972 merged (docs-only re-sync ...)",
 * "pull request #4321 merged"). Null when the note names none; the caller then keeps today's
 * fail-open state (D-1125).
 */
export function reportMergePrNumber(note) {
  if (typeof note !== "string") return null;
  const match = /\b(?:PR|pull\s+request)\s*#(\d+)\b/i.exec(note);
  const number = match ? Number(match[1]) : NaN;
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

/**
 * D-1125: a landed report whose named merge changed only documentation is not the row's build landing.
 * The picker sets `mergeDocsOnly` from one `git diff --name-only <merge>^ <merge>`; an unreadable diff
 * leaves it unset, which counts as a landing (fail-open).
 */
export const isDocsOnlyLanding = report =>
  report?.status === "landed" && report.mergeDocsOnly === true;

/** D-1042/D-1125: a registration or docs-only landing never closes the row or hands its landed-report re-sync. */
export const isNonBuildLanding = report => isRegistrationLanding(report) || isDocsOnlyLanding(report);

/** One row per task with everything every decision reads. */
function buildView({ tasks, branches, openPrs, prCi, mergedHeads, reports, landedEvidence = new Map(), prFacts = new Map(), register = [], now = 0, landedUnblocks = new Map() }) {
  const byTask = reportsByTask(reports);
  return tasks.map((task, at) => {
    const id = task.id;
    const lockName = reviewLockOf(task);
    const lock = branches.get(lockName) ?? null;
    const archName = architectLockOf(task);
    const arch = branches.get(archName) ?? null;
    // D-190: an architect row's packet is written and opened as a pull request on its lock branch, which
    // workBranchOf skips as reserved. When the lock carries a commit that changes files (the loader's `work`),
    // or a pull request from it merged, the lock is the row's work branch for the pull request, CI and landing.
    const packetMerged = Boolean(arch?.tipSha && mergedHeads.get(archName)?.has(arch.tipSha));
    const packet = task.status === "architect" && Boolean(arch) && (arch.work === true || packetMerged);
    const work = packet ? archName : workBranchOf(task, branches);
    const info = work ? branches.get(work) : null;
    const workFactsAll = (work ? prFacts?.get?.(work) : null) ?? prFacts?.get?.(task.branch) ?? null;
    // D-548: an open superseded pull request is never shown as the row's carrier.
    const pr = work && workFactsAll?.superseded !== true ? openPrs.get(work) ?? null : null;
    const packetFinding = packet && pr ? latestFindings(lock, id) : null;
    const ci = pr ? ciOnTip(prCi.get(work) ?? { state: "unknown" }, info?.tipSha) : { state: "unknown" };
    // A squash merge leaves the branch unmerged in git; GitHub's merged pull request says it landed.
    // PICKER-empty-landing: a tip that reached main only through an empty landing (the loader's emptyLanding) is no
    // landing; the loader also leaves empty landings out of mergedHeads and the verified older read.
    const landedBefore = info ? (Boolean(info.merged) && info.emptyLanding !== true) || Boolean(info.tipSha && mergedHeads.get(work)?.has(info.tipSha)) : mergedHeads.has(task.branch);
    // PICKER-landed-marker-continuity: a verified merged pull request from the row's branch keeps it landed when the
    // branch is gone (S1) or was recreated with only this row's empty picker markers (S2). Unknown is never landed.
    const continuity = landedEvidence?.get?.(task.branch)?.state === "merged"
      && (!info || (work === task.branch && info.markerOnly === true && info.markers.every(m => m.id === id)));
    // D-548: a bug issue's merged fix (its own branch, or a merged PR naming it / named by its superseded note)
    // lands the row so it awaits QA instead of being handed out again on the old branch.
    const bugFacts = isBugIssueTask(task) ? prFacts?.get?.(task.branch) ?? null : null;
    const bugFixLanded = bugFacts?.fix?.state === "merged" && /^[0-9a-f]{40}$/.test(String(bugFacts.fix.mergeSha ?? ""));
    const landed = landedBefore || continuity || bugFixLanded;
    // D-942: the report stream is evidence as well as the pull request. The newest report decides the row's
    // landing state for hand-off, and a row whose report and status disagree keeps that disagreement visible
    // instead of being silently counted open or done. Missing reports are not mismatches (most older done rows
    // predate the log); only an actual latest report counts. A bug-issue task has no assignment row to mark
    // done (its status is always "todo"), so a landed bug issue is done through its report and merged fix
    // and never carries the landed-report-not-done gap (D-972).
    const newestReport = (byTask.get(id) ?? [])[0] ?? null;
    // D-993: a fresh post-fix round (agent/bug/<n>-r<k>-<slug>, k > 0) is new work; the earlier fix's landed report on
    // the same issue id must not mark it done (D-942), or the issue stays stale and is never handed out again.
    const freshBugRound = isBugIssueTask(task) && Number(task.round ?? task.bugRound ?? 0) > 0;
    const reportedLanded = !freshBugRound && newestReport?.status === "landed" && !isNonBuildLanding(newestReport);
    const reportGap = reportedLanded && task.status !== "done"
      ? isBugIssueTask(task) ? null : "landed-report-not-done"
      : task.status === "done" && newestReport && !reportedLanded
      ? "done-row-without-landed-report"
      : null;
    // D-986 (PICKER-merged-pr-resync): a row whose own branch pull request merged (the loader's exact-branch lookup,
    // D-926) while the row is not done and has no latest landed report (D-972's case) is handed a verification
    // re-sync, never a build. A merged branch pull request alone never marks the row done; an unreadable lookup
    // carries no merged fact, so today's state stands. Bug-issue rows keep their bug path.
    const ownBranchPull = isBugIssueTask(task) ? null : prFacts?.get?.(task.branch)?.ownBranchPull ?? null;
    const mergedBranchPr = ownBranchPull?.state === "merged" && /^[0-9a-f]{40}$/.test(String(ownBranchPull.mergeSha ?? "")) && Number.isSafeInteger(ownBranchPull.number) && ownBranchPull.number > 0
      ? { number: ownBranchPull.number, mergeSha: ownBranchPull.mergeSha }
      : null;
    const mergedPrGap = mergedBranchPr && task.status !== "done" && !reportedLanded ? "merged-pr-not-done" : null;
    // D-1348 (PICKER-verify-merged-done): a branch known merged with no own-branch pull request at all
    // (batch-merged into main) is carried as a landed branch awaiting verification, never silently done.
    const landedBranchGap = ownBranchPull?.state === "landed-branch" && task.status !== "done" && !reportedLanded ? "landed-branch-not-done" : null;
    const owner = holderOf(info, id);
    const unblockers = unblockersOf(arch, id, landedUnblocks);
    let said = standingReport(byTask.get(id) ?? [], owner, unblockers);
    // A red report older than a green CI run on the pull request no longer holds anything.
    if (said?.status === "red" && pr && ci.state === "green" && ci.at && ci.at > said.at) said = null;
    const lockMarkers = stageMarkers(lock, id);
    const archMarkers = stageMarkers(arch, id);
    const blockWaitingForEvidence = said?.status === "blocked" && Boolean(said.evidence)
      && !blockHasNewEvidence(said, blockEvidenceFor({ task, tasks, branches, openPrs, register, mergedHeads, landedEvidence }), now);
    // PICKER-path-tier-review: the loader's facts count only for the tip they were read on.
    const facts = workFactsAll;
    const factsOnTip = Boolean(facts && info?.tipSha && facts.tipSha === info.tipSha);
    const gateClear = factsOnTip && facts.gateClear === true;
    return {
      task, at, work, info, lockName, lock, archName, arch: arch && !arch.merged ? arch : null,
      slug: slugOf(task.branch), owner, pr, prState: workFactsAll?.superseded === true ? null : workFactsAll?.prState ?? null, ci: ci.state, said, blockWaitingForEvidence, unblockers,
      ciSha: ci.sha ?? null, ciRunId: ci.runId ?? null, tipSha: info?.tipSha ?? null,
      builders: everyone(stageMarkers(info, id), ["Claim", "Takeover"]),
      reviewers: everyone(lockMarkers, ["Review claim"]), fixers: everyone(lockMarkers, ["Fix claim", "Fixed"]),
      reviewer: lastBy(lockMarkers, ["Review claim"])?.who ?? null, fixer: lastBy(lockMarkers, ["Fix claim"])?.who ?? null,
      lander: lastBy(lockMarkers, ["Land claim"])?.who ?? null, review: reviewStateOf(lock, id), stageHolder: lockMarkers.at(-1)?.who ?? null,
      unblocker: archMarkers.at(-1)?.verb === "Unblock" ? archMarkers.at(-1).who : null,
      // PICKER-gate-red-review-route: red CI that is only the review gate, read from this exact head's own run.
      gateOnlyRed: ci.state === "red" && ci.gateOnly === true && typeof ci.sha === "string" && Boolean(info?.tipSha) && ci.sha === info.tipSha,
      // D-314: red only at the pre-D-292 scope-check step on this exact head: a run from before the workflow change.
      legacyScopeRed: ci.state === "red" && ci.legacyScope === true && typeof ci.sha === "string" && Boolean(info?.tipSha) && ci.sha === info.tipSha,
      done: task.status === "done" || reportedLanded || ((task.status === "todo" || packet) && landed),
      reportGap, mergedBranchPr, mergedPrGap, landedBranchGap,
      open: task.status === "todo" && Boolean(info) && !landed && !reportedLanded,
      // D-412 (3): the open pull request's tip changes only documentation while the row owns code: it is unbuilt.
      statusOnly: task.status === "todo" && Boolean(info) && !landed && !reportedLanded && factsOnTip && statusOnlyPull({ task, paths: facts.paths }),
      // PICKER-empty-landing, issue #3164: the open pull request's own commits beyond main change no file (the
      // loader's `noFileCommits`), so there is nothing to land. PR #1666 was handed out as LAND and auto-land queued
      // it while GitHub read changed_files: 0.
      emptyPull: task.status === "todo" && Boolean(info) && !landed && !reportedLanded && info.noFileCommits === true,
      packet, writers: packet ? everyone(archMarkers, ["Claim", "Takeover"]) : [],
      packetLander: packet ? (archMarkers.at(-1)?.verb === "Land claim" ? archMarkers.at(-1).who : null) : null,
      // The pull request's changed paths (null when unknown) and whether the CI review gate already clears its tip.
      reviewPaths: factsOnTip && Array.isArray(facts.paths) ? facts.paths : null,
      gateClear,
      packetFindingsCommit: packetFinding?.sha ?? null,
      fixedPacket: packet && gateClear && lockMarkers.at(-1)?.verb === "Fixed",
    };
  });
}

/** When each held stage last moved. */
function clock(branches, now) {
  const tipOf = name => branches.get(name)?.tipMs ?? 0;
  // A side heartbeat counts only for the agent holding the branch it keeps alive.
  const beat = (slug, holder) => {
    const hb = branches.get(heartbeatOf(slug));
    return hb && holder && hb.markers.at(-1)?.who === holder ? hb.tipMs : 0;
  };
  const workAt = v => Math.max(tipOf(v.work), beat(v.slug, v.owner));
  // A fixer or lander works on the pull request's branch (a passed review's reviewer lands it), so its pushes keep the stage alive.
  const lockAt = v => Math.max(tipOf(v.lockName), ["fixing", "passed", "landing"].includes(v.review) ? tipOf(v.work) : 0);
  const archAt = v => tipOf(v.archName);
  const quiet = at => now - at > IDLE_MS;
  return { workAt, lockAt, archAt, quiet };
}

const PENDING_KINDS = new Set(["review", "fix", "green", "land", "takeover", "unblock"]);
/** PICKER-avoid-land: the hand-outs of a red or blocked task whose lane stays held when the session avoids it. */
const AVOID_HOLDS = new Set(["unblock", "green", "fix", "takeover"]);
const redOrBlocked = v => v.open && (v.said?.status === "blocked" || v.said?.status === "red" || (Boolean(v.pr) && v.ci === "red"));

/**
 * D-202: the newest register entry that names this task and sits after its `syncedTo`, or null.
 * Such a task is out of sync: it is handed as a re-sync, never as a build, takeover, review,
 * landing or packet, and it holds no lane or file (the work waits, the queue goes on).
 */
export function outOfSyncOf(v, register) {
  if (!register?.length || !v?.task?.syncedTo) return null;
  const at = register.findIndex(e => e.id === v.task.syncedTo);
  if (at < 0) return null;
  for (let i = register.length - 1; i > at; i -= 1) {
    if (register[i].affects?.includes(v.task.id)) return register[i].id;
  }
  return null;
}

/** The ids of every entry after this task's stamp (all of them when the stamp is unknown). */
export function decisionsSince(register, syncedTo) {
  const at = register.findIndex(e => e.id === syncedTo);
  return (at < 0 ? register : register.slice(at + 1)).map(e => e.id);
}

/** D-085: the one thing the next agent should do (D-083). */
function pickNextTaskLegacy({ tasks, mainCi, branches, openPrs, prCi = new Map(), prFacts = new Map(), prBehind = new Map(), mergedHeads = new Map(), landedEvidence = new Map(), landedUnblocks = new Map(), reports = [], now, claimant, avoid = new Set(), register = null, provenance = null, only = null, noAhead = false, fixMainMerges = [] }) {
  // PICKER-claim-task (D-353 (2)): `--task <id>` restricts the pick to that one task; anything it cannot be handed is refused.
  const target = only ? tasks.find(t => t.id === only) ?? null : null;
  if (only && !target) return { kind: "ineligible", task: null, id: only, reason: `no task ${only} in docs/plans/rows/` };
  const refuse = reason => ({ kind: "ineligible", task: target, reason });
  if (mainCi.state === "unknown") return { kind: "stop", reason: "cannot read main's CI runs from GitHub; nothing may be picked or pushed until it is known (D-082)" };
  // D-324 (owner, Nov 11: "0 waits 0 blocks"): red main holds every LANDING, not every session. Its one fix is still
  // handed out first; while that fix is in hand (or main's CI is re-running after it) everyone else is handed
  // non-landing work on branches, and this wait is the answer only when nothing else is eligible.
  let mainHold = null;
  if (mainCi.state === "running-after-red") mainHold = { kind: "wait", mainRed: true, reason: "main's CI is running again after a failure; run this again when it finishes" };
  // PICKER-red-main-starvation (D-1231): while main's CI re-runs after a red run (each armed merge starts a new run),
  // the fix of the last red commit is handed out as for red, unless a fix is already in flight. Without the red
  // commit there is nothing to name, so today's wait stands.
  const rerun = mainCi.state === "running-after-red" && typeof mainCi.sha === "string" && /^[0-9a-f]{8,40}$/.test(mainCi.sha);
  if (mainCi.state === "red" || rerun) {
    // One fix-main lock at a time: a newer red commit while someone is fixing main does not open a second lock.
    const current = fixMainLockOf(mainCi.sha);
    const locks = fixMainLocks(branches, now);
    const mine = claimant ? locks.find(l => l.holder === claimant && (!l.quiet || l.lock === current)) : null;
    if (mine) return only ? refuse(`you are fixing red main on ${mine.lock}; finish that first (D-324)`) : { kind: "continue", of: "fix-main", sha: mine.sha8, url: mainCi.url, lock: mine.lock };
    const busy = locks.find(l => !l.quiet);
    const landed = rerun && !busy ? fixMainLandedSince({ branches, fixMainMerges, redAt: mainCi.at, now }) : null;
    if (busy) mainHold = { kind: "wait", mainRed: true, reason: `main is red; ${busy.holder ?? "another agent"} is fixing it on ${busy.lock}` };
    else if (landed?.lock) mainHold = { kind: "wait", mainRed: true, reason: `main's CI is running again after ${landed.lock} landed; run this again when it finishes` };
    else if (landed) { /* merges unknown: today's running-after-red wait stands */ }
    else {
      const held = locks.find(l => l.lock === current);
      if (only) return refuse(`main is red (${String(mainCi.sha).slice(0, 8)}) and nobody is fixing it: its fix comes first (D-324). Run --claim without --task to take it`);
      return { kind: "fix-main", sha: mainCi.sha, url: mainCi.url, lock: current, parent: held ? current : null, from: held ? held.holder : null };
    }
  }
  if (openPrs === null) return { kind: "stop", reason: "cannot read the open pull requests from GitHub; a task under review would look abandoned, so nothing may be picked until they are known (D-085)" };
  if (mergedHeads === null) return { kind: "stop", reason: "cannot read the merged pull requests from GitHub; a landed task would look half-built, so nothing may be picked until they are known (D-085)" };

  const view = buildView({ tasks, branches, openPrs, prCi, mergedHeads, reports, landedEvidence, prFacts, register, now, landedUnblocks });
  const byId = new Map(view.map(v => [v.task.id, v]));
  // D-134: dependsOn holds every kind of work on a task, not only a new build.
  const unmetOf = v => v.task.dependsOn.filter(d => !byId.get(d)?.done);
  // D-202: an out-of-sync task is handed as a re-sync and holds no lane or file.
  const staleOf = v => (v.done ? null : outOfSyncOf(v, register));
  // D-134: a lane-mate that depends on v (directly or through others) cannot land before v, so it never makes v's lane busy;
  // neither does a lane-mate that waits for a dependency: nobody can work on it, so holding its lane could deadlock two lanes.
  const dependsOnTask = (o, id, seen = new Set()) => o.task.dependsOn.some(d => d === id || (!seen.has(d) && seen.add(d) && byId.has(d) && dependsOnTask(byId.get(d), id, seen)));
  const { workAt, lockAt, archAt, quiet } = clock(branches, now);
  // PICKER-lane-busy: waiting PRs release a lane only with explicit disjoint ownership.
  // Unknown CI or missing ownership never proves that concurrent work is safe.
  const disjoint = (a, b) => Boolean(a.task.owns?.length && b.task.owns?.length) && !ownsOverlap(a.task.owns, b.task.owns);
  const building = o => !o.pr || !["green", "red", "running", "running-after-red"].includes(o.ci)
    || (o.ci !== "green" && !quiet(workAt(o)));
  // PICKER-owns-scope, amended by D-309/D-314: lanes are labels, so two lanes can edit one file. A shared
  // file no longer holds a build. The build is handed out with the open tasks (being built or waiting for
  // review) whose owns overlap, so the builder works in its own worktree and the second lander merges.
  const sharedFilesWith = v => (v.task.owns?.length ? view.filter(o => o !== v && Boolean(o.task.owns?.length) && (o.task.status === "in-review" || o.open) && !dependsOnTask(o, v.task.id) && !unmetOf(o).length && !staleOf(o) && ownsOverlap(v.task.owns, o.task.owns)).map(o => o.task.id) : []);
  const ceo = isArchitect(claimant);

  const skipped = [];
  const skip = (v, reason) => { skipped.push({ id: v.task.id, reason }); return null; };
  // D-085, narrowed by D-109: a priority that is red (CI, or its team reported red or blocked) holds its own lane
  // and every task that depends on it, never unrelated lanes; red main (above) still holds everything.
  const gate = (reason, extra = {}) => ({ kind: "gate", reason, ...extra });
  const did = (v, roles, candidateRole = "review") => {
    const resolved = resolveTaskProvenance({ taskId: v.task.id, head: v.tipSha,
      workMarkers: v.info?.markers ?? [], lockMarkers: v.lock?.markers ?? [],
      ...(provenance ?? {}), claimant, candidateRole });
    if (resolved.active) {
      const members = { builders: resolved.builders ?? [], fixers: resolved.fixers ?? [], reviewers: [...(resolved.reviewers?.values() ?? [])] };
      return !resolved.ok || !resolved.candidate || roles.some(role => members[role]?.includes(resolved.candidate));
    }
    // D-344 (1), amending D-151: independence is per session; another session of the same model qualifies.
    return Boolean(claimant) && roles.some(r => v[r].some(who => who === claimant));
  };
  // D-314: a red only at the pre-D-292 scope-check step is first a stale workflow, not a code failure to hunt for.
  const legacyWhy = v => `Pull request ${v.pr}'s red run predates the current CI workflow: it failed only at the old "${LEGACY_SCOPE_STEP}" step, which then also ran the review gate. First merge the latest origin/main into ${v.work} (a two-parent merge, never a rebase; resolve conflicts keeping both sides) and push, so CI re-runs with the current workflow. Finding no code to fix is not "nothing to fix": if the new run is red only at the review gate, the picker hands its REVIEW; any other red is yours to fix`;
  const green = (v, why) => ({ kind: "green", task: v.task, work: v.work, pr: v.pr, from: v.owner, since: workAt(v), why: v.legacyScopeRed ? legacyWhy(v) : why, ...(v.legacyScopeRed ? { legacyScope: true } : {}) });
  // D-202: updating the packet is a docs job on the architect lock; any capable session may take it (D-200).
  const resync = v => ({ kind: "resync", task: v.task, lock: v.archName, lockExists: Boolean(v.arch), from: v.arch ? holderOf(v.arch, v.task.id) : null, decisions: decisionsSince(register, v.task.syncedTo) });
  // D-986: a row whose own branch pull request merged while the row is not done is verified by a re-sync on the
  // architect lock (docs only), never rebuilt, taken over, reviewed, fixed or landed; the merged PR alone never
  // marks it done.
  const mergedPrPending = v => v.mergedPrGap === "merged-pr-not-done";
  const mergedPrResync = v => ({ kind: "resync", task: v.task, lock: v.archName, lockExists: Boolean(v.arch), from: v.arch ? holderOf(v.arch, v.task.id) : null, mergedBranchPr: v.mergedBranchPr });
  // D-1348 (PICKER-verify-merged-done): a branch that landed with no own-branch pull request (batch-merged into
  // main) is verified by the same docs-only re-sync, pointing at the row's packet acceptance line, never rebuilt.
  const landedBranchPending = v => v.landedBranchGap === "landed-branch-not-done";
  const landedBranchResync = v => ({ kind: "resync", task: v.task, lock: v.archName, lockExists: Boolean(v.arch), from: v.arch ? holderOf(v.arch, v.task.id) : null, landedBranch: true });
  // D-942: a landed report whose assignment row is not done is handed a status re-sync instead of sitting
  // stale with no holder: a docs edit that marks the row done, never a build, takeover, review, fix or landing.
  const landedReportStale = v => v.reportGap === "landed-report-not-done";
  const landedResync = v => ({ kind: "resync", task: v.task, lock: v.archName, lockExists: Boolean(v.arch), from: v.arch ? holderOf(v.arch, v.task.id) : null, landedReport: true });
  // PICKER-resync-lease (D-1155, enforcing D-085 §4): a re-sync lock its holder pushed to or heartbeat within IDLE_MS is
  // theirs. Every other session is handed other work (a restricted pick refuses); only a lock quiet past IDLE_MS is free.
  const resyncLeaseHolder = v => {
    const writer = v.arch ? holderOf(v.arch, v.task.id) : null;
    return writer && writer !== claimant && !quiet(archAt(v)) ? writer : null;
  };
  const leasedResync = (v, make) => {
    const writer = resyncLeaseHolder(v);
    return writer ? skip(v, `${writer} is re-syncing it on ${v.archName} (D-1155: free only after 2 hours with no push or heartbeat)`) : make(v);
  };
  const reportWhy = said => `${said.who} reported it ${said.status}${said.note ? `: ${said.note}` : ""}`;
  const slot = landingSlot(branches, now);
  const slotBusyFor = cl => Boolean(slot.holder && slot.holder !== cl && !slot.quiet);
  const waitLanding = () => ({ kind: "wait", landing: true, holder: slot.holder, task: slot.task, reason: `landing slot ${LAND_SLOT} is held by ${slot.holder} (landing ${slot.task})` });

  // A Tier 1 pull request: its review lock decides; a reviewer's report never takes the fix away from the fix stage.
  const tier1 = v => {
    const state = v.review;
    const lockQuiet = v.lock ? quiet(lockAt(v)) : false;
    // D-344 (7), D-353 (1): after findings and a Fixed marker bound to this head by another session, the CI gate passes
    // it. A re-review here would add a Review claim, the newest marker the gate reads, and void that pass (#1176).
    if (v.gateClear && state === "needs-review") {
      if (v.ci === "running" || v.ci === "running-after-red") return skip(v, `CI is running on ${v.pr}`);
      if (v.ci === "red" && v.gateOnlyRed) {
        if (did(v, ["reviewers"], "build")) return gate(`${v.task.id}'s CI predates its Fixed marker; you reviewed it, so someone else re-runs it`);
        return green(v, `The review gate now passes ${v.pr}'s head (findings, then a Fixed marker bound to it, D-344 (7)), but its CI ran before that marker: merge the latest origin/main into ${v.work} (a two-parent merge, never a rebase) and push, so CI re-runs the gate. Do not re-review it`);
      }
      if (v.ci === "green") {
        if (did(v, ["builders", "fixers"], "land")) return skip(v, "its findings are fixed, and you built or fixed it; another session lands it");
        if (slotBusyFor(claimant)) return waitLanding();
        return { kind: "land", task: v.task, work: v.work, pr: v.pr, lock: v.lockName, tier1: true, fixed: true, from: v.fixer };
      }
      if (v.ci === "no-tip-ci") return skip(v, `waiting for CI on the tip ${(v.tipSha ?? "").slice(0, 8)} of ${v.pr}`);
    }
    // D-286: a head whose only red is the review gate is waiting for the one stage that clears it, so it is not
    // "red" here while its review is still to be done; the review hand-out below applies the same builder/fixer bar.
    const gateOnlyWaiting = v.gateOnlyRed && (state === "needs-review" || (state === "in-review" && lockQuiet));
    // An unchanged head red only at the review gate needs its verdict re-evaluated,
    // not another source FIX that overwrites the pass with empty Fix/Fixed markers.
    if (v.gateOnlyRed && (state === "passed" || state === "landing")) {
      if (!lockQuiet || state === "landing") return skip(v, "review verdict recorded; re-run exact-head CI before any landing, not a source fix");
      if (did(v, ["builders", "fixers"])) return skip(v, "needs a review, and you built or fixed it");
      return { kind: "review", task: v.task, work: v.work, pr: v.pr, lock: v.lockName, lockExists: Boolean(v.lock), builder: v.owner };
    }
    if (v.ci === "red" && !gateOnlyWaiting) {
      if (state === "fixing" && !lockQuiet) return gate(`${v.task.id} is red (CI on ${v.pr}) and ${v.fixer} is on it`);
      // Red after a passed review: the change goes through a fix stage and is reviewed again, never landed as it is.
      const afterPass = state === "passed" || state === "landing";
      if (state === "needs-fix" || state === "fixing" || afterPass) {
        if (did(v, ["reviewers"], "fix") || (v.lander && claimant === v.lander)) return gate(`${v.task.id} is red (CI on ${v.pr}) and you reviewed or are landing it, so someone else fixes it`);
        return { kind: "fix", task: v.task, work: v.work, pr: v.pr, lock: v.lockName, ...(afterPass ? { why: `CI on ${v.pr} turned red after its review passed; fix it red-first, then it is reviewed again` } : {}) };
      }
      if (!quiet(workAt(v))) return gate(`${v.task.id} is red (CI on ${v.pr}) and ${v.owner ?? "its builder"} is making it green`);
      if (did(v, ["reviewers"], "build")) return gate(`${v.task.id} is red (CI on ${v.pr}); you reviewed it, so someone else makes it green`);
      return green(v, `Pull request ${v.pr} has red CI`);
    }
    if (v.ci === "running" || v.ci === "running-after-red") return skip(v, `CI is running on ${v.pr}`);
    if (state === "needs-review" || (state === "in-review" && lockQuiet)) {
      if (did(v, ["builders", "fixers"])) return skip(v, "needs a review, and you built or fixed it");
      // A branch built outside the picker has no claim naming its builder: its review waits until nobody has pushed for 2 hours.
      // After a picker fix round whose Fixed marker came after the last push, those pushes were the fixer's: the review is not held back.
      const fixerPushedLast = v.fixers.length > 0 && lockAt(v) >= workAt(v);
      if (!v.builders.length && !fixerPushedLast && !quiet(workAt(v))) return skip(v, `built outside the picker and still being pushed; its review waits until ${v.work} is quiet for 2 hours`);
      return { kind: "review", task: v.task, work: v.work, pr: v.pr, lock: v.lockName, lockExists: Boolean(v.lock), builder: v.owner };
    }
    if (state === "needs-fix" || (state === "fixing" && lockQuiet)) {
      if (did(v, ["reviewers"], "fix")) return skip(v, "needs its review findings fixed, and you reviewed it");
      return { kind: "fix", task: v.task, work: v.work, pr: v.pr, lock: v.lockName };
    }
    if ((state === "passed" || state === "landing") && lockQuiet) {
      if (v.ci === "no-tip-ci") {
        const tip8 = (v.tipSha ?? v.info?.tipSha ?? "").slice(0, 8);
        return skip(v, `waiting for CI on the tip ${tip8} of ${v.pr}`);
      }
      if (did(v, ["builders", "fixers"], "land")) return skip(v, "its review passed, and you built or fixed it");
      if (slotBusyFor(claimant)) return waitLanding();
      return { kind: "land", task: v.task, work: v.work, pr: v.pr, lock: v.lockName, tier1: true, from: v.lander ?? v.reviewer };
    }
    return skip(v, { passed: `review passed; ${v.reviewer} lands it`, landing: `${v.lander} is landing it`, fixing: `findings being fixed by ${v.fixer}` }[state] ?? `under review by ${v.reviewer}`);
  };

  const actionFor = v => {
    if (v.done && !mergedPrPending(v) && !landedBranchPending(v) && !landedReportStale(v)) return skip(v, "done");
    // PICKER-verify-wait-until (D-50000000000000000000000000): a row that names a future waitUntil is waiting on a
    // known readback; it is not handed out before that time and holds no lane or dependent.
    if (isWaitingUntil(v.task, now)) return skip(v, `${v.task.id} waits until ${v.task.waitUntil} (PICKER-verify-wait-until)`);
    // D-134: while a dependency is not done, nobody is handed any work on the task: no build, takeover, make-green,
    // review, fix, packet or landing. It is reworked or continued once the dependency is live.
    if (unmetOf(v).length) return skip(v, `waits for ${unmetOf(v).join(", ")}`);
    // D-1028: a row whose closure needs something no agent holds (an admin session, a password, a second person's
    // account) is owner-held for hand-out purposes: not handed out as ordinary work, and the pick says what it
    // waits for. Clearing the field hands it out again with no other change.
    if (v.task.needsAccess) return skip(v, `waits for ${v.task.needsAccess}: ${v.task.needsAccessReason}`);
    if (v.blockWaitingForEvidence) return gate(`${v.task.id} was reported blocked; waiting for new evidence or 24h`, { blocked: true });
    // D-986: a merged own-branch pull request with the row not done is verified by a re-sync, never handed as a build.
    if (mergedPrPending(v)) return leasedResync(v, mergedPrResync);
    // D-1348: a batch-landed branch with the row still todo is verified by the same docs-only re-sync.
    if (landedBranchPending(v)) return leasedResync(v, landedBranchResync);
    // D-942: a latest landed report with the assignment row still not done is re-synced (docs only, D-202's lane).
    if (landedReportStale(v)) return leasedResync(v, landedResync);
    if (v.open) {
      const said = v.said;
      if (said?.status === "blocked") {
        // D-200: a session that raised the block, or holds the task, never clears it; any other session may.
        const blockers = said.blockers ?? [said.who];
        if (claimant && (blockers.includes(claimant) || v.owner === claimant)) return gate(`${v.task.id} is blocked (${reportWhy(said)}); a session that neither raised the block nor holds the task, or the owner, clears it`, { blocked: true });
        // An unblocker that reported the block itself has handed it on: its lock no longer holds anyone off.
        if (v.unblocker && v.unblocker !== claimant && !blockers.includes(v.unblocker) && !quiet(archAt(v))) return gate(`${v.unblocker} is unblocking ${v.task.id}`);
        return { kind: "unblock", task: v.task, report: said, lock: v.archName, lockExists: Boolean(v.arch), from: v.unblocker };
      }
      // D-202: a decision newer than the packet's stamp names this task: re-sync the packet first.
      const stale = staleOf(v);
      if (stale) return leasedResync(v, resync);
      // D-109: one pull request whose CI cannot be read is skipped, never a stop for everyone (GitHub refuses a red landing anyway, D-082).
      const idle = quiet(workAt(v));
      // D-412 (3): a pull request holding only status notes is not built: no review, landing or make-green for it.
      // Its holder keeps building (ownStage); once quiet for 2 hours anyone takes the build over on the same branch.
      if (v.pr && v.statusOnly) {
        if (!idle) return skip(v, `${v.owner ?? "another agent"} is building it on ${v.work}; its pull request ${v.pr} holds only status notes`);
        return { kind: "takeover", task: v.task, work: v.work, from: v.owner, since: workAt(v), statusOnly: true, why: `Its pull request ${v.pr} holds only status notes (every changed path is documentation) while the row owns code: build the implementation the packet describes; nothing is reviewed or landed until it is there (D-412)` };
      }
      // PICKER-empty-landing (issue #3164): a pull request whose own commits change no file is not built work, so it is
      // never a landing or a make-green; its holder keeps building and once quiet anyone takes that build over.
      if (v.pr && v.emptyPull) {
        if (!idle) return skip(v, `${v.owner ?? "another agent"} is building it on ${v.work}; its pull request ${v.pr} changes no file`);
        return { kind: "takeover", task: v.task, work: v.work, from: v.owner, since: workAt(v), emptyPull: true, why: `Its pull request ${v.pr} changes no file: every commit beyond main is a claim or takeover marker, a merge of main or an empty status commit. Build the work the packet describes on this branch; nothing is landed or made green for a pull request that carries nothing (issue #3164)` };
      }
      if (v.pr && v.ci === "error") return skip(v, `cannot read CI for ${v.pr}; skipped until it can be read`);
      if (v.pr && needsReview(v)) return tier1(v);
      if (v.pr && v.ci === "red") {
        if (!idle) return gate(`${v.task.id} is red (CI on ${v.pr}) and ${v.owner ?? "its builder"} is making it green`);
        return green(v, `Pull request ${v.pr} has red CI`);
      }
      if (said?.status === "red") {
        if (!idle) return gate(`${v.task.id} is red (${reportWhy(said)}) and ${v.owner ?? "its builder"} is on it`);
        return v.pr ? green(v, reportWhy(said)) : { kind: "takeover", task: v.task, work: v.work, from: v.owner, since: workAt(v), why: reportWhy(said) };
      }
      if (v.pr && (v.ci === "running" || v.ci === "running-after-red")) return skip(v, `CI is running on ${v.pr}`);
      if (v.pr && v.ci === "no-tip-ci") {
        const tip8 = (v.tipSha ?? v.info?.tipSha ?? "").slice(0, 8);
        if (!idle) return skip(v, `waiting for CI on the tip ${tip8} of ${v.pr}`);
        const runPart = v.ciRunId && v.ciSha
          ? `the newest completed run ${v.ciRunId} is on ${v.ciSha.slice(0, 8)}`
          : v.ciSha
          ? `the newest completed run is on ${v.ciSha.slice(0, 8)}`
          : v.ciRunId
          ? `the newest completed run ${v.ciRunId} was found`
          : "none was found";
        const why = `CI has not run on the tip ${tip8} of ${v.pr} (${runPart}): bring the branch up to date with main with a two-parent merge, never a rebase, and push it so required CI runs on that exact head; do not land on an older run (D-082, D-293)`;
        return green(v, why);
      }
      if (v.pr) {
        if (!idle) return skip(v, `${v.owner ?? "its builder"} is landing ${v.pr}`);
        if (slotBusyFor(claimant)) return waitLanding();
        return { kind: "land", task: v.task, work: v.work, pr: v.pr, tier1: false, from: v.owner };
      }
      if (!idle) return skip(v, `in progress by ${v.owner ?? "another agent"} on ${v.work}`);
      return { kind: "takeover", task: v.task, work: v.work, from: v.owner, since: workAt(v) };
    }
    // D-202: no packet, review, fix, landing or build until the packet is re-synced; a task
    // that waits for the owner stays with the owner.
    const stale = staleOf(v);
    if (stale && v.task.status !== "owner") return leasedResync(v, resync);
    // D-190: Tier 2/3 packets go the docs path; Tier 1 packets need their review (D-074 (3), D-294).
    // A packet's pull request with green CI lands through the slot,
    // by any session but a writer of the packet; anything else about it stays with the packet stage below.
    if (v.packet && v.pr && v.ci === "green") {
      if (claimant && v.writers.includes(claimant)) return skip(v, "its packet pull request is green, and you wrote the packet; another session lands it (D-190)");
      if (v.packetLander && !quiet(archAt(v))) return skip(v, `${v.packetLander} is landing its packet pull request`);
      if (slotBusyFor(claimant)) return waitLanding();
      return { kind: "land", task: v.task, work: v.work, pr: v.pr, lock: v.archName, tier1: true, packet: true, from: v.packetLander ?? v.owner };
    }
    if (v.packet && v.pr && v.ci === "error") return skip(v, `cannot read CI for ${v.pr}; skipped until it can be read`);
    if (v.fixedPacket && (v.gateOnlyRed || ["running", "running-after-red", "no-tip-ci"].includes(v.ci))) {
      return skip(v, `packet findings fixed; wait for required exact-head CI on ${v.pr}, not a re-review`);
    }
    // D-294: the packet is the architect lock's work, but REVIEW uses the ordinary review lock.
    if (v.packet && v.pr && needsReview(v) && v.gateOnlyRed) {
      // D-307: a passed stage on an exact-tip gate-only red cannot be cleared by re-running CI when the pass names
      // an earlier head (a post-review empty claim plus a clean main merge, #878). Once the lock and the work branch
      // are genuinely quiet, hand the ordinary REVIEW again — the one stage that can record this head. An active
      // stage keeps the rerun answer, and builder/writer/fixer models stay out of it (D-151, D-190).
      if (v.review === "passed" && !quiet(lockAt(v))) return skip(v, `review passed; re-run CI on ${v.pr} on its exact head`);
      if (v.review === "passed") {
        // A standing block is never cleared by this routing: an architect row is not `open`, so the ordinary blocked
        // hand-out cannot see it, and this route must report it truthfully instead of handing a review over it.
        if (v.said?.status === "blocked") return skip(v, `${v.task.id} is blocked (${v.said.who} reported it blocked: ${v.said.note ?? "no note"}); a session that neither raised the block nor holds the task clears it (D-200)`);
        if (did(v, ["builders", "fixers"]) || (claimant && v.writers.includes(claimant))) return skip(v, "its review passed; another session re-reviews this exact head");
        return { kind: "review", task: v.task, work: v.archName, pr: v.pr, lock: v.lockName, lockExists: Boolean(v.lock), builder: v.owner, packet: true };
      }
      if (v.review === "in-review" && !quiet(lockAt(v))) return skip(v, `under review by ${v.reviewer}`);
      if (v.review === "needs-review" || (v.review === "in-review" && quiet(lockAt(v)))) {
        if (did(v, ["builders", "fixers"])) return skip(v, "needs a review, and you wrote or fixed its packet");
        return { kind: "review", task: v.task, work: v.archName, pr: v.pr, lock: v.lockName, lockExists: Boolean(v.lock), builder: v.owner, packet: true };
      }
    }
    if (v.task.status === "architect") {
      const writer = holderOf(v.arch, v.task.id);
      if (writer && !quiet(archAt(v))) return skip(v, `${writer} is writing its packet`);
      return { kind: "architect", task: v.task, lock: v.archName, lockExists: Boolean(v.arch), from: writer, ...(v.packetFindingsCommit ? { packetFindingsCommit: v.packetFindingsCommit } : {}) };
    }
    if (v.task.status !== "todo") return skip(v, { "in-review": "being landed by its reviewer", owner: "waits for the owner" }[v.task.status]);
    const unmet = unmetOf(v);
    if (unmet.length) return skip(v, `waits for ${unmet.join(", ")}`);
    // D-399 (owner, Nov 25: "any number of parallel agents can build dont keep any restrictions", "n number of agents
    // and all should get work no wait no holds"): a busy lane no longer holds a build. Lanes are labels; like shared
    // files (D-309, D-314) the build names the open tasks whose files overlap and the second lander merges main.
    const overlaps = sharedFilesWith(v);
    return { kind: "build", task: v.task, ciRunning: mainCi.state === "running", ...(overlaps.length ? { overlaps } : {}) };
  };

  const onlyAt = only ? view.findIndex(v => v.task.id === only) : -1;
  const ownedAll = claimant ? ownWorkList(view, claimant, { register }) : null;
  // A restricted pick holds only the target's own stage: your other claims are not candidates for it.
  const owned = ownedAll && only
    ? { found: ownedAll.found.filter(p => p.task?.id === only), blockedOwn: ownedAll.blockedOwn?.task?.id === only ? ownedAll.blockedOwn : null }
    : ownedAll;
  let mine = owned?.found.find(pick => !(pick.kind === "continue" && pick.task && avoid.has(pick.task.id)))
    ?? (owned?.found.length ? null : owned?.blockedOwn ?? null);
  // --avoid also applies when the claimant already holds a continuation: let the
  // normal pass preserve blocked-lane holds and select another eligible task.
  if (mine?.kind === "continue" && mine.task && avoid.has(mine.task.id)) mine = null;
  // D-315 (owner, Nov 10: "no wait no block"): your own blocked task waits for another session or the owner, but you
  // do not: you are handed other work, and only when there is none at all does the picker answer with that wait.
  let ownBlocked = null;
  if (mine?.kind === "wait") { ownBlocked = mine; mine = null; }
  // D-324: while main is red your own landing waits with every other landing; you are handed other work meanwhile.
  if (mainHold && mine?.kind === "continue" && mine.of === "land") mine = null;
  // D-202: a holder continuing an out-of-sync task is handed the re-sync first, not its build
  // (a blocked wait still comes first: the block is cleared before the packet moves).
  if (mine && mine.kind !== "wait" && mine.task) {
    const own = byId.get(mine.task.id);
    // PICKER-resync-lease (D-1155): a held re-sync continues as itself; another session's fresh lock is never taken.
    if (own && staleOf(own) && mine.of !== "resync") mine = resyncLeaseHolder(own) ? null : { ...resync(own), at: mine.at };
  }
  // D-134: whether a pick's plan row is shared by several tasks (their status then goes in their packet's Status section).
  const sharedRows = new Set(view.map(v => v.task.row).filter((r, k, all) => all.indexOf(r) !== k));
  const withHold = pick => (pick?.task && sharedRows.has(pick.task.row) ? { ...pick, task: { ...pick.task, sharedRow: true } } : pick);
  // D-315: the oldest task held only by unfinished dependencies, as work to do ahead of them (FIFO; tasks whose unmet
  // dependencies wait for the owner come after every other). A re-sync or packet comes first when the task needs one;
  // a branch somebody is pushing to, or one with a pull request already, is theirs and is passed over.
  const aheadPick = () => {
    const parkedDep = v => unmetOf(v).some(d => byId.get(d)?.task.status === "owner");
    // D-986: a merged own-branch pull request with the row not done is verified by a re-sync, never built ahead.
    // D-1028: a row whose closure needs access no agent holds is owner-held, never built ahead either.
    const held = view.filter(v => (!only || v.task.id === only) && (!v.done || mergedPrPending(v) || landedBranchPending(v) || landedReportStale(v)) && !v.blockWaitingForEvidence && !v.task.needsAccess && !isWaitingUntil(v.task, now) && unmetOf(v).length > 0 && !avoid.has(v.task.id) && (v.task.status === "todo" || v.task.status === "architect"));
    for (const v of [...held.filter(v => !parkedDep(v)), ...held.filter(parkedDep)]) {
      const ahead = unmetOf(v);
      const writer = v.arch ? holderOf(v.arch, v.task.id) : null;
      const writing = Boolean(writer) && !quiet(archAt(v));
      if (staleOf(v)) { if (!writing) return { ...resync(v), ahead }; continue; }
      if (mergedPrPending(v)) { if (!writing) return { ...mergedPrResync(v), ahead }; continue; }
      if (landedBranchPending(v)) { if (!writing) return { ...landedBranchResync(v), ahead }; continue; }
      if (landedReportStale(v)) { if (!writing) return { ...landedResync(v), ahead }; continue; }
      if (v.task.status === "architect") { if (!writing) return { kind: "architect", task: v.task, lock: v.archName, lockExists: Boolean(v.arch), from: writer, ahead }; continue; }
      if (v.pr) continue;
      if (v.info) { if (quiet(workAt(v))) return { kind: "takeover", task: v.task, work: v.work, from: v.owner, since: workAt(v), ahead }; continue; }
      return { kind: "build", task: v.task, ciRunning: mainCi.state === "running", ahead };
    }
    // D-399 (owner, Nov 25: "dont stop agents ... let agents build anytime the tasks"): with nothing held only by
    // dependencies left, build ahead on a row parked at `owner` (with a packet), then on a row whose block waits for
    // new evidence, on the row's own branch. Nothing lands from it: an `owner` row is never `open`, so it gets no
    // review, fix or landing until it returns to `todo`, and a block stands until it is cleared. A row with a pull
    // request is already built and is passed over; a live branch is its holder's, who resumes it here.
    const parkedOf = v => (v.task.status === "owner" ? "owner" : v.blockWaitingForEvidence ? "blocked" : null);
    const parked = view.filter(v => (!only || v.task.id === only) && !v.done && !v.task.needsAccess && !isWaitingUntil(v.task, now) && !avoid.has(v.task.id) && typeof v.task.packet === "string" && parkedOf(v));
    for (const v of [...parked.filter(v => parkedOf(v) === "owner"), ...parked.filter(v => parkedOf(v) === "blocked")]) {
      const why = parkedOf(v) === "owner" ? "it waits for the owner" : `it is blocked (${reportWhy(v.said)})`;
      // D-202: an out-of-sync row is never built, and a stale owner row stays with the owner (not even a re-sync).
      if (v.pr || staleOf(v)) continue;
      if (v.info) {
        if (claimant && v.owner === claimant) return { kind: "build", task: v.task, ciRunning: mainCi.state === "running", parked: why };
        if (quiet(workAt(v))) return { kind: "takeover", task: v.task, work: v.work, from: v.owner, since: workAt(v), parked: why };
        continue;
      }
      return { kind: "build", task: v.task, ciRunning: mainCi.state === "running", parked: why };
    }
    // D-407 (4) (owner, Nov 26: no WAIT while tasks are pending): with nothing left to build, most unfinished rows are
    // already built ahead as drafts, so keep a quiet one current, in queue order: merge main and make its required CI
    // green on its own branch. Only rows the stages above withhold qualify (a dependency not done, an owner row or a
    // standing block); nothing lands from here and no block, owner call or out-of-sync row (D-202) is touched.
    // D-412 (owner, Nov 27), amending D-407 (4): refreshing every withheld draft churned ~40 drafts that could not land
    // (parked at `owner`, blocked, or waiting on dependencies nobody had built). A draft is refreshed only when it is
    // about to become landable: withheld solely by unmet dependencies, each of which already has an open pull request
    // with green required CI (and more than status notes, D-412 (3)). Anything else is passed over, so WAIT returns.
    const behindOf = v => { const n = prBehind.get(v.work); return Number.isSafeInteger(n) && n >= 0 ? n : null; };
    // PICKER-dep-about-to-land (D-415 (4)(c)): a dependency parked at `owner`, blocked, or itself waiting on unmet
    // dependencies cannot land soon, whatever its pull request shows, so it never makes a draft worth refreshing.
    const depAboutToLand = d => {
      const dep = byId.get(d);
      // PICKER-empty-landing (issue #3164): a pull request that changes no file has nothing about to land.
      if (!dep?.pr || dep.ci !== "green" || dep.statusOnly || dep.emptyPull) return false;
      return dep.task.status !== "owner" && !dep.blockWaitingForEvidence && !dep.task.needsAccess && unmetOf(dep).length === 0;
    };
    const withheld = v => v.task.status !== "owner" && !v.blockWaitingForEvidence && !v.task.needsAccess && unmetOf(v).length > 0 && unmetOf(v).every(depAboutToLand);
    for (const v of view) {
      if ((only && v.task.id !== only) || v.done || !v.pr || !v.info || !withheld(v) || avoid.has(v.task.id) || staleOf(v) || !quiet(workAt(v))) continue;
      const behind = behindOf(v);
      const red = v.ci === "red";
      if (!red && !(behind !== null && behind >= REFRESH_BEHIND)) continue;
      const refresh = red ? `its draft's required CI is red${behind ? ` and it is ${behind} commits behind main` : ""}` : `its draft is ${behind} commits behind main`;
      return { kind: "takeover", task: v.task, work: v.work, from: v.owner, since: workAt(v), refresh };
    }
    return null;
  };

  // PICKER-claim-task (D-353 (2)): what the full pick would hand for the target were it the only candidate, else the
  // reason the picker recorded for it. Never another task's work, and never another task's landing-slot wait.
  const restrictedPick = () => {
    if (mine) {
      if (mine.of === "land" && slotBusyFor(claimant)) return refuse(waitLanding().reason);
      const { at, ...pick } = mine;
      return withHold(pick);
    }
    const action = actions[onlyAt];
    if (action && action.kind !== "gate" && action.kind !== "wait") return withHold(action);
    if (landingWait) return refuse(landingWait.reason);
    // D-370: every session builds ahead before any CEO review.
    if (!ceo || !MODEL_ROUTES_ENFORCED) {
      const ahead = aheadPick();
      if (ahead) return withHold(ahead);
    }
    if (ownBlocked) return refuse(ownBlocked.reason);
    const recorded = [...skipped].reverse().find(s => s.id === only);
    return refuse(recorded?.reason ?? (mainHold ? mainHold.reason : "nothing in it is yours to do now"));
  };

  // Pass 1: pending work top down, stopping at your own work; pass 2: new work. A red or
  // blocked priority holds only its lane and its dependents (D-109). D-200: Claude Code builds too.
  const actions = [];
  let gateAt = -1, gateAction = null;
  // PICKER-landing-wait-fallthrough, widened by D-314/D-315: a pending landing that waits only for another session's
  // landing slot is remembered, not returned: later eligible work is still handed out (the slot is never touched),
  // overlapping files included (D-309: the second lander merges main). The wait is the answer only when nothing is left.
  let landingWait = null;
  const heldLanes = new Map(), heldIds = new Map();
  // A red or blocked holder never holds a task it depends on itself: that task is what it waits for (D-134).
  // Packets do not change code: architect tasks bypass lane holds, not explicit dependencies in actionFor.
  const heldBy = v => { if (v.task.status === "architect") return undefined; const lh = heldLanes.get(v.task.lane); return (lh && !dependsOnTask(byId.get(lh), v.task.id) ? lh : undefined) ?? v.task.dependsOn.map(d => heldIds.get(d)).find(Boolean); };
  // A restricted pick walks the rows above its target only for the holds they put on it (D-109); it hands none of them.
  const lastRow = only ? onlyAt : view.length - 1;
  // Bug issues are a separate live pool: pending work and the claimant's own work still win, but the oldest
  // eligible issue wins before an ordinary new build. Their lanes are unique per issue, so one blocked fix never
  // prevents another independent issue from being repaired.
  let bugPending = null;
  let bugNew = null;
  for (let i = 0; i <= lastRow; i++) {
    if (mine && i >= mine.at) break;
    const holder = heldBy(view[i]);
    if (holder && !view[i].done) { heldIds.set(view[i].task.id, holder); skip(view[i], `waits for red or blocked ${holder} (same lane or depends on it)`); continue; }
    // --avoid: a session that may not take a task (its own instruction or a missing tool) is handed something else;
    // the task is never reported blocked for that reason, and a red or blocked one still holds its lane (gate).
    let action = actionFor(view[i]);
    // D-324: no landing is handed out while main is red; the row is passed over and holds nothing.
    if (mainHold && action && (action.kind === "land" || (action.kind === "wait" && action.landing))) action = skip(view[i], "main is red: its landing waits until main is green");
    if (action && action.kind !== "gate" && avoid.has(view[i].task.id)) {
      // PICKER-avoid-land (D-109): avoiding a red or blocked task's hand-out (unblock, make green, fix, takeover)
      // never frees its lane or its dependents for this session; it holds them as it would for anyone else.
      if (AVOID_HOLDS.has(action.kind) && redOrBlocked(view[i])) { heldLanes.set(view[i].task.lane, view[i].task.id); heldIds.set(view[i].task.id, view[i].task.id); }
      action = skip(view[i], "you asked to avoid it (--avoid)");
    }
    actions[i] = action;
    if (!action) continue;
    if (action.kind === "gate") {
      if (gateAt < 0) { gateAt = i; gateAction = action; }
      heldLanes.set(view[i].task.lane, view[i].task.id); heldIds.set(view[i].task.id, view[i].task.id);
      skip(view[i], action.reason);
      continue;
    }
    if (only && i !== onlyAt) {
      // Suppressing another task's action preserves the same lane/dependency hold as --avoid.
      if (AVOID_HOLDS.has(action.kind) && redOrBlocked(view[i])) { heldLanes.set(view[i].task.lane, view[i].task.id); heldIds.set(view[i].task.id, view[i].task.id); }
      actions[i] = null;
      continue;
    }
    if (action.kind === "wait") {
      if (action.landing) { landingWait ??= action; actions[i] = null; continue; }
      return action;
    }
    if (isBugIssueTask(view[i].task)) {
      if (PENDING_KINDS.has(action.kind)) bugPending ??= withHold(action);
      else if (!bugNew) bugNew = withHold(action);
      continue;
    }
    if (!PENDING_KINDS.has(action.kind)) continue;
    // D-085: pending work ranked above your own comes first; your own claim waits, pushed.
    return withHold(mine ? { ...action, holds: { id: mine.task.id, branch: mine.work ?? mine.lock } } : action);
  }
  if (only) return restrictedPick();
  // Your own work: a red priority above it whose owner is on it does not stop you (your hands cannot help it),
  // and neither does another session's landing that waits for the slot (D-315). Your own landing needs the slot.
  if (mine) {
    if (mine.of === "land" && slotBusyFor(claimant)) return waitLanding();
    const { at, ...pick } = mine;
    return withHold(pick);
  }
  if (bugPending) return bugPending;
  if (bugNew) return bugNew;
  for (let i = 0; i < view.length; i++) {
    const action = actions[i];
    if (!action || action.kind === "gate" || PENDING_KINDS.has(action.kind)) continue;
    return withHold(action);
  }
  // D-315 (owner, Nov 10: "when i say build in agents they should get a task to work . no wait no block"): with nothing
  // above eligible, a session works AHEAD on the oldest task held only by unfinished dependencies, on that task's own
  // branch, so nobody idles. Nothing lands early: review, fix and landing stay withheld until every dependency is done
  // (D-134 holds those stages in actionFor). A Claude Code session keeps its CEO review instead (D-225).
  // D-370: every session builds ahead before any CEO review.
  // PICKER-priority (D-509): `noAhead` asks for ready work only; work ahead of a hold is then picked level by level.
  if ((!ceo || !MODEL_ROUTES_ENFORCED) && !noAhead) {
    const ahead = aheadPick();
    if (ahead) return withHold(ahead);
  }
  // Nothing at all was eligible: the honest answer is red main's wait, or the landing wait with the slot holder.
  if (mainHold) return mainHold;
  if (landingWait) return landingWait;
  if (ownBlocked) { const { at, ...wait } = ownBlocked; return wait; }
  // A Claude Code session that raised a block waits like anyone else; it never gets the CEO review telling it to clear its own block.
  if (gateAt >= 0 && (!ceo || gateAction.blocked)) return { kind: "wait", gate: view[gateAt].task.id, blocked: Boolean(gateAction.blocked), reason: gateAction.reason };
  return ceo ? { kind: "ceo", skipped } : { kind: "none", skipped };
}

/**
 * PICKER-resync-lease (D-1155): the re-sync a row needs, with the evidence its pick carries, or null. The same three
 * hand-outs as pickNextTask (D-986 merged pull request, D-942 landed report, D-202 decision), in the same order.
 */
function resyncNeedOf(v, register) {
  if (v.mergedPrGap === "merged-pr-not-done") return { mergedBranchPr: v.mergedBranchPr };
  if (v.landedBranchGap === "landed-branch-not-done") return { landedBranch: true };
  if (v.reportGap === "landed-report-not-done") return { landedReport: true };
  if (!v.done && v.task.status !== "owner" && register?.length && outOfSyncOf(v, register)) return { decisions: decisionsSince(register, v.task.syncedTo) };
  return null;
}

/** D-085: one task's stage that this agent holds, if any: a continue, a blocked wait, or null. */
function ownStage(v, claimant, register = null) {
  if (v.blockWaitingForEvidence) return null;
  // D-1028: a row that needs access no agent holds is owner-held for hand-out purposes, even to its holder.
  if (v.task.needsAccess) return null;
  // D-412 (3): a status-only pull request has no review, fix or landing to continue; only its builder's build below.
  // PICKER-empty-landing (issue #3164): the same holds for a pull request whose own commits change no file.
  if (v.open && v.pr && !v.statusOnly && !v.emptyPull && needsReview(v) && v.lock) {
    const last = stageMarkers(v.lock, v.task.id).at(-1);
    if (last?.who === claimant) {
      const base = { kind: "continue", task: v.task, work: v.work, pr: v.pr, lock: v.lockName, at: v.at };
      if (last.verb === "Review claim") return { ...base, of: "review", builder: v.owner };
      if (last.verb === "Fix claim") return { ...base, of: "fix" };
      // A passed review whose CI went red is not landed: it goes to a fix stage (pickNextTask), never back to its lander.
      // PICKER-land-exact-head (D-293): continue landing only when CI is green on the exact tip.
      if ((last.verb === "Land claim" || (last.verb === "Verdict" && last.verdict === "pass")) && v.ci !== "red" && v.ci !== "no-tip-ci") return { ...base, of: "land", tier1: true };
    }
  }
  // D-299 R7: packet reviewers use the existing lock lifecycle, never packet fix/land stages.
  if (!v.open && v.packet && v.pr && needsReview(v) && v.lock) {
    const last = stageMarkers(v.lock, v.task.id).at(-1);
    if (last?.who === claimant && last.verb === "Review claim") return { kind: "continue", of: "review", task: v.task, work: v.archName, pr: v.pr, lock: v.lockName, builder: v.owner, packet: true, at: v.at };
  }
  if (v.open && v.owner === claimant) {
    // A blocked task waits for another session or the owner; its holder keeps going on anything else it holds (D-085 (3), D-200).
    if (v.said?.status === "blocked") return { kind: "wait", gate: v.task.id, blocked: true, own: true, at: v.at, task: v.task, work: v.work, reason: `your task ${v.task.id} is blocked (${v.said.who} reported it blocked${v.said.note ? `: ${v.said.note}` : ""}); a session that neither raised the block nor holds the task, or the owner, clears it (D-200)` };
    // The builder side holds a Tier 1 pull request only while its CI is red before any review passed or any fix stage owns it.
    // D-286: a red that is only the review gate is not the builder's to make green; only a review clears it.
    if (v.statusOnly) return { kind: "continue", of: "build", task: v.task, work: v.work, pr: v.pr, tier1: false, statusOnly: true, at: v.at };
    if (v.emptyPull) return { kind: "continue", of: "build", task: v.task, work: v.work, pr: v.pr, tier1: false, emptyPull: true, at: v.at };
    if (v.pr && needsReview(v) && !(v.ci === "red" && !v.gateOnlyRed && ["needs-review", "in-review"].includes(v.review))) return null;
    return { kind: "continue", of: v.pr ? (v.ci === "green" ? "land" : v.ci === "red" ? "green" : "build") : "build", task: v.task, work: v.work, pr: v.pr, tier1: Boolean(v.pr) && needsReview(v), at: v.at };
  }
  // D-190: the packet's lander (a Land claim on the lock, never its writer) continues the landing while CI is green.
  if (v.packet && v.pr && v.packetLander === claimant && v.ci === "green" && !v.writers.includes(claimant)) return { kind: "continue", of: "land", task: v.task, work: v.work, pr: v.pr, lock: v.archName, tier1: true, packet: true, at: v.at };
  if (v.task.status === "architect" && v.arch && holderOf(v.arch, v.task.id) === claimant) {
    return { kind: "continue", of: "architect", task: v.task, lock: v.archName, ...(v.packetFindingsCommit ? { packetFindingsCommit: v.packetFindingsCommit } : {}), at: v.at };
  }
  // PICKER-resync-lease (D-1155): the holder of a re-sync lock continues it there, with the evidence it was handed;
  // a heartbeat on the lock renews it, and after 2 quiet hours the holder and a taker race on the lock (first push wins).
  if (v.task.status !== "architect" && v.arch && holderOf(v.arch, v.task.id) === claimant) {
    const need = resyncNeedOf(v, register);
    if (need) return { kind: "continue", of: "resync", task: v.task, lock: v.archName, ...need, at: v.at };
  }
  if (v.open && v.said?.status === "blocked" && v.unblocker === claimant && !(v.said.blockers ?? [v.said.who]).includes(claimant)) return { kind: "continue", of: "unblock", task: v.task, report: v.said, lock: v.archName, at: v.at };
  return null;
}

/**
 * D-085: everything this agent holds, in queue order, and its first blocked task. A Tier 1 builder waiting for
 * review holds nothing; a task whose dependency is not done is nobody's work yet (D-134).
 */
function ownWorkList(view, claimant, { includeWaiting = false, register = null } = {}) {
  const doneIds = new Set(view.filter(x => x.done).map(x => x.task.id));
  const found = [];
  let blockedOwn = null;
  for (const v of view) {
    if (!includeWaiting && v.task.dependsOn.some(d => !doneIds.has(d))) continue;
    // A writer waiting for CI has no work to resume but still holds the architect lease.
    if (!includeWaiting && v.owner === claimant && v.fixedPacket && (v.gateOnlyRed || ["green", "running", "running-after-red", "no-tip-ci"].includes(v.ci))) continue;
    const hit = ownStage(v, claimant, register);
    if (hit?.kind === "wait") blockedOwn ??= hit;
    else if (hit) found.push(hit);
  }
  return { found, blockedOwn };
}

/** D-085: what this agent already holds, first in queue order (a blocked task only when nothing else). */
function ownWork(view, claimant, register = null) {
  const { found, blockedOwn } = ownWorkList(view, claimant, { register });
  return found[0] ?? blockedOwn;
}

/** Every fix-main lock not yet merged, newest activity first. */
function fixMainLocks(branches, now) {
  const { workAt, quiet } = clock(branches, now);
  return [...branches]
    .filter(([name, info]) => /^agent\/queue\/fix-main-[0-9a-f]{8}$/.test(name) && !info.merged)
    .map(([lock, info]) => {
      const id = lock.slice("agent/queue/".length);
      const holder = holderOf(info, id);
      const at = workAt({ work: lock, slug: slugOf(lock), owner: holder });
      return { lock, id, sha8: id.slice("fix-main-".length), holder, at, quiet: quiet(at) };
    })
    .sort((a, b) => b.at - a.at);
}

const FIX_MAIN_LOCK = /^agent\/queue\/fix-main-[0-9a-f]{8}$/;

/**
 * PICKER-red-main-starvation (D-1231): a fix of red main that landed after the red run finished, so main's CI is now
 * running on it, or null. GitHub deletes a lock's branch when its pull request merges and the picker fetches with
 * --prune, so a merged lock is read from the merged pull requests (`fixMainMerges`: { lock, at } with the merge time)
 * as well as from a merged lock branch that survives, by the same clock as an open lock. Merged pull requests that
 * could not be read, or a red run with no time while any merge is on record, answer { unknown: true }: a second
 * fix-main is never handed out on a guess.
 */
function fixMainLandedSince({ branches, fixMainMerges, redAt, now }) {
  if (!Array.isArray(fixMainMerges)) return { unknown: true };
  const { workAt } = clock(branches, now);
  const merged = [
    ...fixMainMerges.filter(m => FIX_MAIN_LOCK.test(m?.lock ?? "") && Number.isFinite(m.at)).map(m => ({ lock: m.lock, at: m.at })),
    ...[...branches].filter(([name, info]) => FIX_MAIN_LOCK.test(name) && info.merged).map(([lock, info]) => {
      const id = lock.slice("agent/queue/".length);
      return { lock, at: workAt({ work: lock, slug: slugOf(lock), owner: holderOf(info, id) }) };
    }),
  ].sort((a, b) => b.at - a.at);
  if (!Number.isFinite(redAt)) return merged.length ? { unknown: true } : null;
  return merged.find(m => m.at > redAt) ?? null;
}

/**
 * PICKER-red-main-starvation: the fix-main pull requests GitHub reports merged, as { lock, at } for the picker. Reads
 * the closed pull requests the picker already loads; null when they could not be read.
 */
export function fixMainMergesOf(closedPulls, repo) {
  if (!Array.isArray(closedPulls)) return null;
  return closedPulls
    .filter(p => p?.merged_at && p.head?.repo?.full_name === repo && FIX_MAIN_LOCK.test(p.head?.ref ?? ""))
    .map(p => ({ lock: p.head.ref, at: Date.parse(p.merged_at) }))
    .filter(m => Number.isFinite(m.at));
}

/** D-085: what `--heartbeat` keeps alive, whatever main's CI says. mainSha: main's red commit, if any. */
export function heldBy({ tasks, branches, openPrs, prCi = new Map(), prFacts = new Map(), mergedHeads = new Map(), landedEvidence = new Map(), landedUnblocks = new Map(), reports = [], claimant, mainSha = null, now = 0, register = null }) {
  if (mainSha) {
    const current = fixMainLockOf(mainSha);
    const mine = fixMainLocks(branches, now).find(l => l.holder === claimant && (!l.quiet || l.lock === current));
    if (mine) return { kind: "continue", of: "fix-main", sha: mine.sha8, lock: mine.lock };
  }
  const view = buildView({ tasks, branches, openPrs: openPrs ?? new Map(), prCi, prFacts, mergedHeads: mergedHeads ?? new Map(), reports, landedEvidence, landedUnblocks, now });
  const own = ownWork(view, claimant, register);
  if (!own || own.kind !== "continue") return null;
  const { at, ...pick } = own;
  return pick;
}

/**
 * D-134: every claim this agent holds (the fix-main lock first), so a heartbeat keeps all of them alive, not only
 * the first; that includes a claim on a task that waits for a dependency, which is nobody's work yet but stays its holder's.
 */
export function heldAllBy({ tasks, branches, openPrs, prCi = new Map(), prFacts = new Map(), mergedHeads = new Map(), landedEvidence = new Map(), landedUnblocks = new Map(), reports = [], claimant, mainSha = null, now = 0, register = null }) {
  const out = [];
  if (mainSha) {
    const current = fixMainLockOf(mainSha);
    const mine = fixMainLocks(branches, now).find(l => l.holder === claimant && (!l.quiet || l.lock === current));
    if (mine) out.push({ kind: "continue", of: "fix-main", sha: mine.sha8, lock: mine.lock });
  }
  const view = buildView({ tasks, branches, openPrs: openPrs ?? new Map(), prCi, prFacts, mergedHeads: mergedHeads ?? new Map(), reports, landedEvidence, landedUnblocks, now });
  for (const { at, ...pick } of ownWorkList(view, claimant, { includeWaiting: true, register }).found) out.push(pick);
  const slot = landingSlot(branches, now);
  if (slot.holder === claimant && !slot.quiet) {
    out.push({ kind: "continue", of: "landing-slot", task: { id: slot.task }, lock: LAND_SLOT });
  }
  return out;
}

/**
 * D-085: where a holder records that it is still on its work. A quiet claim
 * (90 minutes or more) is re-taken on the ref a takeover pushes to, so the
 * holder and a taker race on one ref and the first push wins; a fresh one
 * gets a side heartbeat (work branches) or a heartbeat on its lock.
 */
export function leaseFor(pick, branches, now) {
  const workLike = (ref, slug, id) => {
    const info = branches.get(ref);
    const hb = branches.get(heartbeatOf(slug));
    const holder = holderOf(info, id);
    const at = Math.max(info?.tipMs ?? 0, hb && hb.markers.at(-1)?.who === holder ? hb.tipMs : 0);
    return now - at >= RECLAIM_MS ? { ref, verb: "Claim", id, reclaim: true, retry: false } : { ref: heartbeatOf(slug), verb: "Heartbeat", id, reclaim: false, retry: true };
  };
  // A heartbeat on a shared lock is never retried: a refused push there means another agent took the stage.
  const onLock = { ref: pick.lock, verb: "Heartbeat", id: pick.task?.id, reclaim: false, retry: false };
  switch (pick.of) {
    case "fix-main": return workLike(pick.lock, slugOf(pick.lock), fixMainIdOf(pick.sha));
    case "build": case "green": return workLike(pick.work, slugOf(pick.task.branch), pick.task.id);
    case "land": return pick.tier1 ? onLock : workLike(pick.work, slugOf(pick.task.branch), pick.task.id);
    case "landing-slot": return { ref: LAND_SLOT, verb: "Heartbeat", id: pick.task?.id, reclaim: false, retry: false };
    case "review": case "fix": case "architect": case "resync": case "unblock": return onLock;
    default: throw new Error(`no lease for ${pick.of}`);
  }
}

/**
 * D-085: local work that origin cannot see. local: [{ branch, ahead (commits
 * not on origin, null when the branch is not on origin), dirty, path }].
 * Your own held work out of sync blocks new work; anything else is a note.
 * unpushed: your own branches with commits origin does not have.
 */
export function localSyncIssues({ local, branches, claimant, mainBehind = 0, tasks = [] }) {
  const blocking = [], notes = [], unpushed = [];
  const owners = new Map();
  for (const t of tasks) {
    const work = workBranchOf(t, branches) ?? t.branch;
    const last = stageMarkers(branches.get(reviewLockOf(t)), t.id).at(-1);
    // Only a fixer or lander pushes to the builder's branch; a reviewer who returned findings never does.
    const pushes = last && (last.verb === "Fix claim" || last.verb === "Land claim" || (last.verb === "Verdict" && last.verdict === "pass"));
    owners.set(work, { holder: holderOf(branches.get(work), t.id), stage: pushes ? last.who : null, names: [holderOf(branches.get(work), t.id), last?.who].filter(Boolean) });
    const arch = architectLockOf(t);
    const archHolder = lastBy(stageMarkers(branches.get(arch), t.id), ["Claim", "Takeover", "Unblock"])?.who ?? null;
    owners.set(arch, { holder: archHolder, stage: null, names: archHolder ? [archHolder] : [] });
  }
  for (const l of local) {
    if (MARKER_ONLY.some(p => l.branch.startsWith(p))) continue;
    const fixMain = /^agent\/queue\/(fix-main-[0-9a-f]{8})$/.exec(l.branch)?.[1];
    const fallback = holderOf(branches.get(l.branch), fixMain);
    const known = owners.get(l.branch) ?? { holder: fallback, stage: null, names: fallback ? [fallback] : [] };
    // A fixer or lander pushes to the builder's branch, so that branch is theirs to keep in sync too.
    const mine = Boolean(claimant) && (known.holder === claimant || known.stage === claimant);
    const label = known.holder ?? known.stage ?? known.names[0] ?? null;
    if (l.merged || branches?.get(l.branch)?.merged) {
      notes.push(`${l.branch} is merged but not deleted: git branch -d ${l.branch}`);
      continue;
    }
    if (l.ahead === null) {
      notes.push(`${l.branch} is not on origin (worktree ${l.path}): if it is yours, push it now (git -C ${l.path} push -u origin ${l.branch}); work only on your machine is invisible to every other agent`);
      continue;
    }
    const someoneElse = Boolean(label) && !mine;
    if (l.ahead > 0) {
      const count = `${l.ahead} commit${l.ahead === 1 ? "" : "s"}`;
      if (mine) { blocking.push(`${l.branch} has ${count} not on origin: git -C ${l.path} push origin ${l.branch}`); unpushed.push(l.branch); }
      else if (someoneElse) notes.push(`${l.branch} has ${count} only on this machine but is held by ${label}: never push or force-push to it; save them on a side branch (git -C ${l.path} push origin ${l.branch}:${l.branch}-salvage) and tell ${label} or the CEO`);
      else notes.push(`${l.branch} has ${count} not on origin and nobody holds it: git -C ${l.path} push origin ${l.branch}`);
    }
    if (l.dirty) {
      if (mine) blocking.push(`${l.branch} has uncommitted changes in ${l.path}: commit the files your task names (a WIP commit is fine) and push; never commit .env files, screenshots or other files your packet does not name`);
      else notes.push(`${l.branch} has uncommitted changes in ${l.path}${label ? ` (held by ${label})` : ""}`);
    }
    // D-085: a restarted session must reuse its name, or its own half-built work sits idle. Name every
    // same-model holder of the branch or its review stage, since the stage holder is often the one that left.
    const sameModel = claimant && !mine && (l.ahead > 0 || l.dirty) ? known.names.filter(n => n !== claimant && modelOf(n) === modelOf(claimant)) : [];
    for (const name of [...new Set(sameModel)]) {
      notes.push(`${l.branch} is held by "${name}", the same model as you: if that was your earlier session, run again as --claim "${name}" so your own work comes back first`);
    }
  }
  if (mainBehind > 0) notes.push(`your main checkout is ${mainBehind} commits behind origin/main: git pull --ff-only before reading any doc`);
  return { blocking, notes, unpushed };
}

/** D-085: who may report on a task: anyone who holds it or one of its stages, and a Claude Code session. */
export function mayReport({ task, branches, claimant, landedUnblocks = new Map() }) {
  if (!claimant) return false;
  if (isArchitect(claimant)) return true;
  // D-412 (2): an unblocker whose ruling merged (its Unblock marker is now in main) still reports on the task.
  if ((landedUnblocks?.get?.(task.id) ?? []).includes(claimant)) return true;
  const work = workBranchOf(task, branches);
  const names = [
    holderOf(work ? branches.get(work) : null, task.id),
    stageHolderOf(branches.get(reviewLockOf(task)), task.id),
    lastBy(stageMarkers(branches.get(architectLockOf(task)), task.id), ["Claim", "Takeover", "Unblock"])?.who ?? null,
    // D-190: the lander of a packet pull request holds a Land claim on the architect lock.
    lastBy(stageMarkers(branches.get(architectLockOf(task)), task.id), ["Land claim"])?.who ?? null,
  ];
  return names.includes(claimant);
}

/**
 * D-085: the board the CEO reads — every task in priority order with its
 * state, holder, quiet time and the latest report its team sent.
 * reports: [{ id, status, who, at, note }] from agent/reports/log, newest first.
 */
export function statusBoard({ tasks, branches, openPrs, prCi = new Map(), prFacts = new Map(), prBehind = new Map(), mergedHeads = new Map(), landedEvidence = new Map(), landedUnblocks = new Map(), reports = [], now, register = null, later = null }) {
  const HOUR = 60 * 60 * 1000;
  const view = buildView({ tasks, branches, openPrs: openPrs ?? new Map(), prCi, prFacts, mergedHeads: mergedHeads ?? new Map(), reports, landedEvidence, landedUnblocks, register, now });
  // PICKER-priority (D-509): the level the picker computes for every open row on this run, and the rule that set it.
  const levels = levelsOf(view, { register, later, now });
  const byTask = reportsByTask(reports);
  const { workAt, archAt } = clock(branches, now);
  const doneIds = new Set(view.filter(v => v.done).map(v => v.task.id));
  return view.map(v => {
    const { task, pr } = v;
    const archHeld = task.status === "architect" && Boolean(v.arch);
    // PICKER-resync-lease (D-1155): a row waiting for its re-sync shows who holds the lock and how long it is quiet.
    const resyncHeld = !archHeld && Boolean(v.arch) && Boolean(holderOf(v.arch, task.id)) && Boolean(resyncNeedOf(v, register));
    const activeAt = archHeld || resyncHeld ? archAt(v) : v.open ? workAt(v) : null;
    const quiet = activeAt !== null && now - activeAt > IDLE_MS;
    // D-190/D-294: Tier 2/3 packets go the docs path; Tier 1 packets need their review.
    const review = pr && needsReview(v) ? v.review : null;
    // D-202: an out-of-sync task shows the decision that holds it, not its old state.
    const stale = outOfSyncOf(v, register);
    let state;
    // D-1348 (PICKER-verify-merged-done): a merged branch's verification gap is judged before v.done, because
    // the branch's merged state makes v.done true and would otherwise hide the D-986 verify state and its
    // standing report. A row whose row status is done or whose latest report is landed has no gap and keeps
    // today's state.
    if (v.mergedPrGap === "merged-pr-not-done") state = "verify (merged PR)";
    else if (v.landedBranchGap === "landed-branch-not-done") state = "verify (landed branch)";
    // D-942: landed evidence is kept, but a row whose status is behind its latest landed report is handed no
    // work and stays visibly stale until its row is re-synced. A done row whose latest report is not landed
    // keeps its done state and carries reportGap for the audit board.
    else if (v.done) state = v.reportGap === "landed-report-not-done" ? "stale (landed report)" : "done";
    else if (stale) state = `re-sync (${stale})`;
    // D-1028: a row whose closure needs access no agent holds is owner-held: still open, still counted, and its
    // state names what it waits for rather than leaving it in the claimable count.
    else if (task.needsAccess) state = "needs-access";
    else if (task.status === "owner") state = "owner";
    else if (task.status === "in-review") state = "in-review";
    // PICKER-verify-wait-until (D-50000000000000000000000000): a row waiting on a known future UTC readback says so.
    else if (isWaitingUntil(task, now)) state = `waits until ${task.waitUntil}`;
    else if (task.dependsOn.some(d => !doneIds.has(d))) state = "waiting";
    else if (v.packet && pr) state = { red: "pr-red", green: "pr-green", running: "pr-running", "running-after-red": "pr-running" }[v.ci] ?? "pr-open";
    else if (task.status === "architect") state = archHeld ? (quiet ? "quiet" : "packet") : "architect";
    else if (!v.open) state = task.dependsOn.some(d => !doneIds.has(d)) ? "waiting" : "todo";
    // D-412 (3): a pull request holding only status notes is unbuilt, so it never reads pr-green (nor auto-lands).
    // PICKER-empty-landing (issue #3164): neither does one whose own commits change no file.
    else if (pr && (v.statusOnly || v.emptyPull)) state = quiet ? "quiet" : "building";
    else if (pr) state = { red: "pr-red", green: "pr-green", running: "pr-running", "running-after-red": "pr-running" }[v.ci] ?? "pr-open";
    else state = quiet ? "quiet" : "building";
    // Reports gate only open tasks, so only they colour the board; a Tier 1 pull request is green only once its review passed.
    // The picker lets a Tier 1 pull request's review lock decide over red reports, so the board does too.
    const said = !v.open ? null : review && v.said?.status === "red" ? null : v.said;
    // A built task (or a held packet) that waits for a dependency keeps its colour: red when its CI or team says so, else in progress.
    const waitingBuilt = state === "waiting" && (v.open || archHeld);
    const health = state === "done" ? "done"
      : state === "owner" || state === "needs-access" ? "owner"
      : waitingBuilt ? ((pr && v.ci === "red") || said?.status === "red" || said?.status === "blocked" ? "red" : "progress")
      : state === "pr-red" || state === "quiet" || said?.status === "red" || said?.status === "blocked" ? "red"
      : state === "pr-green" ? (!review || review === "passed" || review === "landing" ? "green" : "progress")
      : ["todo", "waiting", "architect"].includes(state) || state.startsWith("waits until ") ? "open" : "progress";
    const behind = prBehind.get(v.work);
    const holder = archHeld || resyncHeld ? holderOf(v.arch, task.id) : v.open ? v.owner : null;
    const verifyPending = v.mergedPrGap === "merged-pr-not-done" || v.landedBranchGap === "landed-branch-not-done";
    const level = state === "done" || (v.done && !verifyPending) ? null : levels.get(task.id) ?? null;
    return {
      id: task.id, title: task.title, tier: task.tier, lane: task.lane, role: roleOf(task), state, health, reportGap: v.reportGap,
      ...(level ? { priority: level.level, priorityRule: level.rule } : {}),
      ...(v.said?.status === "blocked" ? { blockAgeHours: Math.max(0, Math.floor((now - v.said.at) / HOUR)), blockWaitingForEvidence: v.blockWaitingForEvidence } : {}),
      ...(task.epic ? { epic: task.epic } : {}),
      // D-1028: the access a row's closure needs, so the board says what it waits for.
      ...(task.needsAccess ? { needsAccess: task.needsAccess, needsAccessReason: task.needsAccessReason } : {}),
      ...(pr && state !== "done" ? { behindMain: Number.isSafeInteger(behind) && behind >= 0 ? behind : null } : {}),
      // PICKER-empty-landing (issue #3164): an open pull request whose own commits change no file; auto-land never queues it.
      ...(pr && v.emptyPull ? { emptyPull: true } : {}),
      holder,
      // D-412 (4): a claim quiet past the lease (the picker's own `quiet`, D-085: 2 hours) is free; the board says so.
      ...(holder && quiet && state !== "done" ? { free: true } : {}),
      quietHours: activeAt === null || state === "done" ? null : Math.floor((now - activeAt) / HOUR),
      ...(v.prState ? { prState: v.prState } : {}),
      pr, review, report: state === "done" ? null : standingReport(byTask.get(task.id) ?? [], v.owner, v.unblockers),
      // Who holds the current review stage (reviewer, fixer or lander) or the unblock: a restarted session reads its name here.
      stage: review ? v.stageHolder : v.open && v.unblocker ? v.unblocker : null,
    };
  });
}

/** Read-only goal roll-ups; completion means the board says done, never merely green CI. */
export function epicSummaries(rows) {
  const epics = new Map();
  for (const row of rows) {
    if (!row.epic) continue;
    if (!epics.has(row.epic)) epics.set(row.epic, { epic: row.epic, total: 0, done: 0, prs: 0, red: 0, released: [] });
    const summary = epics.get(row.epic);
    summary.total++;
    if (row.state === "done") { summary.done++; summary.released.push(row.id); }
    else if (row.pr) summary.prs++;
    if (row.health === "red") summary.red++;
  }
  return [...epics.values()];
}

/** D-311: continuations must pass the same identity checks as new handouts. */
/** D-311: a marker body naming an external route or execution (the same lines `markerReferences` reads). */
const EXTERNAL_MARKER = /(?:^|\n)(?:provenance|execution)(?: |\n|$)/;
/** The claim history the CLI checks before any claim: the task's work branch and the pick's lock. */
function hasExternalHistory(branches, pick) {
  const history = [...(branches.get(pick.work || pick.task?.branch)?.markers ?? []), ...(branches.get(pick.lock)?.markers ?? [])];
  return history.some(m => m.id === pick.task?.id && EXTERNAL_MARKER.test(String(m.body ?? "")));
}

/** D-212: only confirmed red observations bound to the live web SHA hold landings. */
export function releaseLandingHold(release) {
  if (!/^[a-f0-9]{40}$/.test(release?.sha ?? "") || !Array.isArray(release.lights)) return null;
  const red = release.lights.filter(l => l.number >= 4 && l.number <= 7 && l.state === "red" && l.sha === release.sha);
  return red.length ? { sha: release.sha, lights: red.map(l => l.number), incidents: release.incidents ?? [] } : null;
}

/**
 * The one documentation-path rule (D-200 docs-only landing; D-520 (5) documentation through a red live release), shared
 * by the queue gate and the picker so CI and the picker never disagree: anything under docs/ or app/docs/, the task
 * list, root Markdown, and Markdown directly in .github/.
 */
export function isDocumentPath(path) {
  if (typeof path !== "string" || path.length === 0) return false;
  if (path.startsWith("docs/") || path.startsWith("app/docs/")) return true;
  if (path.endsWith(".md") && !path.includes("/")) return true;
  if (!path.startsWith(".github/")) return false;
  const underGithub = path.slice(".github/".length);
  return underGithub.endsWith(".md") && !underGithub.includes("/");
}

/** True only for a known, non-empty list of paths that are all documentation. */
export const documentationOnly = paths => Array.isArray(paths) && paths.length > 0 && paths.every(isDocumentPath);

/**
 * D-520 (5), owner Dec 16 2026: while the live release is red, a pull request whose tip changes only documentation may
 * still land (an incident held every landing for 44 hours). Only paths the loader read on the exact tip count; unknown
 * or empty paths are not documentation. Runtime, switched-off code included, stays held except the registered fix.
 */
export function documentationLanding({ work, branches, prFacts }) {
  if (!work) return false;
  const facts = prFacts?.get?.(work);
  const tip = branches?.get?.(work)?.tipSha;
  return Boolean(facts && tip && facts.tipSha === tip) && documentationOnly(facts.paths);
}

// Only an explicit association in the authoritative main registry grants repair priority (auto-land reads it too, D-376).
export function releaseFixTasks(tasks, hold) {
  if (!hold) return [];
  return tasks.filter(task => {
    const note = String(task.note ?? "");
    const release = /^Fixes release: ([a-f0-9]{40})\s*$/m.exec(note)?.[1];
    const incident = /^Fixes incident: #([1-9][0-9]*)\s*$/m.exec(note)?.[1];
    return release === hold.sha || (incident && hold.incidents.includes(Number(incident)));
  }).map(task => task.id);
}

function pickWithin(input) {
  // D-315: a review or landing held by external provenance is passed over for this session (as --avoid would), so the
  // next eligible task is handed out instead of a WAIT; the held stage itself is never handed out or waived.
  const avoid = new Set(input.avoid ?? []);
  const releaseHold = releaseLandingHold(input.release);
  const repairIds = releaseFixTasks(input.tasks, releaseHold);
  const mainRedNow = ["red", "running-after-red"].includes(input.mainCi?.state);
  if (releaseHold && !input.only && !mainRedNow) {
    for (const id of repairIds) {
      if (avoid.has(id)) continue;
      const repair = pickWithin({ ...input, only: id });
      if (repair.task?.id === id && !repair.ahead?.length
        && ["build", "takeover", "green", "fix", "review", "land", "continue", "resync", "architect", "unblock"].includes(repair.kind)) return repair;
    }
  }
  const blocked = buildView({
    ...input, prCi: input.prCi ?? new Map(), mergedHeads: input.mergedHeads ?? new Map(),
    reports: input.reports ?? [], openPrs: input.openPrs ?? new Map(),
  });
  for (const row of blocked) {
    // A restricted pick keeps its target: the block's own gate is then the reason it is refused (PICKER-claim-task).
    if (row.task.id === input.only) continue;
    if (row.said?.status === "blocked" && row.said.evidence && (row.said.blockers ?? [row.said.who]).includes(input.claimant)) avoid.add(row.task.id);
  }
  let firstHeld = null;
  const mainRed = input.mainCi?.state === "red" || input.mainCi?.state === "running-after-red";
  // D-324: every pick handed out while main is red says so, and that nothing lands until main is green.
  const done = pick => {
    const result = pick.kind === "none" && firstHeld ? firstHeld : pick;
    return { ...result, ...(mainRed && result.task ? { mainRedNote: true } : {}),
      ...(releaseHold ? { releaseHold } : {}),
      ...(repairIds.includes(result.task?.id) || (releaseHold && (result.kind === "continue" ? result.of : result.kind) === "fix-main") ? { releaseFix: true } : {}) };
  };
  for (let attempt = 0; attempt < Math.max(25, input.tasks.length + 1); attempt++) {
    const pick = pickNextTaskLegacy({ ...input, avoid });
    const stage = pick.kind === "continue" ? pick.of : pick.kind;
    if (releaseHold && stage === "land" && !repairIds.includes(pick.task?.id)
      && !documentationLanding({ work: pick.work, branches: input.branches, prFacts: input.prFacts })) {
      const reason = `live release ${releaseHold.sha.slice(0, 8)} has red lights ${releaseHold.lights.join(", ")}; landings only are held except its registered fix and documentation-only pull requests (D-212, D-520 (5))`;
      if (input.only) return done({ kind: "ineligible", task: pick.task, reason });
      firstHeld ??= { kind: "wait", reason };
      avoid.add(pick.task.id);
      continue;
    }
    // D-324: a task whose claim or history names an external model route (D-311) can only be claimed with that
    // route: `scripts/next-task.mjs` refuses any other claim. Handing it to a session without one made that session
    // fail at the claim and be handed the same task on every retry, so it is passed over as --avoid would.
    if (MODEL_ROUTES_ENFORCED && pick.task && pick.kind !== "continue" && !input.provenance?.routeId && hasExternalHistory(input.branches, pick)) {
      const reason = `external provenance held: ${pick.task.id} can only be claimed with its qualified operator route`;
      if (input.only) return { kind: "ineligible", task: pick.task, reason };
      firstHeld ??= { kind: "wait", reason };
      avoid.add(pick.task.id);
      continue;
    }
    // D-370: no model dependency, so external provenance never holds a review or landing.
    if (!MODEL_ROUTES_ENFORCED || !["review", "land"].includes(stage) || !pick.task) return done(pick);
    const work = input.branches.get(pick.work || pick.task.branch);
    const lock = input.branches.get(reviewLockOf(pick.task));
    const resolved = resolveTaskProvenance({ taskId: pick.task.id, head: work?.tipSha,
      workMarkers: work?.markers ?? [], lockMarkers: lock?.markers ?? [],
      ...(input.provenance ?? {}), claimant: input.claimant, candidateRole: stage });
    if (!(resolved.active && (!resolved.ok || !resolved.candidate || [...resolved.builders, ...resolved.fixers].includes(resolved.candidate)))) return done(pick);
    const heldReason = `external provenance held: ${resolved.reason || "builder/fixer cannot review or land"}`;
    if (input.only) return { kind: "ineligible", task: pick.task, reason: heldReason };
    firstHeld ??= { kind: "wait", reason: heldReason };
    avoid.add(pick.task.id);
  }
  return firstHeld;
}

/** The picks that hand a session something to do; anything else is an answer (a wait, a stop, the CEO review, nothing). */
const WORK_KINDS = new Set(["build", "takeover", "fix-main", "review", "fix", "green", "land", "architect", "resync", "unblock", "continue"]);

/** PICKER-priority (D-509): every open row's level, judged against the board's own view of which rows are done. */
function levelsOf(view, { register = null, later = null, now = null }) {
  if (!priorityRules) return new Map();
  // D-986: a row awaiting its verification re-sync keeps its row's place in the queue (the D-202 resync lane).
  // D-942: a landed report whose assignment row is not done yet still takes its row's place in the queue for
  // its re-sync pick (the same ordering lane as a D-202 out-of-sync row), so it is not counted as done here.
  // D-1348: a batch-landed branch awaiting its verification re-sync keeps its row's place in the queue too.
  const doneIds = new Set(view.filter(v => v.done && v.mergedPrGap !== "merged-pr-not-done" && v.landedBranchGap !== "landed-branch-not-done" && v.reportGap !== "landed-report-not-done").map(v => v.task.id));
  return priorityRules.computePriorities({
    tasks: view.map(v => v.task), doneIds, register, later, now,
  });
}

/** The level and its rule on a pick that names a row. The red-main fix is P0 by definition; it is not a row. */
function withPriority(pick, levels) {
  if (!pick || !priorityRules) return pick;
  if ((pick.kind === "continue" ? pick.of : pick.kind) === "fix-main") return { ...pick, priority: { level: "P0", rule: "red main" } };
  const found = pick.task ? levels.get(pick.task.id) : null;
  return found ? { ...pick, priority: { level: found.level, rule: found.rule } } : pick;
}

/**
 * D-085: the one thing the next agent should do (D-083).
 *
 * PICKER-priority (D-509, owner, Dec 10 2026: "agents should always pick by priority only p0 then p1 then p2"; and,
 * to a second session the same day, "all agents should finish p0 tasks then only should go to p1 or p2 or the
 * next"). Every open row gets a level on this run (scripts/nextTaskPriority.mjs) and the highest level with eligible
 * work is handed out first:
 *
 * 1. Rows are judged in hand-out order, P0 first and list order inside a level, so a red or blocked row holds only
 *    rows ranked below it (D-109), never a row of a higher level that happens to sit lower in the list.
 * 2. Each level in turn is asked for its ready work. Inside a level the order of work kinds is unchanged: pending
 *    work ranked above your own, your own unfinished work, bug issues, then new builds (`pickWithin`).
 * 3. A lower level is handed out only when nothing above it is eligible: every row there is claimed, waiting on a
 *    dependency, out of sync or blocked.
 * 4. Work ahead of a hold (D-315, D-399, D-407) comes after every level's ready work, level by level, except that a
 *    held P0 row's build-ahead counts as P0.
 * 5. `--task` names one row and hands only that row, under the normal rules; the pick says the row's level.
 */
/**
 * PICKER-git-queue (coordinator, 22:57 22 Dec 2026): "the picker reads its task queue from GitHub over the API, so
 * when the allowance is gone every agent waits. Point that read at git instead, which costs nothing and cannot run
 * out." This is the degraded pick: it uses only what git already holds - the task list read from the list ref, the
 * branches and their claim markers from `git ls-remote`, the dependency rows in the list itself - and nothing from
 * GitHub's API. A claim it hands out is still pushed to origin, which is git and free.
 *
 * It is deliberately narrower than the real picker, because three things the real picker knows are missing here:
 * open pull requests, merged pull request heads and main's CI. A row whose branch is already on origin may be in
 * review, landed or abandoned, and git alone cannot tell those apart - so this pick only ever hands out a row with
 * no branch on origin at all, where none of those can be true. It never hands out a landing, a review, a takeover
 * or a fix-main, all of which need CI to judge. Order is tier then list order, since the level rules rank rows
 * against pull-request state that is not available here.
 */
// Match only GitHub's canonical merge subjects from this repository owner's branch. A match
// withholds a fresh build: it is not proof that the old PR delivered anything or met live acceptance.
export function gitOnlyMergedBranches(mergeSubjects, repo) {
  const owner = repo.split("/", 1)[0];
  const merged = new Set();
  for (const subject of mergeSubjects.split("\n")) {
    const match = /^Merge pull request #[1-9][0-9]* from ([^/\s]+)\/(agent\/[^\s]+)$/.exec(subject);
    if (match?.[1] === owner) merged.add(match[2]);
  }
  return merged;
}

export function pickGitOnly({ tasks, branches, mergedBranches = new Set(), avoid = new Set(), only = null }) {
  const done = new Set(tasks.filter(t => t.status === "done").map(t => t.id));
  const ordered = tasks
    .map((task, at) => ({ task, at }))
    .sort((a, b) => (a.task.tier ?? 9) - (b.task.tier ?? 9) || a.at - b.at)
    .map(entry => entry.task);
  const why = [];
  for (const task of ordered) {
    if (only && task.id !== only) continue;
    if (task.status !== "todo") { if (only) why.push(`${task.id} is ${task.status}, not open work`); continue; }
    if (avoid.has(task.id)) { if (only) why.push(`${task.id} is on this session's avoid list`); continue; }
    const waiting = (task.dependsOn ?? []).filter(id => !done.has(id));
    if (waiting.length) { if (only) why.push(`${task.id} waits on ${waiting.join(", ")}`); continue; }
    // A branch on origin means the row may be claimed, in review, landed or abandoned: git cannot tell which, so it
    // is not handed out as fresh work. Only a row nobody has pushed a branch for is safe to hand out here.
    if (task.branch && branches?.has?.(task.branch)) { if (only) why.push(`${task.id} already has ${task.branch} on origin`); continue; }
    if (mergedBranches.has(task.branch)) { if (only) why.push(`${task.id} has a merge for ${task.branch} in origin/main; verify the earlier work rather than starting a new build`); continue; }
    return {
      kind: "build",
      task,
      work: task.branch,
      gitOnly: true,
      reason: "GitHub is unreadable, so this pick comes from git alone: the task list, the branches and their claim markers, and main's merge history. " + `${task.id} has no branch on origin and no recorded merge from its exact branch. No PR or release state was verified`,
    };
  }
  return {
    kind: "none",
    gitOnly: true,
    reason: only
      ? `${only} cannot be handed out from git alone: ${why.join("; ") || "it is not open work"}`
      : "no fresh row found from git alone: open rows already have a branch or recorded merge, wait on a dependency, or are waiting on the owner",
  };
}

export function pickNextTask(input) {
  // D-509: without the rules module there are no levels, and list order is not the order the owner asked for
  // ("p0 then p1 then p2"). Refuse rather than hand out whatever the file happens to list first.
  if (!priorityRules) return {
    kind: "ineligible",
    reason: "the priority rules module scripts/nextTaskPriority.mjs did not load, so the picker cannot enforce P0 then P1 then P2 (D-509); restore that file and run this again",
  };
  const view = buildView({
    ...input, prCi: input.prCi ?? new Map(), mergedHeads: input.mergedHeads ?? new Map(),
    reports: input.reports ?? [], openPrs: input.openPrs ?? new Map(),
  });
  const levels = levelsOf(view, input);
  const ordered = { ...input, tasks: priorityRules.byPriority(input.tasks, levels) };
  const asked = [...(input.avoid ?? [])];
  const levelOf = id => levels.get(id)?.level ?? null;
  // D-509 (owner, Dec 21 2026: "No p0 then p1 then p2"): a row named with --task never beats the order. If any
  // level above it has work this session could claim now, the answer is that work, named, not the named row.
  if (input.only) {
    const named = ordered.tasks.find(t => t.id === input.only) ?? null;
    const namedLevel = levelOf(input.only);
    if (named && namedLevel) {
      // `only` must not travel into the higher-level probes, or every probe would answer about the named row again.
      const { only: _named, ...scoped } = ordered;
      for (const level of priorityRules.PRIORITY_LEVELS.slice(0, priorityRules.priorityRank(namedLevel))) {
        const avoid = new Set([...asked, ...[...levels.keys()].filter(id => levelOf(id) !== level)]);
        const higher = pickWithin({ ...scoped, avoid, noAhead: level !== "P0" });
        if (higher?.kind === "stop") return higher;
        // "Take X instead" must name work the session could start now. A row this same session already holds comes
        // back from the probe as its own unfinished work ("continue"), and telling a session to take a row it is
        // already holding is not an answer: it sent the build-ahead case back to NOT ELIGIBLE forever.
        const startableNow = higher && higher.kind !== "continue" && !higher.holds;
        if (startableNow && WORK_KINDS.has(higher.kind) && higher.task && higher.task.id !== input.only) {
          return {
            kind: "ineligible", task: named,
            reason: `${input.only} is ${namedLevel} work, and ${higher.task.id} is ${level} work that is claimable now; the picker hands out P0 then P1 then P2, so ${higher.task.id} comes first (D-509)`,
            takeInstead: { id: higher.task.id, level },
          };
        }
      }
    }
    return withPriority(pickWithin(ordered), levels);
  }
  const rankOf = id => priorityRules.priorityRank(levelOf(id));
  const present = new Set([...levels.values()].map(p => p.level));
  // What this session still holds, in list order. A higher level handed out first says so (D-085: it stays yours).
  const own = input.claimant
    ? ownWorkList(view, input.claimant, { register: input.register ?? null }).found.filter(h => h.kind === "continue" && h.task && !asked.includes(h.task.id))
    : [];
  const holding = pick => {
    if (pick.kind === "continue" || pick.holds || !pick.task) return pick;
    const held = own.find(h => rankOf(h.task.id) > rankOf(pick.task.id));
    return held ? { ...pick, holds: { id: held.task.id, branch: held.work ?? held.lock } } : pick;
  };
  for (const ahead of [false, true]) {
    for (const level of priorityRules.PRIORITY_LEVELS) {
      // A held P0 row's build-ahead counts as P0, so P0 is asked once, with it.
      if (!present.has(level) || (ahead && level === "P0")) continue;
      const avoid = new Set([...asked, ...[...levels.keys()].filter(id => levelOf(id) !== level)]);
      const pick = pickWithin({ ...ordered, avoid, noAhead: !ahead && level !== "P0" });
      if (pick?.kind === "stop") return pick;
      if (pick && WORK_KINDS.has(pick.kind)) return withPriority(holding(pick), levels);
      // Your own landing at this level waits for the landing slot: that wait is the answer, as it was, not lower work.
      if (pick?.kind === "wait" && pick.landing && own.find(h => levelOf(h.task.id) === level)?.of === "land") return pick;
    }
  }
  // Nothing to hand out: the honest answer over the whole queue (a wait, a stop, the CEO review or nothing to pick).
  return withPriority(pickWithin(ordered), levels);
}

/**
 * D-1031: what proves a row, or `unknown` when the row predates the field. Nothing here infers a proof from a status,
 * a merge or a note - a row without the field is unknown until someone records what they ran.
 */
export function verificationOf(task) {
  const v = task?.verification;
  if (!v || typeof v !== "object" || typeof v.proof !== "string" || !v.proof.trim()) return { status: "unknown" };
  return { status: "verified", proof: v.proof, kind: v.kind, at: v.at };
}

/** How many rows are verified, and how many are unknown, split by kind for the verified ones. */
export function verificationCounts(tasks) {
  const counts = { verified: 0, unknown: 0, kinds: Object.fromEntries(VERIFICATION_KINDS.map(k => [k, 0])) };
  for (const task of tasks ?? []) {
    const v = verificationOf(task);
    if (v.status === "verified") { counts.verified += 1; counts.kinds[v.kind] = (counts.kinds[v.kind] ?? 0) + 1; }
    else counts.unknown += 1;
  }
  return counts;
}
