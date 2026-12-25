#!/usr/bin/env node
/**
 * D-166: require a pull-request head to match a task branch or one of the
 * explicitly allowed repository maintenance branches before it can merge.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { bugIssueBranchMatches, eligibleBugIssue, isDocumentPath, parseBugIssueBranch, slugOf, tasksWithHeadRows } from "./nextTaskCore.mjs";
import { readGitOutput } from "./provenanceGitOutput.mjs";
import { readRowRegisterAt } from "./rowRegister.mjs";

// PROCESS-assignments-per-row (D-1267): the row register is docs/plans/rows/, one file per row.
const NO_ROW = "This branch matches no queue row. Nothing merges to main outside the queue (D-166). Register a row under docs/plans/rows/ with a docs-only pull request (any session may, D-200), or work on the row's own branch.";
const BUG_ISSUE_UNKNOWN = "queue-gate: the bug issue could not be verified as an open eligible issue; refusing this issue-fix branch.";
const git = args => readGitOutput(args);

/** The branch's own task list, so a row can travel with its code; an unreadable list is no rows. */
function headTasks() {
  try {
    const head = git(["rev-parse", "HEAD"]);
    return readRowRegisterAt(head)?.tasks ?? null;
  } catch {
    return null;
  }
}

function ensureOriginMainHistory() {
  try {
    git(["merge-base", "origin/main", "HEAD"]);
    return;
  } catch {
    // actions/checkout's default depth-one checkout may not include the base history.
    const shallow = git(["rev-parse", "--is-shallow-repository"]) === "true";
    const refspec = "+refs/heads/main:refs/remotes/origin/main";
    git(shallow
      ? ["fetch", "--no-tags", "--unshallow", "origin", refspec]
      : ["fetch", "--no-tags", "origin", refspec]);
    git(["merge-base", "origin/main", "HEAD"]);
  }
}

function knownTaskList(tasks) {
  return Array.isArray(tasks) && tasks.every(task =>
    task !== null && typeof task === "object" && !Array.isArray(task) &&
    typeof task.branch === "string" && task.branch.length > 0,
  );
}


const bugBranchNumber = branch => parseBugIssueBranch(branch)?.number ?? null;
const closingReference = (text, number) => new RegExp(`\\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\\s*(?:[: ]\\s*)?#${number}\\b`, "i").test(String(text ?? ""));
const nonClosingReference = (text, number) => new RegExp(`\\bRefs\\s+#${number}\\b`).test(String(text ?? ""));

/** D-418: issue branches need an exact live issue, stable branch slug and non-closing association. */
function bugIssueGate({ branch, issues, pullRequestBody, commitMessages = [], closingIssues = [] }) {
  const number = bugBranchNumber(branch);
  if (!number) return null;
  if (!Array.isArray(issues)) return BUG_ISSUE_UNKNOWN;
  const issue = issues.find(candidate => Number(candidate?.number) === Number(number) && !candidate?.pull_request);
  const eligibility = eligibleBugIssue(issue);
  if (!issue || issue.state !== "open" || !eligibility) return BUG_ISSUE_UNKNOWN;
  // PICKER-bug-post-fix-failure (D-512, D-548): the base branch or a fresh -r<k> round branch for this same live
  // issue and title slug; any other issue, slug or shape is refused.
  if (!bugIssueBranchMatches(branch, issue)) return `queue-gate: ${BUG_ISSUE_UNKNOWN.slice("queue-gate: ".length)} branch slug does not match issue #${number}.`;
  const messages = Array.isArray(commitMessages) ? commitMessages.join("\n") : String(commitMessages ?? "");
  if (!nonClosingReference(pullRequestBody, number)) return `queue-gate: issue branch ${branch} must use the exact non-closing reference Refs #${number}.`;
  if (closingReference(pullRequestBody, number) || closingReference(messages, number) || (Array.isArray(closingIssues) && closingIssues.includes(Number(number)))) {
    return `queue-gate: issue #${number} has a closing association; use Refs #${number} and leave it open until matching QA passes.`;
  }
  return null;
}

/** Pure rule function so every exception and denial can be tested without git or GitHub. */
export function queueGateViolation({ tasks, branch, changed, labels = [], issues = null, pullRequestBody = "", commitMessages = [], closingIssues = [] } = {}) {
  if (!knownTaskList(tasks) || typeof branch !== "string" || !Array.isArray(changed) ||
      !changed.every(path => typeof path === "string") || !Array.isArray(labels) ||
      !labels.every(label => typeof label === "string")) return null;

  const issueViolation = bugIssueGate({ branch, issues, pullRequestBody, commitMessages, closingIssues });
  if (issueViolation) return issueViolation;
  if (bugBranchNumber(branch)) return null;
  if (tasks.some(task => task.branch === branch)) return null;

  const markerBranch = /^agent\/(architect|review|heartbeat)\/([^/]+)$/.exec(branch);
  if (markerBranch && tasks.some(task => slugOf(task.branch) === markerBranch[2])) return null;

  // D-200: a docs-only change (decisions, packets, queue rows) lands from any session's branch, so no step waits for one model.
  if (changed.length > 0 && changed.every(isDocumentPath)) return null;
  if (branch.startsWith("dependabot/")) return null;
  if (labels.includes("owner-direct")) return null;

  return NO_ROW;
}

/** Warn only when the owner-direct label is what makes a PR pass. */
export function ownerDirectWarning(labels, pullRequestNumber) {
  if (!Array.isArray(labels) || !labels.includes("owner-direct")) return null;
  const pr = Number.isInteger(pullRequestNumber) && pullRequestNumber > 0
    ? `PR #${pullRequestNumber}`
    : "PR number unavailable";
  return `queue-gate: ${pr} passed with owner-direct; only the owner may apply this label.`;
}

function readPullRequestEvent() {
  const eventPath = process.env.GITHUB_EVENT_PATH;
  if (!eventPath) return { labels: [], pullRequestNumber: null, body: "" };

  const event = JSON.parse(readFileSync(eventPath, "utf8"));
  const pullRequest = event && typeof event === "object" ? event.pull_request : null;
  const rawLabels = Array.isArray(pullRequest?.labels) ? pullRequest.labels : [];
  const labels = rawLabels
    .map(label => label && typeof label.name === "string" ? label.name : null)
    .filter(Boolean);
  const pullRequestNumber = Number.isInteger(pullRequest?.number)
    ? pullRequest.number
    : Number.isInteger(event?.number) ? event.number : null;
  return { labels, pullRequestNumber, body: typeof pullRequest?.body === "string" ? pullRequest.body : "" };
}

function repositoryName() {
  if (typeof process.env.GITHUB_REPOSITORY === "string" && process.env.GITHUB_REPOSITORY.includes("/")) return process.env.GITHUB_REPOSITORY;
  const remote = git(["config", "--get", "remote.origin.url"]);
  const match = /github\.com[/:]([^/]+\/[^/.]+)(?:\.git)?$/.exec(remote);
  return match?.[1] ?? null;
}

function readIssueForGate(repo, number) {
  return JSON.parse(execFileSync("gh", ["api", `repos/${repo}/issues/${number}`], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }));
}

function readClosingIssuesForGate(repo, pullRequestNumber) {
  const [owner, name] = repo.split("/");
  const query = "query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){closingIssuesReferences(first:100){nodes{number}}}}}";
  const body = JSON.parse(execFileSync("gh", ["api", "graphql", "-f", `query=${query}`, "-F", `owner=${owner}`, "-F", `name=${name}`, "-F", `number=${pullRequestNumber}`], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }));
  return body?.data?.repository?.pullRequest?.closingIssuesReferences?.nodes?.map(node => Number(node?.number)).filter(Number.isSafeInteger) ?? [];
}

/** Run the gate in CI or locally; internal tool/data errors fail open with a warning. */
export function runQueueGate() {
  try {
    // This required check also runs after a merge on `main`. The gate is for PRs;
    // an already-completed push or manual run must not make main's own CI red.
    const eventName = process.env.GITHUB_EVENT_NAME;
    if (eventName && eventName !== "pull_request") return 0;

    // Founder instruction, 20 Dec 2026: speed, not gates. The queue row requirement is removed from the
    // merge path. This job stays and passes because it is a required status check: deleting it would leave
    // a required check that never reports, which blocks every merge forever. The rule functions below are
    // kept so nothing importing them breaks.
    console.log("queue-gate: the queue row requirement was removed on 20 Dec 2026 (founder: speed, not gates). Passing.");
    return 0;

    ensureOriginMainHistory();
    const assignments = JSON.parse(git(["show", `origin/main:${ASSIGNMENTS}`]));
    // QUEUE-row-on-branch: a row may arrive on this branch with its code (see tasksWithHeadRows).
    const tasks = tasksWithHeadRows(assignments?.tasks, headTasks());
    if (!knownTaskList(tasks)) {
      console.warn("queue-gate: origin/main task list has an unknown structure — not failing the branch.");
      return 0;
    }

    const branch = process.env.GITHUB_HEAD_REF || git(["rev-parse", "--abbrev-ref", "HEAD"]);
    // --no-renames: a file moved into docs/ must still count its old path, or it would pass as docs-only.
    const changed = git(["diff", "--name-only", "--no-renames", "origin/main...HEAD"]).split("\n").filter(Boolean);
    const event = readPullRequestEvent();
    const issueNumber = bugBranchNumber(branch);
    let repo = null;
    if (issueNumber) {
      try { repo = repositoryName(); }
      catch (error) {
        console.error(`${BUG_ISSUE_UNKNOWN} (${error instanceof Error ? error.message : String(error)})`);
        return 1;
      }
    }
    let issues = null;
    let closingIssues = [];
    if (issueNumber) {
      if (!repo) {
        console.error(BUG_ISSUE_UNKNOWN);
        return 1;
      }
      try {
        issues = [readIssueForGate(repo, issueNumber)];
        if (event.pullRequestNumber) closingIssues = readClosingIssuesForGate(repo, event.pullRequestNumber);
      } catch (error) {
        console.error(`${BUG_ISSUE_UNKNOWN} (${error instanceof Error ? error.message : String(error)})`);
        return 1;
      }
    }
    const commitMessages = issueNumber ? git(["log", "--format=%B", "origin/main..HEAD"]) : [];
    const violation = queueGateViolation({ tasks, branch, changed, labels: event.labels, issues, pullRequestBody: event.body, commitMessages, closingIssues });

    if (event.labels.includes("owner-direct") && violation === null) {
      const withoutOwnerDirect = queueGateViolation({ tasks, branch, changed, labels: event.labels.filter(label => label !== "owner-direct"), issues, pullRequestBody: event.body, commitMessages, closingIssues });
      if (withoutOwnerDirect !== null) console.warn(ownerDirectWarning(event.labels, event.pullRequestNumber));
    }
    if (violation) {
      console.error(violation);
      return 1;
    }
    return 0;
  } catch (error) {
    console.error(`queue-gate: could not run (${error instanceof Error ? error.message : String(error)}) — not failing the branch.`);
    return 0;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = runQueueGate();
}
