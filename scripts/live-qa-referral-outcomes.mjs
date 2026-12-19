#!/usr/bin/env node
// OUTCOME-qa (D-426, packet §5/§7): manual-dispatch Live QA "referral-outcomes" mode on
// https://skipwait.me. It signs in as the fixed D-393 demo seeker and referrer, proves the
// current production switch state on the canonical origin and verifies the privacy boundary:
// while REFERRAL_OUTCOMES_ENABLED is false every outcome path answers 404 not_available before
// authentication or storage work, no outcome panel or request appears on signed-in pages, and
// nothing is written. Read-only; never activates the switch or submits a report.
// Only a redacted summary and redacted captures are persisted.
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { ACCOUNTS, ORIGIN, redactor } from "./live-qa-signed-in.mjs";
import { identityProblem, trpcJson } from "./liveQaJourneyContracts.mjs";
import { isSha, readGitCommitMeta } from "./releaseSmokeCore.mjs";

const TIMEOUT = 30_000;
const options = { timeout: TIMEOUT, maxRedirects: 0, failOnStatusCode: false };
const OUTCOME_PATHS = [/^\/api\/company-referrals\/[^/]+\/outcomes$/, /^\/api\/companies\/[^/]+\/outcomes$/];
const ROUTES = ["/explore", "/requests", "/queue"];
const VIEWPORTS = [{ width: 1280, height: 900 }, { width: 390, height: 844 }];
const json = response => response.json().catch(() => null);
const sameOrigin = target => {
  try { return new URL(target, ORIGIN).origin === ORIGIN; } catch { return false; }
};

async function canonicalRead(target) {
  const response = await fetch(`${ORIGIN}${target}`, {
    redirect: "manual", signal: AbortSignal.timeout(TIMEOUT), headers: { "cache-control": "no-cache" },
  });
  const body = target.startsWith("/api/") ? await json(response) : await response.text().catch(() => "");
  return { status: response.status, body, cacheControl: response.headers.get("cache-control") ?? "" };
}
async function releaseOf(read) {
  try {
    const health = await read("/api/health/ready");
    const home = await read("/");
    const web = readGitCommitMeta(home.body);
    if (health.status === 200 && home.status === 200 && health.body?.ok === true
      && health.body.state === "ready" && isSha(health.body.commitSha) && isSha(web)) return { api: health.body.commitSha, web };
  } catch { /* Unknown identity never authorizes browser or sign-in. */ }
  return { api: null, web: null };
}

/** The live switch state from the canonical public route; 404 not_available is the documented off baseline. */
export function outcomeSwitchState(response) {
  if (response.status === 404 && response.body?.error === "not_available") return "off";
  if (response.status === 200) return "on";
  if (response.status === 503 && response.body?.error === "temporarily_unavailable") return "unavailable";
  return "invalid";
}
export function completenessProblems(summary) {
  const problems = [];
  if (!summary.release.api || !summary.release.web) problems.push("release identity unavailable");
  if (!summary.stableRelease) problems.push("release drifted during the run");
  if (!summary.signIn.seeker.ok || !summary.signIn.seeker.identityVerified) problems.push("seeker sign-in not verified");
  if (!summary.signIn.referrer.ok || !summary.signIn.referrer.identityVerified) problems.push("referrer sign-in not verified");
  if (summary.featureState === "off") {
    if (summary.endpointChecks.canonicalPublic !== 404) problems.push("off public company endpoint did not answer 404");
    if (summary.endpointChecks.canonicalPrivate !== 404) problems.push("off private endpoint did not answer 404 before authentication");
    if (summary.endpointChecks.signedIn !== 404) problems.push("off signed-in endpoint did not answer 404 not_available");
    if (summary.endpointChecks.cachePrivate !== true) problems.push("private endpoint cache directive missing");
    if (summary.endpointChecks.cachePublic !== true) problems.push("public endpoint cache directive missing");
    if (summary.browser.outcomeRequests !== 0) problems.push("outcome request observed while the switch is off");
    if (summary.browser.outcomePanels !== 0) problems.push("outcome panel rendered while the switch is off");
    if (summary.browser.pagesLoaded !== ROUTES.length * VIEWPORTS.length * 2) problems.push("not every signed-in page loaded");
  } else if (summary.featureState === "on") {
    if (summary.endpointChecks.signedOutPrivate !== 401) problems.push("signed-out private outcome endpoint did not answer 401");
    if (!summary.endpointChecks.publicShapeOk) problems.push("public company outcome payload shape invalid");
  } else problems.push("outcome switch state not proven");
  return problems;
}

export async function runReferralOutcomesQa({
  seekerPassword = "", referrerPassword = "", launch = () => chromium.launch(), read = canonicalRead,
  outDir = "live-qa/referral-outcomes", persist = writeFile, makeDir = mkdir,
  appendSummary = async () => {}, setOutput = async () => {},
} = {}) {
  const redact = redactor([seekerPassword, referrerPassword, ACCOUNTS.seeker.email, ACCOUNTS.referrer.email]);
  const sanitize = text => redact(text).replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted-email]");
  const summary = {
    origin: ORIGIN, mode: "referral-outcomes", release: { api: null, web: null }, stableRelease: false,
    featureState: "unknown", signIn: {
      seeker: { ok: false, identityVerified: false, status: null },
      referrer: { ok: false, identityVerified: false, status: null },
    },
    endpointChecks: {
      canonicalPublic: null, canonicalPrivate: null, signedIn: null, signedOutPrivate: null,
      cachePrivate: false, cachePublic: false, publicShapeOk: false,
    },
    browser: { pagesLoaded: 0, outcomeRequests: 0, outcomePanels: 0, captures: [] },
    failureCode: null,
    certification: "Read-only live boundary proof on the canonical origin. It never activates REFERRAL_OUTCOMES_ENABLED, never submits an outcome and never proves report journeys; composed MySQL/report proof lives in e2e/referral-outcomes.e2e.ts.",
  };
  let browser;
  const contexts = [];
  const fail = code => { summary.failureCode ??= code; throw Error(code); };
  try {
    if (process.env.GITHUB_ACTIONS !== "true" || process.env.GITHUB_EVENT_NAME !== "workflow_dispatch") fail("invalid_dispatch_context");
    if (!seekerPassword || !referrerPassword) fail("demo_credentials_missing");
    summary.release = await releaseOf(read);
    if (!summary.release.api || !summary.release.web) fail("release_unavailable");
    await makeDir(outDir, { recursive: true });

    // Public company endpoint decides the live switch state and must be anonymous and uncached.
    const publicProbe = await read("/api/companies/stripe/outcomes");
    summary.featureState = outcomeSwitchState(publicProbe);
    summary.endpointChecks.canonicalPublic = publicProbe.status;
    summary.endpointChecks.cachePublic = publicProbe.cacheControl === "no-store";
    if (summary.featureState === "off") {
      const privateProbe = await read("/api/company-referrals/1/outcomes");
      summary.endpointChecks.canonicalPrivate = privateProbe.status;
      summary.endpointChecks.cachePrivate = privateProbe.cacheControl === "private, no-store";
      if (privateProbe.status !== 404 || privateProbe.body?.error !== "not_available") fail("private_off_gate_broken");
      if (publicProbe.status !== 404 || publicProbe.body?.error !== "not_available") fail("public_off_gate_broken");
    } else if (summary.featureState === "on") {
      const publicBody = publicProbe.body;
      const validCounts = Array.isArray(publicBody?.counts) && publicBody.counts.every(row =>
        typeof row?.value === "string" && ["referred", "interview", "offer", "hired"].includes(row.value)
        && Number.isInteger(row?.count) && row.count >= 3)
        && typeof publicBody?.asOf === "string" && /^[1-9]\d{3}-\d{2}-\d{2}$/.test(publicBody.asOf);
      summary.endpointChecks.publicShapeOk = validCounts;
      if (!validCounts) fail("public_shape_invalid");
      const signedOut = await read("/api/company-referrals/1/outcomes");
      summary.endpointChecks.signedOutPrivate = signedOut.status;
      summary.endpointChecks.cachePrivate = signedOut.cacheControl === "private, no-store";
    } else fail("switch_state_unproven");

    await persist(path.join(outDir, "summary.json"), sanitize(JSON.stringify({ ...summary, failures: completenessProblems(summary) }, null, 2)));
    browser = await launch();
    for (const role of ["seeker", "referrer"]) {
      const context = await browser.newContext({ viewport: VIEWPORTS[0], serviceWorkers: "block" });
      contexts.push(context);
      await context.route("**/*", async route => {
        const request = route.request();
        if (!sameOrigin(request.url())) return route.abort("blockedbyclient");
        if (request.method() !== "GET" && !sameOrigin(request.url())) return route.abort("blockedbyclient");
        return route.continue();
      });
      const account = ACCOUNTS[role];
      let reply;
      try {
        reply = await context.request.post(`${ORIGIN}/api/auth/reviewer/sign-in`, {
          ...options, data: { email: account.email, password: role === "seeker" ? seekerPassword : referrerPassword },
        });
      } catch { fail("sign_in_request_failed"); }
      summary.signIn[role].status = reply.status();
      if (reply.status() !== 200) fail("sign_in_rejected");
      let me;
      try {
        const identity = await context.request.get(`${ORIGIN}/api/trpc/auth.me`, options);
        if (identity.status() !== 200) fail("identity_unverified");
        me = trpcJson(await json(identity));
      } catch { fail("identity_unverified"); }
      if (identityProblem(role, me?.email)) fail("identity_unverified");
      summary.signIn[role].ok = true;
      summary.signIn[role].identityVerified = true;

      if (summary.featureState === "off") {
        const signedIn = await context.request.get(`${ORIGIN}/api/company-referrals/1/outcomes`, options);
        summary.endpointChecks.signedIn = signedIn.status();
        const body = await signedIn.json().catch(() => null);
        if (signedIn.status() !== 404 || body?.error !== "not_available") fail("signed_in_off_gate_broken");
        if ((signedIn.headers()["cache-control"] ?? "") !== "private, no-store") fail("signed_in_cache_directive_missing");
        let outcomeRequests = 0;
        const panelCounts = [];
        const page = await context.newPage();
        page.on("request", request => {
          try {
            if (OUTCOME_PATHS.some(pattern => pattern.test(new URL(request.url()).pathname))) outcomeRequests += 1;
          } catch { /* ignore */ }
        });
        for (const viewport of VIEWPORTS) {
          await page.setViewportSize(viewport);
          for (const route of ROUTES) {
            const response = await page.goto(`${ORIGIN}${route}`, { waitUntil: "domcontentloaded", timeout: TIMEOUT }).catch(() => null);
            if (!response || response.status() >= 500) fail("page_load_failed");
            await page.waitForTimeout(250);
            panelCounts.push(await page.locator('[data-testid="outcome-panel"], [data-testid="company-outcomes-line"]').count());
            summary.browser.pagesLoaded += 1;
            if (route === "/requests" || route === "/queue") {
              const name = `outcomes-off-${role}-${route.slice(1)}-${viewport.width}.png`;
              await page.screenshot({ path: path.join(outDir, name), fullPage: false });
              summary.browser.captures.push(name);
            }
          }
        }
        summary.browser.outcomeRequests += outcomeRequests;
        summary.browser.outcomePanels += panelCounts.reduce((sum, count) => sum + count, 0);
        await page.close();
      }
      await context.close();
      contexts.pop();
    }
  } catch { summary.failureCode ??= "live_boundary_proof_failed"; }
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
  await appendSummary(sanitize(`## Referral outcomes live boundary proof\n\nAPI ${summary.release.api ?? "unknown"}; web ${summary.release.web ?? "unknown"}; switch ${summary.featureState}.\n\n${summary.failures.length ? summary.failures.map(value => `- FAIL: ${value}`).join("\n") : "All required read-only boundary scenarios passed."}\n\n${summary.certification}\n`));
  if (summary.release.web) await setOutput(`web_sha=${summary.release.web}`);
  return { code: summary.failures.length ? 1 : 0, summary };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = await runReferralOutcomesQa({
      seekerPassword: process.env.REVIEWER_SEEKER_PASSWORD ?? "",
      referrerPassword: process.env.REVIEWER_REFERRER_PASSWORD ?? "",
      appendSummary: text => process.env.GITHUB_STEP_SUMMARY ? appendFile(process.env.GITHUB_STEP_SUMMARY, text) : Promise.resolve(),
      setOutput: text => process.env.GITHUB_OUTPUT ? appendFile(process.env.GITHUB_OUTPUT, `${text}\n`) : Promise.resolve(),
    });
    console.log(`referral-outcomes QA: ${result.code ? "FAIL (no live boundary proof)" : "PASS (read-only boundary proof only)"}`);
    process.exitCode = result.code;
  } catch {
    console.error("Referral outcomes QA could not persist complete sanitized evidence");
    process.exitCode = 1;
  }
}
