#!/usr/bin/env node
// One-off readback for MONEY-verify-0187-obligations (issue #5399): signs in as the fixed QA admin demo through
// the standard Live QA `admin-jobs-readback` job and reads GET /api/admin/billing/review-outbox/0187-verification.
// Read-only; prints counts and the served API sha only. Never prints the password or the raw session cookie.
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const ORIGIN = "https://skipwait.me";
const ADMIN_EMAIL = "admin@reviewer.skipwait.me";
const API = "/api/admin/billing/review-outbox/0187-verification";
const OUT_DIR = "live-qa/admin-jobs-readback";
const EXPECTED_KEYS = ["candidatesRemaining", "duplicateLiveEventIds", "generatedAt", "survivingOnEventKey", "tombstoned", "tombstonedEventIds"];

const failures = [];
const check = (ok, label) => { if (!ok) failures.push(label); return ok; };

async function jsonFetch(url, options = {}) {
  const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(20000), ...options });
  const text = await response.text();
  let body = null;
  try { body = JSON.parse(text); } catch { body = null; }
  return { status: response.status, headers: response.headers, body };
}

function trpcData(body) {
  const one = Array.isArray(body) ? body[0] : body;
  const data = one?.result?.data;
  return data && typeof data === "object" && "json" in data ? data.json : data ?? null;
}

const password = typeof process.env.REVIEWER_ADMIN_PASSWORD === "string" ? process.env.REVIEWER_ADMIN_PASSWORD : "";
if (!password.trim()) {
  console.error("admin credentials missing");
  process.exit(1);
}

const ready = await jsonFetch(`${ORIGIN}/api/health/ready`);
const servedApiSha = typeof ready.body?.commitSha === "string" ? ready.body.commitSha : null;
check(ready.status === 200 && Boolean(servedApiSha), "health_ready");

const anonymous = await jsonFetch(`${ORIGIN}${API}`);
check(anonymous.status === 403 && anonymous.body?.error === "Administrator access is required", "non_admin_403");

const signIn = await jsonFetch(`${ORIGIN}/api/auth/reviewer/sign-in`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ email: ADMIN_EMAIL, password }),
});
check(signIn.status === 200, "admin_sign_in");
const cookie = (signIn.headers.getSetCookie?.() ?? []).map(value => value.split(";")[0]).find(value => value.startsWith("app_session_id=")) ?? "";

let identity = null;
if (cookie) {
  const me = await jsonFetch(`${ORIGIN}/api/trpc/auth.me`, { headers: { cookie } });
  identity = me.status === 200 ? trpcData(me.body) : null;
}
check(identity?.email?.trim().toLowerCase() === ADMIN_EMAIL && identity?.role === "admin", "admin_identity");

const read = cookie ? await jsonFetch(`${ORIGIN}${API}`, { headers: { cookie } }) : { status: 0, headers: new Headers(), body: null };
check(read.status === 200, "admin_read_200");
const cacheControl = read.headers.get("cache-control") ?? "";
check(cacheControl.split(",").map(part => part.trim()).includes("private") && cacheControl.split(",").map(part => part.trim()).includes("no-store"), "cache_control_private_no_store");
const body = read.body && typeof read.body === "object" ? read.body : {};
check(JSON.stringify(Object.keys(body).sort()) === JSON.stringify([...EXPECTED_KEYS].sort()), "response_keys_exact");
for (const key of ["tombstoned", "survivingOnEventKey", "candidatesRemaining", "duplicateLiveEventIds"]) {
  check(Number.isInteger(body[key]) && body[key] >= 0, `count_${key}`);
}
check(Array.isArray(body.tombstonedEventIds) && body.tombstonedEventIds.every(value => typeof value === "string"), "tombstonedEventIds");
check(typeof body.generatedAt === "string" && !Number.isNaN(Date.parse(body.generatedAt)), "generatedAt");
const text = JSON.stringify(body);
for (const forbidden of ["payload", "envelope", "subject", "recipient", "obligationKey", "resolution", "superseded:"]) {
  check(!text.includes(forbidden), `no_${forbidden}`);
}

const summary = {
  readback: "MONEY-verify-0187-obligations",
  servedApiSha,
  signedInAs: ADMIN_EMAIL,
  anonymousStatus: anonymous.status,
  adminStatus: read.status,
  cacheControl,
  counts: {
    tombstoned: body.tombstoned ?? null,
    survivingOnEventKey: body.survivingOnEventKey ?? null,
    candidatesRemaining: body.candidatesRemaining ?? null,
    duplicateLiveEventIds: body.duplicateLiveEventIds ?? null,
  },
  tombstonedEventIds: body.tombstonedEventIds ?? null,
  generatedAt: body.generatedAt ?? null,
  failures,
};
await mkdir(OUT_DIR, { recursive: true });
await writeFile(path.join(OUT_DIR, "summary.json"), JSON.stringify(summary, null, 2));
const markdown = [
  "### MONEY-verify-0187-obligations live readback",
  "",
  `- served API sha: \`${servedApiSha}\``,
  `- anonymous GET: ${anonymous.status}`,
  `- admin GET: ${read.status} (Cache-Control: \`${cacheControl}\`)`,
  `- counts: tombstoned=${summary.counts.tombstoned}, survivingOnEventKey=${summary.counts.survivingOnEventKey}, candidatesRemaining=${summary.counts.candidatesRemaining}, duplicateLiveEventIds=${summary.counts.duplicateLiveEventIds}`,
  `- tombstonedEventIds: ${JSON.stringify(summary.tombstonedEventIds)}`,
  `- failures: ${failures.length ? failures.join(", ") : "none"}`,
  "",
].join("\n");
if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, markdown);
console.log(markdown);
if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `web_sha=${servedApiSha ?? "unknown"}\n`);
process.exitCode = failures.length ? 1 : 0;
