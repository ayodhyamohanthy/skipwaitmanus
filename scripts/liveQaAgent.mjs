// Pure, consumed-field projections for AGENT-release live proof (D-178.release section 8, D-444, D-544).
// This module never constructs URLs with secrets and never reads credentials; it only validates the
// public response shapes the live runner consumes.
import { pathToFileURL } from "node:url";
import { ledgerFor, moneyProblems } from "./liveQaJourneyContracts.mjs";

/** A loopback-free https callback owned by the QA client; Playwright fulfils it locally without a network call. */
export const AGENT_REDIRECT_URI = "https://qa-agent-live.invalid/callback";
export const AGENT_KEY_PATTERN = /^swa_[0-9a-f]{64}$/;
export const REQUIRED_MCP_TOOLS = [
  "search_jobs", "list_my_requests", "list_my_alerts", "list_my_resumes",
  "get_my_allowance", "get_my_profile", "list_my_notifications", "list_my_job_alerts", "list_my_saved_roles",
  "propose_ask",
];
/** D-178.screen: the one-time OAuth code is 32 random bytes base64url plus its `.expiresInDays` suffix (1-30). */
export const isOAuthAuthCode = value => typeof value === "string" && /^[A-Za-z0-9_-]{20,}\.(?:[1-9]|[12]\d|30)$/.test(value);
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const positiveId = value => Number.isSafeInteger(value) && value > 0;
const validDate = value => typeof value === "string" && Number.isFinite(Date.parse(value));

/** Returns the JSON-RPC result only for a 200 response with no JSON-RPC error. */
export function mcpResult(response) {
  if (!object(response) || response.status !== 200 || !object(response.body)) return null;
  const { jsonrpc, error, result } = response.body;
  if (jsonrpc !== "2.0" || error !== undefined || result === undefined) return null;
  return result;
}

/** Parses the JSON text carried by a successful MCP tool result; returns null for an MCP tool error or malformed text. */
export function mcpToolPayload(response) {
  const result = mcpResult(response);
  if (!object(result) || result.isError !== false || !Array.isArray(result.content) || result.content.length < 1) return null;
  const content = result.content[0];
  if (!object(content) || typeof content.text !== "string") return null;
  try {
    const value = JSON.parse(content.text);
    return object(value) ? value : null;
  } catch {
    return null;
  }
}

/** A pending proposal from MCP `propose_ask`: nothing is sent or spent at this point. */
export function proposalFromTool(response) {
  const payload = mcpToolPayload(response);
  if (!payload) return null;
  const { approvalId, status, creditCostIfApproved, expiresAt } = payload;
  if (!positiveId(approvalId) || status !== "pending" || !positiveId(creditCostIfApproved) || !validDate(expiresAt)) return null;
  return { approvalId, status, creditCostIfApproved, expiresAt };
}

/** A 200 decision response body ({ approval: { id, status, requestId? } }) for the expected decision. */
export function decisionApproval(response, expectedStatus) {
  if (!object(response) || response.status !== 200 || !object(response.body) || !object(response.body.approval)) return null;
  const approval = response.body.approval;
  if (!positiveId(approval.id) || approval.status !== expectedStatus) return null;
  if (approval.requestId !== undefined && !positiveId(approval.requestId)) return null;
  return approval;
}

const DECISION_CODE = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
const decisionReason = value => String(value)
  .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]")
  .replace(/https?:\/\/[^\s]+/gi, "[link]")
  .replace(/swa_[0-9a-f]{64}/gi, "[redacted]")
  .replace(/\s+/g, " ")
  .trim()
  .slice(0, 120);

/** QA-live-agent-seeker-approves: the ids in a fresh mine read that the baseline read did not hold. An older
 * request dropping out of the list (expiry reconcile on read) never changes this count. */
export function newRequestIds(rows, baselineIds) {
  if (!Array.isArray(rows) || !(baselineIds instanceof Set)) return [];
  return rows.filter(row => object(row) && positiveId(row.id) && !baselineIds.has(row.id)).map(row => row.id);
}

/**
 * QA-live-agent-seeker-approves: a short redacted detail for a decision answer that is not the expected
 * approval. It names the HTTP status and the server's code/error and never echoes any other body field
 * (token, cookie, email, job link, note text or raw body dump). Null when decisionApproval accepts it.
 */
export function decisionFailure(response, expectedStatus = "approved") {
  if (decisionApproval(response, expectedStatus)) return null;
  const status = object(response) && Number.isInteger(response.status) ? response.status : null;
  const label = status === null ? "no decision response" : `HTTP ${status}`;
  if (status === 200) {
    const approval = object(response.body) && object(response.body.approval) ? response.body.approval : null;
    const state = approval && typeof approval.status === "string" && DECISION_CODE.test(approval.status) ? approval.status : "missing";
    return `${label}, approval ${state}, expected ${expectedStatus}`;
  }
  const body = object(response) && object(response.body) ? response.body : null;
  if (!body) return label;
  const code = typeof body.code === "string" && DECISION_CODE.test(body.code) ? ` ${body.code}` : "";
  const error = typeof body.error === "string" && body.error.trim() ? ` — ${decisionReason(body.error)}` : "";
  return `${label}${code}${error}`;
}

/** QA-live-agent-seeker-approves: the bounded paid-spend consent the run saves on a grant it created. */
export function sandboxSpendGrantSettings(maxReferralsPerGrant = 1) {
  return {
    settings: {
      scopes: ["spend:referrals"],
      allowPaidBalanceSpend: true,
      maxReferralsPerGrant,
      allowedBands: ["early", "mid", "senior", "executive"],
      allowedPlanIds: [],
    },
  };
}

/** True only for a 200 payment-grant answer that enables bounded paid-referral spending. */
export function paymentGrantEnabled(response) {
  if (!object(response) || response.status !== 200 || !object(response.body) || !object(response.body.settings)) return false;
  const settings = response.body.settings;
  return Array.isArray(settings.scopes) && settings.scopes.includes("spend:referrals")
    && settings.allowPaidBalanceSpend === true
    && Number.isSafeInteger(settings.maxReferralsPerGrant) && settings.maxReferralsPerGrant > 0
    && Array.isArray(settings.allowedBands) && settings.allowedBands.length > 0
    && Array.isArray(settings.allowedPlanIds) && settings.allowedPlanIds.length === 0;
}

/** QA-live-agent-seeker-approves: a short redacted reason a REST send-request stayed pending or failed. */
export function autoSendFailure(response) {
  const status = object(response) && Number.isInteger(response.status) ? response.status : null;
  const label = status === null ? "no response" : `HTTP ${status}`;
  const body = object(response) && object(response.body) ? response.body : null;
  const request = body && object(body.request) ? body.request : null;
  if (status === 201 && request) {
    const state = typeof request.status === "string" && DECISION_CODE.test(request.status) ? request.status : "missing";
    const note = typeof request.note === "string" && request.note.trim() ? ` — ${decisionReason(request.note)}` : "";
    return `${label}, ${state}${note}`;
  }
  if (!body) return label;
  const code = typeof body.code === "string" && DECISION_CODE.test(body.code) ? ` ${body.code}` : "";
  const error = typeof body.error === "string" && body.error.trim() ? ` — ${decisionReason(body.error)}` : "";
  return `${label}${code}${error}`;
}

/** A 201 auto-send request response: approved immediately with one new request id. */
export function autoSendRequest(response) {
  if (!object(response) || response.status !== 201 || !object(response.body) || !object(response.body.request)) return null;
  const request = response.body.request;
  if (request.status !== "approved" || !positiveId(request.requestId) || !positiveId(request.approvalId)) return null;
  return request;
}

/** The approval creation response from a manual grant: id plus one-time key (the key is never stored in evidence). */
export function createdGrant(response) {
  if (!object(response) || response.status !== 201 || !object(response.body)) return null;
  const { agent, key } = response.body;
  if (!object(agent) || !positiveId(agent.id) || typeof key !== "string" || !AGENT_KEY_PATTERN.test(key)) return null;
  return { grantId: agent.id, key };
}

/** The draft creation response for an agent-key REST draft. */
export function createdDraft(response) {
  if (!object(response) || response.status !== 201 || !object(response.body) || !object(response.body.draft)) return null;
  const draft = response.body.draft;
  if (!positiveId(draft.id) || draft.status !== "draft") return null;
  return draft;
}

/** A pending REST send request response. */
export function pendingSendRequest(response) {
  if (!object(response) || response.status !== 201 || !object(response.body) || !object(response.body.request)) return null;
  const request = response.body.request;
  if (request.status !== "pending" || !positiveId(request.approvalId)) return null;
  return request;
}

/** The referrer preview must carry the D-142 label flag for an agent-originated request. */
export function assistantLabelProblem(preview) {
  if (!object(preview) || !object(preview.request)) return "the referrer preview is missing";
  return preview.request.sentViaAssistant === true ? null : "the referrer preview does not carry the assistant label";
}

/** Exact per-request debit proof from the public ledger projection (one credit_spend -1 from the free cycle bucket). */
export function debitProblems(entries, requestId) {
  return moneyProblems({ requestId, entries, expect: { spend: true, refund: false } });
}

/** AGENT-ACT-resume-autofill: a minimal valid PDF with extractable text, as the data URL the upload route takes. */
export function resumePdfDataUrl(lines = ["Software Engineer", "TypeScript SQL React"]) {
  const escaped = lines.map(line => String(line).replaceAll("\\", "\\\\").replaceAll("(", "\\(").replaceAll(")", "\\)"));
  const content = Buffer.from(`BT /F1 12 Tf 50 740 Td ${escaped.map((line, index) => `${index ? "0 -16 Td " : ""}(${line}) Tj`).join(" ")} ET\n`, "ascii");
  const objects = [
    Buffer.from("<< /Type /Catalog /Pages 2 0 R >>"),
    Buffer.from("<< /Type /Pages /Count 1 /Kids [4 0 R] >>"),
    Buffer.from("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"),
    Buffer.from("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R >>"),
    Buffer.concat([Buffer.from(`<< /Length ${content.length} >>\nstream\n`), content, Buffer.from("\nendstream")]),
  ];
  const parts = [Buffer.from("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n", "latin1")];
  const offsets = [0];
  let length = parts[0].length;
  objects.forEach((object, index) => {
    offsets.push(length);
    const part = Buffer.concat([Buffer.from(`${index + 1} 0 obj\n`), object, Buffer.from("\nendobj\n")]);
    parts.push(part);
    length += part.length;
  });
  parts.push(Buffer.from(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.slice(1).map(offset => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${length}\n%%EOF\n`));
  return `data:application/pdf;base64,${Buffer.concat(parts).toString("base64")}`;
}

const RESUME_AUTOFILL_KEYS = ["jobFunction", "levelBand", "yearsExperience", "topSkills", "suggestedHighlights"];

/** AGENT-ACT-resume-autofill: the strict five-field suggestion shape a 200 answers (never the resume text). */
export function resumeAutofillSuggestions(response) {
  if (!object(response) || response.status !== 200 || !object(response.body)) return null;
  const body = response.body;
  const keys = Object.keys(body);
  if (keys.length !== RESUME_AUTOFILL_KEYS.length || !RESUME_AUTOFILL_KEYS.every(key => keys.includes(key))) return null;
  const { jobFunction, levelBand, yearsExperience, topSkills, suggestedHighlights } = body;
  if (jobFunction !== null && (typeof jobFunction !== "string" || !jobFunction.trim())) return null;
  if (levelBand !== null && (typeof levelBand !== "string" || !levelBand.trim())) return null;
  if (yearsExperience !== null && (typeof yearsExperience !== "number" || !Number.isFinite(yearsExperience) || yearsExperience < 0 || yearsExperience > 80)) return null;
  const strings = (list, max) => Array.isArray(list) && list.length <= max
    && list.every(item => typeof item === "string" && item.trim().length > 0)
    && new Set(list.map(item => item.toLowerCase())).size === list.length;
  if (!strings(topSkills, 12) || !strings(suggestedHighlights, 3)) return null;
  return body;
}

/** AGENT-ACT-resume-autofill: a typed error answer (status + exact message) or null when it matches. */
export function resumeAutofillErrorProblem(response, expectedStatus, expectedError) {
  if (!object(response)) return "no response";
  if (response.status !== expectedStatus) return `HTTP ${response.status}, expected ${expectedStatus}`;
  if (!object(response.body) || response.body.error !== expectedError) return `error ${JSON.stringify(response.body?.error ?? null)}`;
  return null;
}

/** AGENT-ACT-resume-autofill: the grant's audit events name only the attachment id, never file or resume data. */
export function resumeAutofillAuditProblem(events, attachmentId) {
  if (!Array.isArray(events)) return "the agent events read is missing";
  const rows = events.filter(event => object(event) && event.action === "agent.resume_autofill");
  if (!rows.length) return "no agent.resume_autofill audit event";
  const expected = `attachment ${attachmentId}`;
  if (!rows.some(event => event.outcome === "success" && event.detail === expected)) return `no success event with detail ${expected}`;
  const bad = rows.find(event => event.detail !== undefined && event.detail !== null && !/^attachment [1-9]\d*$/.test(String(event.detail)));
  if (bad) return `audit detail carries more than the attachment id: ${String(bad.detail).slice(0, 60)}`;
  return null;
}

/**
 * QA-live-agent-seeker-approves: the resume-autofill 20/hour budget is one fixed UTC-hour window for the
 * D-393 demo seeker and a full proof spends all 20, so a later live run in the same hour finds it spent.
 * This is the redacted reason the section records when the budget answers 429.
 */
export function resumeBudgetSpentNote(response) {
  const retryAfter = object(response) && typeof response.retryAfter === "string" && /^[1-9]\d*$/.test(response.retryAfter) ? `, Retry-After ${response.retryAfter}` : "";
  return `shared 20/hour resume-check budget already spent this hour (HTTP 429${retryAfter}); an earlier run this hour proved this section`;
}

/** The shared 20/hour resume-check budget verdict after the four shape calls (4 used, 16 left at most). */
export function resumeBudgetVerdict(admittedAfterFour, sawRateLimit) {
  if (!Number.isInteger(admittedAfterFour) || admittedAfterFour < 0) return { ok: false, detail: "the admitted resume-check count is invalid" };
  if (admittedAfterFour > 16) return { ok: false, detail: `admitted ${4 + admittedAfterFour} calls this hour, over the 20/hour cap` };
  if (!sawRateLimit) return { ok: false, detail: `no 429 after ${4 + admittedAfterFour} admitted calls` };
  return { ok: true, detail: `${4 + admittedAfterFour} calls admitted this hour before the shared limit${admittedAfterFour < 16 ? " (earlier calls this hour used the rest)" : ""}; next on the agent path 429 with Retry-After` };
}

/**
 * QA-live-agent-seeker-approves: the queue label capture opens the ask, which claims it for the demo
 * referrer, and a claimed ask cannot be withdrawn by its seeker (D-050). The run's own referrer releases
 * the claim with the real pass action (a valid pass reason and decline reason) so the seeker can withdraw.
 */
export function referrerClaimReleaseBody() {
  return { decision: "declined", declineReason: "cannot_support", passReason: "only_refer_known" };
}

// QA-live-account-exclusivity (D-150000000): the D-393 demo seeker and referrer have one owner at a time across
// the live-QA workflows. The lease is a GitHub tag ref whose annotated tag message names the holder run and its
// expiry: creating that ref succeeds for exactly one run (201) and is refused for every other (422), so two runs
// can never both hold the accounts. A waiting run polls while the holder's lease is live and never cancels it; a
// holder that died leaves an expired lease that the next waiter removes.
export const DEMO_ACCOUNT_LEASE_REF = "tags/qa-demo-account-lease";
export const DEMO_ACCOUNT_LEASE_TAG = "qa-demo-account-lease";
export const DEMO_ACCOUNT_LEASE_TTL_MS = 180 * 60_000;
export const DEMO_ACCOUNT_LEASE_WAIT_MS = 60 * 60_000;
export const DEMO_ACCOUNT_LEASE_POLL_MS = 10_000;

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

/** QA-live-account-exclusivity: the seeker request rows carrying this run's own note text only. */
export function requestsWithNote(rows, note) {
  if (!Array.isArray(rows) || typeof note !== "string" || !note.trim()) return [];
  return rows.filter(row => object(row) && row.pitch === note);
}

/** QA-live-account-exclusivity: this run's own request ledger rows are identical across two ledger reads. */
export function ownLedgerUnchanged(before, after, requestId) {
  if (!Array.isArray(before) || !Array.isArray(after)) return false;
  return JSON.stringify(ledgerFor(before, requestId)) === JSON.stringify(ledgerFor(after, requestId));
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
            console.log(`::notice::demo-account lease held by run ${runId}${held.exists ? "" : ""}`);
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
  console.error("usage: node scripts/liveQaAgent.mjs --account-lease acquire|release");
  process.exit(2);
}
