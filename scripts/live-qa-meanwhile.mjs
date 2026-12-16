#!/usr/bin/env node
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { ACCOUNTS, ORIGIN, redactor } from "./live-qa-signed-in.mjs";
import { identityProblem, trpcJson } from "./liveQaJourneyContracts.mjs";
import { isSha, readGitCommitMeta } from "./releaseSmokeCore.mjs";
import { AUDIENCES, VIEWPORTS, canonicalTarget, findMeanwhilePair, allowedBrowserRequest, completenessProblems } from "./liveQaMeanwhile.mjs";
import { createMeanwhileBrowserVerifier } from "./liveQaMeanwhileBrowser.mjs";

const TIMEOUT = 30_000;
const options = { timeout: TIMEOUT, maxRedirects: 0, failOnStatusCode: false };
const json = response => response.json().catch(() => null);
const fieldFreeCode = error => ["feature_off", "no_live_eligible_alternative", "invalid_live_evidence"].includes(error?.message) ? error.message : "invalid_live_evidence";

async function canonicalRead(target) {
  const response = await fetch(canonicalTarget(target), { redirect: "manual", signal: AbortSignal.timeout(TIMEOUT), headers: { "cache-control": "no-cache" } });
  return { status: response.status, body: target.startsWith("/api/") ? await response.json().catch(() => null) : await response.text(), cacheControl: response.headers.get("cache-control") ?? "" };
}
async function releaseOf(read) {
  try {
    const health = await read("/api/health/ready"), home = await read("/");
    const web = readGitCommitMeta(home.body);
    if (health.status === 200 && home.status === 200 && health.body?.ok === true && health.body.state === "ready" && isSha(health.body.commitSha) && isSha(web)) return { api: health.body.commitSha, web };
  } catch { /* Unknown identity never authorizes browser or sign-in. */ }
  return { api: null, web: null };
}

/** Read-only canonical UI evidence. Deliberate network faults are not production incident claims. */
export async function runMeanwhileQa({ password = "", launch = () => chromium.launch(), read = canonicalRead, outDir = "live-qa/meanwhile", persist = writeFile, makeDir = mkdir, appendSummary = async () => {}, setOutput = async () => {} } = {}) {
  const redact = redactor([password, ...Object.values(ACCOUNTS).map(account => account.email)]);
  const sanitize = text => redact(text).replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted-email]");
  const summary = { origin: ORIGIN, mode: "meanwhile", release: { api: null, web: null }, stableRelease: false, signIn: { ok: false, identityVerified: false, status: null, attempts: 0 }, pair: null, steps: [], failureCode: null, certification: "UI proof only. Real eligible data is required; error/offline are explicit fault simulations. The separate 24-hour Sentry watch remains required; this run never authorizes activation on its own." };
  let browser;
  const contexts = [];
  const fail = code => { summary.failureCode ??= code; throw Error(code); };
  try {
    if (process.env.GITHUB_ACTIONS !== "true" || process.env.GITHUB_EVENT_NAME !== "workflow_dispatch") fail("invalid_dispatch_context");
    if (!password) fail("demo_credentials_missing");
    summary.release = await releaseOf(read);
    if (!summary.release.api || !summary.release.web) fail("release_unavailable");
    try { summary.pair = await findMeanwhilePair(read); } catch (error) { fail(fieldFreeCode(error)); }
    // An interrupted browser run still leaves explicitly incomplete, sanitized evidence.
    await makeDir(outDir, { recursive: true });
    await persist(path.join(outDir, "summary.json"), sanitize(JSON.stringify({ ...summary, failures: completenessProblems(summary) }, null, 2)));
    browser = await launch();
    for (const audience of AUDIENCES) {
      const context = await browser.newContext({ viewport: VIEWPORTS[0], serviceWorkers: "block" });
      contexts.push(context);
      await context.route("**/*", async route => {
        const request = route.request();
        if (allowedBrowserRequest({ method: request.method(), url: request.url(), navigation: request.isNavigationRequest() })) await route.continue();
        else await route.abort("blockedbyclient");
      });
      if (audience === "seeker") {
        summary.signIn.attempts++;
        let reply;
        try { reply = await context.request.post(`${ORIGIN}/api/auth/reviewer/sign-in`, { ...options, data: { email: ACCOUNTS.seeker.email, password } }); }
        catch { fail("sign_in_request_failed"); }
        summary.signIn.status = reply.status();
        if (reply.status() !== 200) fail("sign_in_rejected");
        let me;
        try {
          const identity = await context.request.get(`${ORIGIN}/api/trpc/auth.me`, options);
          if (identity.status() !== 200) fail("identity_unverified");
          me = trpcJson(await json(identity));
        } catch { fail("identity_unverified"); }
        if (identityProblem("seeker", me?.email)) fail("identity_unverified");
        summary.signIn.ok = true;
        summary.signIn.identityVerified = true;
      }
    }
    const verify = createMeanwhileBrowserVerifier({ read, summary, persist, makeDir, outDir, sanitize });
    for (const [index, audience] of AUDIENCES.entries()) await verify(contexts[index], audience);
  } catch { summary.failureCode ??= "ui_proof_failed"; }
  finally {
    for (const context of contexts) try { await context.setOffline(false); await context.close(); } catch { summary.failureCode ??= "cleanup_failed"; }
    try { await browser?.close(); } catch { summary.failureCode ??= "cleanup_failed"; }
  }
  if (summary.release.api && summary.release.web) {
    const after = await releaseOf(read);
    summary.stableRelease = after.api === summary.release.api && after.web === summary.release.web;
    if (!summary.stableRelease) summary.failureCode ??= "release_drift";
  }
  summary.failures = completenessProblems(summary);
  if (summary.failureCode && !summary.failures.length) summary.failures.push("Canonical QA failed closed");
  await makeDir(outDir, { recursive: true });
  await persist(path.join(outDir, "summary.json"), sanitize(JSON.stringify(summary, null, 2)));
  await appendSummary(sanitize(`## Meanwhile canonical UI proof\n\nAPI ${summary.release.api ?? "unknown"}; web ${summary.release.web ?? "unknown"}.\n\n${summary.failures.length ? summary.failures.map(value => `- FAIL: ${value}`).join("\n") : "All required real UI scenarios passed."}\n\n${summary.certification}\n`));
  if (summary.release.web) await setOutput(`web_sha=${summary.release.web}`);
  return { code: summary.failures.length ? 1 : 0, summary };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = await runMeanwhileQa({ password: process.env.REVIEWER_SEEKER_PASSWORD ?? "", appendSummary: text => process.env.GITHUB_STEP_SUMMARY ? appendFile(process.env.GITHUB_STEP_SUMMARY, text) : Promise.resolve(), setOutput: text => process.env.GITHUB_OUTPUT ? appendFile(process.env.GITHUB_OUTPUT, `${text}\n`) : Promise.resolve() });
    console.log(`meanwhile QA: ${result.code ? "FAIL (no activation proof)" : "PASS (UI proof only; Sentry watch separate)"}`);
    process.exitCode = result.code;
  } catch { console.error("Meanwhile QA could not persist complete sanitized evidence"); process.exitCode = 1; }
}
