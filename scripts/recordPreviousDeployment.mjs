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

export const DEFAULT_GRACE_MS = 6 * 60 * 60 * 1000;
export const POINTER_FILE = "deploy-previous.json";
/**
 * DEPLOY-asset-previous-generations (30 Dec 2026): eighteen web deploys landed in 95 minutes - one every 5.3 -
 * so a pointer that kept only the build immediately before covered a five-minute window, and a chunk two
 * generations back answered 404 on a page still open. Keep the worst hour we have measured.
 */
export const PREVIOUS_DEPLOYMENT_COUNT = 18;
const DEPLOYMENTS_PER_PAGE = 25;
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
  try {
    const response = await options.fetchImpl(
      `https://api.cloudflare.com/client/v4/accounts/${options.accountId}/pages/projects/${options.project}/deployments?env=production&per_page=${DEPLOYMENTS_PER_PAGE}`,
      { headers: { authorization: `Bearer ${options.token}`, accept: "application/json" } },
    );
    if (!response.ok) {
      log(`record-previous-deployment: pages api answered ${response.status}; writing nothing`);
      return null;
    }
    const body = await response.json();
    const origins = previousProductionOrigins(Array.isArray(body?.result) ? body.result : [], { now, graceMs });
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
