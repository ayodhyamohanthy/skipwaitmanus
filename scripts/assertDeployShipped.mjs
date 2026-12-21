#!/usr/bin/env node
// DEPLOY-green-means-live (21 Dec 2026): a Deploy API run that ships nothing must fail, not conclude success.
//
// Five runs did the opposite on 21 Dec 2026. Run 50853043452 built and verified 514c647d4, the commit production
// already served, because the deploy job had no condition and the target resolved to the live commit. Every step
// said success, and production did not move. `Verify active Cloudflare container release` cannot catch this: it
// proves the release it built is active, which is true when the release it built is the one already serving.
//
// Two clauses, because either alone passes that case:
//   1. the target must differ from the commit production served when the run started - otherwise nothing was owed;
//   2. the commit production serves after the deploy must equal the target - otherwise the deploy did not land.
// Each failure names its clause in the run summary, in words a person reads.
import { appendFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * Pure decision over the three commits that matter.
 * @param {{expected:string, liveBefore:string|null, served:string|null}} input
 * @returns {{ok:boolean, clause:"nothing-owed"|"did-not-land"|"shipped", message:string}}
 */
export function assertDeployShipped({ expected, liveBefore, served }) {
  if (liveBefore && liveBefore === expected) {
    return {
      ok: false,
      clause: "nothing-owed",
      message: `production already served ${liveBefore}, the same commit this run resolved, so nothing was deployed`,
    };
  }
  if (served !== expected) {
    return {
      ok: false,
      clause: "did-not-land",
      message: `deployed ${expected} but production still serves ${served ?? "an unreadable commit"}`,
    };
  }
  return { ok: true, clause: "shipped", message: `deployed ${expected} and production serves it (it served ${liveBefore ?? "an unreadable commit"} before this run)` };
}

/**
 * Waits for production to answer with the deployed commit, because a container swap is not instant: the release
 * this step follows can be active while the edge still answers the previous version for a few seconds. Reads at
 * most `attempts` times with `sleep` between them, and returns the last verdict - so a genuinely stuck deploy still
 * fails, with the served commit in the message.
 */
export async function awaitShipped({ expected, liveBefore, read, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), attempts = 10, delayMs = 6_000 }) {
  let verdict = assertDeployShipped({ expected, liveBefore, served: await read() });
  for (let attempt = 1; attempt < attempts && !verdict.ok && verdict.clause === "did-not-land"; attempt += 1) {
    await sleep(delayMs);
    verdict = assertDeployShipped({ expected, liveBefore, served: await read() });
  }
  return verdict;
}

/** The commit the live API serves, from /api/health's `commitSha`, or null. */
export function servedCommitOf(text) {
  try {
    const body = JSON.parse(text ?? "");
    const sha = body && typeof body === "object" ? body.commitSha : undefined;
    return typeof sha === "string" && /^[0-9a-f]{40}$/.test(sha) ? sha : null;
  } catch {
    return null;
  }
}

const HEALTH = "https://skipwait.me/api/health";

async function readServed() {
  try {
    const res = await fetch(HEALTH, { headers: { "cache-control": "no-cache", accept: "application/json" }, signal: AbortSignal.timeout(30_000) });
    return res.ok ? servedCommitOf(await res.text()) : null;
  } catch {
    return null;
  }
}

async function main(env = process.env) {
  const expected = env.EXPECTED_SHA ?? "";
  if (!/^[0-9a-f]{40}$/.test(expected)) throw new Error(`EXPECTED_SHA is not a full commit sha: ${expected}`);
  const liveBefore = /^[0-9a-f]{40}$/.test(env.LIVE_BEFORE ?? "") ? env.LIVE_BEFORE : null;
  const verdict = await awaitShipped({ expected, liveBefore, read: readServed });
  if (env.GITHUB_STEP_SUMMARY) {
    appendFileSync(env.GITHUB_STEP_SUMMARY, `### Deploy API (Cloudflare Containers)\n- result: **${verdict.message}**\n- resolved target: \`${expected}\`\n- production before this run: \`${liveBefore ?? "unreadable"}\`\n`);
  }
  if (!verdict.ok) {
    console.error(`::error::${verdict.message}`);
    process.exit(1);
  }
  console.log(verdict.message);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(`::error::assertDeployShipped: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
