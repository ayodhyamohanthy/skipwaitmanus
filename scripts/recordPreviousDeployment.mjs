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
const DEPLOYMENT_ORIGIN = /^https:\/\/[a-z0-9-]+\.skipwait\.pages\.dev$/;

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
      `https://api.cloudflare.com/client/v4/accounts/${options.accountId}/pages/projects/${options.project}/deployments?env=production&per_page=10`,
      { headers: { authorization: `Bearer ${options.token}`, accept: "application/json" } },
    );
    if (!response.ok) {
      log(`record-previous-deployment: pages api answered ${response.status}; writing nothing`);
      return null;
    }
    const body = await response.json();
    const origin = currentProductionOrigin(Array.isArray(body?.result) ? body.result : []);
    if (!origin) {
      log("record-previous-deployment: no production deployment origin in the answer; writing nothing");
      return null;
    }
    const pointer = { origin, until: now + graceMs };
    mkdirSync(options.outDir, { recursive: true });
    writeFileSync(`${options.outDir}/${POINTER_FILE}`, `${JSON.stringify(pointer)}\n`);
    log(`record-previous-deployment: ${origin} until ${new Date(pointer.until).toISOString()}`);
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
