#!/usr/bin/env node
/**
 * DEPLOY-web-rearm (29 Dec 2026): a failed Deploy Web run re-arms itself, once.
 *
 * The catch-up path exists (deploy-web-catch-up.yml, D-388) but it is raised by a CI run completing on main or by
 * its own twenty-minute schedule, never by a deploy failing. On 29 Dec 2026 Deploy Web run 52389589420 refused at
 * 21:32:33Z on a single 20s read timeout; no CI run completed after it, the scheduled tick is throttled by GitHub,
 * and the live web sat a commit behind its API until the run was dispatched by hand. Anything that needs a person
 * every time it fails is a defect, so the failure re-arms itself.
 *
 * Three questions bound it, and each one stops a different runaway:
 *  - is a Deploy Web run already queued or running? deployDispatchGuard.deployQueueBlocked answers that, and a
 *    second dispatch would replace the pending run rather than queue behind it.
 *  - has this head already failed a deploy? One retry per head. When main is still, the re-armed run carries the
 *    same head, so its own failure sees this one and stops: one failure, one retry, no loop. A deterministic
 *    refusal therefore costs two runs, not an evening.
 *  - a backstop for a moving main, where every head is new and the per-head rule never trips: a streak of
 *    MAX_CONSECUTIVE_FAILURES failed runs since the last success stops the re-arm outright.
 *
 * Prints dispatch=true|false and reason=... for $GITHUB_OUTPUT. Any error prints dispatch=false: the incident
 * issue names the failure, so a re-arm that cannot decide must not dispatch.
 */
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { deployQueueBlocked } from "./deployDispatchGuard.mjs";

export const WORKFLOW_FILE = "deploy-pages.yml";
export const REARM_BRANCH = "main";
export const MAX_CONSECUTIVE_FAILURES = 4;

/**
 * @param {{runs?: Array<{id?:number|string,status?:string,conclusion?:string|null,created_at?:string,head_sha?:string}>,
 *          runId?: number|string, headSha?: string, now?: number, maxFailures?: number}} input
 *   runs: Deploy Web runs as GitHub lists them, newest first or any order; runId: the run that just failed;
 *   headSha: the commit that run deployed
 * @returns {{dispatch:boolean, reason:string}}
 */
export function rearmDecision({ runs = [], runId, headSha = "", now = Date.now(), maxFailures = MAX_CONSECUTIVE_FAILURES } = {}) {
  const others = (runs ?? []).filter(run => String(run?.id ?? "") !== String(runId ?? ""));
  const queue = deployQueueBlocked(others, now);
  if (queue.blocked) {
    return { dispatch: false, reason: `a Deploy Web run is already queued or running, so this failure does not re-arm: ${queue.reason}` };
  }
  const completed = others.filter(run => String(run?.status ?? "") === "completed");
  const sameHead = completed.filter(run => headSha && run?.head_sha === headSha && String(run?.conclusion ?? "") === "failure");
  if (sameHead.length) {
    return { dispatch: false, reason: `${headSha.slice(0, 9)} already failed a Deploy Web run (${sameHead[0].id}); one retry per head, so this failure leaves it to the incident issue` };
  }
  // The backstop for a moving main: count the consecutive failures since the last success, this one included.
  const ordered = [...completed].sort((a, b) => (Date.parse(b?.created_at ?? "") || 0) - (Date.parse(a?.created_at ?? "") || 0));
  let failures = 1;
  for (const run of ordered) {
    const conclusion = String(run?.conclusion ?? "");
    if (conclusion === "success") break;
    // A cancelled run shipped nothing and says nothing about the deploy, so it neither counts nor ends the count.
    if (conclusion === "cancelled" || conclusion === "skipped") continue;
    failures += 1;
  }
  if (failures >= maxFailures) {
    return { dispatch: false, reason: `${failures} Deploy Web runs have failed since the last success and the limit is ${maxFailures}; the incident issue names the failure and a person decides` };
  }
  return { dispatch: true, reason: `this is failure ${failures} since the last success and ${headSha.slice(0, 9) || "this head"} has no earlier failed deploy; re-arming Deploy Web on ${REARM_BRANCH}` };
}

async function main() {
  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  // A workflow_run hook runs in its own run, so the failure it is deciding is named by FAILED_RUN_ID.
  const runId = process.env.FAILED_RUN_ID || process.env.GITHUB_RUN_ID;
  const headSha = process.env.GITHUB_SHA;
  const api = String(process.env.GITHUB_API_URL || "https://api.github.com").replace(/\/$/, "");
  const report = (dispatch, reason) => {
    console.log(`${dispatch ? "dispatch" : "skip"}: ${reason}`);
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `dispatch=${dispatch}\nreason=${String(reason).replace(/\n/g, " ")}\n`);
  };
  if (!token || !repo || !runId) return report(false, "GITHUB_TOKEN, GITHUB_REPOSITORY or GITHUB_RUN_ID is unset, so this failure cannot decide a re-arm");
  let runs;
  try {
    const res = await fetch(`${api}/repos/${repo}/actions/workflows/${WORKFLOW_FILE}/runs?per_page=20`, {
      headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json" },
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`GitHub answered HTTP ${res.status}`);
    runs = (await res.json())?.workflow_runs ?? [];
  } catch (error) {
    return report(false, `this workflow's runs could not be read (${error instanceof Error ? error.message : String(error)}), so this failure does not re-arm`);
  }
  const decision = rearmDecision({ runs, runId, headSha });
  report(decision.dispatch, decision.reason);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch(error => {
    console.log(`::warning::rearmFailedWebDeploy: ${error instanceof Error ? error.message : String(error)}`);
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, "dispatch=false\n");
    process.exit(0);
  });
}
