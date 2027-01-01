// QA-live-account-exclusivity (D-150000000): the D-393 demo seeker and referrer have one owner at a time across
// the live-QA workflows. The lease is a GitHub tag ref whose annotated tag message names the holder run and its
// expiry: creating that ref succeeds for exactly one run (201) and is refused for every other (422), so two runs
// can never both hold the accounts. A waiting run polls while the holder's lease is live and never cancels it; a
// holder that died leaves an expired lease that the next waiter removes.
//
// This module is dependency-free on purpose: the demo-accounts-lease jobs run it right after actions/checkout,
// before pnpm install, so it may import node built-ins only and never a package such as zod.
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export const DEMO_ACCOUNT_LEASE_REF = "tags/qa-demo-account-lease";
export const DEMO_ACCOUNT_LEASE_TAG = "qa-demo-account-lease";
// QA-live-account-lease-release (D-10000000000000000000000): the workflow job that releases the lease after every
// demo-account job has finished; while it is only queued or waiting the holder's accounts are already free.
export const DEMO_ACCOUNT_LEASE_RELEASE_JOB = "demo-accounts-lease-release";
export const DEMO_ACCOUNT_LEASE_TTL_MS = 180 * 60_000;
export const DEMO_ACCOUNT_LEASE_WAIT_MS = 60 * 60_000;
// QA-live-account-exclusivity (31 Dec 2026): the free window between one run releasing and the next taking the lease is
// one to two seconds - measured, not assumed: run 52909701802 released at 06:00:55.1Z and 52904811176 took it at
// 06:00:57; 52904811176 released at 06:44:06.8Z and 52916190180 took it at 06:44:07. A ten-second poll almost never
// lands in a window that narrow, which is why a device run spent its whole hour losing 360 polls to a gap it could not
// hit. So the poll is now under two seconds, spread by jitter so two waiters do not collide on the same boundary.
export const DEMO_ACCOUNT_LEASE_POLL_MS = 1_500;
export const DEMO_ACCOUNT_LEASE_POLL_JITTER_MS = 800;

const object = value => value !== null && typeof value === "object" && !Array.isArray(value);

/** A lease tag message: JSON {runId, workflow, expiresAt}; null when unreadable. */
export function leaseHolderFromMessage(message, nowMs = Date.now()) {
  let value;
  try { value = JSON.parse(String(message ?? "")); } catch { return null; }
  if (!object(value) || typeof value.runId !== "string" || !value.runId.trim()) return null;
  const expiresAt = Number(value.expiresAt);
  if (!Number.isFinite(expiresAt) || expiresAt <= 0) return null;
  return { runId: value.runId, workflow: typeof value.workflow === "string" ? value.workflow : "", expiresAt, expired: expiresAt <= nowMs };
}

/** True when the lease holder is another run whose lease has not expired. */
export function leaseBlocksRun(message, runId, nowMs = Date.now()) {
  const holder = leaseHolderFromMessage(message, nowMs);
  return holder !== null && !holder.expired && holder.runId !== runId;
}

/**
 * QA-live-account-exclusivity (D-150000000, 31 Dec 2026): a holder whose RUN has concluded is not a holder.
 *
 * A cancelled or failed run never reaches the release job - GitHub cancels a run's queued jobs with the run - so its
 * lease stays on the ref until the three-hour TTL and blocks every waiter behind it. That is what happened on 31 Dec:
 * run 52904811176 took the lease at 06:00:57Z, was cancelled at 06:44:09Z, and the ref still named it while four
 * different holders succeeded each other in one hour and a device waiter never saw a free window.
 *
 * The run record is the authority on whether the holder is still working, and it costs one request to read. A record
 * that could not be read is NOT a concluded run: stealing a live holder's lease is worse than waiting for it, so an
 * unreadable answer leaves the lease alone and the waiter keeps waiting.
 */
export function holderRunConcluded(run) {
  if (run === null || typeof run !== "object" || Array.isArray(run)) return false;
  if (run.missing === true) return true;
  return run.status === "completed";
}

/**
 * QA-live-account-lease-release (D-10000000000000000000000, 31 Dec 2026): a holder run whose demo-account jobs have all
 * finished is not a holder even while the run still reads `queued` because its separate release job waits for a runner.
 *
 * A queued or waiting release job has not run yet, so it cannot have read or deleted the holder's tag; a release job
 * already `in_progress` might, so that case keeps waiting. A skipped job reads `completed` from GitHub, and any
 * unreadable jobs answer is not a licence to steal a live holder's lease - the same rule holderRunConcluded keeps.
 */
export function holderUsageConcluded(run, jobs) {
  if (holderRunConcluded(run)) return true;
  if (!object(run) || run.status !== "queued" || !Array.isArray(jobs) || jobs.length === 0) return false;
  let releaseJob = null;
  for (const job of jobs) {
    if (!object(job) || typeof job.name !== "string" || typeof job.status !== "string") return false;
    const done = job.status === "completed" || job.status === "skipped";
    if (job.name === DEMO_ACCOUNT_LEASE_RELEASE_JOB) {
      if (releaseJob !== null) return false;
      releaseJob = job;
    } else if (!done) return false;
  }
  return releaseJob !== null && (releaseJob.status === "queued" || releaseJob.status === "waiting");
}

async function leaseGitHubRequest(origin, token, method, path, body) {
  const response = await fetch(`${origin}/repos/${process.env.GITHUB_REPOSITORY}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  return { status: response.status, body: json };
}

/**
 * The lease ref's tag-object sha from `git ls-remote` output: "" when the ref is absent, null when the output cannot be
 * read. The wait polls this instead of the REST API - `git ls-remote` costs nothing against the API budget, so a
 * 1.5-second poll all day is free, where a 1.5-second REST poll would be 2,400 requests an hour per waiting run and
 * would turn a lease race into failed runs for reasons nobody would connect back to it.
 */
export function parseLeaseRefSha(output) {
  if (typeof output !== "string") return null;
  for (const line of output.split("\n")) {
    const [sha, ref] = line.trim().split(/\s+/);
    if (ref === `refs/tags/${DEMO_ACCOUNT_LEASE_TAG}` && typeof sha === "string" && /^[0-9a-f]{40,64}$/.test(sha)) return sha;
  }
  return "";
}

/** The lease ref as git sees it: {sha} where "" means absent, or null when git could not answer. */
function readLeaseRefSha() {
  try {
    const out = execFileSync("git", ["ls-remote", "--tags", "origin", DEMO_ACCOUNT_LEASE_TAG], {
      encoding: "utf8", timeout: 20_000, stdio: ["ignore", "pipe", "pipe"],
    });
    return parseLeaseRefSha(out);
  } catch {
    return null;
  }
}

async function readDemoAccountLease(origin, token, nowMs) {
  const ref = await leaseGitHubRequest(origin, token, "GET", `/git/ref/${DEMO_ACCOUNT_LEASE_REF}`);
  if (ref.status === 404) return { exists: false, holder: null };
  if (ref.status !== 200 || !object(ref.body) || !object(ref.body.object) || typeof ref.body.object.sha !== "string") {
    return { exists: true, holder: null, unreadable: true };
  }
  const tag = await leaseGitHubRequest(origin, token, "GET", `/git/tags/${ref.body.object.sha}`);
  const message = tag.status === 200 && object(tag.body) && typeof tag.body.message === "string" ? tag.body.message : null;
  return { exists: true, holder: message === null ? null : leaseHolderFromMessage(message, nowMs) };
}

/** The holder run's own record: {status, conclusion, jobs?} or {missing:true} for a deleted run; null when unreadable. */
async function readRunState(origin, token, runId) {
  const run = await leaseGitHubRequest(origin, token, "GET", `/actions/runs/${encodeURIComponent(runId)}`);
  if (run.status === 404) return { missing: true };
  if (run.status !== 200 || !object(run.body)) return null;
  const status = typeof run.body.status === "string" ? run.body.status : "";
  const conclusion = typeof run.body.conclusion === "string" ? run.body.conclusion : "";
  if (status !== "queued") return { status, conclusion };
  // QA-live-account-lease-release (D-10000000000000000000000): a queued run can have finished every demo-account job
  // and only wait for its release job, so one more read decides whether its accounts are free; unreadable is null.
  const jobs = await leaseGitHubRequest(origin, token, "GET", `/actions/runs/${encodeURIComponent(runId)}/jobs`);
  return {
    status,
    conclusion,
    jobs: jobs.status === 200 && object(jobs.body) && Array.isArray(jobs.body.jobs) ? jobs.body.jobs : null,
  };
}

/** One bounded wait for the demo-account lease; exit 0 once held, 1 when another live holder never released it. */
async function acquireDemoAccountLease() {
  const token = process.env.GITHUB_TOKEN;
  const origin = process.env.GITHUB_API_URL || "https://api.github.com";
  const runId = process.env.GITHUB_RUN_ID;
  const sha = process.env.GITHUB_SHA;
  if (!token || !process.env.GITHUB_REPOSITORY || !runId || !sha) {
    console.error("::error::the demo-account lease needs GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_RUN_ID and GITHUB_SHA");
    return 1;
  }
  const waitMs = Number(process.env.LIVE_QA_ACCOUNT_LEASE_WAIT_MS) > 0 ? Number(process.env.LIVE_QA_ACCOUNT_LEASE_WAIT_MS) : DEMO_ACCOUNT_LEASE_WAIT_MS;
  const pollMs = DEMO_ACCOUNT_LEASE_POLL_MS;
  const ttlMs = DEMO_ACCOUNT_LEASE_TTL_MS;
  const started = Date.now();
  let announced = false;
  let lastReason = "no lease read yet";
  let checkedHolder = "";
  let checkedAt = 0;
  let holderRun = null;
  // The poll reads the ref through git and only asks the REST API again when the ref has changed (or when git could not
  // answer): the ref's sha is the whole question - absent, mine, or someone else's - and its message is only worth a
  // request when the sha moves.
  let knownSha = "";
  let knownLease = null;
  let restFallbackAt = 0;
  for (;;) {
    const nowMs = Date.now();
    try {
      const refSha = readLeaseRefSha();
      let held;
      if (refSha === null) {
        // git could not answer: fall back to the REST read, but no more often than every 30 s so a broken checkout
        // cannot turn the wait into an API flood.
        held = nowMs - restFallbackAt > 30_000 ? await readDemoAccountLease(origin, token, nowMs) : (knownLease ?? { exists: false, holder: null });
        restFallbackAt = nowMs;
        knownSha = "";
        knownLease = held;
      } else if (refSha === knownSha && knownLease !== null) {
        held = knownLease;
      } else {
        held = refSha === "" ? { exists: false, holder: null } : await readDemoAccountLease(origin, token, nowMs);
        knownSha = refSha;
        knownLease = held;
      }
      if (held.exists && held.holder !== null && held.holder.runId === runId && !held.holder.expired) return 0;
      if (held.exists && held.holder !== null && held.holder.expired) {
        // A holder that died left its lease behind: the next waiter removes it and tries again. The cache is cleared
        // because the ref this loop knows about is the one it just tried to remove.
        await leaseGitHubRequest(origin, token, "DELETE", `/git/refs/${DEMO_ACCOUNT_LEASE_REF}`);
        knownSha = "";
        knownLease = null;
        continue;
      }
      if (!held.exists) {
        const tag = await leaseGitHubRequest(origin, token, "POST", "/git/tags", {
          tag: DEMO_ACCOUNT_LEASE_TAG,
          message: JSON.stringify({ runId, workflow: process.env.GITHUB_WORKFLOW ?? "", expiresAt: nowMs + ttlMs }),
          object: sha,
          type: "commit",
        });
        if (tag.status !== 201 || !object(tag.body) || typeof tag.body.sha !== "string") {
          lastReason = `lease tag create answered ${tag.status}`;
        } else {
          const ref = await leaseGitHubRequest(origin, token, "POST", "/git/refs", { ref: `refs/${DEMO_ACCOUNT_LEASE_REF}`, sha: tag.body.sha });
          if (ref.status === 201) {
            console.log(`::notice::demo-account lease held by run ${runId}`);
            return 0;
          }
          lastReason = ref.status === 422 ? "another run took the demo-account lease first" : `lease ref create answered ${ref.status}`;
        }
      } else if (held.holder !== null) {
        // Before waiting on it: has the holder's run finished? One read, cached for 30 s per holder so a long wait does
        // not spend a request every ten seconds, and never taken as a reason to delete when the answer is unreadable.
        if (checkedHolder !== held.holder.runId || nowMs - checkedAt > 30_000) {
          holderRun = await readRunState(origin, token, held.holder.runId);
          checkedHolder = held.holder.runId;
          checkedAt = nowMs;
        }
        if (holderRunConcluded(holderRun) || holderUsageConcluded(holderRun, holderRun?.jobs)) {
          const releaseJob = holderRunConcluded(holderRun) ? null : holderRun.jobs.find(job => job.name === DEMO_ACCOUNT_LEASE_RELEASE_JOB);
          console.log(`::notice::taking over the demo-account lease from run ${held.holder.runId}, which `
            + `${holderRun.missing === true ? "no longer exists"
              : releaseJob !== null ? `finished its demo-account jobs while its ${DEMO_ACCOUNT_LEASE_RELEASE_JOB} job is only ${releaseJob.status}`
              : `concluded ${holderRun.conclusion || "without a conclusion"}`} without releasing it`);
          await leaseGitHubRequest(origin, token, "DELETE", `/git/refs/${DEMO_ACCOUNT_LEASE_REF}`);
          knownSha = "";
          knownLease = null;
          continue;
        }
        lastReason = `run ${held.holder.runId} holds the demo-account lease until ${new Date(held.holder.expiresAt).toISOString()}`;
      } else {
        lastReason = "the demo-account lease ref holds no readable holder; waiting for its expiry";
      }
    } catch (error) {
      lastReason = `lease request failed: ${error instanceof Error ? error.message.slice(0, 120) : "unknown"}`;
    }
    if (!announced) { console.log(`::notice::waiting for the demo-account lease (${lastReason})`); announced = true; }
    // Jitter: two waiters polling on the same 1.5-second boundary collide every time, and the loser retries into the
    // same collision. A random offset spreads them so the free window goes to whichever waiter is nearest, not to
    // whichever started first.
    const pause = pollMs + Math.floor(Math.random() * DEMO_ACCOUNT_LEASE_POLL_JITTER_MS);
    if (Date.now() - started + pause > waitMs) break;
    await new Promise(resolve => setTimeout(resolve, pause));
  }
  console.error(`::error::the D-393 demo accounts are still held after ${Math.round(waitMs / 60_000)} minutes (${lastReason}); this run did not start`);
  return 1;
}

/** Release the lease only when this run holds it; a failed or skipped acquire never deletes another run's lease. */
async function releaseDemoAccountLease() {
  const token = process.env.GITHUB_TOKEN;
  const origin = process.env.GITHUB_API_URL || "https://api.github.com";
  const runId = process.env.GITHUB_RUN_ID;
  if (!token || !process.env.GITHUB_REPOSITORY || !runId) return 0;
  try {
    const held = await readDemoAccountLease(origin, token, Date.now());
    if (held.exists && held.holder !== null && held.holder.runId === runId) {
      await leaseGitHubRequest(origin, token, "DELETE", `/git/refs/${DEMO_ACCOUNT_LEASE_REF}`);
      console.log(`::notice::demo-account lease released by run ${runId}`);
    }
  } catch (error) {
    console.error(`::warning::demo-account lease release failed: ${error instanceof Error ? error.message.slice(0, 120) : "unknown"}`);
  }
  return 0;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const at = process.argv.indexOf("--account-lease");
  const mode = at >= 0 ? process.argv[at + 1] : "";
  if (mode === "acquire" || mode === "release") {
    const code = mode === "acquire" ? await acquireDemoAccountLease() : await releaseDemoAccountLease();
    process.exit(code);
  }
  console.error("usage: node scripts/liveQaAccountLease.mjs --account-lease acquire|release");
  process.exit(2);
}
