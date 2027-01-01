/**
 * DEPLOY-asset-previous-build (30 Dec 2026): record the deployment that is LIVE RIGHT NOW into the build that
 * is about to replace it, so a page open across the swap can still fetch the chunks it has not loaded yet.
 *
 * Three rules, because this runs on every deploy:
 *  1. It never fails the deploy. Any error - no token, a bad response, a shape we do not recognise - writes
 *     nothing and exits 0. A missing pointer means a fast 404, which is what we have today; a deploy that
 *     fails because the fallback's bookkeeping failed would be worse than the fault it fixes.
 *  2. It records the CURRENT production deployment, not the one being uploaded. Reading this the other way
 *     would serve the new build's assets to the old build's pages: the same bug with the arrow reversed.
 *  3. It only ever writes a `https://<id>.skipwait.pages.dev` origin, which is what the middleware accepts.
 *
 * The grace is deliberately shorter than the measured retention: a `b6ca75b8` deployment answered 13.4 hours
 * after its deploy and a `6a5cb1a6` deployment 7.8 hours after its own, so six hours cannot outlive its origin.
 */
import { mkdirSync, writeFileSync } from "node:fs";

// The window is time, not a count. Two deployments were measured still answering 13.4 h and 7.8 h after their own
// deploy, so the smaller of those two is the floor the origins really hold; 7 h sits under it with margin rather than
// under the 6 h that was a guess (OPS-asset-retention-window, 30 Dec 2026).
export const DEFAULT_GRACE_MS = 7 * 60 * 60 * 1000;
export const POINTER_FILE = "deploy-previous.json";
/**
 * DEPLOY-asset-previous-generations (30 Dec 2026): eighteen web deploys landed in 95 minutes - one every 5.3 -
 * so a pointer that kept only the build immediately before covered a five-minute window, and a chunk two
 * generations back answered 404 on a page still open. Keep the worst hour we have measured.
 */
// A safety valve against a malformed answer, never the binding constraint: eighteen deploys landed in 95 minutes
// (about 11.4 an hour), so a 7 h window is roughly 80 entries on the worst day measured. 120 leaves that headroom, and
// the cap can only bite if the window has already stopped mattering.
export const PREVIOUS_DEPLOYMENT_COUNT = 120;
const DEPLOYMENTS_PER_PAGE = 25;
/** Enough pages to fill the cap once, and one more to learn the list has ended. */
const MAX_DEPLOYMENT_PAGES = Math.ceil(PREVIOUS_DEPLOYMENT_COUNT / DEPLOYMENTS_PER_PAGE) + 1;
const DEPLOYMENT_ORIGIN = /^https:\/\/[a-z0-9-]+\.skipwait\.pages\.dev$/;

/**
 * The generations to keep, newest first. Each entry expires from its OWN deploy time, never from this deploy's:
 * refreshing an old entry's life on every deploy is how a pointer outlives the origin it names, and the
 * middleware's grace is only safe because it stays inside the measured retention.
 */
export function previousProductionOrigins(deployments, { now, graceMs = DEFAULT_GRACE_MS, count = PREVIOUS_DEPLOYMENT_COUNT } = {}) {
  const entries = [];
  for (const deployment of deployments ?? []) {
    if (!deployment || deployment.environment !== "production") continue;
    const url = typeof deployment.url === "string" ? deployment.url.replace(/\/$/, "") : "";
    if (!DEPLOYMENT_ORIGIN.test(url)) continue;
    const createdAt = Date.parse(String(deployment.created_on ?? ""));
    const until = (Number.isFinite(createdAt) ? createdAt : now) + graceMs;
    if (until <= now) continue;
    entries.push({ origin: url, until });
  }
  entries.sort((a, b) => b.until - a.until);
  const kept = [];
  const seen = new Set();
  for (const entry of entries) {
    if (seen.has(entry.origin)) continue;
    seen.add(entry.origin);
    kept.push(entry);
    if (kept.length >= count) break;
  }
  return kept;
}

/** The newest production deployment in the list, which is the one serving traffic before this deploy. */
export function currentProductionOrigin(deployments) {
  for (const deployment of deployments ?? []) {
    if (!deployment || deployment.environment !== "production") continue;
    const url = typeof deployment.url === "string" ? deployment.url.replace(/\/$/, "") : "";
    if (DEPLOYMENT_ORIGIN.test(url)) return url;
  }
  return null;
}

export async function recordPreviousDeployment(options) {
  const log = options.log ?? (() => undefined);
  const now = options.now ?? Date.now();
  const graceMs = options.graceMs ?? DEFAULT_GRACE_MS;
  const count = options.count ?? PREVIOUS_DEPLOYMENT_COUNT;
  try {
    // The window is time-based now, so the list has to be read past one page: a single page of 25 covers about two
    // hours at the measured cadence. Each page is read at most once, and a page that adds nothing new ends the walk -
    // an answer that repeats itself must not spin.
    const deployments = [];
    const seen = new Set();
    for (let page = 1; page <= MAX_DEPLOYMENT_PAGES; page += 1) {
      const response = await options.fetchImpl(
        `https://api.cloudflare.com/client/v4/accounts/${options.accountId}/pages/projects/${options.project}/deployments?env=production&per_page=${DEPLOYMENTS_PER_PAGE}&page=${page}`,
        { headers: { authorization: `Bearer ${options.token}`, accept: "application/json" } },
      );
      if (!response.ok) {
        if (page === 1) {
          log(`record-previous-deployment: pages api answered ${response.status}; writing nothing`);
          return null;
        }
        log(`record-previous-deployment: page ${page} answered ${response.status}; keeping what page 1..${page - 1} gave`);
        break;
      }
      const body = await response.json();
      const listed = Array.isArray(body?.result) ? body.result : [];
      let added = 0;
      for (const deployment of listed) {
        const url = typeof deployment?.url === "string" ? deployment.url : "";
        if (seen.has(url)) continue;
        seen.add(url);
        deployments.push(deployment);
        added += 1;
      }
      const kept = previousProductionOrigins(deployments, { now, graceMs, count });
      if (added === 0 || listed.length < DEPLOYMENTS_PER_PAGE || kept.length >= count) break;
    }
    const origins = previousProductionOrigins(deployments, { now, graceMs, count });
    if (!origins.length) {
      log("record-previous-deployment: no production deployment origin in the answer; writing nothing");
      return null;
    }
    const pointer = { origins };
    mkdirSync(options.outDir, { recursive: true });
    writeFileSync(`${options.outDir}/${POINTER_FILE}`, `${JSON.stringify(pointer)}\n`);
    log(`record-previous-deployment: ${origins.length} generation(s) kept, newest ${origins[0].origin} until ${new Date(origins[0].until).toISOString()}`);
    return pointer;
  } catch (error) {
    log(`record-previous-deployment: ${error instanceof Error ? error.message : String(error)}; writing nothing`);
    return null;
  }
}

/** `node scripts/recordPreviousDeployment.mjs <outDir>` - never throws, never exits non-zero. */
async function main() {
  const outDir = process.argv[2] || "dist/public";
  const token = process.env.CLOUDFLARE_API_TOKEN || "";
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID || "";
  const project = process.env.CLOUDFLARE_PAGES_PROJECT || "skipwait";
  if (!token || !accountId) {
    console.log("record-previous-deployment: no Cloudflare token or account; writing nothing");
    return;
  }
  await recordPreviousDeployment({ fetchImpl: fetch, outDir, accountId, project, token, log: message => console.log(message) });
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  main().catch(() => undefined);
}
