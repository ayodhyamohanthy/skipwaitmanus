#!/usr/bin/env node
// DEPLOY-drift-in-the-deploy (owner, 31 Dec 2026): the run that shipped a commit says in its own summary whether
// production still answers with it.
//
// drift-watch.yml reads production on a clock, so a container that moves backwards is noticed late and never tied
// to the run that put it there. The deploy run is the only place that knows which commit production was *meant* to
// be on, so it says so while its own summary is the thing a person reads.
//
// Three decisions, and only one of them is drift:
//   production serves the commit this run deployed        -> serving
//   production serves a commit that contains it           -> moved-forward (a later deploy, not drift)
//   production serves a commit this one contains, or one  -> drift (moved-backwards / diverged)
//     that neither contains
// It compares against the commit THIS RUN deployed, never main's tip: main moves while a deploy runs, and a run that
// reported drift every time main advanced would be a check answering the wrong question.
//
// It never redeploys. A backwards move is announced as a warning and in the run summary; drift-watch, which reads
// production independently of any deploy, owns the incident. A deploy that redeployed on drift would fight whatever
// moved production without knowing why it moved.
import { appendFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { healthUrl, servedCommitOf } from "./assertDeployShipped.mjs";

/**
 * Pure decision over the commit this run deployed, the commit production serves now, and how the two sit in
 * history. `ancestry` is one of "deployed-is-ancestor", "served-is-ancestor", "diverged", "unplaceable".
 * @param {{deployed:string, served:string|null, ancestry:string}} input
 * @returns {{drift:boolean, state:"serving"|"moved-forward"|"moved-backwards"|"diverged"|"unreadable"|"unplaceable", message:string}}
 */
export function classifyDrift({ deployed, served, ancestry }) {
  if (!served) {
    return { drift: false, state: "unreadable", message: `production did not answer with a commit, so this run cannot say whether it still serves ${deployed}` };
  }
  if (served === deployed) {
    return { drift: false, state: "serving", message: `production serves ${deployed}, the commit this run deployed` };
  }
  if (ancestry === "deployed-is-ancestor") {
    return { drift: false, state: "moved-forward", message: `production moved forward to ${served} after this run deployed ${deployed}` };
  }
  if (ancestry === "served-is-ancestor") {
    return { drift: true, state: "moved-backwards", message: `production moved backwards: it serves ${served}, which is an ancestor of the commit this run deployed (${deployed})` };
  }
  if (ancestry === "diverged") {
    return { drift: true, state: "diverged", message: `production serves ${served}, which does not contain the commit this run deployed (${deployed})` };
  }
  return { drift: false, state: "unplaceable", message: `production serves ${served}, which this checkout cannot place against the commit this run deployed (${deployed})` };
}

/**
 * How two commits sit in history, from a `isAncestor(a, b)` that answers true when a is an ancestor of b and
 * throws when git cannot resolve one of them.
 */
export function ancestryOf({ deployed, served, isAncestor }) {
  try {
    if (isAncestor(deployed, served)) return "deployed-is-ancestor";
    if (isAncestor(served, deployed)) return "served-is-ancestor";
    return "diverged";
  } catch {
    return "unplaceable";
  }
}

/** The summary the run leaves behind, so the answer survives the log. */
export function summaryLine({ deployed, served, verdict, url }) {
  return `- production after this run: \`${served ?? "unreadable"}\` against the deployed \`${deployed}\`: **${verdict.state}** - ${verdict.message} (read cache-busted: \`${url}\`)\n`;
}

async function readServed() {
  try {
    const res = await fetch(healthUrl(), { headers: { "cache-control": "no-cache", pragma: "no-cache", accept: "application/json" }, signal: AbortSignal.timeout(30_000) });
    return res.ok ? servedCommitOf(await res.text()) : null;
  } catch {
    return null;
  }
}

function gitIsAncestor(a, b) {
  try {
    execFileSync("git", ["merge-base", "--is-ancestor", a, b], { stdio: "ignore" });
    return true;
  } catch (error) {
    if (error && error.status === 1) return false;
    throw error;
  }
}

async function main(env = process.env) {
  const deployed = env.DEPLOYED_SHA ?? "";
  if (!/^[0-9a-f]{40}$/.test(deployed)) throw new Error(`DEPLOYED_SHA is not a full commit sha: ${deployed}`);
  // The assertion step before this one already waited for the swap; this is a second look a few seconds later,
  // which is what catches a container that moved between the two.
  let served = await readServed();
  for (let attempt = 1; attempt < 3 && !served; attempt += 1) {
    await new Promise(resolve => setTimeout(resolve, 5_000));
    served = await readServed();
  }
  const ancestry = served && served !== deployed
    ? ancestryOf({ deployed, served, isAncestor: gitIsAncestor })
    : "unplaceable";
  const verdict = classifyDrift({ deployed, served, ancestry });
  console.log(`deployed=${deployed}`);
  console.log(`served=${served ?? "unreadable"}`);
  console.log(`drift=${verdict.drift}`);
  console.log(`state=${verdict.state}`);
  console.log(verdict.message);
  if (env.GITHUB_STEP_SUMMARY) {
    appendFileSync(env.GITHUB_STEP_SUMMARY, summaryLine({ deployed, served, verdict, url: healthUrl() }));
  }
  if (verdict.drift) {
    // A warning, not a failure: the deploy itself did what it was asked. drift-watch owns the incident.
    console.log(`::warning::${verdict.message}`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(`::error::deployDriftAfterShip: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
