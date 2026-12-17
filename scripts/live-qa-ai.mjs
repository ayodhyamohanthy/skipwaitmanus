#!/usr/bin/env node
// OPS-ai-model-on (D-485): live check of the server/ai.ts helpers on https://skipwait.me as the two fixed D-393 demo
// accounts. Manual dispatch only, after the AI_MODEL flip is live. Signs in through the reviewer route, calls each
// helper the demo accounts can reach, and reports only a sanitized pass/fallback line: never passwords, cookies,
// prompts or full drafts. Exit 0 when every checked helper returns real model output; 1 otherwise.
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createTRPCProxyClient, httpBatchLink } from "@trpc/client";
import superjson from "superjson";

/** The only origin the passwords are ever sent to. Deliberately not configurable. */
export const ORIGIN = "https://skipwait.me";
export const ACCOUNTS = Object.freeze({
  seeker: Object.freeze({ email: "seeker@reviewer.skipwait.me", secret: "REVIEWER_SEEKER_PASSWORD" }),
  referrer: Object.freeze({ email: "referrer@reviewer.skipwait.me", secret: "REVIEWER_REFERRER_PASSWORD" }),
});
export const SUMMARY_DIR = "live-qa/ai";
const TIMEOUT_MS = 60_000;

/** The deterministic fallback markers from server/ai.ts, kept here so a fallback is never counted as real output. */
export function fallbackReason(feature, output) {
  const text = typeof output === "string" ? output : JSON.stringify(output ?? "");
  if (!text.trim() || text === '""' || text === "null" || text === "{}") return "empty";
  if (/midnight UTC/i.test(text)) return "cap";
  if (feature === "copilot" && text.includes("Tell me which goal or opportunity matters most today")) return "fallback";
  if (feature === "referralPitch" && text.includes("I’m interested in the Software Engineer role at Acme")) return "fallback";
  if (feature === "hiringManagerEmail" && (text.includes("[Hiring Manager Name]") || text.includes("[Your Name]"))) return "fallback";
  if (feature === "referralFit" && text.includes("Evidence of fit:")) return "fallback";
  if (feature === "briefing") {
    const items = Array.isArray(output?.items) ? output.items : [];
    const fallbackTitles = new Set(["Set your direction", "Review your strongest saved role", "Build your first introduction path", "Move one Referral Request forward", "Keep room for context", "Prepare for your conversation"]);
    if (items.length === 3 && items.every(item => fallbackTitles.has(item?.title))) return "fallback";
  }
  return null;
}

export function signInMessage(status) {
  if (status === 401) return "the repository secrets do not match the live release: run Actions > Reviewer QA passwords with reset";
  if (status === 404) return "REVIEWER_LOGIN_ENABLED is off in production";
  if (status === 429) return "rate limited (8 tries per email per 15 minutes); wait 15 minutes, never retry in a loop";
  return `sign-in answered ${status}`;
}

export function createAiClient({ origin = ORIGIN, cookie, fetchImpl = fetch }) {
  return createTRPCProxyClient({
    links: [httpBatchLink({
      url: `${origin}/api/trpc`,
      transformer: superjson,
      headers: () => ({ Cookie: cookie }),
      fetch: (input, init) => fetchImpl(input, { ...(init ?? {}), signal: AbortSignal.timeout(TIMEOUT_MS) }),
    })],
  });
}

const FEATURES = [
  { feature: "copilot", call: client => client.ai.copilot.mutate({ message: "Suggest one concrete next step for my job search." }), pick: result => result?.reply },
  { feature: "briefing", call: client => client.ai.briefing.query(), pick: result => result },
  { feature: "referralPitch", call: client => client.ai.draftReferralPitch.mutate({ jobTitle: "Software Engineer", company: "Acme", referrerName: "Alex", notes: "I have five years of backend engineering experience." }), pick: result => result?.draft },
  { feature: "hiringManagerEmail", call: client => client.ai.draftHiringManagerEmail.mutate({ candidateName: "Sam", targetRoleUrl: "https://example.com/jobs/123", accomplished: "Cut checkout latency by 40%", measuredBy: "p95 load tests", byDoing: "adding a cache" }), pick: result => result?.draft },
  { feature: "referralFit", call: client => client.ai.referralFit.mutate({ candidateName: "Sam", jobTitle: "Software Engineer", company: "Acme", personalPitch: "I build reliable backend systems." }), pick: result => result },
];
export const CHECKED_FEATURES = Object.freeze(FEATURES.map(item => item.feature));
/** Features the fixed demo accounts cannot call live: matchReferrers is admin-only and the PDF smart pitch needs an owned upload. */
export const SKIPPED_FEATURES = Object.freeze([
  { feature: "matchReferrers", reason: "admin-only endpoint; the fixed demo accounts are never admin in production" },
  { feature: "draftSmartReferralPitch", reason: "needs an owned resume upload; proved against the local stand-in in server/aiStandIn.test.ts" },
]);

export async function runRoleCheck({ role, password, origin = ORIGIN, fetchImpl = fetch, createClient = createAiClient, log = () => undefined }) {
  const account = ACCOUNTS[role];
  if (!password) return { role, signIn: { ok: false, status: 0, message: `missing ${account.secret}` }, checks: [], ok: false };
  let response;
  try {
    response = await fetchImpl(`${origin}/api/auth/reviewer/sign-in`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({ email: account.email, password }),
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return { role, signIn: { ok: false, status: 0, message: "sign-in request failed" }, checks: [], ok: false };
  }
  const status = response.status;
  if (status !== 200) return { role, signIn: { ok: false, status, message: signInMessage(status) }, checks: [], ok: false };
  const cookies = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [response.headers.get("set-cookie") ?? ""];
  const cookie = cookies.map(value => value.split(";")[0]).filter(value => value.startsWith("app_session_id=")).join("; ");
  if (!cookie) return { role, signIn: { ok: false, status, message: "sign-in returned no session cookie" }, checks: [], ok: false };
  log(`${role}: signed in`);
  const client = createClient({ origin, cookie, fetchImpl });
  const checks = [];
  for (const item of FEATURES) {
    try {
      const value = item.pick(await item.call(client));
      const reason = fallbackReason(item.feature, value);
      const length = typeof value === "string" ? value.length : JSON.stringify(value ?? "").length;
      checks.push({ feature: item.feature, ok: reason === null, reason, length });
      log(`${role} ${item.feature}: ${reason ? `FAIL ${reason}` : `ok (${length} chars)`}`);
    } catch (error) {
      const message = error instanceof Error ? error.message.slice(0, 160) : "request failed";
      checks.push({ feature: item.feature, ok: false, reason: "error", detail: message });
      log(`${role} ${item.feature}: FAIL error`);
    }
  }
  return { role, signIn: { ok: true, status }, checks, ok: checks.every(check => check.ok) };
}

export function markdownOf(summary) {
  const lines = ["## AI helpers live check (OPS-ai-model-on)", "", "| Role | Sign-in | Helper | Result |", "| --- | --- | --- | --- |"];
  for (const role of summary.roles) {
    const signIn = role.signIn.ok ? "ok" : `failed (${role.signIn.status})`;
    if (!role.checks.length) lines.push(`| ${role.role} | ${signIn} | - | - |`);
    for (const check of role.checks) lines.push(`| ${role.role} | ${signIn} | ${check.feature} | ${check.ok ? "real output" : check.reason} |`);
  }
  for (const skipped of summary.skipped) lines.push(`| - | - | ${skipped.feature} | skipped: ${skipped.reason} |`);
  lines.push("", `Release API: ${summary.release.api ?? "unknown"}. Real output means not the deterministic fallback and no daily-cap notice.`);
  return `${lines.join("\n")}\n`;
}

export async function runLiveQaAi({ passwords, origin = ORIGIN, fetchImpl = fetch, createClient = createAiClient, log = () => undefined }) {
  const roles = [];
  for (const role of Object.keys(ACCOUNTS)) roles.push(await runRoleCheck({ role, password: passwords[role] ?? "", origin, fetchImpl, createClient, log }));
  let release = { api: null };
  try {
    const response = await fetchImpl(`${origin}/api/health/ready`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (response.ok) {
      const body = await response.json();
      if (body?.ok === true && typeof body.commitSha === "string") release = { api: body.commitSha };
    }
  } catch { /* unknown release is reported, not invented */ }
  const summary = { release, roles, skipped: SKIPPED_FEATURES, ok: roles.every(role => role.ok) };
  return summary;
}

async function main() {
  const passwords = { seeker: process.env.REVIEWER_SEEKER_PASSWORD ?? "", referrer: process.env.REVIEWER_REFERRER_PASSWORD ?? "" };
  const summary = await runLiveQaAi({ passwords, log: line => console.log(line) });
  await mkdir(SUMMARY_DIR, { recursive: true });
  await writeFile(path.join(SUMMARY_DIR, "summary.json"), JSON.stringify(summary, null, 2));
  const markdown = markdownOf(summary);
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, markdown);
  console.log(markdown);
  process.exitCode = summary.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => { console.error("live-qa-ai: unexpected failure"); process.exitCode = 1; });
}
