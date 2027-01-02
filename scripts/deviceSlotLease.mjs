// BUG-8179: the account has ONE BrowserStack parallel session, and three workflows open sessions on it:
//   - live-qa-devices-live.yml  (post-deploy and scheduled journeys - the release proof)
//   - device-matrix.yml         (every route on every device)
//   - live-qa-devices.yml       (manual real-device lane)
// On 2 Jan 2027 both deploy-triggered workflows started from the same Deploy Web completion (04:37:58Z): the matrix
// held the slot from 04:40:59Z and the journeys reached the device phase at 05:03:54Z and died with a 240 s connect
// timeout and no provider build (runs 53249207161 and 53249207081); a manual journeys dispatch (53249154902) was
// live at the same time too.
//
// This is the single serialisation point: a GitHub tag ref whose annotated tag message names the holder run, its
// workflow and priority, and its expiry. Creating that ref succeeds for exactly one run (201) and is refused for
// every other (422), so two runs can never both open provider sessions. A waiting run polls while the holder is live
// and never cancels it; a holder whose run concluded leaves a lease the next waiter takes over.
//
// Priority: the matrix yields to the journeys. A journeys run waits (bounded) for the slot; a matrix run asks for the
// slot only when no journey run is using or about to use it and ends as `deferred (slot busy)` (acquired=false, exit 0)
// rather than as a device failure when the slot is busy, so the deploy's matrix retries on the next evaluation.
//
// Dependency-free on purpose (node built-ins only): the lease jobs run right after actions/checkout, before pnpm
// install, so they must not import a package such as zod.
import { appendFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export const DEVICE_SLOT_LEASE_TAG = "qa-browserstack-slot";
export const DEVICE_SLOT_LEASE_REF = "tags/qa-browserstack-slot";
export const DEVICE_SLOT_PRIORITY_JOURNEYS = "journeys";
export const DEVICE_SLOT_PRIORITY_MATRIX = "matrix";
export const DEVICE_SLOT_DEFERRED = "deferred (slot busy)";
// The matrix job's own timeout is 60 minutes (device-matrix.yml, MATRIX-BOUND); the lease outlives that so a full
// matrix run never has its slot taken over by a waiter while it still works.
export const DEVICE_SLOT_LEASE_TTL_MS = 240 * 60_000;
// MATRIX-WAITS (2 Jan 2027, owner): the matrix waits for the slot instead of deferring, and a wait that expires fails
// the run. Thirty minutes is twice the measured hold - the post-deploy journeys lane held the slot from 14:42Z to
// 14:57Z on 2 Jan 2027, about fifteen minutes - so a holder still live after thirty minutes is stuck, and a red run is
// worth more than a green one that measured nothing.
export const DEVICE_SLOT_MATRIX_WAIT_MS = 30 * 60_000;
// Bounded wait inside the journeys' lease job (its job timeout is 75 minutes, so the waiter ends before the runner).
export const DEVICE_SLOT_JOURNEY_WAIT_MS = 70 * 60_000;
// How long the matrix waits for a journey run whose `decide` gate is still running before it defers: the decide job
// takes seconds, and deferring is always safe (the next deploy or schedule evaluates the build again).
export const DEVICE_SLOT_MATRIX_DECIDE_WAIT_MS = 90_000;
// PICKER-device-slot-quota (3 Jan 2027): the installation's 5,000 reads an hour are spent by the waiters, not by the
// work. At 1,500ms + up to 800ms of jitter a waiter read about once every two seconds, so a journeys job waiting its
// full 70 minutes made roughly 2,100 reads - 42% of the whole hourly pool - and around 4,200 if it read journey states
// on each poll. Fifteen seconds keeps a handover instant to a person (the holds measured are minutes) and takes the
// same waiter to about 210 reads. Do not raise it above 30,000: past that a released slot starts to feel slow.
export const DEVICE_SLOT_POLL_MS = 15_000;
export const DEVICE_SLOT_POLL_JITTER_MS = 800;
export const JOURNEY_WORKFLOWS = Object.freeze(["live-qa-devices-live.yml", "live-qa-devices.yml"]);

const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/** A lease tag message: JSON {runId, workflow, priority, expiresAt}; null when unreadable. */
export function parseDeviceSlotHolder(message, nowMs = Date.now()) {
  let value;
  try { value = JSON.parse(String(message ?? "")); } catch { return null; }
  if (!object(value) || typeof value.runId !== "string" || !value.runId.trim()) return null;
  const expiresAt = Number(value.expiresAt);
  if (!Number.isFinite(expiresAt) || expiresAt <= 0) return null;
  if (value.priority !== undefined && typeof value.priority !== "string") return null;
  return {
    runId: value.runId,
    workflow: typeof value.workflow === "string" ? value.workflow : "",
    priority: typeof value.priority === "string" ? value.priority : "",
    expiresAt,
    expired: expiresAt <= nowMs,
  };
}

/** True when the lease holder is another run whose lease has not expired. */
export function deviceSlotBlocks(message, runId, nowMs = Date.now()) {
  const holder = parseDeviceSlotHolder(message, nowMs);
  return holder !== null && !holder.expired && holder.runId !== runId;
}

/** QA-live-account-exclusivity's rule, shared for the device slot: a concluded or deleted run is not a holder. */
export function slotHolderConcluded(run) {
  if (run === null || typeof run !== "object" || Array.isArray(run)) return false;
  if (run.missing === true) return true;
  return run.status === "completed";
}

/** The lease ref's tag-object sha from `git ls-remote` output: "" absent, null unreadable. */
export function parseDeviceSlotRefSha(output) {
  if (typeof output !== "string") return null;
  for (const line of output.split("\n")) {
    const [sha, ref] = line.trim().split(/\s+/);
    if (ref === `refs/tags/${DEVICE_SLOT_LEASE_TAG}` && typeof sha === "string" && /^[0-9a-f]{40,64}$/.test(sha)) return sha;
  }
  return "";
}

/**
 * What a journey workflow run is doing about the shared slot:
 *   "proceeding" - it is using or about to use the slot (the matrix must yield to it)
 *   "skip"        - its decide gate ended without a device run (republished build, cadence, or a failed gate)
 *   "undecided"   - the decide gate (or the jobs read) has not finished; fail closed and wait or defer
 *   "none"        - concluded, or not a real-device run
 */
export function journeyRunState(run, jobs) {
  if (!object(run)) return "undecided";
  if (run.status === "completed") return "none";
  const active = new Set(["queued", "in_progress", "waiting", "requested", "pending"]);
  if (!active.has(String(run.status ?? ""))) return "undecided";
  if (!Array.isArray(jobs)) return "undecided";
  const decide = jobs.find(job => object(job) && job.name === "decide");
  if (!decide) {
    // The manual real-device lane (live-qa-devices.yml) has no decide gate: an active run is opening the slot.
    const devices = jobs.find(job => object(job) && job.name === "devices");
    return devices ? "proceeding" : "undecided";
  }
  if (decide.status !== "completed") return "undecided";
  if (decide.conclusion !== "success") return "skip";
  // decide exits 0 both for proceed and for the deferred notices; proceed=false makes demo-accounts-lease (and so
  // devices) skipped, while a proceeding run leaves it queued/in_progress/success.
  const lease = jobs.find(job => object(job) && job.name === "demo-accounts-lease");
  if (lease && lease.conclusion === "skipped") return "skip";
  return "proceeding";
}

/**
 * The matrix's rule: defer when a live other run holds the slot or a journey run is using or about to use it.
 * Returns a plain reason, or null when the matrix may take the slot.
 */
export function matrixSlotBlocker({ holderMessage, runId, nowMs = Date.now(), journeyStates = [] } = {}) {
  const holder = parseDeviceSlotHolder(holderMessage, nowMs);
  if (holder !== null && !holder.expired && holder.runId !== runId) return `slot held by run ${holder.runId}`;
  if (journeyStates.includes("proceeding") || journeyStates.includes("undecided")) return "journeys run is in flight";
  return null;
}

// A sleep the tests can replace: a real wait here is minutes, and a test must not wait it out.
let slotSleep = ms => new Promise(resolve => setTimeout(resolve, ms));
/** Test-only: replace the sleep, and restore it with the returned function. */
export function setSlotSleepForTest(fn) {
  const previous = slotSleep;
  slotSleep = typeof fn === "function" ? fn : ms => new Promise(resolve => setTimeout(resolve, ms));
  return () => { slotSleep = previous; };
}

// A reset further out than this is not slept through in one go: the caller's own wait budget is 30 to 70 minutes, and a
// single unbounded sleep would take a run past its job timeout with nothing to show for it. Capped, the next read is
// fifteen minutes later rather than two seconds later, and the headers are re-read then.
export const DEVICE_SLOT_RATE_LIMIT_MAX_SLEEP_MS = 15 * 60_000;

/**
 * PICKER-device-slot-quota: when a response says the installation's read pool is spent, the epoch-ms to wait until it
 * comes back - `x-ratelimit-remaining: 0` with `x-ratelimit-reset`, or a `retry-after`. 0 when nothing says to wait.
 * A waiter that polls through a refusal is the difference between a stall and a wall: it spends the pool it waits on.
 */
export function rateLimitResumeAtMs(headers, nowMs = Date.now()) {
  const read = name => {
    const raw = headers?.get?.(name);
    return raw === null || raw === undefined || raw === "" ? null : Number(raw);
  };
  const remaining = read("x-ratelimit-remaining");
  const reset = read("x-ratelimit-reset");
  const retryAfter = read("retry-after");
  const exhausted = remaining !== null && Number.isFinite(remaining) && remaining <= 0;
  const refused = retryAfter !== null && Number.isFinite(retryAfter) && retryAfter > 0;
  if (!exhausted && !refused) return 0;
  if (refused) return nowMs + retryAfter * 1000;
  if (reset !== null && Number.isFinite(reset) && reset > 0) return Math.max(nowMs + 1000, reset * 1000);
  return nowMs + DEVICE_SLOT_POLL_MS;
}

export async function slotGitHubRequest(origin, token, method, path, body) {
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
  // PICKER-device-slot-quota: honour the pool headers before the caller's next poll, so a refused read costs one sleep
  // to the reset instead of a read every poll interval.
  const resumeAt = rateLimitResumeAtMs(response.headers);
  if (resumeAt > 0) {
    const waitMs = Math.min(resumeAt - Date.now(), DEVICE_SLOT_RATE_LIMIT_MAX_SLEEP_MS);
    if (waitMs > 0) await slotSleep(waitMs);
  }
  return { status: response.status, body: json, resumeAt };
}

/** The lease ref as git sees it: {sha} where "" means absent, or null when git could not answer. */
function readSlotRefSha() {
  try {
    const out = execFileSync("git", ["ls-remote", "--tags", "origin", DEVICE_SLOT_LEASE_TAG], {
      encoding: "utf8", timeout: 20_000, stdio: ["ignore", "pipe", "pipe"],
    });
    return parseDeviceSlotRefSha(out);
  } catch {
    return null;
  }
}

async function readDeviceSlotLease(origin, token, nowMs) {
  const ref = await slotGitHubRequest(origin, token, "GET", `/git/ref/${DEVICE_SLOT_LEASE_REF}`);
  if (ref.status === 404) return { exists: false, holder: null };
  if (ref.status !== 200 || !object(ref.body) || !object(ref.body.object) || typeof ref.body.object.sha !== "string") {
    return { exists: true, holder: null, unreadable: true };
  }
  const tag = await slotGitHubRequest(origin, token, "GET", `/git/tags/${ref.body.object.sha}`);
  const message = tag.status === 200 && object(tag.body) && typeof tag.body.message === "string" ? tag.body.message : null;
  return { exists: true, holder: message === null ? null : parseDeviceSlotHolder(message, nowMs) };
}

/** The holder run's own record: {status, conclusion} or {missing:true}; null when unreadable. */
async function readRunState(origin, token, runId) {
  const run = await slotGitHubRequest(origin, token, "GET", `/actions/runs/${encodeURIComponent(runId)}`);
  if (run.status === 404) return { missing: true };
  if (run.status !== 200 || !object(run.body)) return null;
  return {
    status: typeof run.body.status === "string" ? run.body.status : "",
    conclusion: typeof run.body.conclusion === "string" ? run.body.conclusion : "",
  };
}

/** Active journey runs and what each is doing about the slot; null when any read failed (fail closed). */
async function readJourneyStates(origin, token) {
  const states = [];
  for (const workflow of JOURNEY_WORKFLOWS) {
    const runs = await slotGitHubRequest(origin, token, "GET", `/actions/workflows/${encodeURIComponent(workflow)}/runs?per_page=30`);
    if (runs.status !== 200 || !object(runs.body) || !Array.isArray(runs.body.workflow_runs)) return null;
    for (const run of runs.body.workflow_runs) {
      if (!object(run) || run.status === "completed") continue;
      const jobs = await slotGitHubRequest(origin, token, "GET", `/actions/runs/${encodeURIComponent(String(run.id))}/jobs?per_page=100`);
      const list = jobs.status === 200 && object(jobs.body) && Array.isArray(jobs.body.jobs) ? jobs.body.jobs : null;
      states.push(journeyRunState(run, list));
    }
  }
  return states;
}

/** Whether any journey run is using or about to use the slot; polls the decide gate for a bounded moment. */
async function journeysBlocking(origin, token) {
  const deadline = Date.now() + DEVICE_SLOT_MATRIX_DECIDE_WAIT_MS;
  for (;;) {
    const states = await readJourneyStates(origin, token);
    if (states === null) return "a journey run's state could not be read";
    if (states.includes("proceeding")) return "a journeys run is in flight";
    if (!states.includes("undecided")) return null;
    if (Date.now() >= deadline) return "a journeys run is still deciding";
    await sleep(5_000);
  }
}

function setOutput(name, value) {
  const file = process.env.GITHUB_OUTPUT;
  if (!file) return;
  try { appendFileSync(file, `${name}=${value}\n`); } catch { /* output is best-effort */ }
}

function summaryLine(line) {
  const file = process.env.GITHUB_STEP_SUMMARY;
  if (!file || !existsSync(file)) return;
  try { appendFileSync(file, `${line}\n`); } catch { /* summary is best-effort */ }
}

function note(text) {
  console.log(`::notice::${text}`);
  summaryLine(text);
}

function deferred(reason) {
  note(`${DEVICE_SLOT_DEFERRED}: ${reason}`);
  setOutput("acquired", "false");
  setOutput("result", DEVICE_SLOT_DEFERRED);
  return 0;
}

function acquired(priority) {
  const runId = process.env.GITHUB_RUN_ID ?? "";
  note(`BrowserStack device slot held by run ${runId} (${priority})`);
  setOutput("acquired", "true");
  setOutput("result", "acquired");
  return 0;
}

/**
 * A matrix that never got the slot fails its job. It deliberately does not print the deferred notice: that notice is
 * the shape that reads as a success, and a skipped matrix is indistinguishable from a matrix that ran and passed.
 */
function matrixGaveUp(waitedMs, waitMs, reason) {
  const minutes = ms => `${Math.round(ms / 60_000)}m`;
  console.error(`::error::the device route matrix waited ${minutes(waitedMs)} of ${minutes(waitMs)} for the BrowserStack device slot and never got it (${reason}); failing the run instead of reporting a skipped matrix as a success`);
  setOutput("acquired", "false");
  setOutput("result", "wait-expired");
  return 1;
}

async function createSlotLease(origin, token, runId, sha, priority, ttlMs) {
  const tag = await slotGitHubRequest(origin, token, "POST", "/git/tags", {
    tag: DEVICE_SLOT_LEASE_TAG,
    message: JSON.stringify({ runId, workflow: process.env.GITHUB_WORKFLOW ?? "", priority, expiresAt: Date.now() + ttlMs }),
    object: sha,
    type: "commit",
  });
  if (tag.status !== 201 || !object(tag.body) || typeof tag.body.sha !== "string") {
    return { ok: false, reason: `lease tag create answered ${tag.status}` };
  }
  const ref = await slotGitHubRequest(origin, token, "POST", "/git/refs", { ref: `refs/${DEVICE_SLOT_LEASE_REF}`, sha: tag.body.sha });
  if (ref.status === 201) return { ok: true };
  return { ok: false, reason: ref.status === 422 ? "another run took the device slot first" : `lease ref create answered ${ref.status}` };
}

async function releaseSlotLease(origin, token, runId) {
  const held = await readDeviceSlotLease(origin, token, Date.now());
  if (held.exists && held.holder !== null && held.holder.runId === runId) {
    await slotGitHubRequest(origin, token, "DELETE", `/git/refs/${DEVICE_SLOT_LEASE_REF}`);
    console.log(`::notice::device slot lease released by run ${runId}`);
  }
}

/**
 * The matrix's decision at one poll: take the slot, keep waiting, or fail. Pure so the shape is pinned by a test.
 * `blocker` is matrixSlotBlocker's answer: a plain reason string while the slot is not the matrix's, or null when it is.
 */
export function matrixWaitDecision({ blocker, waitedMs, waitMs }) {
  if (blocker === null) return { action: "acquire", reason: null };
  if (waitedMs < waitMs) return { action: "wait", reason: blocker };
  return { action: "fail", reason: blocker };
}

/**
 * MATRIX-WAITS (2 Jan 2027, owner): the matrix waits (bounded) for the slot and takes it when it frees; a matrix that
 * never gets it FAILS the job with the reason instead of ending as `deferred (slot busy)` and letting the workflow
 * report a green run that measured nothing. On 2 Jan 2027 nine matrix runs in a row were skipped that way, each one
 * indistinguishable from a matrix that ran and passed.
 */
async function acquireMatrixSlot({ origin, token, runId, sha, ttlMs, waitMs }) {
  const started = Date.now();
  let reason = "the slot is busy";
  let waitedMs = 0;
  for (;;) {
    const nowMs = Date.now();
    waitedMs = nowMs - started;
    let blocker = null;
    const held = await readDeviceSlotLease(origin, token, nowMs);
    if (held.unreadable) {
      blocker = "the slot lease could not be read";
    } else if (held.exists) {
      if (held.holder === null) {
        blocker = "the slot lease holds no readable holder";
      } else if (held.holder.runId === runId && !held.holder.expired) {
        return acquired(DEVICE_SLOT_PRIORITY_MATRIX);
      } else {
        const holderRun = await readRunState(origin, token, held.holder.runId);
        if (held.holder.expired || slotHolderConcluded(holderRun)) {
          await slotGitHubRequest(origin, token, "DELETE", `/git/refs/${DEVICE_SLOT_LEASE_REF}`);
          continue;
        }
        blocker = matrixSlotBlocker({ holderMessage: JSON.stringify(held.holder), runId, nowMs, journeyStates: [] }) ?? `slot held by run ${held.holder.runId}`;
      }
    } else {
      blocker = await journeysBlocking(origin, token);
      if (blocker === null) {
        const made = await createSlotLease(origin, token, runId, sha, DEVICE_SLOT_PRIORITY_MATRIX, ttlMs);
        if (made.ok) return acquired(DEVICE_SLOT_PRIORITY_MATRIX);
        blocker = made.reason;
      }
    }
    const decision = matrixWaitDecision({ blocker, waitedMs, waitMs });
    if (decision.action === "acquire") return acquired(DEVICE_SLOT_PRIORITY_MATRIX);
    if (decision.action === "fail") return matrixGaveUp(waitedMs, waitMs, reason);
    reason = decision.reason ?? reason;
    await slotSleep(DEVICE_SLOT_POLL_MS + Math.floor(Math.random() * DEVICE_SLOT_POLL_JITTER_MS));
  }
}

/** The journeys wait (bounded) for the slot, then take it; a run that never gets it defers, never fails. */
async function acquireJourneysSlot({ origin, token, runId, sha, ttlMs, waitMs }) {
  const pollMs = DEVICE_SLOT_POLL_MS;
  const started = Date.now();
  let announced = false;
  let lastReason = "no lease read yet";
  let checkedHolder = "";
  let checkedAt = 0;
  let holderRun = null;
  let knownSha = "";
  let knownLease = null;
  let restFallbackAt = 0;
  for (;;) {
    const nowMs = Date.now();
    try {
      const refSha = readSlotRefSha();
      let held;
      if (refSha === null) {
        held = nowMs - restFallbackAt > 30_000 ? await readDeviceSlotLease(origin, token, nowMs) : (knownLease ?? { exists: false, holder: null });
        restFallbackAt = nowMs;
        knownSha = "";
        knownLease = held;
      } else if (refSha === knownSha && knownLease !== null) {
        held = knownLease;
      } else {
        held = refSha === "" ? { exists: false, holder: null } : await readDeviceSlotLease(origin, token, nowMs);
        knownSha = refSha;
        knownLease = held;
      }
      if (held.exists && held.holder !== null && held.holder.runId === runId && !held.holder.expired) return acquired(DEVICE_SLOT_PRIORITY_JOURNEYS);
      if (held.exists && held.holder !== null && held.holder.expired) {
        await slotGitHubRequest(origin, token, "DELETE", `/git/refs/${DEVICE_SLOT_LEASE_REF}`);
        knownSha = "";
        knownLease = null;
        continue;
      }
      if (!held.exists) {
        const made = await createSlotLease(origin, token, runId, sha, DEVICE_SLOT_PRIORITY_JOURNEYS, ttlMs);
        if (made.ok) return acquired(DEVICE_SLOT_PRIORITY_JOURNEYS);
        lastReason = made.reason;
      } else if (held.holder !== null) {
        if (checkedHolder !== held.holder.runId || nowMs - checkedAt > 30_000) {
          holderRun = await readRunState(origin, token, held.holder.runId);
          checkedHolder = held.holder.runId;
          checkedAt = nowMs;
        }
        if (slotHolderConcluded(holderRun)) {
          note(`taking over the device slot lease from run ${held.holder.runId}, which ${holderRun.missing === true ? "no longer exists" : `concluded ${holderRun.conclusion || "without a conclusion"}`} without releasing it`);
          await slotGitHubRequest(origin, token, "DELETE", `/git/refs/${DEVICE_SLOT_LEASE_REF}`);
          knownSha = "";
          knownLease = null;
          continue;
        }
        lastReason = `run ${held.holder.runId} holds the device slot until ${new Date(held.holder.expiresAt).toISOString()}`;
      } else {
        lastReason = "the device slot lease ref holds no readable holder; waiting for its expiry";
      }
    } catch (error) {
      lastReason = `lease request failed: ${error instanceof Error ? error.message.slice(0, 120) : "unknown"}`;
    }
    if (!announced) { note(`waiting for the BrowserStack device slot (${lastReason})`); announced = true; }
    const pause = pollMs + Math.floor(Math.random() * DEVICE_SLOT_POLL_JITTER_MS);
    if (Date.now() - started + pause > waitMs) break;
    await sleep(pause);
  }
  return deferred(`the slot is still held after ${Math.round(waitMs / 60_000)} minutes (${lastReason})`);
}

async function main() {
  const token = process.env.GITHUB_TOKEN;
  const origin = process.env.GITHUB_API_URL || "https://api.github.com";
  const runId = process.env.GITHUB_RUN_ID;
  const sha = process.env.GITHUB_SHA;
  const at = process.argv.indexOf("--device-slot");
  const mode = at >= 0 ? process.argv[at + 1] : "";
  if (mode === "release") {
    if (!token || !process.env.GITHUB_REPOSITORY || !runId) return 0;
    try { await releaseSlotLease(origin, token, runId); } catch (error) {
      console.error(`::warning::device slot lease release failed: ${error instanceof Error ? error.message.slice(0, 120) : "unknown"}`);
    }
    return 0;
  }
  if (mode !== "acquire") {
    console.error("usage: node scripts/deviceSlotLease.mjs --device-slot acquire --priority journeys|matrix | --device-slot release");
    return 2;
  }
  const priorityAt = process.argv.indexOf("--priority");
  const priority = priorityAt >= 0 ? process.argv[priorityAt + 1] : "";
  if (priority !== DEVICE_SLOT_PRIORITY_JOURNEYS && priority !== DEVICE_SLOT_PRIORITY_MATRIX) {
    console.error("::error::--priority must be journeys or matrix");
    return 2;
  }
  if (!token || !process.env.GITHUB_REPOSITORY || !runId || !sha) {
    console.error("::error::the device-slot lease needs GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_RUN_ID and GITHUB_SHA");
    return 1;
  }
  const ttlMs = DEVICE_SLOT_LEASE_TTL_MS;
  if (priority === DEVICE_SLOT_PRIORITY_MATRIX) {
    const matrixWaitMs = Number(process.env.DEVICE_SLOT_MATRIX_WAIT_MS) > 0 ? Number(process.env.DEVICE_SLOT_MATRIX_WAIT_MS) : DEVICE_SLOT_MATRIX_WAIT_MS;
    return acquireMatrixSlot({ origin, token, runId, sha, ttlMs, waitMs: matrixWaitMs });
  }
  const waitMs = Number(process.env.DEVICE_SLOT_WAIT_MS) > 0 ? Number(process.env.DEVICE_SLOT_WAIT_MS) : DEVICE_SLOT_JOURNEY_WAIT_MS;
  return acquireJourneysSlot({ origin, token, runId, sha, ttlMs, waitMs });
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  process.exit(await main());
}
