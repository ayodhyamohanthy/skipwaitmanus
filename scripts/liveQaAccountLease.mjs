// QA-live-account-exclusivity (D-150000000): the D-393 demo seeker and referrer have one owner at a time across
// the live-QA workflows. The lease is a GitHub tag ref whose annotated tag message names the holder run and its
// expiry: creating that ref succeeds for exactly one run (201) and is refused for every other (422), so two runs
// can never both hold the accounts. A waiting run polls while the holder's lease is live and never cancels it; a
// holder that died leaves an expired lease that the next waiter removes.
//
// This module is dependency-free on purpose: the demo-accounts-lease jobs run it right after actions/checkout,
// before pnpm install, so it may import node built-ins only and never a package such as zod.
import { pathToFileURL } from "node:url";

export const DEMO_ACCOUNT_LEASE_REF = "tags/qa-demo-account-lease";
export const DEMO_ACCOUNT_LEASE_TAG = "qa-demo-account-lease";
export const DEMO_ACCOUNT_LEASE_TTL_MS = 180 * 60_000;
export const DEMO_ACCOUNT_LEASE_WAIT_MS = 60 * 60_000;
export const DEMO_ACCOUNT_LEASE_POLL_MS = 10_000;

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
  for (;;) {
    const nowMs = Date.now();
    try {
      const held = await readDemoAccountLease(origin, token, nowMs);
      if (held.exists && held.holder !== null && held.holder.runId === runId && !held.holder.expired) return 0;
      if (held.exists && held.holder !== null && held.holder.expired) {
        // A holder that died left its lease behind: the next waiter removes it and tries again.
        await leaseGitHubRequest(origin, token, "DELETE", `/git/refs/${DEMO_ACCOUNT_LEASE_REF}`);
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
        lastReason = `run ${held.holder.runId} holds the demo-account lease until ${new Date(held.holder.expiresAt).toISOString()}`;
      } else {
        lastReason = "the demo-account lease ref holds no readable holder; waiting for its expiry";
      }
    } catch (error) {
      lastReason = `lease request failed: ${error instanceof Error ? error.message.slice(0, 120) : "unknown"}`;
    }
    if (!announced) { console.log(`::notice::waiting for the demo-account lease (${lastReason})`); announced = true; }
    if (Date.now() - started + pollMs > waitMs) break;
    await new Promise(resolve => setTimeout(resolve, pollMs));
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
