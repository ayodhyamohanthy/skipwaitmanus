#!/usr/bin/env node
// PUSH-qa (D-427/D-435/D-489): manual canonical push mode. Runs only from a
// workflow_dispatch, never the scheduled navigate job. It proves the release
// identity, the public push state and the signed-in Settings consent row for
// the demo seeker and referrer at 1280/390/320 without requesting permission or
// registering a subscription. Synthetic worker delivery is proved in
// e2e/web-push.e2e.ts; a real provider delivery, OS display and physical-device
// checks remain the release row's obligation. Fails closed while push is off.
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { ACCOUNTS, ORIGIN, redactor } from "./live-qa-signed-in.mjs";
import { identityProblem, trpcJson } from "./liveQaJourneyContracts.mjs";
import { isSha, readGitCommitMeta } from "./releaseSmokeCore.mjs";
import { pushStateSchema } from "../shared/pushNotifications.ts";

const TIMEOUT = 30_000;
const options = { timeout: TIMEOUT, maxRedirects: 0, failOnStatusCode: false };
const json = response => response.json().catch(() => null);

export const PUSH_QA_AUDIENCES = Object.freeze(["seeker", "referrer"]);
export const PUSH_QA_VIEWPORTS = Object.freeze([
  Object.freeze({ width: 1280, height: 900 }),
  Object.freeze({ width: 390, height: 844 }),
  Object.freeze({ width: 320, height: 568 }),
]);

async function canonicalRead(target) {
  const response = await fetch(`${ORIGIN}${target}`, { redirect: "manual", signal: AbortSignal.timeout(TIMEOUT), headers: { "cache-control": "no-cache" } });
  return { status: response.status, body: target.startsWith("/api/") ? await response.json().catch(() => null) : await response.text() };
}

async function releaseOf(read) {
  try {
    const health = await read("/api/health/ready"), home = await read("/");
    const web = readGitCommitMeta(home.body);
    if (health.status === 200 && home.status === 200 && health.body?.ok === true && health.body.state === "ready" && isSha(health.body.commitSha) && isSha(web)) return { api: health.body.commitSha, web };
  } catch { /* Unknown identity never authorizes browser or sign-in. */ }
  return { api: null, web: null };
}

/** Required evidence for a passing manual run; an absent or partial summary never passes. */
export function completenessProblems(summary) {
  const problems = [];
  const release = summary?.release ?? {};
  if (!isSha(release.api)) problems.push("API release SHA missing");
  if (!isSha(release.web)) problems.push("web release SHA missing");
  if (summary?.state?.state !== "available" || typeof summary?.state?.vapidKeyId !== "string" || !summary.state.vapidKeyId) problems.push("push state is not available");
  for (const audience of PUSH_QA_AUDIENCES) {
    const signIn = summary?.signIn?.[audience];
    if (!signIn?.ok || !signIn?.identityVerified) problems.push(`${audience} demo sign-in not verified`);
  }
  const steps = Array.isArray(summary?.steps) ? summary.steps : [];
  for (const audience of PUSH_QA_AUDIENCES) {
    for (const viewport of PUSH_QA_VIEWPORTS) {
      const step = steps.find(entry => entry?.audience === audience && entry?.width === viewport.width && entry?.scenario === "settings-consent");
      if (!step) { problems.push(`missing ${audience} ${viewport.width} settings evidence`); continue; }
      if (step.status !== 200) problems.push(`${audience} ${viewport.width} HTTP ${step.status}`);
      if (step.permission !== "default") problems.push(`${audience} ${viewport.width} permission was requested on load`);
      if (!Array.isArray(step.captures) || step.captures.length === 0) problems.push(`${audience} ${viewport.width} capture missing`);
      if (!Array.isArray(step.fails) || step.fails.length > 0) problems.push(`${audience} ${viewport.width} failed: ${(step.fails ?? []).join(", ")}`);
    }
  }
  if (summary?.failureCode) problems.push(`failed closed: ${summary.failureCode}`);
  return problems;
}

export async function runPushQa({
  passwords = { seeker: "", referrer: "" },
  launch = () => chromium.launch(),
  read = canonicalRead,
  outDir = "live-qa/push",
  persist = writeFile,
  makeDir = mkdir,
  appendSummary = async () => {},
  setOutput = async () => {},
  dispatch = { actions: process.env.GITHUB_ACTIONS === "true", eventName: process.env.GITHUB_EVENT_NAME ?? "" },
} = {}) {
  const redact = redactor([passwords.seeker, passwords.referrer, ...Object.values(ACCOUNTS).map(account => account.email)]);
  const sanitize = text => redact(text).replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted-email]");
  const summary = {
    origin: ORIGIN, mode: "push", release: { api: null, web: null }, stableRelease: false,
    state: { state: "unavailable", reason: "not_read" },
    signIn: { seeker: { ok: false, identityVerified: false, status: null }, referrer: { ok: false, identityVerified: false, status: null } },
    steps: [], failureCode: null,
    certification: "Manual canonical consent/state proof only. Synthetic worker delivery is proved by e2e/web-push.e2e.ts; a real push-service delivery, OS display and physical-device checks remain the release row's obligation.",
  };
  const fail = code => { summary.failureCode ??= code; throw Error(code); };
  let browser;
  const contexts = [];
  try {
    if (!dispatch.actions || dispatch.eventName !== "workflow_dispatch") fail("invalid_dispatch_context");
    if (!passwords.seeker || !passwords.referrer) fail("demo_credentials_missing");
    summary.release = await releaseOf(read);
    if (!summary.release.api || !summary.release.web) fail("release_unavailable");
    let stateReply;
    try { stateReply = await read("/api/push/state"); } catch { fail("push_state_unavailable"); }
    const state = pushStateSchema.safeParse(stateReply?.body);
    if (stateReply?.status !== 200 || !state.success) fail("invalid_live_evidence");
    summary.state = state.data.state === "available"
      ? { state: "available", vapidKeyId: state.data.vapidKeyId }
      : { state: "unavailable", reason: state.data.reason };
    if (summary.state.state !== "available") fail("push_unavailable");
    // An interrupted browser run still leaves explicitly incomplete, sanitized evidence.
    await makeDir(outDir, { recursive: true });
    await persist(path.join(outDir, "summary.json"), sanitize(JSON.stringify({ ...summary, failures: completenessProblems(summary) }, null, 2)));
    browser = await launch();
    for (const audience of PUSH_QA_AUDIENCES) {
      const context = await browser.newContext({ viewport: PUSH_QA_VIEWPORTS[0], serviceWorkers: "block" });
      contexts.push(context);
      const password = passwords[audience];
      let reply;
      try { reply = await context.request.post(`${ORIGIN}/api/auth/reviewer/sign-in`, { ...options, data: { email: ACCOUNTS[audience].email, password } }); }
      catch { fail("sign_in_request_failed"); }
      summary.signIn[audience].status = reply.status();
      if (reply.status() !== 200) fail("sign_in_rejected");
      let me;
      try {
        const identity = await context.request.get(`${ORIGIN}/api/trpc/auth.me`, options);
        if (identity.status() !== 200) fail("identity_unverified");
        me = trpcJson(await json(identity));
      } catch { fail("identity_unverified"); }
      if (identityProblem(audience, me?.email)) fail("identity_unverified");
      summary.signIn[audience].ok = true;
      summary.signIn[audience].identityVerified = true;
      const page = await context.newPage();
      const stepFails = [];
      let permission = "unknown";
      let captures = [];
      try {
        for (const viewport of PUSH_QA_VIEWPORTS) {
          await page.setViewportSize({ width: viewport.width, height: viewport.height });
          await page.goto(`${ORIGIN}/settings?section=notifications`, { waitUntil: "domcontentloaded", timeout: TIMEOUT });
          const heading = page.getByRole("heading", { name: "Updates on this device", exact: true });
          await heading.waitFor({ state: "visible", timeout: TIMEOUT });
          const turnOn = page.getByRole("button", { name: "Turn on notifications", exact: true });
          await turnOn.waitFor({ state: "visible", timeout: TIMEOUT });
          permission = await page.evaluate(() => (typeof Notification === "undefined" ? "unsupported" : Notification.permission));
          if (permission !== "default") stepFails.push(`permission-${permission}`);
          const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
          if (overflow) stepFails.push("horizontal-overflow");
          const capture = `push-${audience}-settings-${viewport.width}.png`;
          await page.screenshot({ path: path.join(outDir, capture), fullPage: false });
          captures = [...captures, capture];
          summary.steps.push({ audience, width: viewport.width, scenario: "settings-consent", status: 200, permission, captures: [capture], fails: [...stepFails] });
        }
      } catch {
        summary.steps.push({ audience, width: 0, scenario: "settings-consent", status: 0, permission, captures, fails: [...stepFails, "ui-state-missing"] });
        fail("ui_proof_failed");
      }
    }
  } catch {
    summary.failureCode ??= "ui_proof_failed";
  } finally {
    for (const context of contexts) try { await context.close(); } catch { summary.failureCode ??= "cleanup_failed"; }
    try { await browser?.close(); } catch { summary.failureCode ??= "cleanup_failed"; }
  }
  if (summary.release.api && summary.release.web) {
    const after = await releaseOf(read);
    summary.stableRelease = after.api === summary.release.api && after.web === summary.release.web;
    if (!summary.stableRelease) summary.failureCode ??= "release_drift";
  }
  summary.failures = completenessProblems(summary);
  if (summary.failureCode && !summary.failures.length) summary.failures.push("Canonical push QA failed closed");
  await makeDir(outDir, { recursive: true });
  await persist(path.join(outDir, "summary.json"), sanitize(JSON.stringify(summary, null, 2)));
  await appendSummary(sanitize(`## Push canonical consent proof\n\nAPI ${summary.release.api ?? "unknown"}; web ${summary.release.web ?? "unknown"}.\n\n${summary.failures.length ? summary.failures.map(value => `- FAIL: ${value}`).join("\n") : "Settings consent rows passed for the demo seeker and referrer at 1280/390/320 without requesting permission."}\n\n${summary.certification}\n`));
  if (summary.release.web) await setOutput(`web_sha=${summary.release.web}`);
  return { code: summary.failures.length ? 1 : 0, summary };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = await runPushQa({
      passwords: { seeker: process.env.REVIEWER_SEEKER_PASSWORD ?? "", referrer: process.env.REVIEWER_REFERRER_PASSWORD ?? "" },
      appendSummary: text => process.env.GITHUB_STEP_SUMMARY ? appendFile(process.env.GITHUB_STEP_SUMMARY, text) : Promise.resolve(),
      setOutput: text => process.env.GITHUB_OUTPUT ? appendFile(process.env.GITHUB_OUTPUT, `${text}\n`) : Promise.resolve(),
    });
    console.log(`push QA: ${result.code ? "FAIL (no activation proof)" : "PASS (consent/state proof only; worker e2e and physical device separate)"}`);
    process.exitCode = result.code;
  } catch { console.error("Push QA could not persist complete sanitized evidence"); process.exitCode = 1; }
}
