#!/usr/bin/env node
// SHARE-qa (D-507, packet §6 step 6) and SHARE-waiting-request release acceptance (D-427, D-497):
// manual-dispatch live probe for request sharing.
// BEFORE SHARE-waiting-request flips REQUEST_SHARING_ENABLED the live release must expose no
// sharing surface: all six routes answer the early 404 gate, token routes carry no-store /
// no-referrer / noindex headers on success and error, and the public token page carries no token
// facts. That dark probe performs reads only: no sign-in, no share link, no request, no post, no spend.
// Once sharing is switched on, the same mode runs the D-393 demo-only enabled journey: the demo seeker
// creates a sandbox request, previews and creates its share link, the public landing shows only the
// safe facts, the demo referrer resolves it with a work-email-code session and accepts, the owner
// revokes it, and the run cleans up its own sandbox request. No external post, real employee contact
// or real-money QA.
import { randomUUID } from "node:crypto";
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { request as playwrightRequest } from "playwright";
import { ACCOUNTS, ORIGIN, redactor, signInMessage } from "./live-qa-signed-in.mjs";
import {
  SANDBOX_COMPANY, createdRequest, directoryCompany, freeWallet, identityProblem, seekerRequests, transitionProblems,
  trpcJson, uploadedAttachment,
} from "./liveQaJourneyContracts.mjs";
import { MIN_CREDITS, RESUME } from "./live-qa-journeys.mjs";
import { JOURNEY_NOTE } from "./liveQaReferrerJourney.mjs";
import { isSha, readGitCommitMeta } from "./releaseSmokeCore.mjs";

const TOKEN = "A".repeat(43);
const TIMEOUT = 30_000;
const TOKEN_HEADERS = {
  "cache-control": "private, no-store",
  "referrer-policy": "no-referrer",
  "x-robots-tag": "noindex, nofollow, noarchive",
};
const SAME_ORIGIN = { origin: ORIGIN, "sec-fetch-site": "same-origin" };

function markdownOf(summary) {
  const rows = ["## Live QA request sharing", "",
    `Origin ${summary.origin} · API \`${summary.release.api?.slice(0, 8) ?? "unknown"}\` · web \`${summary.release.web?.slice(0, 8) ?? "unknown"}\` · journey \`${summary.enabledLiveJourney}\``, "",
    "| Step | Result | Detail |", "|---|---|---|"];
  for (const step of summary.steps) rows.push(`| ${step.name} | ${step.ok ? "ok" : "FAIL"} | ${String(step.detail ?? "").replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/[\r\n]+/g, " ").slice(0, 120)} |`);
  return `${rows.join("\n")}\n`;
}

async function releaseOf(fetchText) {
  const release = { api: null, web: null };
  try {
    const health = JSON.parse(await fetchText(`${ORIGIN}/api/health/ready`));
    if (health.ok === true && health.state === "ready" && isSha(health.commitSha)) release.api = health.commitSha;
  } catch { /* Missing release identity fails the probe. */ }
  try { release.web = readGitCommitMeta(await fetchText(`${ORIGIN}/`)); } catch { /* Same. */ }
  return release;
}

const header = (response, name) => {
  const headers = response?.headers;
  const value = headers && typeof headers.get === "function" ? headers.get(name) : headers?.[name];
  return (value ?? "").toLowerCase().replace(/\s+/g, "");
};

/** One demo account's cookie context: reviewer sign-in, then the identity is re-verified. */
async function signInDemo(playwright, audience, password) {
  if (!password) throw new Error(`${ACCOUNTS[audience].secret} secret is missing`);
  const context = await playwright.newContext({ baseURL: ORIGIN });
  const response = await context.post("/api/auth/reviewer/sign-in", { data: { email: ACCOUNTS[audience].email, password }, failOnStatusCode: false, maxRedirects: 0, timeout: TIMEOUT });
  if (response.status() !== 200) throw new Error(`${audience}: ${signInMessage(response.status())}`);
  const me = await context.get("/api/trpc/auth.me", { failOnStatusCode: false, timeout: TIMEOUT });
  const email = me.status() === 200 ? trpcJson(await me.json().catch(() => null))?.email : null;
  const problem = identityProblem(audience, email);
  if (problem) throw new Error(problem);
  return context;
}

async function call(context, method, pathname, data, headers = {}) {
  const response = await context.fetch(pathname, {
    method, failOnStatusCode: false, maxRedirects: 0, timeout: TIMEOUT,
    ...(data === undefined ? {} : { data }),
    ...(method === "GET" ? {} : { headers: { ...SAME_ORIGIN, ...headers } }),
  });
  return { status: response.status(), body: await response.json().catch(() => null), headers: response.headers() };
}

/** The demo seeker's fresh sandbox request for this run: free allowance, validated company, demo resume, replay-safe key. */
async function createShareRequest(seeker) {
  const wallet = await call(seeker, "GET", "/api/credits/summary");
  const before = wallet.status === 200 ? freeWallet(wallet.body) : null;
  if (!before || before.free < MIN_CREDITS) throw new Error("the demo seeker's free-only allowance is required; nothing was sent or bought");
  const directory = await call(seeker, "GET", `/api/companies/${SANDBOX_COMPANY.slug}`);
  if (directory.status !== 200 || !directoryCompany(directory.body)) throw new Error("the validated sandbox company is required; nothing was sent");
  const upload = await call(seeker, "POST", "/api/documents", RESUME);
  const attachmentId = uploadedAttachment({ status: upload.status, body: upload.body });
  if (attachmentId === null) throw new Error("the demo resume upload failed; no request was sent");
  const body = { companySlug: SANDBOX_COMPANY.slug, targetRoleUrl: SANDBOX_COMPANY.jobUrl, attachmentIds: [attachmentId], candidateMessage: JOURNEY_NOTE };
  const key = randomUUID();
  let reply = null;
  for (let attempt = 0; attempt < 2 && (reply === null || reply.status >= 500); attempt++) {
    try { reply = await call(seeker, "POST", "/api/company-referrals", body, { "Idempotency-Key": key }); } catch { /* a lost reply is replayed with the same key */ }
  }
  const created = reply ? createdRequest({ status: reply.status, body: reply.body }) : null;
  if (!created) throw new Error(`the request was not confirmed (${reply ? `HTTP ${reply.status}` : "no answer"})`);
  return created.requestId;
}

/** The D-393 demo-only enabled journey: share -> public landing -> work-email-code resolve -> accept -> revoke -> cleanup. */
async function runEnabledJourney({ passwords, playwright, log, summary, step }) {
  const redact = redactor(Object.values(passwords));
  const say = line => log(redact(line));
  let seeker = null, referrer = null, anonymous = null;
  let requestId = null, accepted = false, cleaned = false;
  const cleanup = async () => {
    if (requestId === null || cleaned) return;
    cleaned = true;
    try {
      if (accepted) await call(referrer, "POST", `/api/company-referrals/${requestId}/step-back`);
      const withdraw = await call(seeker, "POST", `/api/company-referrals/${requestId}/withdraw`);
      const mine = await call(seeker, "GET", "/api/company-referrals/mine");
      const rows = mine.status === 200 ? seekerRequests(mine.body) : null;
      const status = rows?.find(row => row.id === requestId)?.status ?? null;
      step("cleanup", withdraw.status === 200 || status === "withdrawn", `request ${requestId} ${status ?? "unknown"}`);
    } catch {
      step("cleanup", false, `request ${requestId} cleanup could not be confirmed`);
    }
  };
  try {
    seeker = await signInDemo(playwright, "seeker", passwords.seeker);
    referrer = await signInDemo(playwright, "referrer", passwords.referrer);
    anonymous = await playwright.newContext({ baseURL: ORIGIN });
    step("demo-sign-in", true, "demo seeker and referrer signed in");
    try {
      requestId = await createShareRequest(seeker);
      step("request-created", true, `request ${requestId}`);
    } catch (error) {
      step("request-created", false, error instanceof Error ? error.message : "the request was not confirmed");
      return;
    }
    const preview = await call(seeker, "GET", `/api/company-referrals/${requestId}/share-link/preview`);
    const expectedText = preview.status === 200 && typeof preview.body?.companyName === "string" && typeof preview.body?.roleTitle === "string"
      ? `Anyone at ${preview.body.companyName} who can refer me for ${preview.body.roleTitle}? I'm on SkipWait.` : null;
    const previewOk = preview.status === 200 && typeof preview.body?.publicationDigest === "string" && preview.body?.text === expectedText;
    step("owner-preview", previewOk, `HTTP ${preview.status}`);
    if (!previewOk) return;
    const meta = await call(seeker, "GET", `/api/company-referrals/${requestId}/share-link`);
    if (meta.status === 200 && meta.body?.state === "active") await call(seeker, "POST", `/api/company-referrals/${requestId}/share-link/revoke`, {});
    const created = await call(seeker, "POST", `/api/company-referrals/${requestId}/share-link`, { operationId: randomUUID(), publicationDigest: preview.body.publicationDigest });
    const createdOk = (created.status === 200 || created.status === 201) && created.body?.state === "created" && typeof created.body?.url === "string";
    step("owner-create", createdOk, `HTTP ${created.status}${created.body?.state ? ` ${created.body.state}` : ""}`);
    if (!createdOk) return;
    const token = created.body.url.split("/").pop();
    // D-393 sandbox isolation: a sandbox request never becomes public to an anonymous viewer; the demo
    // referrer (the sandbox referrer) sees the same minimal public landing.
    const anonymousLanding = await call(anonymous, "GET", `/api/request-shares/${token}`);
    step("sandbox-anonymous-hidden", anonymousLanding.status === 404 && anonymousLanding.body?.error === "not_available", `HTTP ${anonymousLanding.status}`);
    const landing = await call(referrer, "GET", `/api/request-shares/${token}`);
    const landingOk = landing.status === 200 && landing.body?.state === "open" && landing.body?.companyName === preview.body.companyName && landing.body?.roleTitle === preview.body.roleTitle
      && header(landing, "cache-control") === "private,no-store"
      && header(landing, "referrer-policy") === "no-referrer"
      && header(landing, "x-robots-tag") === "noindex,nofollow,noarchive"
      && !JSON.stringify(landing.body).includes(token);
    step("public-landing", landingOk, `HTTP ${landing.status}`);
    const resolve = await call(referrer, "POST", `/api/request-shares/${token}/resolve`, {});
    const resolveOk = resolve.status === 200 && resolve.body?.state === "review" && resolve.body?.nextHref === `/queue?request=${requestId}`;
    step("referrer-resolve", resolveOk, `HTTP ${resolve.status}${resolve.body?.state ? ` ${resolve.body.state}` : ""}`);
    if (!resolveOk) return;
    const claim = await call(referrer, "POST", `/api/company-referrals/${requestId}/claim`, {});
    const claimed = claim.status === 200 && claim.body?.claimed === true && claim.body?.requestId === requestId;
    step("referrer-claim", claimed, `HTTP ${claim.status}`);
    if (!claimed) return;
    const review = await call(referrer, "POST", `/api/company-referrals/${requestId}/review`, { decision: "approved", vouchBasis: "known_work" });
    accepted = review.status === 200 && review.body?.status === "approved";
    step("referrer-accept", accepted, `HTTP ${review.status}`);
    const revoke = await call(seeker, "POST", `/api/company-referrals/${requestId}/share-link/revoke`, {});
    const revoked = revoke.status === 200 && revoke.body?.revoked === true;
    step("owner-revoke", revoked, `HTTP ${revoke.status}`);
    const afterLanding = await call(referrer, "GET", `/api/request-shares/${token}`);
    const afterResolve = await call(referrer, "POST", `/api/request-shares/${token}/resolve`, {});
    const closed = afterLanding.status === 404 && afterLanding.body?.error === "not_available" && afterResolve.status === 200 && afterResolve.body?.state === "not_available";
    step("revoked-link-closed", closed, `landing HTTP ${afterLanding.status}; resolve ${afterResolve.body?.state ?? afterResolve.status}`);
  } catch (error) {
    step("enabled-journey", false, error instanceof Error ? error.message : "the enabled journey could not complete");
  } finally {
    await cleanup().catch(() => undefined);
    for (const context of [seeker, referrer, anonymous]) await context?.dispose?.().catch(() => undefined);
  }
}

export async function runRequestSharingQa({
  trigger,
  passwords = {},
  fetchImpl = fetch,
  fetchText = async url => (await fetch(url, { signal: AbortSignal.timeout(TIMEOUT), headers: { "cache-control": "no-cache" } })).text(),
  mkdir: makeDir = mkdir,
  writeFile: write = writeFile,
  appendSummary = () => Promise.resolve(),
  setOutput = () => Promise.resolve(),
  log = () => undefined,
  outDir = "live-qa",
  playwright = playwrightRequest,
} = {}) {
  const summary = {
    origin: ORIGIN, mode: "request-sharing", trigger, release: await releaseOf(fetchText),
    steps: [], writes: 0, signIn: false, enabledLiveJourney: "not_run_dark_gate_only",
  };
  const step = (name, ok, detail = "") => {
    summary.steps.push({ name, ok, detail });
    log(`request-sharing ${name}: ${ok ? "ok" : "FAIL"}${detail ? ` — ${detail}` : ""}`);
    return ok;
  };
  const finish = async () => {
    await makeDir(outDir, { recursive: true });
    await write(path.join(outDir, "summary.json"), JSON.stringify(summary, null, 2));
    await appendSummary(markdownOf(summary));
    if (summary.release.web) await setOutput(`web_sha=${summary.release.web}`);
    return { code: summary.steps.every(item => item.ok) ? 0 : 1, summary };
  };
  if (trigger !== "workflow_dispatch") {
    step("dispatch-only", false, "manual workflow_dispatch only; nothing was probed or changed");
    return finish();
  }
  step("release", Boolean(summary.release.api && summary.release.web), `api ${summary.release.api?.slice(0, 8) ?? "unknown"} web ${summary.release.web?.slice(0, 8) ?? "unknown"}`);
  const json = async (pathname, init) => {
    const response = await fetchImpl(`${ORIGIN}${pathname}`, { ...init, redirect: "manual", signal: AbortSignal.timeout(TIMEOUT), headers: { "cache-control": "no-cache", ...(init?.headers ?? {}) } });
    return { response, body: await response.json().catch(() => null) };
  };
  const offError = (body) => body !== null && typeof body === "object" && body.error === "not_available";
  // The owner preview route tells which side of the release this deployment is on: off answers the early 404
  // gate; on answers 401 sign_in_required (the public token route answers 404 not_available for an unknown token
  // on both sides, so it cannot tell them apart).
  const probe = await json("/api/company-referrals/1/share-link/preview", { method: "GET" });
  if (!(probe.response.status === 404 && offError(probe.body))) {
    summary.enabledLiveJourney = "running";
    await runEnabledJourney({ passwords, playwright, log, summary, step });
    summary.enabledLiveJourney = summary.steps.every(item => item.ok) ? "passed" : "failed";
    return finish();
  }
  const checkOff = async (name, pathname, init, tokenRoute) => {
    const { response, body } = await json(pathname, init);
    const off = response.status === 404 && offError(body);
    const cache = header(response, "cache-control");
    const tokensOk = !tokenRoute || (header(response, "referrer-policy") === "no-referrer" && header(response, "x-robots-tag") === "noindex,nofollow,noarchive");
    const tokenLeak = JSON.stringify(body ?? "").includes(TOKEN);
    step(name, off && cache === "private,no-store" && tokensOk && !tokenLeak,
      `HTTP ${response.status}${off ? " not_available" : " sharing appears enabled; run the D-393 demo-only enabled journey (release acceptance)"}`);
  };
  await checkOff("public-token-route-off", `/api/request-shares/${TOKEN}`, { method: "GET" }, true);
  await checkOff("resolve-route-off", `/api/request-shares/${TOKEN}/resolve`, {
    method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" }, body: "{}",
  }, true);
  await checkOff("owner-preview-off", "/api/company-referrals/1/share-link/preview", { method: "GET" }, false);
  await checkOff("owner-metadata-off", "/api/company-referrals/1/share-link", { method: "GET" }, false);
  await checkOff("owner-create-off", "/api/company-referrals/1/share-link", {
    method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" }, body: "{}",
  }, false);
  await checkOff("owner-revoke-off", "/api/company-referrals/1/share-link/revoke", {
    method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" }, body: "{}",
  }, false);
  try {
    const page = await fetchImpl(`${ORIGIN}/request-share/${TOKEN}`, { redirect: "manual", signal: AbortSignal.timeout(TIMEOUT) });
    const html = await page.text();
    const safeTitle = /<title>[^<]*<\/title>/.test(html) && !html.includes(`<title>${TOKEN}`);
    const tokenInHead = html.slice(0, html.indexOf("</head>")).includes(TOKEN);
    step("public-shell-no-token-facts", page.status === 200 && safeTitle && !tokenInHead, `HTTP ${page.status}; no token in title/head`);
  } catch {
    step("public-shell-no-token-facts", false, "public token shell could not be read");
  }
  step("no-writes", summary.writes === 0 && summary.signIn === false, "reads only; no session, share link, request, post or ledger call");
  return finish();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { code } = await runRequestSharingQa({
      trigger: process.env.LIVE_QA_TRIGGER ?? "",
      passwords: { seeker: process.env.REVIEWER_SEEKER_PASSWORD ?? "", referrer: process.env.REVIEWER_REFERRER_PASSWORD ?? "" },
      appendSummary: text => process.env.GITHUB_STEP_SUMMARY ? appendFile(process.env.GITHUB_STEP_SUMMARY, text) : Promise.resolve(),
      setOutput: text => process.env.GITHUB_OUTPUT ? appendFile(process.env.GITHUB_OUTPUT, `${text}\n`) : Promise.resolve(),
      log: line => console.log(line),
      outDir: "live-qa/request-sharing",
    });
    process.exitCode = code;
  } catch {
    console.error("live-qa-request-sharing: execution failed before evidence could be written");
    process.exitCode = 1;
  }
}
