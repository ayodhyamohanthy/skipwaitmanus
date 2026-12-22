#!/usr/bin/env node
// QA-device-cloud: the money and capacity guard for the real-device leg (D-482, D-065, D-428).
//
// Before any device session is created this reads the BrowserStack plan and refuses the run when the account cannot
// take it for free: no parallel slot, or a minute budget too small for the sessions this leg needs. It never prints a
// credential, an account id, an email or a balance; only the numbers the decision needs.
//
//   node scripts/browserstack-plan-check.mjs            guard the plan (exit 1 = do not run)
//   node scripts/browserstack-plan-check.mjs --sessions print this build's sessions and links
//
// Missing or rejected credentials fail closed with a plain message (D-428): no provider contact happens after that.
import { pathToFileURL } from "node:url";

const API = "https://api.browserstack.com/automate";
/** Two platforms, one session each, with room for a slow device queue. */
export const REQUIRED_SESSIONS = 2;
export const MINUTES_PER_SESSION = 10;
export const REQUIRED_MINUTES = REQUIRED_SESSIONS * MINUTES_PER_SESSION * 2;

const integer = value => (Number.isFinite(Number(value)) ? Number(value) : null);

/**
 * The decision, as a pure function: `verdict.ok` is false with a plain reason whenever the run must not start.
 * Unknown minute budgets do not pass on their own; only a free or student plan with no billing path may proceed.
 */
export function planVerdict(plan) {
  const parallel = integer(plan?.parallel_sessions_max_allowed ?? plan?.team_parallel_sessions_max_allowed);
  if (parallel === null || parallel < 1) return { ok: false, parallel, minutes: null, reason: "the plan reports no parallel session slot" };
  const minutes = integer(plan?.automate_minutes_left ?? plan?.minutes_left ?? plan?.plan?.automate_minutes_left);
  if (minutes !== null) {
    return minutes >= REQUIRED_MINUTES
      ? { ok: true, parallel, minutes, reason: `${minutes} minutes left, ${REQUIRED_MINUTES} needed` }
      : { ok: false, parallel, minutes, reason: `only ${minutes} minutes left; this leg needs ${REQUIRED_MINUTES}` };
  }
  const name = String(plan?.automate_plan ?? plan?.plan_name ?? "").trim().toLowerCase();
  const free = /free|student|open ?source|trial/.test(name);
  return free
    ? { ok: true, parallel, minutes: null, reason: `plan "${name || "unnamed"}" reports no minute balance; it has no billing path` }
    : { ok: false, parallel, minutes: null, reason: `the plan reports neither a minute balance nor a free/student name ("${name || "unnamed"}")` };
}

function authorization(env) {
  const username = (env.BROWSERSTACK_USERNAME ?? "").trim();
  const accessKey = (env.BROWSERSTACK_ACCESS_KEY ?? "").trim();
  const missing = [!username ? "BROWSERSTACK_USERNAME" : null, !accessKey ? "BROWSERSTACK_ACCESS_KEY" : null].filter(Boolean);
  if (missing.length) throw new Error(`missing repository secret(s) ${missing.join(", ")}`);
  return `Basic ${Buffer.from(`${username}:${accessKey}`).toString("base64")}`;
}

async function readJson(url, env, fetchImpl) {
  const response = await fetchImpl(url, {
    headers: { Authorization: authorization(env), Accept: "application/json" },
    signal: AbortSignal.timeout(30_000),
  });
  if (response.status === 401 || response.status === 403) throw new Error(`the provider rejected the stored credentials (HTTP ${response.status})`);
  if (!response.ok) throw new Error(`the provider answered HTTP ${response.status}`);
  return response.json();
}

export async function checkPlan({ env = process.env, fetchImpl = fetch } = {}) {
  const plan = await readJson(`${API}/plan.json`, env, fetchImpl);
  return planVerdict(plan);
}

/** This build's sessions, newest first, with the dashboard link for each. */
export async function buildSessions(buildName, { env = process.env, fetchImpl = fetch } = {}) {
  const sessions = await readJson(`${API}/sessions.json?build=${encodeURIComponent(buildName)}&limit=20`, env, fetchImpl);
  return (Array.isArray(sessions) ? sessions : []).map(session => ({
    id: session?.automate_session_id ?? session?.id ?? null,
    name: session?.name ?? null,
    status: session?.status ?? null,
    device: session?.device ?? null,
    url: session?.public_url ?? null,
  }));
}

async function main(argv) {
  if (argv.includes("--sessions")) {
    const buildName = argv[argv.indexOf("--sessions") + 1];
    if (!buildName) throw new Error("--sessions needs the build name");
    const sessions = await buildSessions(buildName);
    for (const session of sessions) console.log(`${session.status ?? "unknown"}\t${session.device ?? ""}\t${session.id ?? ""}\t${session.url ?? ""}`);
    if (!sessions.length) console.log(`no session found for build ${buildName}`);
    return 0;
  }
  const verdict = await checkPlan();
  console.log(`device plan: ${verdict.ok ? "ok" : "REFUSED"} - ${verdict.reason}`);
  if (!verdict.ok) {
    console.log(`::error::Real-device run refused: ${verdict.reason}. Nothing was dispatched and nothing can be charged.`);
    return 1;
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (error) {
    console.log(`::error::Real-device run refused: ${(error && error.message) || error}. Nothing was dispatched and nothing can be charged.`);
    process.exitCode = 1;
  }
}
