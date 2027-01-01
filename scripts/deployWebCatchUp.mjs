#!/usr/bin/env node
// DEPLOY-web-catch-up (D-388): a web deploy refused while main was red ships by itself once main is green.
//
// Runs from .github/workflows/deploy-web-catch-up.yml after CI completes on main. It decides whether the
// live web is owed a deploy and prints `deploy=true|false` and `reason=...` for $GITHUB_OUTPUT. When owed,
// the workflow dispatches deploy-pages.yml on main: the manual recovery docs/DEPLOY.md already names, so
// every Deploy Web gate (require-green-release.mjs, the deploy-pages queue, the superseded-release
// refusal, the re-check before upload, the canonical git-commit check) stays exactly as it is.
//
// Owed only when all hold: the CI run was a green push to main; the deploy TARGET is the newest commit whose
// own CI is green (resolved exactly as the API deploy resolves its target, so both surfaces converge on the
// same commit); the live web's commit is readable, differs from the target and is an ancestor of it; no Deploy
// Web run for the target is already queued or running; and a commit between the live commit and the target
// touches Deploy Web's own push paths (read from deploy-pages.yml, never copied).
//
// The tip requirement was REMOVED on 21 Dec 2026 (owner). It existed to avoid deploying something
// superseded, and under continuous merging it deployed nothing at all: main moved every one to two minutes,
// so every catch-up answered "main moved on to <tip>; that commit's own CI decides" and the live web sat on
// 433200ca9 for seven hours while the API advanced, with every run reporting success. Two surfaces that
// converge on different commits because one insists on being the tip is a worse failure than either. The
// strictly-behind check stays, so this can never become a rollback path.
import { appendFileSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { boundedGitReader } from "./provenanceGitOutput.mjs";
import { gitHubClient } from "./require-green-release.mjs";
import { journeyTestedMainTarget } from "./releaseTarget.mjs";

const FULL_SHA = /^[0-9a-f]{40}$/;
const SITE = "https://skipwait.me/";

/** The `push.paths` list of deploy-pages.yml, in order, comments skipped. */
export function webPathsOf(workflowText) {
  const lines = workflowText.split("\n");
  const push = lines.findIndex(l => /^ {2}push:\s*$/.test(l));
  if (push < 0) throw new Error("deploy-pages.yml has no push trigger");
  const start = lines.findIndex((l, i) => i > push && /^ {4}paths:\s*$/.test(l));
  if (start < 0) throw new Error("deploy-pages.yml push trigger has no paths list");
  const paths = [];
  for (const line of lines.slice(start + 1)) {
    if (/^\s*#/.test(line) || !line.trim()) continue;
    const item = /^ {6}- "([^"]+)"\s*$/.exec(line);
    if (!item) break;
    paths.push(item[1]);
  }
  if (!paths.length) throw new Error("deploy-pages.yml push paths list is empty");
  return paths;
}

const globToRegExp = glob => new RegExp(`^${glob.split("**").map(part => part.split("*").map(s => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join("[^/]*")).join(".*")}$`);

/** True when the file matches one of GitHub's path filters (`**` crosses folders, `*` does not). */
export function matchesAnyPath(file, paths) {
  return paths.some(p => globToRegExp(p).test(file));
}

/** The commit the live web carries, from its git-commit meta tag, or null. */
export function liveShaOf(html) {
  const sha = /name="git-commit" content="([0-9a-f]+)"/.exec(html ?? "")?.[1] ?? "";
  return FULL_SHA.test(sha) ? sha : null;
}

/** D-982: the commit an incident body names, from its "commit: <sha>" marker, or null. */
export function incidentCommitOf(body) {
  const match = /commit: ([0-9a-f]{40})/.exec(body ?? "");
  return match ? match[1] : null;
}

/**
 * D-982: a "Deploy failed: Deploy Web" incident is superseded when the live web is healthy and carries a
 * commit newer than the incident's commit (`liveIsAhead` is the compare result: live ahead of incident).
 */
export function incidentSuperseded({ incidentCommit, liveCommit, liveHealthy, liveIsAhead }) {
  if (!liveHealthy || !liveCommit || !incidentCommit) return false;
  if (liveCommit === incidentCommit) return false;
  return liveIsAhead === true;
}

/** Pure decision. `notice: true` marks a skip a person should look at. */
export function decideCatchUp(c) {
  const skip = (reason, notice = false) => ({ deploy: false, notice, reason });
  // DEPLOY-red-tip-still-deploys (D-1106): a red head does not stop the catch-up when an earlier green main
  // commit exists - that commit is the target, and skipping on the head's own CI is what kept the live web behind
  // for half an hour at a time on 22 Dec 2026.
  const target = c.target ?? c.ciHead;
  if (c.ciConclusion !== "success" && target === c.ciHead) return skip(`CI on ${c.ciHead} concluded ${c.ciConclusion}`);
  if (c.ciEvent !== "push" || c.ciBranch !== "main") return skip(`CI on ${c.ciHead} was not a push to main (${c.ciEvent} on ${c.ciBranch})`);
  if (!c.liveSha) return skip(`could not read the live web commit from ${SITE}; dispatch Deploy Web by hand if it is behind`, true);
  if (c.liveSha === target) return skip(`${target} is already live`);
  if (!c.liveIsAncestor) return skip(`live ${c.liveSha} is not an ancestor of ${target} (a rollback or a divergence); not overriding it`, true);
  if (c.activeDeployForHead) return skip(`a Deploy Web run is already queued or running; this tick adds nothing`);
  const web = c.changedFiles.filter(f => matchesAnyPath(f, c.paths));
  if (!web.length) return skip(`no web-path change between live ${c.liveSha} and ${target}`);
  return { deploy: true, notice: false, reason: `live ${c.liveSha} is behind ${target} with ${web.length} web-path file(s) changed, e.g. ${web[0]}` };
}

const git = boundedGitReader();

/**
 * Is a Deploy Web run already in flight? Any run, not only one whose head is the target.
 *
 * RELEASE-catchup-sees-its-own-dispatch (28 Dec 2026): a `gh workflow run deploy-pages.yml` dispatch enters with the
 * head at main's tip, which is not the resolved target, so filtering the list by head_sha=target never saw the run
 * this workflow had just dispatched. The catch-up then dispatched again on the next tick, and again, and GitHub's
 * default concurrency queue (one pending run per group) replaced each pending dispatch with the next arrival before a
 * runner ever picked it up. Nothing deployed for hours while every run reported success or a cancellation.
 */
// RELEASE-gate-api-budget (28 Dec 2026): the same printed cost as the gate and the API catch-up, so a 403 names the
// call that spent the budget. This path is small on purpose - one listing, no walk - and the count is here to prove it.
export const reads = { total: 0 };

export function activeDeployFrom(runs) {
  return (runs ?? []).some(run => run.status !== "completed");
}

async function activeDeployFor(env) {
  const url = `${env.GITHUB_API_URL || "https://api.github.com"}/repos/${env.GITHUB_REPOSITORY}/actions/workflows/deploy-pages.yml/runs?per_page=50`;
  reads.total += 1;
  const res = await fetch(url, { headers: { authorization: `Bearer ${env.GITHUB_TOKEN}`, accept: "application/vnd.github+json" }, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`GitHub answered ${res.status} listing Deploy Web runs`);
  return activeDeployFrom((await res.json()).workflow_runs);
}

/**
 * The deploy target, resolved by the same resolver the deploy itself uses (scripts/releaseTarget.mjs, reached through
 * rollbackTarget web-target): the newest main commit whose own tree executed the journeys, anchored so it can never go
 * backwards. Falling back to the CI head this run was raised for keeps the guarantee (that commit's own CI concluded
 * green) when the read fails.
 *
 * RELEASE-one-target (28 Dec 2026): this used to resolve the newest green main commit, which is not what the deploy
 * deploys. The two disagreed, so live never equalled the catch-up's target, every tick dispatched a deploy, and the
 * deploy published a commit the catch-up would never count as live. One resolver, used by both, is the fix: the
 * component that judges a deploy owed and the component that decides what to deploy cannot disagree.
 */
export async function resolveTarget(env, fallback, liveSha) {
  try {
    const gh = gitHubClient({ apiUrl: env.GITHUB_API_URL || "https://api.github.com", repo: env.GITHUB_REPOSITORY, token: env.GITHUB_TOKEN });
    const isAncestor = (a, b) => { try { git("merge-base", "--is-ancestor", a, b); return true; } catch { return false; } };
    const result = await journeyTestedMainTarget({ gh, deployed: liveSha, isAncestor });
    return FULL_SHA.test(String(result.target ?? "")) ? String(result.target) : fallback;
  } catch {
    return fallback;
  }
}

async function readLiveSha() {
  try {
    const res = await fetch(SITE, { headers: { "cache-control": "no-cache" }, signal: AbortSignal.timeout(30_000) });
    return res.ok ? liveShaOf(await res.text()) : null;
  } catch {
    return null;
  }
}

async function main(env = process.env) {
  const ciHead = env.CI_HEAD_SHA ?? "";
  if (!FULL_SHA.test(ciHead)) throw new Error(`CI_HEAD_SHA is not a full SHA: ${ciHead}`);
  const paths = webPathsOf(readFileSync(new URL("../.github/workflows/deploy-pages.yml", import.meta.url), "utf8"));
  const mainTip = git("rev-parse", "HEAD");
  // The resolver anchors on what is live, so it is read first: one resolver, and it needs the same anchor the deploy
  // uses or the two can still disagree about whether a deploy would go backwards.
  const liveSha = await readLiveSha();
  const target = await resolveTarget(env, ciHead, liveSha);
  const reachable = sha => { try { git("cat-file", "-e", `${sha}^{commit}`); return true; } catch { return false; } };
  const liveIsAncestor = Boolean(liveSha && reachable(liveSha) && (() => { try { git("merge-base", "--is-ancestor", liveSha, target); return true; } catch { return false; } })());
  const changedFiles = liveSha && liveIsAncestor && liveSha !== target ? git("diff", "--name-only", liveSha, target).split("\n").filter(Boolean) : [];
  const activeDeployForHead = liveSha && liveSha !== target ? await activeDeployFor(env) : false;
  const decision = decideCatchUp({
    ciConclusion: env.CI_CONCLUSION, ciEvent: env.CI_EVENT, ciBranch: env.CI_BRANCH, ciHead, mainTip, target,
    liveSha, liveIsAncestor, changedFiles, paths, activeDeployForHead,
  });
  const line = `Deploy Web catch-up: ${decision.deploy ? "deploying" : "skipped"}: ${decision.reason}`;
  console.error(`Deploy Web catch-up: GitHub reads: ${reads.total}`);
  // stdout is $GITHUB_OUTPUT, so the workflow's next step prints the annotation from `reason` and `notice`.
  console.error(line);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `### ${line}\n`);
  process.stdout.write(`deploy=${decision.deploy}\nnotice=${decision.notice}\nreason=${decision.reason.replace(/\n/g, " ")}\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(`::error::deployWebCatchUp: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
