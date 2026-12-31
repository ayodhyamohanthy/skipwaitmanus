#!/usr/bin/env node
// AGENT-release (D-444, D-544; D-178.release section 8 proof, D-410): proves the live acting-agent path on
// https://skipwait.me with only the two fixed D-393 demo accounts. It runs only on a manual Actions dispatch,
// receives the demo passwords through env (masked by the workflow), never prints or stores an auth code, agent
// key, OAuth token or session cookie, and withdraws every request and revokes every grant it creates.
//
// The proof covers: OAuth 2.0 + PKCE connect through /connect-assistant, MCP propose_ask (pending only),
// demo seeker approval at /approve, the demo referrer /queue label "Sent via the seeker's assistant",
// one keyed free-allowance debit across an approval retry, decline, revoke mid-flight and opt-in auto-send
// within the grant's limits. The D-393/D-458 sandbox replenishes the demo seeker's free allowance before each
// sandbox request, so a no-credit shortfall cannot occur for this account without a production data change;
// the needs_referrals refusal remains proven by server/seekerAgentSend.test.ts and server/seekerAgentAutoSend.test.ts.
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { ACCOUNTS, ORIGIN, redactor, signInMessage } from "./live-qa-signed-in.mjs";
import {
  DEMO, SANDBOX_COMPANY, directoryCompany, freeWallet, identityProblem, ledgerEntries, ledgerFor,
  moneyProblems, seekerRequests, trpcJson, uploadedAttachment,
} from "./liveQaJourneyContracts.mjs";
import { isSha, readGitCommitMeta } from "./releaseSmokeCore.mjs";
import {
  AGENT_KEY_PATTERN, AGENT_REDIRECT_URI, REQUIRED_MCP_TOOLS, assistantLabelProblem, autoSendFailure, autoSendRequest,
  createdDraft, createdGrant, debitProblems, decisionApproval, decisionFailure, isOAuthAuthCode, mcpResult, mcpToolPayload,
  newRequestIds, ownLedgerUnchanged, paymentGrantEnabled, pendingSendRequest, proposalFromTool, referrerClaimReleaseBody, requestsWithNote, resumeAutofillAuditProblem,
  resumeAutofillErrorProblem, resumeAutofillSuggestions, resumeBudgetSpentNote, resumeBudgetVerdict, resumePdfDataUrl, sandboxSpendGrantSettings,
} from "./liveQaAgent.mjs";

const TIMEOUT = 30_000;
const QUIET = 10_000;
const VIEWPORTS = Object.freeze([{ label: "desktop", width: 1280, height: 900 }, { label: "phone", width: 390, height: 844 }]);
const RESUME = Object.freeze({
  fileName: "qa-demo-resume.png",
  mimeType: "image/png",
  dataUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
});
const RESUME_PDF = Object.freeze({
  fileName: "qa-demo-resume.pdf",
  mimeType: "application/pdf",
  dataUrl: resumePdfDataUrl(["Software Engineer", "Skills", "TypeScript, SQL, React", "Experience", "Built reliable systems for customers"]),
});
const JSON_HEADERS = Object.freeze({ "content-type": "application/json" });
const SHORTFALL_NOTE = "Not applicable to the only permitted live account: the D-393 sandbox replenishes the demo seeker's free allowance to the monthly allowance before every sandbox request (D-393, D-458), so a credit shortfall cannot occur without a production database change, which D-410 forbids. The needs_referrals refusal is covered by server/seekerAgentSend.test.ts and server/seekerAgentAutoSend.test.ts.";

const safeJson = async response => { try { return await response.json(); } catch { return null; } };
// Playwright's protocol calls for page creation and response-body reads carry no timeout (kNoTimeout). Keep a
// bounded wait on the one body read on the auto-send path so a stalled response fails the step instead of
// hanging the job until its 30-minute timeout.
const within = (promise, label, ms = TIMEOUT) => Promise.race([
  promise,
  new Promise((_, reject) => setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms)),
]);
const fetchJson = async (url, init = {}) => {
  const response = await fetch(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(TIMEOUT) });
  return { status: response.status, body: await safeJson(response), retryAfter: response.headers.get("retry-after") };
};
const short = sha => (typeof sha === "string" && sha ? sha.slice(0, 8) : "unknown");
const cell = text => String(text ?? "").replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\n/g, " ").slice(0, 160);
const pathOf = url => { try { return new URL(url).pathname; } catch { return "/"; } };
const messageOf = error => (error instanceof Error ? error.message : String(error)).split("\n")[0].slice(0, 300);

function api(context, method, route, data, headers = {}) {
  const options = { failOnStatusCode: false, maxRedirects: 0, timeout: TIMEOUT, headers: { ...headers } };
  if (data !== undefined) {
    options.data = data;
    if (!Object.keys(headers).some(key => key.toLowerCase() === "content-type")) options.headers["content-type"] = "application/json";
  }
  return context.request[method.toLowerCase()](`${ORIGIN}${route}`, options).then(async response => ({ status: response.status(), body: await safeJson(response), retryAfter: response.headers()["retry-after"] }));
}

async function agentRequest(token, route, { method = "GET", data } = {}) {
  const headers = { authorization: `Bearer ${token}` };
  if (data !== undefined) headers["content-type"] = "application/json";
  return fetchJson(`${ORIGIN}${route}`, { method, headers, ...(data !== undefined ? { body: JSON.stringify(data) } : {}) });
}

async function mcpRpc(token, id, method, params) {
  return fetchJson(`${ORIGIN}/api/mcp`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, ...(params !== undefined ? { params } : {}) }),
  });
}

async function releaseOf(fetchText) {
  const release = { api: null, web: null };
  try {
    const health = JSON.parse(await fetchText(`${ORIGIN}/api/health/ready`));
    if (health.ok === true && health.state === "ready" && isSha(health.commitSha)) release.api = health.commitSha;
  } catch { /* Missing release identity fails closed before any mutation. */ }
  try { release.web = readGitCommitMeta(await fetchText(`${ORIGIN}/`)); } catch { /* Recorded as unknown. */ }
  return release;
}

export function markdownOf(summary) {
  const rows = ["## Live agent release proof (D-178.release section 8, D-444)", "",
    `Origin ${summary.origin} · API \`${short(summary.release.api)}\` · web \`${short(summary.release.web)}\``, "",
    "| Step | Result | Detail |", "|---|---|---|"];
  for (const step of summary.steps) rows.push(`| ${step.name} | ${step.ok ? "ok" : "FAIL"} | ${cell(step.detail)} |`);
  if (summary.captures.length) rows.push("", `Captures: ${summary.captures.map(capture => `\`${capture.name}\` (${capture.width}${capture.ok ? "" : ", FAIL"})`).join(", ")}`);
  if (summary.shortfall) rows.push("", `Shortfall: ${summary.shortfall.live}. ${summary.shortfall.reason}`);
  rows.push("", `Cleanup: ${summary.cleanup?.ok ? "ok" : "not proved"}; requests withdrew ${summary.cleanup?.withdrawals?.length ?? 0}, referrer passes ${summary.cleanup?.passes?.length ?? 0}, approvals handled ${summary.cleanup?.approvals?.length ?? 0}, grants revoked ${summary.cleanup?.grants?.length ?? 0}.`);
  return `${rows.join("\n")}\n`;
}

/**
 * The whole proof with injected I/O. `launch()` returns a Playwright browser; `fetchText(url)` reads the
 * release probes; `persist`, `makeDir`, `appendSummary`, `setOutput` and `log` are the workflow sinks.
 */
export async function runAgentJourney({ passwords = {}, launch, fetchText, outDir = "live-qa/agent", persist = writeFile, makeDir = mkdir, appendSummary = async () => {}, setOutput = async () => {}, log = console.log } = {}) {
  const redact = redactor(Object.values(passwords));
  const say = line => log(redact(line));
  const tag = `qa-agent-${randomUUID().slice(0, 8)}`;
  const summary = {
    origin: ORIGIN, mode: "agent", tag, release: { api: null, web: null }, steps: [], captures: [],
    approvals: {}, requests: {}, ledger: {}, wallet: {}, cleanup: null, shortfall: { live: "not_applicable", reason: SHORTFALL_NOTE },
  };
  const step = (name, ok, detail = "") => {
    summary.steps.push({ name, ok: Boolean(ok), detail: redact(detail) });
    say(`${name}: ${ok ? "ok" : "FAIL"}${detail ? ` — ${redact(detail)}` : ""}`);
    return Boolean(ok);
  };
  const requireStep = (name, ok, detail = "") => {
    if (!step(name, ok, detail)) throw new Error(`step failed: ${name}`);
  };
  const capture = async (context, { route, name, width, height, selector, text }) => {
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", error => pageErrors.push(redact(messageOf(error))));
    try {
      await page.setViewportSize({ width, height });
      const response = await page.goto(`${ORIGIN}${route}`, { waitUntil: "domcontentloaded", timeout: TIMEOUT });
      await page.locator(selector).first().waitFor({ state: "visible", timeout: TIMEOUT });
      if (text) await page.getByText(text, { exact: true }).first().waitFor({ state: "visible", timeout: TIMEOUT });
      await page.waitForLoadState("networkidle", { timeout: QUIET }).catch(() => {});
      await makeDir(outDir, { recursive: true });
      await page.screenshot({ path: path.join(outDir, name), fullPage: true });
      const ok = response?.status() === 200 && pageErrors.length === 0;
      summary.captures.push({ name, width, status: response?.status() ?? null, ok, pageErrors: pageErrors.length });
      requireStep(`capture-${name}`, ok, `HTTP ${response?.status() ?? "?"}${pageErrors.length ? `; ${pageErrors.length} page error(s)` : ""}`);
    } catch (error) {
      if (!summary.captures.some(entry => entry.name === name)) {
        summary.captures.push({ name, width, status: null, ok: false });
        step(`capture-${name}`, false, messageOf(error));
      }
      throw error;
    } finally {
      await page.close().catch(() => undefined);
    }
  };

  const state = { baselineIds: new Set(), createdRequestIds: new Set(), createdApprovalIds: new Set(), createdGrantIds: new Set(), signedIn: false };
  let browser, seekerCtx, referrerCtx, oauthToken = null;
  const mine = async () => {
    const reply = await api(seekerCtx, "GET", "/api/company-referrals/mine");
    if (reply.status !== 200) throw new Error(`mine answered ${reply.status}`);
    const rows = seekerRequests(reply.body);
    if (!rows) throw new Error("mine response is malformed");
    return rows;
  };
  const ledger = async () => {
    const reply = await api(seekerCtx, "GET", "/api/credits/ledger");
    if (reply.status !== 200) throw new Error(`ledger answered ${reply.status}`);
    const rows = ledgerEntries(reply.body);
    if (!rows) throw new Error("ledger response is malformed");
    return rows;
  };
  const uploadResume = async () => {
    const reply = await api(seekerCtx, "POST", "/api/documents", RESUME);
    const id = uploadedAttachment({ status: reply.status, body: reply.body });
    if (id === null) throw new Error(`document upload answered ${reply.status}`);
    return id;
  };
  const uploadPdf = async context => {
    const reply = await api(context, "POST", "/api/documents", RESUME_PDF);
    const id = uploadedAttachment({ status: reply.status, body: reply.body }, RESUME_PDF.fileName, RESUME_PDF.mimeType);
    if (id === null) throw new Error(`PDF upload answered ${reply.status}`);
    return id;
  };
  // QA-live-agent-seeker-approves (AGENT-PAY, D-443/D-475): with AGENT_PAYMENT_GRANTS_ENABLED live, every
  // agent send spends under the person's saved payment grant (server/agentSendApproval.ts admits the spend
  // through admitAgentPaidSpendTx). The seeker saves a bounded consent on the grant this run created through
  // their own /agents route: one referral, any band, no checkout preparation. A 404 from that route means the
  // payment-grant feature is off in this deployment, so no budget is needed or asked for.
  const ensureSandboxSpendGrant = async (grantId, stepName) => {
    const read = await api(seekerCtx, "GET", `/api/seeker/agents/${grantId}/payment-grant`);
    if (read.status === 404 && read.body?.code === undefined) {
      requireStep(stepName, true, "payment-grant route off; no paid-spend budget needed");
      return;
    }
    if (read.status !== 200) {
      requireStep(stepName, false, `read HTTP ${read.status}${read.body?.code ? ` ${read.body.code}` : ""}`);
      return;
    }
    const saved = await api(seekerCtx, "POST", `/api/seeker/agents/${grantId}/payment-grant`, sandboxSpendGrantSettings(1));
    const enabled = paymentGrantEnabled(saved);
    requireStep(stepName, enabled, enabled ? "spend:referrals cap 1 referral, all bands" : `save HTTP ${saved.status}${saved.body?.code ? ` ${saved.body.code}` : ""}`);
  };
  const refreshApproval = async approvalId => {
    const reply = await api(seekerCtx, "GET", "/api/assistants/approvals");
    if (reply.status !== 200 || !Array.isArray(reply.body?.approvals)) throw new Error(`approvals answered ${reply.status}`);
    return reply.body.approvals.find(row => row.id === approvalId) ?? null;
  };
  const signIn = async role => {
    const context = role === "seeker" ? seekerCtx : referrerCtx;
    const response = await context.request.post(`${ORIGIN}/api/auth/reviewer/sign-in`, { data: { email: ACCOUNTS[role].email, password: passwords[role] }, failOnStatusCode: false, maxRedirects: 0, timeout: TIMEOUT });
    if (response.status() !== 200) throw new Error(`${role} sign-in answered ${response.status()}: ${signInMessage(response.status())}`);
    const me = await api(context, "GET", "/api/trpc/auth.me");
    const problem = identityProblem(role, trpcJson(me.body)?.email);
    if (problem) throw new Error(problem);
    say(`${role}: signed in as ${DEMO[role]}`);
  };

  try {
    requireStep("credentials", Boolean(passwords.seeker) && Boolean(passwords.referrer), "both demo passwords are required");
    summary.release = await releaseOf(fetchText);
    requireStep("release", Boolean(summary.release.api && summary.release.web), `API ${short(summary.release.api)}, web ${short(summary.release.web)}`);
    const discovery = await fetchJson(`${ORIGIN}/api/oauth/authorization-server`);
    requireStep("oauth-discovery", discovery.status === 200 && discovery.body?.token_endpoint === `${ORIGIN}/api/oauth/token` && discovery.body?.code_challenge_methods_supported?.includes("S256"), `HTTP ${discovery.status}`);
    const resource = await fetchJson(`${ORIGIN}/api/oauth/protected-resource`);
    requireStep("oauth-resource", resource.status === 200 && resource.body?.resource === `${ORIGIN}/api/mcp`, `HTTP ${resource.status}`);

    browser = await launch();
    seekerCtx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block" });
    referrerCtx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block" });
    for (const context of [seekerCtx, referrerCtx]) {
      await context.addInitScript(() => { try { localStorage.setItem("skipwait:cookie-consent", "essential"); } catch { /* storage blocked */ } });
    }
    await signIn("seeker");
    await signIn("referrer");
    state.signedIn = true;

    const access = await api(seekerCtx, "GET", "/api/seeker/agents/access");
    requireStep("agent-access", access.status === 200 && access.body?.available === true, `HTTP ${access.status}`);
    const grants = await api(seekerCtx, "GET", "/api/seeker/agents");
    requireStep("auto-send-available", grants.status === 200 && grants.body?.autoSendAvailable === true && grants.body?.paused === false, `HTTP ${grants.status}`);
    const company = directoryCompany((await api(seekerCtx, "GET", `/api/companies/${SANDBOX_COMPANY.slug}`)).body);
    requireStep("sandbox-company", Boolean(company), company ? `${company.slug} verified` : "Wipro directory read failed");
    const walletBefore = await api(seekerCtx, "GET", "/api/credits/summary");
    const freeBefore = freeWallet(walletBefore.body);
    requireStep("free-wallet", Boolean(freeBefore) && (freeBefore?.free ?? 0) >= 1, freeBefore ? `free=${freeBefore.free}` : "free-only wallet missing");
    summary.wallet.before = freeBefore;
    const mineBefore = await mine();
    state.baselineIds = new Set(mineBefore.map(row => row.id));
    const ledgerBefore = await ledger();

    // 1) OAuth client registration + PKCE consent through the real /connect-assistant page.
    const clientName = `QA agent client ${tag}`;
    const registration = await fetchJson(`${ORIGIN}/api/oauth/register`, { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ client_name: clientName, redirect_uris: [AGENT_REDIRECT_URI] }) });
    const clientId = registration.body?.client_id;
    requireStep("oauth-register", registration.status === 201 && typeof clientId === "string" && clientId.startsWith("swc_"), `HTTP ${registration.status}`);
    const verifier = randomBytes(48).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const oauthState = randomUUID();
    const authorizePath = `/connect-assistant?response_type=code&client_id=${encodeURIComponent(clientId)}&redirect_uri=${encodeURIComponent(AGENT_REDIRECT_URI)}&code_challenge=${challenge}&code_challenge_method=S256&state=${oauthState}`;
    for (const viewport of VIEWPORTS) {
      await capture(seekerCtx, {
        route: authorizePath, name: `connect-consent-${viewport.width}.png`, width: viewport.width, height: viewport.height,
        selector: "h2", text: "Continue, read & draft only",
      });
    }
    let redirectUrl = null;
    await seekerCtx.route(`${new URL(AGENT_REDIRECT_URI).origin}/**`, route => route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>Connected</title><h1>Connected</h1>" }));
    const consentPage = await seekerCtx.newPage();
    await consentPage.setViewportSize({ width: 1280, height: 900 });
    consentPage.on("request", request => { try { const url = new URL(request.url()); if (url.href.startsWith(AGENT_REDIRECT_URI)) redirectUrl = url.href; } catch { /* unrelated request */ } });
    await consentPage.goto(`${ORIGIN}${authorizePath}`, { waitUntil: "domcontentloaded", timeout: TIMEOUT });
    const continueButton = consentPage.getByRole("button", { name: "Continue, read & draft only", exact: true });
    await continueButton.waitFor({ state: "visible", timeout: TIMEOUT });
    await continueButton.click();
    await consentPage.waitForURL(url => url.href.startsWith(AGENT_REDIRECT_URI), { timeout: TIMEOUT }).catch(() => undefined);
    const callback = new URL(redirectUrl ?? consentPage.url());
    const authCode = callback.searchParams.get("code") ?? "";
    requireStep("oauth-consent", callback.href.startsWith(AGENT_REDIRECT_URI) && callback.searchParams.get("state") === oauthState && isOAuthAuthCode(authCode), "consent returned the exact redirect state and a code");
    await consentPage.close();
    const exchange = await fetchJson(`${ORIGIN}/api/oauth/token`, {
      method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "authorization_code", code: authCode, redirect_uri: AGENT_REDIRECT_URI, client_id: clientId, code_verifier: verifier }).toString(),
    });
    oauthToken = typeof exchange.body?.access_token === "string" && AGENT_KEY_PATTERN.test(exchange.body.access_token) ? exchange.body.access_token : null;
    requireStep("oauth-token", exchange.status === 200 && Boolean(oauthToken) && exchange.body?.token_type === "Bearer", `HTTP ${exchange.status}; key format ${oauthToken ? "ok" : "invalid"}`);
    const replayExchange = await fetchJson(`${ORIGIN}/api/oauth/token`, {
      method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "authorization_code", code: authCode, redirect_uri: AGENT_REDIRECT_URI, client_id: clientId, code_verifier: verifier }).toString(),
    });
    requireStep("oauth-code-single-use", replayExchange.status === 400 && replayExchange.body?.error === "invalid_grant", `HTTP ${replayExchange.status}`);

    const meAgent = await agentRequest(oauthToken, "/api/agent/v1/me");
    const oauthGrantId = meAgent.body?.agent?.id;
    if (Number.isSafeInteger(oauthGrantId) && oauthGrantId > 0) state.createdGrantIds.add(oauthGrantId);
    requireStep("agent-me", meAgent.status === 200 && Number.isSafeInteger(oauthGrantId) && oauthGrantId > 0 && Array.isArray(meAgent.body?.agent?.scopes) && meAgent.body.agent.scopes.includes("draft") && meAgent.body.agent.status === "active", `HTTP ${meAgent.status}, grant ${oauthGrantId ?? "?"}`);

    // 1b) Resume autofill through the grant (AGENT-ACT-resume-autofill, D-443 (2)): the same owned-PDF
    // suggestions as the person's route, 415 for a non-PDF, 404 for another person's attachment, the
    // shared 20/hour per-person budget across both paths and an audit detail naming only the attachment id.
    // QA-live-agent-seeker-approves: the 20/hour budget is one fixed UTC-hour window for the D-393 demo seeker
    // and a full proof spends all 20, so a later live run in the same hour finds it spent. Record that state
    // with Retry-After and keep the agent-send proof going instead of failing at an earlier step.
    const RESUME_AUTOFILL_STEPS = Object.freeze(["resume-autofill-person", "resume-autofill-agent", "resume-autofill-non-pdf", "resume-autofill-foreign", "resume-autofill-shared-budget", "resume-autofill-audit"]);
    const pdfAttachmentId = await uploadPdf(seekerCtx);
    let resumeNext = 0;
    const skipSpentResumeAutofill = reply => {
      const note = resumeBudgetSpentNote(reply);
      for (const name of RESUME_AUTOFILL_STEPS.slice(resumeNext)) step(name, true, note);
    };
    resumeAutofill: {
      const personAutofill = await api(seekerCtx, "POST", "/api/profile/resume-autofill", { attachmentId: pdfAttachmentId }, { origin: ORIGIN });
      if (personAutofill.status === 429) { skipSpentResumeAutofill(personAutofill); break resumeAutofill; }
      resumeNext = 1;
      const personSuggestions = resumeAutofillSuggestions(personAutofill);
      requireStep("resume-autofill-person", Boolean(personSuggestions), `HTTP ${personAutofill.status}`);
      const agentAutofill = await agentRequest(oauthToken, "/api/agent/v1/resume-autofill", { method: "POST", data: { attachmentId: pdfAttachmentId } });
      if (agentAutofill.status === 429) { skipSpentResumeAutofill(agentAutofill); break resumeAutofill; }
      resumeNext = 2;
      const agentSuggestions = resumeAutofillSuggestions(agentAutofill);
      const suggestionsEqual = Boolean(agentSuggestions) && JSON.stringify(agentSuggestions) === JSON.stringify(personSuggestions);
      requireStep("resume-autofill-agent", suggestionsEqual, `HTTP ${agentAutofill.status}; equal ${suggestionsEqual}`);
      const pngAttachmentId = await uploadResume();
      const nonPdf = await agentRequest(oauthToken, "/api/agent/v1/resume-autofill", { method: "POST", data: { attachmentId: pngAttachmentId } });
      if (nonPdf.status === 429) { skipSpentResumeAutofill(nonPdf); break resumeAutofill; }
      resumeNext = 3;
      const nonPdfProblem = resumeAutofillErrorProblem(nonPdf, 415, "Choose a PDF resume, or enter your details yourself.");
      requireStep("resume-autofill-non-pdf", nonPdfProblem === null, nonPdfProblem ?? `HTTP ${nonPdf.status}`);
      const referrerPdfId = await uploadPdf(referrerCtx);
      const foreign = await agentRequest(oauthToken, "/api/agent/v1/resume-autofill", { method: "POST", data: { attachmentId: referrerPdfId } });
      if (foreign.status === 429) { skipSpentResumeAutofill(foreign); break resumeAutofill; }
      resumeNext = 4;
      const foreignProblem = resumeAutofillErrorProblem(foreign, 404, "That resume is not available in your account.");
      requireStep("resume-autofill-foreign", foreignProblem === null, foreignProblem ?? `HTTP ${foreign.status}`);
      // The four calls above consumed 4 of the 20/hour budget (person, agent, non-PDF, foreign). Admit calls
      // until the shared limit (never more than the 16 the cap leaves), then require the next agent-path call
      // to be 429 with Retry-After. A fresh hour admits all 16; a partly used hour admits fewer.
      let budgetProblem = null;
      let admittedAfterFour = 0;
      let sawRateLimit = false;
      for (let call = 5; call <= 24; call++) {
        const reply = await api(seekerCtx, "POST", "/api/profile/resume-autofill", { attachmentId: pdfAttachmentId }, { origin: ORIGIN });
        if (resumeAutofillSuggestions(reply)) { admittedAfterFour += 1; continue; }
        if (reply.status === 429) { sawRateLimit = true; break; }
        budgetProblem = `call ${call} answered HTTP ${reply.status}`;
        break;
      }
      const verdict = resumeBudgetVerdict(admittedAfterFour, sawRateLimit);
      const nextOnAgentPath = await agentRequest(oauthToken, "/api/agent/v1/resume-autofill", { method: "POST", data: { attachmentId: pdfAttachmentId } });
      const nextProblem = resumeAutofillErrorProblem(nextOnAgentPath, 429, "You've used 20 resume checks this hour. Try again next hour, or enter your details yourself.");
      const retryAfterOk = typeof nextOnAgentPath.retryAfter === "string" && /^[1-9]\d*$/.test(nextOnAgentPath.retryAfter);
      requireStep("resume-autofill-shared-budget", budgetProblem === null && verdict.ok && nextProblem === null && retryAfterOk, budgetProblem ?? (verdict.ok ? (nextProblem ?? (retryAfterOk ? verdict.detail : "agent-path 429 has no Retry-After")) : verdict.detail));
      resumeNext = 5;
      const eventsReply = await api(seekerCtx, "GET", `/api/seeker/agents/${oauthGrantId}/events`);
      const auditProblem = resumeAutofillAuditProblem(eventsReply.body?.events, pdfAttachmentId);
      requireStep("resume-autofill-audit", auditProblem === null, auditProblem ?? "audit detail names only the attachment id");
    }

    // 2) MCP connect: initialize, tools/list and a pending-only propose_ask.
    const init = await mcpRpc(oauthToken, 1, "initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "qa-live-agent", version: "1.0" } });
    requireStep("mcp-initialize", mcpResult(init)?.serverInfo?.name === "skipwait", `HTTP ${init.status}`);
    const toolList = await mcpRpc(oauthToken, 2, "tools/list", {});
    const toolNames = (mcpResult(toolList)?.tools ?? []).map(tool => tool?.name);
    requireStep("mcp-tools", REQUIRED_MCP_TOOLS.every(name => toolNames.includes(name)), `tools ${toolNames.length}`);
    const searchJobs = await mcpRpc(oauthToken, 3, "tools/call", { name: "search_jobs", arguments: { query: "Wipro" } });
    requireStep("mcp-search-jobs", Array.isArray(mcpToolPayload(searchJobs)?.jobs), `HTTP ${searchJobs.status}`);
    const attachment1 = await uploadResume();
    const note1 = `${tag} MCP approval. I build reliable systems and would like to join your team.`;
    const propose1 = await mcpRpc(oauthToken, 4, "tools/call", { name: "propose_ask", arguments: { targetRoleUrl: SANDBOX_COMPANY.jobUrl, attachmentIds: [attachment1], message: note1 } });
    const proposal1 = proposalFromTool(propose1);
    requireStep("mcp-propose-ask", Boolean(proposal1), proposal1 ? `approval ${proposal1.approvalId}, pending` : `HTTP ${propose1.status}`);
    const approvalId1 = proposal1.approvalId;
    state.createdApprovalIds.add(approvalId1);
    const mineAfterPropose = await mine();
    const ledgerAfterPropose = await ledger();
    const proposedIds = newRequestIds(mineAfterPropose, state.baselineIds);
    requireStep("proposal-spends-nothing", proposedIds.length === 0 && JSON.stringify(ledgerAfterPropose) === JSON.stringify(ledgerBefore), `requests ${mineAfterPropose.length}, new ${proposedIds.length}, ledger unchanged ${JSON.stringify(ledgerAfterPropose) === JSON.stringify(ledgerBefore)}`);
    const pending1 = await refreshApproval(approvalId1);
    requireStep("approval-queue", pending1?.status === "pending" && pending1?.grantId === oauthGrantId && pending1?.provider === "mcp", `status ${pending1?.status ?? "missing"}, provider ${pending1?.provider ?? "?"}`);
    await ensureSandboxSpendGrant(oauthGrantId, "payment-grant-approval");

    // 3) Seeker approves at /approve (both viewport captures, then the real UI click).
    for (const viewport of VIEWPORTS) {
      await capture(seekerCtx, {
        route: "/approve", name: `approve-pending-${viewport.width}.png`, width: viewport.width, height: viewport.height,
        selector: "article", text: note1,
      });
    }
    const approvePage = await seekerCtx.newPage();
    await approvePage.setViewportSize({ width: 1280, height: 900 });
    await approvePage.goto(`${ORIGIN}/approve`, { waitUntil: "domcontentloaded", timeout: TIMEOUT });
    const card1 = approvePage.locator("article").filter({ hasText: note1 });
    await card1.waitFor({ state: "visible", timeout: TIMEOUT });
    const decision1Promise = approvePage.waitForResponse(response => pathOf(response.url()) === `/api/assistants/approvals/${approvalId1}/decision` && response.request().method() === "POST", { timeout: TIMEOUT });
    await card1.getByRole("button", { name: "Send referral", exact: true }).click();
    const decision1Response = await decision1Promise;
    const decision1Payload = { status: decision1Response.status(), body: await safeJson(decision1Response) };
    const decision1 = decisionApproval(decision1Payload, "approved");
    requireStep("seeker-approves", Boolean(decision1?.requestId), decision1?.requestId ? `HTTP ${decision1Payload.status}, approval ${decision1.id}` : decisionFailure(decision1Payload));
    const request1 = decision1.requestId;
    state.createdRequestIds.add(request1);
    summary.approvals.mcp = approvalId1;
    summary.requests.approved = request1;
    await approvePage.getByRole("heading", { name: "Decision recorded", exact: true }).waitFor({ state: "visible", timeout: TIMEOUT });
    await approvePage.close();

    const mineAfterApprove = await mine();
    const createdIds = newRequestIds(mineAfterApprove, state.baselineIds);
    requireStep("request-created", createdIds.length === 1 && createdIds[0] === request1, `new requests [${createdIds.join(",")}], expected [${request1}]`);
    const preview1 = await api(referrerCtx, "GET", `/api/company-referrals/${request1}/preview`);
    const labelProblem1 = assistantLabelProblem(preview1.body);
    requireStep("assistant-origin", preview1.status === 200 && labelProblem1 === null, `preview HTTP ${preview1.status}${labelProblem1 ? `; ${labelProblem1}` : "; sentViaAssistant true"}`);
    const requestsViaAgent = await agentRequest(oauthToken, "/api/agent/v1/requests");
    const ownRequest1 = requestsViaAgent.body?.requests?.find(row => row.id === request1);
    requireStep("agent-reads-own", requestsViaAgent.status === 200 && Boolean(ownRequest1) && !("referrerId" in (ownRequest1 ?? {})) && !("referrerName" in (ownRequest1 ?? {})), `HTTP ${requestsViaAgent.status}`);

    // QA-live-agent-seeker-approves: opening a pending ask in the queue claims it for the viewer
    // (REFER-clarify-claim-event, MyCompanyInbox.tsx claim effect), so a second navigation to
    // /queue?request=<id> sees isClaimedByYou and goes to the conversation instead of the queue detail.
    // One loaded queue detail is therefore captured at both viewports before anything reloads it.
    const assistantLabel = "Sent via the seeker's assistant";
    const queuePage = await referrerCtx.newPage();
    const queueErrors = [];
    queuePage.on("pageerror", error => queueErrors.push(redact(messageOf(error))));
    let queueCapture = { name: `queue-assistant-label-${VIEWPORTS[0].width}.png`, width: VIEWPORTS[0].width };
    try {
      await queuePage.setViewportSize({ width: VIEWPORTS[0].width, height: VIEWPORTS[0].height });
      const queueResponse = await queuePage.goto(`${ORIGIN}/queue?request=${request1}`, { waitUntil: "domcontentloaded", timeout: TIMEOUT });
      await queuePage.getByText(assistantLabel, { exact: true }).first().waitFor({ state: "visible", timeout: TIMEOUT });
      await queuePage.waitForLoadState("networkidle", { timeout: QUIET }).catch(() => {});
      for (const viewport of VIEWPORTS) {
        queueCapture = { name: `queue-assistant-label-${viewport.width}.png`, width: viewport.width };
        await queuePage.setViewportSize({ width: viewport.width, height: viewport.height });
        await queuePage.getByText(assistantLabel, { exact: true }).first().waitFor({ state: "visible", timeout: TIMEOUT });
        await makeDir(outDir, { recursive: true });
        await queuePage.screenshot({ path: path.join(outDir, queueCapture.name), fullPage: true });
        const ok = queueResponse?.status() === 200 && queueErrors.length === 0;
        summary.captures.push({ name: queueCapture.name, width: viewport.width, status: queueResponse?.status() ?? null, ok, pageErrors: queueErrors.length });
        requireStep(`capture-${queueCapture.name}`, ok, `HTTP ${queueResponse?.status() ?? "?"}${queueErrors.length ? `; ${queueErrors.length} page error(s)` : ""}`);
      }
    } catch (error) {
      if (!summary.captures.some(entry => entry.name === queueCapture.name)) {
        summary.captures.push({ name: queueCapture.name, width: queueCapture.width, status: null, ok: false });
        step(`capture-${queueCapture.name}`, false, messageOf(error));
      }
      throw error;
    } finally {
      await queuePage.close().catch(() => undefined);
    }

    // 4) One keyed debit from the free allowance, unchanged across an approval retry.
    const ledgerAfterApprove = await ledger();
    const debit1 = debitProblems(ledgerAfterApprove, request1);
    const spendRows1 = ledgerFor(ledgerAfterApprove, request1).spend;
    requireStep("keyed-debit", debit1.length === 0 && spendRows1.length === 1, debit1.length ? debit1.join("; ") : `1 spend row, bucket cycle, reference ${request1}#1`);
    summary.ledger.approved = { requestId: request1, entries: spendRows1 };
    const retry1 = await api(seekerCtx, "POST", `/api/assistants/approvals/${approvalId1}/decision`, { decision: "approved", kind: "ask_send" });
    const ledgerAfterRetry = await ledger();
    requireStep("approval-retry-single-debit", retry1.status >= 400 && ledgerFor(ledgerAfterRetry, request1).spend.length === 1 && ownLedgerUnchanged(ledgerAfterApprove, ledgerAfterRetry, request1), `retry HTTP ${retry1.status}; spend rows ${ledgerFor(ledgerAfterRetry, request1).spend.length}; own ledger unchanged ${ownLedgerUnchanged(ledgerAfterApprove, ledgerAfterRetry, request1)}`);

    // 5) Decline: an MCP proposal declined at /approve creates no request and spends nothing.
    const attachment2 = await uploadResume();
    const note2 = `${tag} MCP decline. This synthetic demo request is declined by its own QA run.`;
    const propose2 = await mcpRpc(oauthToken, 5, "tools/call", { name: "propose_ask", arguments: { targetRoleUrl: SANDBOX_COMPANY.jobUrl, attachmentIds: [attachment2], message: note2 } });
    const proposal2 = proposalFromTool(propose2);
    requireStep("mcp-propose-decline", Boolean(proposal2), proposal2 ? `approval ${proposal2.approvalId}` : `HTTP ${propose2.status}`);
    const approvalId2 = proposal2.approvalId;
    state.createdApprovalIds.add(approvalId2);
    const declinePage = await seekerCtx.newPage();
    await declinePage.setViewportSize({ width: 1280, height: 900 });
    await declinePage.goto(`${ORIGIN}/approve`, { waitUntil: "domcontentloaded", timeout: TIMEOUT });
    const card2 = declinePage.locator("article").filter({ hasText: note2 });
    await card2.waitFor({ state: "visible", timeout: TIMEOUT });
    const declineResponsePromise = declinePage.waitForResponse(response => pathOf(response.url()) === `/api/assistants/approvals/${approvalId2}/decision` && response.request().method() === "POST", { timeout: TIMEOUT });
    await card2.getByRole("button", { name: "Decline", exact: true }).click();
    const declineResponse = await declineResponsePromise;
    const declinePayload = { status: declineResponse.status(), body: await safeJson(declineResponse) };
    const declined = decisionApproval(declinePayload, "declined");
    requireStep("seeker-declines", Boolean(declined), declined ? `HTTP ${declinePayload.status}, approval ${declined.id}` : decisionFailure(declinePayload, "declined"));
    await declinePage.close();
    const mineAfterDecline = await mine();
    const ledgerAfterDecline = await ledger();
    const createdIdsAfterDecline = newRequestIds(mineAfterDecline, state.baselineIds);
    requireStep("decline-no-side-effect", createdIdsAfterDecline.length === 1 && createdIdsAfterDecline[0] === request1 && JSON.stringify(ledgerAfterDecline) === JSON.stringify(ledgerAfterApprove), `requests ${mineAfterDecline.length}, new [${createdIdsAfterDecline.join(",")}], expected [${request1}], ledger unchanged ${JSON.stringify(ledgerAfterDecline) === JSON.stringify(ledgerAfterApprove)}`);
    summary.approvals.declined = approvalId2;

    // 6) Revoke mid-flight: a pending REST send request is refused at /approve after the grant is revoked.
    const revokeGrantRes = await api(seekerCtx, "POST", "/api/seeker/agents", { name: `QA revoke ${tag}`, scopes: ["lookup", "draft", "send"], expiresInDays: 1, limits: { creditsPerAsk: 1, creditsPerDay: 1, creditsPerWeek: 1, asksPerDay: 1 } });
    const revokeGrant = createdGrant(revokeGrantRes);
    requireStep("grant-revoke-create", Boolean(revokeGrant), `HTTP ${revokeGrantRes.status}`);
    const revokeGrantId = revokeGrant.grantId;
    state.createdGrantIds.add(revokeGrantId);
    const revokeNote = `${tag} revoke in flight`;
    const revokeDraftRes = await agentRequest(revokeGrant.key, "/api/agent/v1/drafts", { method: "POST", data: { companySlug: SANDBOX_COMPANY.slug, targetRoleUrl: SANDBOX_COMPANY.jobUrl, note: revokeNote } });
    const revokeDraft = createdDraft(revokeDraftRes);
    requireStep("draft-revoke", Boolean(revokeDraft), `HTTP ${revokeDraftRes.status}`);
    const revokeSendRes = await agentRequest(revokeGrant.key, `/api/agent/v1/drafts/${revokeDraft.id}/send-request`, { method: "POST", data: {} });
    const revokeSend = pendingSendRequest(revokeSendRes);
    requireStep("send-request-revoke", Boolean(revokeSend), revokeSend ? `approval ${revokeSend.approvalId}` : autoSendFailure(revokeSendRes));
    const approvalId3 = revokeSend.approvalId;
    state.createdApprovalIds.add(approvalId3);
    const revokePage = await seekerCtx.newPage();
    await revokePage.setViewportSize({ width: 1280, height: 900 });
    await revokePage.goto(`${ORIGIN}/agents`, { waitUntil: "domcontentloaded", timeout: TIMEOUT });
    const grantRow = revokePage.locator("li").filter({ hasText: `QA revoke ${tag}` });
    await grantRow.waitFor({ state: "visible", timeout: TIMEOUT });
    const revokeResponsePromise = revokePage.waitForResponse(response => pathOf(response.url()) === `/api/seeker/agents/${revokeGrantId}/revoke` && response.request().method() === "POST", { timeout: TIMEOUT });
    await grantRow.getByRole("button", { name: "Revoke", exact: true }).click();
    const revokeResponse = await revokeResponsePromise;
    requireStep("grant-revoked-ui", revokeResponse.status() === 200, `HTTP ${revokeResponse.status()}`);
    // Keep this page open for the auto-send UI below: creating another seeker page after payment-grant-auto hung
    // indefinitely in two live runs (context.newPage has no timeout), so the auto-send section reuses it.
    const grantsAfterRevoke = await api(seekerCtx, "GET", "/api/seeker/agents");
    const revokedRow = Array.isArray(grantsAfterRevoke.body?.agents) ? grantsAfterRevoke.body.agents.find(agent => agent.id === revokeGrantId) : null;
    requireStep("grant-revoked-status", revokedRow?.status === "revoked", `status ${revokedRow?.status ?? "missing"}`);
    const ledgerBeforeRevoked = await ledger();
    for (const viewport of VIEWPORTS) {
      const page = await seekerCtx.newPage();
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.goto(`${ORIGIN}/approve`, { waitUntil: "domcontentloaded", timeout: TIMEOUT });
      const card = page.locator("article").filter({ hasText: `${tag} revoke in flight` });
      await card.waitFor({ state: "visible", timeout: TIMEOUT });
      const refusedPromise = page.waitForResponse(response => pathOf(response.url()) === `/api/assistants/approvals/${approvalId3}/decision` && response.request().method() === "POST", { timeout: TIMEOUT });
      await card.getByRole("button", { name: "Send referral", exact: true }).click();
      const refused = await refusedPromise;
      const refusedBody = await safeJson(refused);
      const alert = card.getByRole("alert");
      await alert.waitFor({ state: "visible", timeout: TIMEOUT });
      const alertText = (await alert.innerText()).replace(/\s+/g, " ").trim();
      requireStep(`revoke-refused-${viewport.width}`, refused.status() === 403 && refusedBody?.code === "grant" && /revoked/i.test(alertText), `HTTP ${refused.status()}; ${alertText.slice(0, 100)}`);
      await makeDir(outDir, { recursive: true });
      const name = `approve-revoked-${viewport.width}.png`;
      await page.screenshot({ path: path.join(outDir, name), fullPage: true });
      summary.captures.push({ name, width: viewport.width, status: 200, ok: true });
      await page.close();
    }
    const mineAfterRevoked = await mine();
    const ledgerAfterRevoked = await ledger();
    const approval3State = await refreshApproval(approvalId3);
    const revokeOwnRequests = requestsWithNote(mineAfterRevoked, revokeNote);
    const revokeApprovedRequests = requestsWithNote(mineAfterRevoked, note1);
    requireStep("revoke-no-side-effect", revokeOwnRequests.length === 0 && revokeApprovedRequests.length === 1 && revokeApprovedRequests[0].id === request1 && ownLedgerUnchanged(ledgerBeforeRevoked, ledgerAfterRevoked, request1) && approval3State?.status === "pending", `new with note ${revokeOwnRequests.length}, own request ${revokeApprovedRequests.length}, own ledger unchanged ${ownLedgerUnchanged(ledgerBeforeRevoked, ledgerAfterRevoked, request1)}, approval ${approval3State?.status ?? "missing"}`);
    const declineRevoked = await api(seekerCtx, "POST", `/api/assistants/approvals/${approvalId3}/decision`, { decision: "declined" });
    requireStep("revoke-approval-cleanup", declineRevoked.status === 200, `HTTP ${declineRevoked.status}`);
    summary.approvals.revoked = approvalId3;

    // 7) Opt-in auto-send through /agents and REST within the grant's limits.
    await uploadResume();
    const autoGrantRes = await api(seekerCtx, "POST", "/api/seeker/agents", { name: `QA auto ${tag}`, scopes: ["lookup", "draft", "send"], expiresInDays: 1, limits: { creditsPerAsk: 1, creditsPerDay: 1, creditsPerWeek: 1, asksPerDay: 1 } });
    const autoGrant = createdGrant(autoGrantRes);
    requireStep("grant-auto-create", Boolean(autoGrant), `HTTP ${autoGrantRes.status}`);
    const autoGrantId = autoGrant.grantId;
    state.createdGrantIds.add(autoGrantId);
    await ensureSandboxSpendGrant(autoGrantId, "payment-grant-auto");
    const autoPage = revokePage;
    await autoPage.goto(`${ORIGIN}/agents`, { waitUntil: "domcontentloaded", timeout: TIMEOUT });
    const autoRow = autoPage.locator("li").filter({ hasText: `QA auto ${tag}` });
    await autoRow.waitFor({ state: "visible", timeout: TIMEOUT });
    await autoRow.getByRole("button", { name: "Turn on auto-send", exact: true }).click();
    const confirmButton = autoPage.getByRole("button", { name: "Confirm and turn on", exact: true });
    await confirmButton.waitFor({ state: "visible", timeout: TIMEOUT });
    const autoTogglePromise = autoPage.waitForResponse(response => pathOf(response.url()) === `/api/seeker/agents/${autoGrantId}/auto-send` && response.request().method() === "POST", { timeout: TIMEOUT });
    await confirmButton.click();
    const autoToggle = await autoTogglePromise;
    const autoToggleBody = await within(safeJson(autoToggle), "auto-send response body");
    requireStep("auto-send-enable", autoToggle.status() === 200 && autoToggleBody?.autoSend === true, `HTTP ${autoToggle.status()}`);
    await autoRow.getByText("Auto-send is on", { exact: true }).waitFor({ state: "visible", timeout: TIMEOUT });
    await autoPage.screenshot({ path: path.join(outDir, "agents-auto-send-1280.png"), fullPage: true });
    summary.captures.push({ name: "agents-auto-send-1280.png", width: 1280, status: 200, ok: true });
    await autoPage.close();
    await capture(seekerCtx, { route: "/agents", name: "agents-auto-send-390.png", width: 390, height: 844, selector: "li", text: "Auto-send is on" });
    const grantsAfterAuto = await api(seekerCtx, "GET", "/api/seeker/agents");
    const autoRowApi = Array.isArray(grantsAfterAuto.body?.agents) ? grantsAfterAuto.body.agents.find(agent => agent.id === autoGrantId) : null;
    requireStep("auto-send-persisted", autoRowApi?.autoSend === true && grantsAfterAuto.body?.autoSendAvailable === true, `autoSend ${autoRowApi?.autoSend ?? "?"}`);

    const autoDraftRes = await agentRequest(autoGrant.key, "/api/agent/v1/drafts", { method: "POST", data: { companySlug: SANDBOX_COMPANY.slug, targetRoleUrl: SANDBOX_COMPANY.jobUrl, note: `${tag} auto-send within limits` } });
    const autoDraft = createdDraft(autoDraftRes);
    requireStep("auto-draft", Boolean(autoDraft), `HTTP ${autoDraftRes.status}`);
    const autoSendRes = await agentRequest(autoGrant.key, `/api/agent/v1/drafts/${autoDraft.id}/send-request`, { method: "POST", data: {} });
    const autoSent = autoSendRequest(autoSendRes);
    requireStep("auto-send", Boolean(autoSent), autoSent ? `request ${autoSent.requestId}` : autoSendFailure(autoSendRes));
    const request2 = autoSent.requestId;
    state.createdRequestIds.add(request2);
    state.createdApprovalIds.add(autoSent.approvalId);
    summary.approvals.autoSent = autoSent.approvalId;
    summary.requests.autoSent = request2;
    const ledgerAfterAuto = await ledger();
    const debit2 = debitProblems(ledgerAfterAuto, request2);
    const spendRows2 = ledgerFor(ledgerAfterAuto, request2).spend;
    requireStep("auto-keyed-debit", debit2.length === 0 && spendRows2.length === 1, debit2.length ? debit2.join("; ") : `1 spend row, bucket cycle, reference ${request2}#1`);
    summary.ledger.autoSent = { requestId: request2, entries: spendRows2 };
    const preview2 = await api(referrerCtx, "GET", `/api/company-referrals/${request2}/preview`);
    const labelProblem2 = assistantLabelProblem(preview2.body);
    requireStep("auto-assistant-origin", preview2.status === 200 && labelProblem2 === null, `preview HTTP ${preview2.status}${labelProblem2 ? `; ${labelProblem2}` : "; sentViaAssistant true"}`);
    const overLimit = await agentRequest(autoGrant.key, "/api/agent/v1/drafts", { method: "POST", data: { companySlug: SANDBOX_COMPANY.slug, targetRoleUrl: SANDBOX_COMPANY.jobUrl, note: `${tag} over limit` } });
    requireStep("auto-send-limit", overLimit.status === 429 && /daily draft limit/i.test(overLimit.body?.error ?? ""), `HTTP ${overLimit.status}; ${String(overLimit.body?.error ?? "").slice(0, 80)}`);

    const walletAfter = await api(seekerCtx, "GET", "/api/credits/summary");
    summary.wallet.after = freeWallet(walletAfter.body);
    requireStep("free-wallet-after", Boolean(summary.wallet.after), summary.wallet.after ? `free=${summary.wallet.after.free}` : "free-only wallet read failed");
  } catch (error) {
    if (!summary.steps.some(entry => !entry.ok)) step("journey", false, messageOf(error));
    else say(`journey stopped: ${redact(messageOf(error))}`);
  } finally {
    const cleanup = { withdrawals: [], passes: [], approvals: [], grants: [], failures: [] };
    if (state.signedIn && seekerCtx) {
      try {
        const rows = await mine();
        for (const row of rows) {
          if (state.baselineIds.has(row.id)) continue;
          if (state.createdRequestIds.has(row.id) || (typeof row.pitch === "string" && row.pitch.includes(tag))) state.createdRequestIds.add(row.id);
        }
      } catch { cleanup.failures.push("run-owned request discovery failed"); }
      for (const requestId of [...state.createdRequestIds].sort((left, right) => left - right)) {
        try {
          let reply = await api(seekerCtx, "POST", `/api/company-referrals/${requestId}/withdraw`);
          if (reply.status === 409 && referrerCtx) {
            // The queue label capture opened and claimed this ask for the demo referrer, and a claimed ask
            // cannot be withdrawn by its seeker (D-050). The run's own referrer passes it with the real pass
            // action, which releases the claim, then the seeker withdraws (D-147 keeps the charge).
            const passed = await api(referrerCtx, "POST", `/api/company-referrals/${requestId}/one-click-review`, referrerClaimReleaseBody());
            cleanup.passes.push({ requestId, status: passed.status, passed: passed.status === 200 });
            if (passed.status === 200) reply = await api(seekerCtx, "POST", `/api/company-referrals/${requestId}/withdraw`);
            else cleanup.failures.push(`referrer pass ${requestId} answered ${passed.status}`);
          }
          cleanup.withdrawals.push({ requestId, status: reply.status, withdrawn: reply.body?.withdrawn === true });
          if (reply.status !== 200 || reply.body?.withdrawn !== true) cleanup.failures.push(`withdraw ${requestId} answered ${reply.status}`);
        } catch { cleanup.failures.push(`withdraw ${requestId} request failed`); }
      }
      try {
        const approvalsReply = await api(seekerCtx, "GET", "/api/assistants/approvals");
        const rows = Array.isArray(approvalsReply.body?.approvals) ? approvalsReply.body.approvals : [];
        for (const approvalId of [...state.createdApprovalIds]) {
          const row = rows.find(item => item.id === approvalId);
          if (row?.status === "pending") {
            const reply = await api(seekerCtx, "POST", `/api/assistants/approvals/${approvalId}/decision`, { decision: "declined" });
            cleanup.approvals.push({ approvalId, action: "declined", status: reply.status });
            if (reply.status !== 200) cleanup.failures.push(`decline ${approvalId} answered ${reply.status}`);
          } else {
            cleanup.approvals.push({ approvalId, status: row?.status ?? "missing" });
          }
        }
      } catch { cleanup.failures.push("run-owned approval cleanup failed"); }
      for (const grantId of [...state.createdGrantIds].sort((left, right) => left - right)) {
        try {
          const reply = await api(seekerCtx, "POST", `/api/seeker/agents/${grantId}/revoke`);
          cleanup.grants.push({ grantId, status: reply.status });
          if (reply.status !== 200) cleanup.failures.push(`revoke ${grantId} answered ${reply.status}`);
        } catch { cleanup.failures.push(`revoke ${grantId} request failed`); }
      }
    }
    summary.cleanup = { ok: cleanup.failures.length === 0, ...cleanup };
    if (cleanup.failures.length) summary.steps.push({ name: "cleanup", ok: false, detail: cleanup.failures.join("; ") });
    await seekerCtx?.close().catch(() => undefined);
    await referrerCtx?.close().catch(() => undefined);
    await browser?.close().catch(() => undefined);
  }

  try {
    const after = await releaseOf(fetchText);
    summary.stableRelease = Boolean(summary.release.api && summary.release.web && after.api === summary.release.api && after.web === summary.release.web);
    if (!summary.stableRelease) summary.steps.push({ name: "stable-release", ok: false, detail: `after API ${short(after.api)}, web ${short(after.web)}` });
  } catch {
    summary.stableRelease = false;
    summary.steps.push({ name: "stable-release", ok: false, detail: "release recheck failed" });
  }
  await makeDir(outDir, { recursive: true });
  await persist(path.join(outDir, "summary.json"), redact(JSON.stringify(summary, null, 2)));
  const markdown = redact(markdownOf(summary));
  await appendSummary(markdown);
  if (summary.release.web) await setOutput(`web_sha=${summary.release.web}`);
  const code = summary.steps.some(entry => !entry.ok) ? 1 : 0;
  say(markdown);
  return { code, summary };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.env.GITHUB_ACTIONS !== "true" || process.env.GITHUB_EVENT_NAME !== "workflow_dispatch") {
    console.error("live-qa-agent: run only through a manual live-qa workflow_dispatch");
    process.exit(2);
  }
  try {
    const result = await runAgentJourney({
      passwords: { seeker: process.env.REVIEWER_SEEKER_PASSWORD ?? "", referrer: process.env.REVIEWER_REFERRER_PASSWORD ?? "" },
      launch: () => chromium.launch(),
      fetchText: async url => { const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(TIMEOUT), headers: { "cache-control": "no-cache" } }); if (response.status !== 200) throw new Error(`release probe answered ${response.status}`); return response.text(); },
      appendSummary: text => process.env.GITHUB_STEP_SUMMARY ? appendFile(process.env.GITHUB_STEP_SUMMARY, text) : Promise.resolve(),
      setOutput: text => process.env.GITHUB_OUTPUT ? appendFile(process.env.GITHUB_OUTPUT, `${text}\n`) : Promise.resolve(),
    });
    process.exitCode = result.code;
  } catch (error) {
    console.error(`live-qa-agent could not persist complete evidence: ${error instanceof Error ? error.message.split("\n")[0].slice(0, 200) : "unknown"}`);
    process.exitCode = 1;
  }
}
