#!/usr/bin/env node
/**
 * CI-architect-real-checks (#748/#752): decide whether a pull request changed
 * anything, from the complete diff between the SHAs the event pinned.
 *
 * Why this exists. `ci.yml` used to skip its three required jobs for every
 * branch under `agent/reports/`, `agent/review/`, `agent/heartbeat/` and
 * `agent/architect/`. True marker branches are empty commits and need no
 * checks, but substantive architect packet pull requests share that prefix:
 * PR #752 and PR #764 merged with all three required jobs skipped, and GitHub
 * counts a skipped required job as passed. The rule is now the diff, never the
 * branch name.
 *
 * H1 (owner source review, Oct 28). The first correction moved the skip to a
 * job-level `if:` that read the event's `changed_files`/`additions`/`deletions`
 * counts. That left the same hole one level up: if those counts wrongly said
 * zero for a non-empty diff, the job never started and no classifier step ran.
 * The required jobs now always start. This script runs inside each of them and
 * is the only thing that may grant an empty fast path, so a wrong count cannot
 * buy a green job that ran no real step. A count that claims empty next to a
 * pinned diff that is not empty is a contradiction, and it fails the job red.
 *
 * The rule, in one line: exactly zero changed files at the pinned base and head,
 * read from a real merge base, on a pull request against the default branch, is
 * the only fast path; every other answer, including "I could not read it", runs
 * the full required steps.
 *
 * Two independent reads must agree before an empty answer is trusted:
 * `git diff --name-only` gives the file list, and `git diff --quiet` gives the
 * tree comparison as an exit code. A truncated or malformed list next to a
 * differing tree, or a file list next to an identical tree, is a contradiction
 * and is treated as substantive. Nothing here reads a pull request's title,
 * message, labels or branch, and nothing reads the pull-request files API, so
 * a 403, 404, 422, 5xx, rate limit, timeout, non-JSON body, missing page or a
 * capped list can never become an empty list.
 *
 * L1 (owner source review). Only a merge-base comparison may answer "empty".
 * Comparing the two pinned commits directly is a weaker question: if the base
 * and the head each made the same change on their own, that pair is empty while
 * the pull request is not. The workflow deepens the fetch until a merge base
 * resolves, and a shallow read that cannot resolve one is substantive here, so
 * the fallback can no longer produce a green fast path on a real change.
 *
 * M1 (owner source review). Only a pull request whose base is the repository's
 * default branch may take the fast path. A head that is empty against a twin
 * non-default base can still be substantive against `main`, and a retarget is
 * then a fresh `pull_request` run that decides again from its own pinned pair.
 *
 * CI-docs-light (D-542 (8), docs/plans/CI-speed-dec17.md). A second, separate
 * answer: `docs_only=true` lets the build job and the component shards skip
 * their heavy steps, while typecheck and the script tests still run. It is
 * granted only after every guarantee above has already held for a NON-empty
 * diff: a pull request event, two pinned SHAs, both reads succeeded and agree,
 * the read came from a real merge base (L1), the base is the default branch
 * (M1) and the event counts did not contradict the diff (H1). Then every
 * changed path must pass `isDocsOnlyPath`, an ALLOW-list (never a deny-list):
 * the queue file, documentation-type files under `docs/`, and Markdown at the
 * root or under `design/` or `research/`. One path outside it, one path that is
 * not a plain repository path, or one entry that is not a string runs the full
 * suite. `--no-renames` already reports both sides of a move, so code moved
 * into `docs/` still names its old path.
 *
 * CI-main-tip-is-measured (25 Dec 2026, owner decision). The docs-light answer
 * is a pull-request answer only. A push to main is still read from its own
 * before/after pair, but it is never lightened: the release gate ships a tip
 * only when that tip's own CI ran the suites, or when the nearest ancestor that
 * did has nothing but documentation since. A lightened tip therefore has no
 * evidence of its own and stalls every deploy behind the next code merge - two
 * catch-ups refused that way on 25 Dec 2026 (Deploy API runs 51811523655 and
 * 51814071299). The cost is the full suite on docs-only merges to main; the
 * benefit is that the gate stops refusing a tip nobody measured.
 */
import { readGitOutput } from "./provenanceGitOutput.mjs";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** A pinned commit id: 40 or 64 lowercase hex characters. A branch name is not a SHA. */
const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** The diff options every read uses: no rename detection, and no filter a pull request could define. */
const DIFF_OPTIONS = ["--no-renames", "--no-textconv", "--no-ext-diff"];

/** The only comparison mode that may answer "empty": the pull request's own merge-base range. */
export const TRUSTED_MODE = "merge-base";

/**
 * CI-docs-light: the row register is docs/plans/rows/*.json (PROCESS-assignments-per-row, D-1267), which the
 * docs/ + json rule below already classifies as documentation; no separate queue-file exception is needed.
 */

/** One path segment: plain characters only, never empty, never `.`/`..`, never a hidden name. */
const PLAIN_SEGMENT = /^[A-Za-z0-9_@+-][A-Za-z0-9._@+-]*$/;
const MAX_PATH_LENGTH = 1024;
const MAX_PATH_DEPTH = 32;
/** File types under `docs/` that no build, bundle, install or test runner executes. */
const DOCS_EXTENSIONS = new Set(["md", "json", "png", "jpg", "jpeg", "webp", "gif", "txt"]);
/** A package manifest is install input wherever it sits, so it is never documentation. */
const INSTALL_MANIFESTS = new Set(["package.json", "package-lock.json"]);
/** Top-level folders where Markdown, and only Markdown, is documentation. */
const MARKDOWN_FOLDERS = new Set(["design", "research"]);

/**
 * CI-docs-light: is this one changed path documentation? An allow-list; any
 * value that is not a plain repository path (absolute, `..`, `.`, empty or
 * hidden segments, spaces, quotes, backslashes, git's quoted non-ASCII form,
 * control characters, oversized) is not.
 */
export function isDocsOnlyPath(file) {
  if (typeof file !== "string" || file.length === 0 || file.length > MAX_PATH_LENGTH) return false;
  const segments = file.split("/");
  if (segments.length > MAX_PATH_DEPTH || !segments.every((segment) => PLAIN_SEGMENT.test(segment))) return false;
  const name = segments[segments.length - 1];
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return false;
  const extension = name.slice(dot + 1);
  if (segments[0] === "docs" && segments.length >= 2) return DOCS_EXTENSIONS.has(extension) && !INSTALL_MANIFESTS.has(name);
  if (extension !== "md") return false;
  return segments.length === 1 || MARKDOWN_FOLDERS.has(segments[0]);
}

/** A pinned commit id, or null when the value is not one. */
export function parseSha(value) {
  return typeof value === "string" && SHA.test(value) ? value : null;
}

/**
 * Packet E3: a changed-file count is only a count when it is the number zero.
 * The string "0", null, a negative number and NaN are all "not empty".
 */
export function fastPathFromCount(value) {
  return typeof value === "number" && Number.isInteger(value) && value === 0;
}

/** A workflow boolean arrives as the string `true`; anything else is not a yes. */
function isTrue(value) {
  return value === true || value === "true";
}

/** One line, no newlines: this text reaches a workflow output and a log line. */
function describe(error) {
  const status = error && typeof error.status === "number" ? ` (exit ${error.status})` : "";
  const message = error instanceof Error ? error.message : String(error);
  return `${message.split("\n")[0]}${status}`.replace(/\s+/g, " ").trim();
}

/**
 * Read the complete changed-file list between two pinned commits.
 *
 * The preferred range is the merge base, which is what the pull request itself
 * changed. When the checkout is too shallow to resolve one, the two pinned
 * commits are still compared so the caller has a file list, but the result is
 * marked `pinned-pair`: it can be empty for a pull request that is not (L1), so
 * `decide` never accepts an empty answer from it. `ci.yml` deepens the fetch
 * first, so a genuine marker still reaches a merge base.
 */
export function readGitDiff(base, head, run) {
  const git = run;
  let pair = null;
  let mode = "pinned-pair";
  try {
    const mergeBase = String(git(["merge-base", base, head]) ?? "").trim();
    if (SHA.test(mergeBase)) {
      pair = [`${mergeBase}..${head}`];
      mode = TRUSTED_MODE;
    }
  } catch {
    // A shallow checkout has no common history. Fall through to the pinned pair.
  }
  if (pair === null) pair = [base, head];

  try {
    const names = String(git(["diff", ...DIFF_OPTIONS, "--name-only", ...pair]) ?? "");
    const files = names
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    let identical;
    try {
      git(["diff", ...DIFF_OPTIONS, "--quiet", ...pair]);
      identical = true;
    } catch (error) {
      if (!error || error.status !== 1) return { ok: false, reason: `the second diff read failed: ${describe(error)}` };
      identical = false;
    }
    return { ok: true, files, identical, mode };
  } catch (error) {
    return { ok: false, reason: `git could not read the diff: ${describe(error)}` };
  }
}

function substantive(reason, changedFiles = null, mode = null) {
  return { markerOnly: false, docsOnly: false, contradiction: false, reason, changedFiles, mode };
}

/** The event's own counts said zero, but the pinned diff says otherwise. That is a red job, not a full run. */
function contradiction(reason, changedFiles, mode = null) {
  return { markerOnly: false, docsOnly: false, contradiction: true, reason, changedFiles, mode };
}

/**
 * The whole rule, with no I/O: a verdict for one pinned pair of commits.
 * `diff` is a read result: `{ ok: true, files, identical, mode }` or `{ ok: false, reason }`.
 * `eventClaimedEmpty` is the workflow's own evaluation of the event counts.
 * `baseIsDefaultBranch` is true only for a pull request opened against `main`.
 */
export function decide({ eventName, base, head, diff, eventClaimedEmpty = false, baseIsDefaultBranch = false, pushIsMain = false } = {}) {
  const mode = diff && typeof diff.mode === "string" ? diff.mode : null;
  // CI-main-tip-is-measured (25 Dec 2026): a push to main is read from its own before/after pair, and that
  // read never lightens. A lightened tip has no suite evidence of its own, and the release gate ships a tip
  // only when its own CI ran the suites or its nearest measured ancestor has nothing but documentation since -
  // so a docs-only merge stalled every deploy behind the next code merge (Deploy API runs 51811523655 and
  // 51814071299, 25 Dec 2026). The read itself is unchanged, and no other push, dispatch or re-run qualifies.
  // Pull request selection is untouched: there the author is present and the read saves a cycle on work that
  // is not shipped yet.
  if (eventName === "push") {
    if (!isTrue(pushIsMain)) return substantive("not a pull request, and not a push to main: every other push, dispatch and re-run runs the full required steps");
    const pushBase = parseSha(base);
    const pushHead = parseSha(head);
    if (!pushBase || !pushHead) return substantive("the push's before or after is not a pinned commit SHA");
    // A zero `before` is git's "no parent" (a created ref), not a commit this push changed anything from.
    if (/^0+$/.test(pushBase)) return substantive("the push's before is the all-zero commit, so it names no parent to compare against");
    if (pushBase === pushHead) return substantive("the push's before and after are the same commit");
    if (!diff || diff.ok !== true || !Array.isArray(diff.files) || typeof diff.identical !== "boolean") {
      return substantive(`the push diff could not be read: ${(diff && diff.reason) || "no result from the reader"}`);
    }
    const pushFiles = diff.files.filter((file) => typeof file === "string" && file.trim() !== "");
    if (pushFiles.length === 0 || pushFiles.length !== diff.files.length || diff.identical) {
      return substantive("the push diff is empty or its two reads disagree, so it is not trusted as documentation only");
    }
    // CI-main-tip-is-measured (25 Dec 2026): documentation or not, a push to main runs the full suite. The
    // allow-list still answers for pull requests; on main the suite is the evidence the release gate needs.
    return substantive(
      `${pushFiles.length} file(s) changed on a push to main: a push to main always runs the full suite, because the release gate needs the tip's own suite evidence`,
      pushFiles.length,
      mode,
    );
  }
  if (eventName !== "pull_request") {
    return substantive("not a pull request event: every push, dispatch and re-run runs the full required steps");
  }
  const pinnedBase = parseSha(base);
  const pinnedHead = parseSha(head);
  if (!pinnedBase || !pinnedHead) return substantive("base or head is not a pinned commit SHA");
  if (pinnedBase === pinnedHead) return substantive("base and head are the same commit");
  if (!diff || diff.ok !== true || !Array.isArray(diff.files) || typeof diff.identical !== "boolean") {
    return substantive(`the diff could not be read: ${(diff && diff.reason) || "no result from the reader"}`);
  }
  const files = diff.files.filter((file) => typeof file === "string" && file.trim() !== "");
  const empty = files.length === 0;
  if (empty !== diff.identical) {
    return substantive("the two diff reads disagree, so the file list is not trusted");
  }
  // H1: the counts claimed nothing changed while the pinned diff proves otherwise.
  if (!empty && isTrue(eventClaimedEmpty)) {
    return contradiction(
      `the event reported no change, but ${files.length} file(s) differ between the pinned base and head`,
      files.length,
      mode,
    );
  }
  if (!empty) {
    // CI-docs-light: the light path needs the same trusted read an empty answer
    // needs (L1, M1), and every raw entry - not the filtered list - on the allow-list.
    const docsOnly =
      mode === TRUSTED_MODE &&
      isTrue(baseIsDefaultBranch) &&
      diff.files.length === files.length &&
      diff.files.every((file) => isDocsOnlyPath(file));
    if (docsOnly) {
      return {
        markerOnly: false,
        docsOnly: true,
        contradiction: false,
        reason: `${files.length} file(s) changed, every one of them documentation on the allow-list`,
        changedFiles: files.length,
        mode,
      };
    }
    return substantive(`${files.length} file(s) changed between the pinned base and head`, files.length, mode);
  }
  // L1: an empty pinned pair is not proof that the pull request is empty.
  if (mode !== TRUSTED_MODE) {
    return substantive("no merge base resolved, so an empty pinned pair cannot prove the pull request is empty");
  }
  // M1: an empty diff against a non-default base says nothing about the default branch.
  if (!isTrue(baseIsDefaultBranch)) {
    return substantive("the base is not the default branch, so an empty diff here is not an empty change to main");
  }
  return { markerOnly: true, docsOnly: false, contradiction: false, reason: "no file changed between the pinned base and head", changedFiles: 0, mode };
}

/** `git`, throwing on a non-zero exit with `status` set, so `readGitDiff` can tell 1 from a failure. */
function gitRun(args) {
  return readGitOutput(args, { trim: false });
}

/** The test files outside `scripts/` that `vitest.config.ts` includes. */
const NON_SCRIPT_TEST_FILE = /^(?:server\/.+\.(?:test|spec)\.ts|shared\/.+\.test\.ts|client\/src\/.+\.test\.tsx?)$/;
/** A test that reads files from disk. */
const READS_FILES = /\b(?:readFileSync|readFile|readdirSync|readdir|createReadStream|openSync)\b|new URL\(/;
/** ...and names a doc: a Markdown file or the `docs` folder. */
const NAMES_A_DOC = /\.md\b|\bdocs\b/;

/**
 * CI-docs-light: the tests the light path runs. `scripts/` (every script test:
 * the decision register, the queue and the workflow pins) comes first, then
 * every test outside it that reads files and names a doc, so a docs change that
 * breaks a pin such as `shared/groupPlan.test.ts` (it reads a docs DDL) still
 * fails before it lands. It is a deliberate superset: a test that cannot be read
 * is kept, never dropped.
 */
export function selectDocsLightTests(files, read) {
  const selected = [];
  for (const file of files) {
    if (typeof file !== "string" || !NON_SCRIPT_TEST_FILE.test(file)) continue;
    let source;
    try {
      source = String(read(file));
    } catch {
      selected.push(file);
      continue;
    }
    if (READS_FILES.test(source) && NAMES_A_DOC.test(source)) selected.push(file);
  }
  return ["scripts/", ...[...new Set(selected)].sort()];
}

/** Map a workflow environment onto the rule. An absent environment is substantive, never a crash. */
export function classify(env = {}, read = readGitDiff) {
  const source = env ?? {};
  const eventName = typeof source.GITHUB_EVENT_NAME === "string" ? source.GITHUB_EVENT_NAME : "";
  const eventClaimedEmpty = isTrue(source.EVENT_CLAIMED_EMPTY);
  const baseIsDefaultBranch = isTrue(source.BASE_IS_DEFAULT_BRANCH);
  const pushIsMain = isTrue(source.PUSH_IS_MAIN);
  // CI-main-tip-is-measured: a push to main is read from its own before/after pair, and it is never lightened.
  // The pull request pair keeps its own names, so nothing about that read changed.
  const isPush = eventName === "push";
  const rawBase = isPush ? source.PUSH_BASE_SHA : source.BASE_SHA;
  const rawHead = isPush ? source.PUSH_HEAD_SHA : source.HEAD_SHA;
  const base = parseSha(rawBase);
  const head = parseSha(rawHead);
  const readable = eventName === "pull_request" || (isPush && pushIsMain);
  if (!readable || !base || !head || base === head) {
    return decide({ eventName, base: rawBase, head: rawHead, diff: { ok: false, reason: "not read" }, eventClaimedEmpty, baseIsDefaultBranch, pushIsMain });
  }
  let diff;
  try {
    diff = read(base, head, gitRun);
  } catch (error) {
    diff = { ok: false, reason: describe(error) };
  }
  return decide({ eventName, base, head, diff, eventClaimedEmpty, baseIsDefaultBranch, pushIsMain });
}

/**
 * The workflow entry point. Prints only `key=value` lines on stdout, so
 * `>> "$GITHUB_OUTPUT"` stays valid; everything human goes to stderr.
 *
 * Exit 0 means "decided": `marker_only=true` grants the fast path,
 * `docs_only=true` the docs-light path (CI-docs-light), and both `false` run
 * the full steps. Exit 1 is reserved for H1's contradiction - the event said
 * nothing changed and the pinned diff says otherwise - so the required job goes
 * red instead of passing on a false empty.
 */
export function runCli(argv = [], env = process.env, read = readGitDiff, write = (chunk) => process.stdout.write(chunk)) {
  if (argv.includes("--docs-light-tests")) {
    // CI-docs-light: one test filter per line for the light Vitest step. Any
    // failure exits 1, so that step goes red instead of running fewer tests.
    try {
      const tracked = readGitOutput(["ls-files", "-z"], { trim: false }).split("\0").filter(Boolean);
      write(`${selectDocsLightTests(tracked, (file) => readFileSync(file, "utf8")).join("\n")}\n`);
      return 0;
    } catch (error) {
      process.stderr.write(`classify-ci-change: could not list the docs-light tests: ${describe(error)}\n`);
      return 1;
    }
  }
  const verdict = classify(env, read);
  const changed = typeof verdict.changedFiles === "number" ? String(verdict.changedFiles) : "unknown";
  const mode = typeof verdict.mode === "string" ? verdict.mode : "unread";
  write(
    [
      `marker_only=${verdict.markerOnly ? "true" : "false"}`,
      `docs_only=${verdict.docsOnly ? "true" : "false"}`,
      `contradiction=${verdict.contradiction ? "true" : "false"}`,
      `mode=${mode}`,
      `reason=${verdict.reason.replace(/\s+/g, " ").trim()}`,
      `changed_files=${changed}`,
      "",
    ].join("\n"),
  );
  process.stderr.write(
    `classify-ci-change: ${verdict.contradiction ? "contradiction" : verdict.markerOnly ? "marker" : verdict.docsOnly ? "docs-light" : "substantive"} - ${verdict.reason}\n`,
  );
  if (verdict.contradiction) {
    process.stderr.write(
      "classify-ci-change: the event reported an empty diff and the pinned diff is not empty, so this required job fails rather than passing without real steps.\n",
    );
    return 1;
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = runCli(process.argv.slice(2));
}
