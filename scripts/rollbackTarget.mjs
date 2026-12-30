#!/usr/bin/env node
// REL-rollback-skew (D-212): the SHA rules for the web half of a deliberate recovery and for
// keeping the web from running ahead of its API.
//
//   node scripts/rollbackTarget.mjs web-gate     # rollback.yml rollback-web: a deliberate, green older web target
//   node scripts/rollbackTarget.mjs verify-web   # rollback.yml rollback-web: the build Cloudflare serves is the target
//   node scripts/rollbackTarget.mjs wait-api     # deploy-pages.yml: wait until the live API runs this SHA or a descendant
//   node scripts/rollbackTarget.mjs web-target   # deploy-pages.yml: the commit to deploy - the web's own newest green main commit
//   node scripts/rollbackTarget.mjs api-wait-needed # deploy-pages.yml: wait for the API only when the diff touches an API runtime path
//
// web-gate passes only when the request names the web (web or all), gives the full target
// SHA twice and a reason, the target is on main, and every CI run of the target on main
// (push or dispatch) succeeded in its newest attempt with the three required jobs, the same
// CI rule scripts/require-green-release.mjs applies (its ciVerdict and releaseRuns are
// reused, never copied). A target equal to the live web SHA is accepted, so REL-self-heal
// can redeploy the live release. It runs from the workflow's own trusted commit.
//
// verify-web reads the commit of the Pages project's canonical (production) deployment from
// the Cloudflare API and the git-commit meta tag the live site serves, and fails loudly when
// either is not the target. It never deploys, so a mismatch leaves the live web as it is.
//
// wait-api polls /api/health/ready until its commitSha is this SHA or a descendant of it
// (`git merge-base --is-ancestor <sha> <live>`; a queued Deploy API run can be cancelled by a
// newer push, so this exact SHA may never be served). Only a 200 answer whose state is "ready"
// proves the live API runs a release: a 503 (validating or failed), a 401, an HTML body or a
// body without a full SHA names no verified release, so it is "not yet", never convergence.
// After RELEASE_API_WAIT_MINUTES (12) it gives up, writes converged=true|false to GITHUB_OUTPUT
// and exits 1: the caller must not deploy the web over an API it could not verify (D-212; the
// web never runs ahead of its API). Fail-closed is the rule for this row.
//
// It needs no packages, so it runs before `pnpm install`.
import { appendFileSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { RELEASE_BRANCH, ciVerdict, releaseRuns, gitHubClient } from "./require-green-release.mjs";
import { apiPathsOf } from "./deployApiCatchUp.mjs";
import { matchesAnyPath } from "./deployWebCatchUp.mjs";
import { gapLine, journeyTestedMainTarget } from "./releaseTarget.mjs";

export const WEB_SYSTEMS = Object.freeze(["web", "all"]);
export const PAGES_PROJECT = "skipwait";
export const LIVE_SITE = process.env.LIVE_SITE_URL || "https://skipwait.me";
const FULL_SHA = /^[0-9a-f]{40}$/;
const MAX_REASON = 500;
const MAX_API_ERRORS = 5;

/**
 * DEPLOY-web-read-retry (29 Dec 2026): one retry, and only for a timeout.
 *
 * Deploy Web run 52389589420 refused at 21:32:33Z with "WEB TARGET REFUSED: The operation was aborted due to
 * timeout", 20.8s into a step whose first act is to read the live page. One 20s ceiling, one slow answer, and
 * the web half stayed a commit behind until a human dispatched it by hand. A read that takes 20 seconds is a
 * hung read, but abandoning the whole deploy on one of them is the wrong trade: a single retry tells "slow"
 * apart from "dead" for 20 more seconds, on the path that was already going to fail. A non-timeout error is
 * never retried, and a second timeout still refuses the deploy, so fail closed stays the rule.
 */
export function isTimeoutError(error) {
  const name = error instanceof Error ? error.name : "";
  const message = error instanceof Error ? error.message : String(error ?? "");
  return name === "TimeoutError" || name === "AbortError" || /aborted due to timeout|timed out/i.test(message);
}

/** Read once; on a timeout, read once more. Anything else is thrown at once. */
export async function readWithOneRetry(read, { onRetry = () => {} } = {}) {
  try {
    return await read();
  } catch (error) {
    if (!isTimeoutError(error)) throw error;
    onRetry(error);
    return read();
  }
}

/**
 * DEPLOY-web-target-503-retry (D-212, incident #4462): the live API answers HTTP 503 from /api/health/ready while
 * its container starts or the schema reconcile validates, so one 503 read is not proof the API cannot be reached.
 * DEPLOY-web-target-5xx-retry (D-140000, incident #7017): a single transient HTTP 5xx (500, 502, 504, ...) from the
 * same health read is the same edge/container answer during a rollout and is retried the same way.
 * Read the health answer up to `attempts` times, `intervalMs` apart (6 attempts over 15 s by default), retrying
 * only a 5xx. A 401, a non-ready 200 or a missing SHA still refuses at once, and a persistent 5xx refuses after
 * the bound with the same message. Fail closed stays the rule: no target is written without a ready release.
 */
export async function readLiveApiWithRetry({ read, attempts = 6, intervalMs = 3_000, sleep = sleepMs, onRetry = () => {} } = {}) {
  for (let attempt = 1; ; attempt++) {
    const { status, body } = await read();
    try {
      return liveApiCommit({ status, body });
    } catch (error) {
      if (!((status === 503 || status >= 500) && attempt < attempts)) throw error;
      onRetry(error, attempt, attempts);
      await sleep(intervalMs);
    }
  }
}

/** Why a web recovery request is not a deliberate, well-formed one, or null. */
export function webRecoveryProblem({ system, commit, confirm, reason } = {}) {
  if (!WEB_SYSTEMS.includes(system)) return `the web recovery runs only for target web or all (got "${system ?? ""}")`;
  if (!FULL_SHA.test(commit ?? "")) return "the recovery commit must be a full 40-character lowercase SHA from main";
  if (confirm !== commit) return "the confirmation does not repeat the recovery commit exactly";
  const why = String(reason ?? "").trim();
  if (!why) return "a recovery needs a reason";
  if (why.length > MAX_REASON) return `the reason is longer than ${MAX_REASON} characters`;
  return null;
}

/** Why this workflow run may not recover the web at all, or null. */
export function webContextProblem({ ref, event }) {
  if (event !== "workflow_dispatch") return `a recovery runs only from a manual dispatch of ${RELEASE_BRANCH}, never from a ${event ?? ""} run`;
  if (ref !== `refs/heads/${RELEASE_BRANCH}`) return `a recovery runs from ${RELEASE_BRANCH} only; this run is on ${ref ?? ""}`;
  return null;
}

/** One look at GitHub: green only when the target is on main and its own main CI passed. */
export async function evaluateWebTarget({ gh, sha }) {
  const line = await gh.compare(sha, RELEASE_BRANCH);
  const onMain = line.status === "identical" || (line.status === "ahead" && line.behind_by === 0);
  if (!onMain) return { state: "red", reason: `${sha} is not on ${RELEASE_BRANCH} (compare: ${line.status})` };
  const runs = await gh.ciRuns(sha);
  const jobsByRun = new Map();
  for (const r of releaseRuns(sha, runs)) if (r.status === "completed" && r.conclusion === "success") jobsByRun.set(r.id, await gh.ciJobs(r.id));
  return ciVerdict({ sha, runs, jobsByRun });
}

/** The web recovery gate: { ok, reason }. Never waits for CI (an older target's CI is finished); only GitHub errors are retried. */
export async function runWebGate({ gh, intent, ref, event, sleep = async () => {}, intervalMs = 30_000 }) {
  const problem = webRecoveryProblem(intent) ?? webContextProblem({ ref, event });
  if (problem) return { ok: false, reason: problem };
  for (let errors = 1; ; errors++) {
    try {
      const verdict = await evaluateWebTarget({ gh, sha: intent.commit });
      if (verdict.state === "green") return { ok: true, reason: verdict.reason };
      return { ok: false, reason: `${verdict.reason}; a recovery target needs its own main CI finished and green` };
    } catch (error) {
      const reason = `GitHub API error: ${error instanceof Error ? error.message : String(error)}`;
      if (errors >= MAX_API_ERRORS) return { ok: false, reason: `${reason} (${errors} attempts in a row)` };
      await sleep(intervalMs);
    }
  }
}

/** Why the deployment Cloudflare serves is not the target, or null. */
export function deployedCommitProblem({ deployed, expected }) {
  if (!FULL_SHA.test(expected ?? "")) return `no full target SHA to verify (got "${expected ?? ""}")`;
  if (typeof deployed !== "string" || !deployed) return "Cloudflare reports no commit for the production deployment";
  if (deployed !== expected) return `Cloudflare's production deployment is ${deployed}, not the target ${expected}`;
  return null;
}

/** The git-commit meta tag of a page, or null. */
export function pageCommit(html) {
  const m = /<meta\s+name="git-commit"\s+content="([0-9a-f]{7,40})"/.exec(String(html ?? ""));
  return m ? m[1] : null;
}

/** The commit of the Pages project's canonical (production) deployment, read from the Cloudflare API. */
export async function cloudflareCanonicalCommit({ accountId, token, project = PAGES_PROJECT, fetchImpl = fetch }) {
  const res = await fetchImpl(`https://api.cloudflare.com/client/v4/accounts/${accountId}/pages/projects/${project}`, {
    headers: { authorization: `Bearer ${token}`, accept: "application/json" },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`Cloudflare API HTTP ${res.status} for the Pages project`);
  const body = await res.json();
  if (body?.success !== true) throw new Error("Cloudflare API answered without success for the Pages project");
  const hash = body?.result?.canonical_deployment?.deployment_trigger?.metadata?.commit_hash;
  return typeof hash === "string" && hash ? hash : null;
}

/** verify-web: { ok, reason }. Reads only; a mismatch never triggers another deploy. */
export async function verifyWeb({ expected, readCanonical, readPage, attempts = 10, sleep = async () => {}, intervalMs = 15_000 }) {
  let last = "not checked";
  for (let i = 1; i <= attempts; i++) {
    try {
      const problem = deployedCommitProblem({ deployed: await readCanonical(), expected });
      if (problem) last = problem;
      else {
        const live = pageCommit(await readPage());
        if (live === expected) return { ok: true, reason: `Cloudflare's production deployment and ${LIVE_SITE} both carry ${expected}` };
        last = `Cloudflare reports ${expected}, but ${LIVE_SITE} serves ${live ?? "no git-commit meta tag"}`;
      }
    } catch (error) {
      last = error instanceof Error ? error.message : String(error);
    }
    if (i < attempts) await sleep(intervalMs);
  }
  return { ok: false, reason: `${last}; the web recovery did not put the target live. Nothing else was deployed` };
}

/** The live API commit from a /api/health/ready answer; throws unless that answer proves a ready release. */
export function liveApiCommit({ status, body } = {}) {
  if (status !== 200) throw new Error(`the health endpoint answered HTTP ${status}`);
  const state = body?.state;
  if (state !== "ready") throw new Error(`the API reports "${typeof state === "string" && state ? state : "no state"}", not ready`);
  const sha = typeof body?.commitSha === "string" ? body.commitSha.trim() : "";
  if (!FULL_SHA.test(sha)) throw new Error("the health endpoint reports no full commit SHA");
  return sha;
}

/** Whether the live API runs sha or a commit that descends from it. isAncestor(a, b) is `git merge-base --is-ancestor a b`. */
export function apiConverged({ sha, live, isAncestor }) {
  if (!FULL_SHA.test(sha ?? "") || !FULL_SHA.test(live ?? "")) return false;
  if (live === sha) return true;
  try { return isAncestor(sha, live) === true; } catch { return false; }
}

/**
 * web-target: the commit a Pages run should deploy.
 *
 * DEPLOY-web-own-target (D-1312, issue #5774): the web targets its own newest green merge, not the commit the
 * live API serves. Under REL-web-follows-api (D-212, 21 Dec 2026) a client-only merge started no Deploy API run,
 * so the web target stayed on the previous API commit and a merged fix reached nobody until some later
 * API-path merge shipped (measured: the served build 40 commits behind main). The target is now read exactly
 * as deploy-api.yml's resolve-target and deployWebCatchUp.mjs resolve theirs: the first run's head_sha of
 * `GET /repos/{repo}/actions/workflows/ci.yml/runs?branch=main&status=success&per_page=1`.
 *
 * Fail closed: a read that fails, answers non-2xx, or names no run refuses the deploy (it throws, and the
 * caller exits non-zero before any build or deploy). It reads no /api/health and no api-runtime: whether the
 * deploy must wait for the API first is decided by apiWaitNeeded below, not by the target.
 */
export async function newestGreenMainTarget({ fetchImpl = fetch, apiUrl = "https://api.github.com", repo = "", token = "", timeoutMs = 30_000 } = {}) {
  if (!repo) throw new Error("GITHUB_REPOSITORY is unset");
  const base = String(apiUrl || "https://api.github.com").replace(/\/$/, "");
  const url = `${base}/repos/${repo}/actions/workflows/ci.yml/runs?branch=main&status=success&per_page=1`;
  const res = await fetchImpl(url, {
    headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json" },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`GitHub answered HTTP ${res.status} for main's green CI runs`);
  const body = await res.json().catch(() => null);
  const sha = body?.workflow_runs?.[0]?.head_sha;
  if (typeof sha !== "string" || !FULL_SHA.test(sha)) throw new Error("GitHub named no green ci.yml run on main");
  return sha;
}

/**
 * api-wait-needed (D-1312): does deploying `target` have to wait for the live API to converge first?
 * Only when the commits between the live API commit and the target touch an API runtime path, read from the
 * runtime regex in scripts/classify-api-changes.sh through apiPathsOf and matched with matchesAnyPath. A
 * client-only target ships at once; the schema-skew gate still refuses any shared-schema disagreement.
 */
export function apiWaitNeeded({ liveApi, target, changedFiles, apiPaths }) {
  if (!FULL_SHA.test(liveApi ?? "") || !FULL_SHA.test(target ?? "")) throw new Error("both the live API commit and the target must be full commit SHAs");
  if (liveApi === target) return { wait: false, reason: `the live API already serves the target ${target}` };
  const api = changedFiles.filter(file => matchesAnyPath(file, apiPaths));
  if (!api.length) return { wait: false, reason: `no API runtime path changed between the live API ${liveApi} and ${target} (${changedFiles.length} file(s)); a client-only deploy does not wait for the API` };
  return { wait: true, reason: `API runtime path(s) changed between the live API ${liveApi} and ${target}, e.g. ${api[0]}` };
}

/** wait-api: { converged, reason }. Polls readLive() (the live API commitSha, or throws) until it converges or the time is up. */
export async function waitForApi({ sha, readLive, isAncestor, timeoutMs, intervalMs, now = Date.now, sleep, log = () => {} }) {
  const start = now();
  for (;;) {
    let live = null;
    let why;
    try {
      live = await readLive();
      if (apiConverged({ sha, live, isAncestor })) return { converged: true, reason: `the live API runs ${live}, which is ${live === sha ? "this commit" : `a descendant of ${sha}`}` };
      why = `the live API runs ${live ?? "an unknown commit"}, not ${sha} or a descendant`;
    } catch (error) {
      why = `the live API could not be read: ${error instanceof Error ? error.message : String(error)}`;
    }
    const waited = now() - start;
    if (waited >= timeoutMs) return { converged: false, reason: `the API did not converge on ${sha} within ${Math.round(waited / 60_000)} min: ${why}` };
    log(`waiting: ${why}`);
    await sleep(intervalMs);
  }
}

// The run summary records plain text only.
const plain = value => String(value ?? "").replace(/`/g, "'").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_REASON);
const minutes = (value, fallback) => (Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : fallback);
const sleepMs = ms => new Promise(resolve => setTimeout(resolve, ms));

function gitIsAncestor(a, b) {
  const run = () => { execFileSync("git", ["merge-base", "--is-ancestor", a, b], { stdio: "ignore" }); return true; };
  const known = c => { try { execFileSync("git", ["cat-file", "-e", `${c}^{commit}`], { stdio: "ignore" }); return true; } catch { return false; } };
  if (!known(b)) { try { execFileSync("git", ["fetch", "--quiet", "origin", RELEASE_BRANCH], { stdio: "ignore" }); } catch { /* checked below */ } }
  if (!known(a) || !known(b)) throw new Error(`commit ${known(a) ? b : a} is not in this checkout`);
  try { return run(); } catch { return false; }
}

async function main() {
  const [command] = process.argv.slice(2);
  const env = process.env;
  const summary = line => { if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${line}\n`); };

  if (command === "web-gate") {
    const intent = { system: env.RECOVERY_SYSTEM, commit: env.RECOVERY_COMMIT, confirm: env.RECOVERY_CONFIRM, reason: env.RECOVERY_REASON };
    const result = await runWebGate({
      gh: gitHubClient({ apiUrl: env.GITHUB_API_URL || "https://api.github.com", repo: env.GITHUB_REPOSITORY ?? "", token: env.GITHUB_TOKEN }),
      intent, ref: env.GITHUB_REF ?? "", event: env.GITHUB_EVENT_NAME ?? "",
      sleep: sleepMs, intervalMs: minutes(env.RELEASE_GATE_INTERVAL_SECONDS, 120) * 1000,
    });
    const verdict = `WEB RECOVERY GATE ${result.ok ? "PASS" : "REFUSED"}: ${plain(env.RECOVERY_COMMIT) || "<no commit>"} — ${result.reason}`;
    const record = `Web recovery requested by ${plain(env.GITHUB_ACTOR)}, run ${plain(env.GITHUB_RUN_ID)} attempt ${plain(env.GITHUB_RUN_ATTEMPT)}: target ${plain(env.RECOVERY_COMMIT)}, workflow commit ${plain(env.GITHUB_SHA)}, reason: ${plain(env.RECOVERY_REASON)}`;
    console.log(record);
    console.log(result.ok ? verdict : `::error::${verdict}`);
    summary(`### ${verdict}\n${record}`);
    process.exit(result.ok ? 0 : 1);
  }

  if (command === "verify-web") {
    const expected = env.EXPECTED_SHA ?? "";
    const result = await verifyWeb({
      expected,
      readCanonical: () => cloudflareCanonicalCommit({ accountId: env.CLOUDFLARE_ACCOUNT_ID ?? "", token: env.CLOUDFLARE_API_TOKEN ?? "" }),
      readPage: async () => (await fetch(`${LIVE_SITE}/`, { signal: AbortSignal.timeout(20_000), headers: { "cache-control": "no-cache" } })).text(),
      attempts: 10, sleep: sleepMs, intervalMs: 15_000,
    });
    const verdict = `WEB RECOVERY VERIFY ${result.ok ? "PASS" : "FAILED"}: ${plain(expected)} — ${result.reason}`;
    console.log(result.ok ? verdict : `::error::${verdict}`);
    summary(`### ${verdict}`);
    process.exit(result.ok ? 0 : 1);
  }

  if (command === "wait-api") {
    const sha = env.EXPECTED_SHA || env.GITHUB_SHA || "";
    const base = env.API_BASE_URL || LIVE_SITE;
    const result = await waitForApi({
      sha,
      readLive: async () => {
        const res = await fetch(`${base.replace(/\/$/, "")}/api/health/ready`, { signal: AbortSignal.timeout(20_000), headers: { "cache-control": "no-cache" } });
        const body = await res.json().catch(() => null);
        return liveApiCommit({ status: res.status, body });
      },
      isAncestor: gitIsAncestor,
      timeoutMs: minutes(env.RELEASE_API_WAIT_MINUTES, 45) * 60_000,
      intervalMs: minutes(env.RELEASE_API_WAIT_INTERVAL_SECONDS, 30) * 1000,
      sleep: sleepMs, log: line => console.log(line),
    });
    const verdict = `API WAIT ${result.converged ? "CONVERGED" : "DID NOT CONVERGE"}: ${plain(sha)} — ${result.reason}`;
    console.log(result.converged ? verdict : `::error::${verdict}`);
    if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `converged=${result.converged}\n`);
    summary(`### ${verdict}`);
    // Fail closed: a caller that cannot see a ready API must not write the web ahead of it.
    process.exit(result.converged ? 0 : 1);
  }

  if (command === "api-wait-needed") {
    const target = env.EXPECTED_SHA || env.GITHUB_SHA || "";
    const base = env.API_BASE_URL || LIVE_SITE;
    let result;
    try {
      if (!FULL_SHA.test(target)) throw new Error(`EXPECTED_SHA is not a full commit SHA (got "${target}")`);
      const res = await fetch(`${base.replace(/\/$/, "")}/api/health/ready?cb=${Date.now()}`, {
        signal: AbortSignal.timeout(20_000), redirect: "error",
        headers: { "cache-control": "no-cache", pragma: "no-cache", accept: "application/json" },
      });
      const body = await res.json().catch(() => null);
      const liveApi = liveApiCommit({ status: res.status, body });
      const changedFiles = execFileSync("git", ["diff", "--name-only", liveApi, target], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 }).split("\n").filter(Boolean);
      const apiPaths = apiPathsOf(readFileSync(fileURLToPath(new URL("./classify-api-changes.sh", import.meta.url)), "utf8"));
      result = apiWaitNeeded({ liveApi, target, changedFiles, apiPaths });
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      const verdict = `API WAIT DECISION REFUSED: ${plain(why)}; a web deploy that cannot read the live API commit does not run`;
      console.log(`::error::${verdict}`);
      summary(`### ${verdict}`);
      process.exit(1);
    }
    console.log(`API wait needed: ${result.wait} — ${result.reason}`);
    if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `wait=${result.wait}\n`);
    summary(`### API WAIT NEEDED: ${result.wait} — ${plain(result.reason)}`);
    process.exit(0);
  }

  if (command === "web-target") {
    let sha;
    try {
      // RELEASE-target-journey-tested (owner decision, 27 Dec 2026): the web target is the newest commit on main
      // whose own tree actually executed and passed the journeys - the same rule the API resolver uses, from the
      // same function - so the two halves of a release agree on what a target is. A web target that merely had
      // green CI would be refused by the release gate anyway, because ci.yml runs no journey on a docs-only or
      // scripts-only change, and then the web would sit still while the API moved: a new API against an old page.
      // Guard 1 anchors on what the live site actually serves, so this can never pick a commit the page does not
      // descend from. rollback.yml does not come through here - it names its recovery commit explicitly - so the
      // deliberate-downgrade path is untouched.
      const page = await readWithOneRetry(
        () => fetch(`${LIVE_SITE}/`, { signal: AbortSignal.timeout(20_000), headers: { "cache-control": "no-cache" } }),
        { onRetry: () => console.log("web target: the live page read timed out; retrying it once") },
      );
      const live = pageCommit(await page.text());
      if (typeof live !== "string" || !FULL_SHA.test(live)) throw new Error(`the live site serves no full commit SHA (got ${live ?? "no git-commit meta tag"}), so no walk can prove it is not a downgrade`);
      // REL-web-follows-api-exactly (owner, 28 Dec 2026): the web targets the commit the live API actually runs, not
      // main's newest green. The page's contract is that it never serves ahead of its API, and the old shape honoured
      // that with a twelve minute wait for the API to reach the web's own target - a race that main keeps losing,
      // because the two halves resolved independently and main moved underneath both. On 28 Dec the web refused on
      // that wait, the purge never ran and the page served 19:38Z assets while main was many commits ahead. The API
      // catch-up is now the only resolver that decides forward motion; the web follows it, and the API wait becomes a
      // check that passes by construction instead of a deadline to beat.
      const apiSha = await readLiveApiWithRetry({
        read: async () => {
          const apiRes = await readWithOneRetry(
            () => fetch(`${LIVE_SITE}/api/health/ready?cb=${Date.now()}`, { signal: AbortSignal.timeout(20_000), headers: { "cache-control": "no-cache" } }),
            { onRetry: () => console.log("web target: the live API read timed out; retrying it once") },
          );
          return { status: apiRes.status, body: await apiRes.json().catch(() => null) };
        },
        attempts: Math.max(1, Math.floor(minutes(env.RELEASE_WEB_TARGET_RETRY_ATTEMPTS, 6))),
        intervalMs: minutes(env.RELEASE_WEB_TARGET_RETRY_INTERVAL_SECONDS, 3) * 1000,
        sleep: sleepMs,
        onRetry: (error, attempt, attempts) => console.log(`web target: the live API ${error instanceof Error ? error.message : String(error)} (attempt ${attempt} of ${attempts}); retrying`),
      });
      // The no-backwards rule stays: an API commit the served page does not descend from would regress the page.
      if (live !== apiSha && !gitIsAncestor(live, apiSha)) throw new Error(`the live API runs ${apiSha}, which the served page ${live} does not descend from; serving it would go backwards`);
      sha = apiSha;
      // REL-skew-one-line (owner, 28 Dec 2026): the API's live sha, the web's target and what the page currently
      // serves, on one line, every run whether it deploys or not. Tonight a skew between exactly these numbers cost
      // an hour of forensics; two numbers on one line would have shown it immediately.
      const skew = `api ${apiSha} target ${apiSha} served ${live}${live === apiSha ? " (converged)" : " (the page will follow the API)"}`;
      console.log(`web/api skew: ${skew}`);
      summary(`### WEB/API SKEW: ${skew}\n`);
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      const verdict = `WEB TARGET REFUSED: ${plain(why)}; a web deploy without a journey-tested target does not run`;
      console.log(`::error::${verdict}`);
      summary(`### ${verdict}`);
      process.exit(1);
    }
    console.log(`web deploy target: ${sha} (the commit the live API runs)`);
    if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `sha=${sha}\n`);
    summary(`### WEB TARGET: ${sha} (the commit the live API runs)`);
    process.exit(0);
  }

  console.log(`::error::unknown command "${plain(command)}" (use web-gate, verify-web, wait-api, api-wait-needed or web-target)`);
  process.exit(1);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch(error => {
    console.log(`::error::rollbackTarget: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
