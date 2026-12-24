#!/usr/bin/env node
// QA-referrer-prefs-fixture (D-1181, D-492 proof item 7): the manual Live QA mode referrer-prefs. On https://skipwait.me
// it prepares the fixed D-393 demo referrer so /referrer-home shows saved preferences with no request waiting and
// /referrer-setup opens on the Ready step, captures both at 1280 and 390, and restores everything it changed.
// It makes only two reversible referrer writes: the job-area list when it is empty, and Save on each original New
// request (at most ten, D-1191). A runner-private journal records every intent before it is sent; `--recover` (the workflow's
// always() step) reconciles from that journal after a crash, timeout or cancellation. Decisions live in
// liveQaReferrerPrefs.mjs; this file is I/O. Packet: docs/plans/QA-referrer-prefs-fixture.md.
import { appendFile, mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ACCOUNTS, ORIGIN, redactor, signInMessage } from "./live-qa-signed-in.mjs";
import { trpcJson } from "./liveQaJourneyContracts.mjs";
import { isSha, readGitCommitMeta } from "./releaseSmokeCore.mjs";
import {
  FIXTURE_AREAS, MODE, PREFS_ROUTES, PREFS_WIDTHS, QUIET_MS, RESTORED_VARIABLE, TARGETS, accessOf, allowedCall, anyWriteSent, busySectionsIn, captureName, earlierRunsOf,
  exitCodeOf, finalProblems, homeBundleOf, homeProblems, inboxOf, journalOf, markdownOf, newSummary, pageQuiet, pageRequestAllowed, pageSettled, pendingApiRequests, preferencesOf,
  preflight, recheckProblems, releaseProblems, requestLabel, runVerdict, saveTarget, sameList, seekerRowsOf, setupProblems, undoCall, undoDecision, verifyPrepared,
} from "./liveQaReferrerPrefs.mjs";

const TIMEOUT = 30_000;
/** The whole run's budget; writes stop once only the cleanup reserve is left (the workflow step allows 15 minutes). */
export const RUN_BUDGET_MS = 12 * 60_000;
export const CLEANUP_RESERVE_MS = 3 * 60_000;
export const RECOVERY_NEEDED = "QA recovery needed: restore the demo referrer by hand as docs/plans/QA-automated-testers.md describes and hold further referrer-prefs runs until it is done";

/** The demo identity no longer matches; the write was not sent. */
export class IdentityDrift extends Error {
  constructor() { super("a demo account's identity changed; nothing was sent"); this.name = "IdentityDrift"; }
}

/** A deliberate stop: its problems are counts and product copy only. */
class Stop extends Error {
  constructor(problems) { const list = [problems].flat(); super(list[0] ?? "stopped"); this.problems = list; this.name = "Stop"; }
}
const stopIf = problems => { if (problems.length) throw new Stop(problems); };

/**
 * One demo account's API on an already-built Playwright request context: the exact allow-list, redirects refused,
 * and the identity re-verified before every write.
 */
export function makeAccountApi({ request, origin, audience, expectedEmail, timeout = TIMEOUT }) {
  const call = async (method, target, body) => {
    if (!allowedCall({ role: audience, method, target, body })) throw new Error("outside the allow-list; nothing was sent");
    const url = new URL(target, origin);
    if (url.origin !== origin || `${url.pathname}${url.search}` !== target) throw new Error("outside the allow-list; nothing was sent");
    const response = await request.fetch(url.href, { method, failOnStatusCode: false, maxRedirects: 0, timeout, ...(body === undefined ? {} : { data: body }) });
    const status = response.status();
    if (status >= 300 && status < 400) throw new Error("the server answered with a redirect; it was not followed");
    return { status, body: await response.json().catch(() => null) };
  };
  const identity = async () => {
    const reply = await call("GET", TARGETS.me);
    const email = reply.status === 200 ? trpcJson(reply.body)?.email : null;
    return typeof email === "string" && email.trim().toLowerCase() === expectedEmail.toLowerCase() ? null : `${audience} is not the expected demo account`;
  };
  return {
    identity,
    read: target => call("GET", target),
    write: async (method, target, body) => {
      if (!allowedCall({ role: audience, method, target, body })) throw new Error("outside the allow-list; nothing was sent");
      if (await identity().catch(() => "identity check failed")) throw new IdentityDrift();
      return call(method, target, body);
    },
  };
}

/**
 * Browser traffic on the referrer context: reads only, navigation only to the two routes of `origin`. What it refuses
 * is counted and, for the first ten distinct requests, named without ids or queries (BUG-5265), so a page that waits on
 * a refused call says which one.
 */
export async function installPageGuard(context, origin) {
  const blocked = { count: 0, paths: [] };
  await context.route("**/*", async route => {
    const request = route.request();
    const allowed = pageRequestAllowed({ method: request.method(), url: request.url(), isNavigation: request.isNavigationRequest(), origin });
    if (!allowed) {
      blocked.count += 1;
      const label = requestLabel(request.method(), request.url(), origin);
      if (blocked.paths.length < 10 && !blocked.paths.includes(label)) blocked.paths.push(label);
    }
    await (allowed ? route.continue() : route.abort());
  });
  return blocked;
}

const text = async locator => ((await locator.count()) ? (await locator.first().innerText({ timeout: 5_000 }).catch(() => null)) : null);
const links = async locator => Promise.all((await locator.all()).map(async link => ({ text: (await link.innerText().catch(() => "")).trim(), href: await link.getAttribute("href") })));
const countOf = value => (value !== null && /^\d+$/.test(value.trim()) ? Number(value.trim()) : null);

async function settle(page, timeout) {
  // Loaded once the page is past the sign-in screen (the auth read resolved), no skeleton is busy and the next step
  // no longer says it is checking; otherwise reported as loading. The sign-in screen renders before auth resolves
  // and has neither loading marker, so waiting only on those returned early and captured the loading state (D-1181).
  const deadline = Date.now() + timeout;
  const origin = new URL(page.url()).origin;
  const open = new Set();
  const track = request => { try { if (new URL(request.url()).origin === origin) open.add(request); } catch { /* not a URL */ } };
  const done = request => { open.delete(request); };
  page.on("request", track);
  page.on("requestfinished", done);
  page.on("requestfailed", done);
  try {
    for (;;) {
      const state = await page.evaluate(() => {
        const main = document.querySelector("main[data-goal-page]");
        return {
          hasMain: Boolean(main),
          screen: main?.getAttribute("data-skipwait-screen") ?? null,
          busy: Boolean(main?.querySelector('[aria-busy="true"]')),
          checking: /We are checking/.test(main?.textContent ?? ""),
        };
      }).catch(() => null);
      if (state && pageSettled(state)) break;
      if (Date.now() >= deadline) break;
      await page.waitForTimeout(100);
    }
    // The below-the-fold panels mount lazily after the main content and fetch their own reads (D-1181): wait until
    // no section is busy and no request to the site is in flight for a quiet window, so the capture reads the
    // settled page instead of the panels' skeletons.
    let quietSince = Date.now();
    for (;;) {
      const state = await page.evaluate(() => {
        const main = document.querySelector("main[data-goal-page]");
        return { hasMain: Boolean(main), busy: Boolean(main?.querySelector('[aria-busy="true"]')) };
      }).catch(() => null);
      const now = Date.now();
      if (state && pageQuiet({ hasMain: state.hasMain, busy: state.busy, inFlight: open.size })) {
        if (now - quietSince >= QUIET_MS) break;
      } else {
        quietSince = now;
      }
      if (now >= deadline) break;
      await page.waitForTimeout(100);
    }
  } finally {
    page.off("request", track);
    page.off("requestfinished", done);
    page.off("requestfailed", done);
  }
  await page.waitForTimeout(400);
}

/** Loading, with what is busy and whether the next step still says it is checking (BUG-5265). The rule is unchanged. */
async function loadingOf(main, next) {
  const named = (await main.count()) ? await main.first().evaluate(busySectionsIn).catch(() => null) : [];
  // A page that cannot be read for names still counts its busy elements, exactly as before.
  const busy = named ?? ((await main.locator('[aria-busy="true"]').count()) > 0 ? ["unnamed"] : []);
  const checking = /We are checking/.test((await text(next)) ?? "");
  return { loading: busy.length > 0 || checking, busy, checking };
}

async function readHomeFacts(page) {
  const main = page.locator('main[data-goal-page="referrer-home"]');
  const next = main.locator('section[aria-labelledby="goal-next-step-heading"]');
  return {
    ...(await loadingOf(main, next)),
    reason: (await text(next.locator("> p")))?.trim() ?? null,
    primary: (await next.locator("[data-g-primary]").allInnerTexts()).map(value => value.trim()),
    editLinks: await links(next.getByRole("link", { name: "Edit referral settings", exact: true })),
    waitingCount: countOf(await text(main.locator('p:text-is("Referral requests waiting")').locator("xpath=preceding-sibling::p[1]"))),
    waitingRows: await main.locator('section[aria-labelledby="referrer-requests-heading"] li').count(),
  };
}

async function readSetupFacts(page) {
  const main = page.locator('main[data-goal-page="referrer-setup"]');
  const next = main.locator('section[aria-labelledby="goal-next-step-heading"]');
  const ready = next.locator('section[role="status"]');
  const paragraphs = ready.locator("> p");
  const current = await text(main.locator('ol[aria-label="Setup progress"] li[aria-current="step"] .sr-only'));
  return {
    ...(await loadingOf(main, next)),
    currentStep: current?.replace(/^Current step:\s*/, "").trim() || null,
    rolesWizard: (await next.getByRole("heading", { name: "Which roles can you judge?" }).count()) > 0,
    saved: (await text(paragraphs.nth(0)))?.trim() === "Saved",
    heading: await text(ready.locator("h3")),
    summary: await text(paragraphs.nth(1)),
    notifications: await text(paragraphs.nth(2)),
    editButtons: await ready.getByRole("button", { name: "Edit", exact: true }).count(),
    homeLinks: await links(ready.getByRole("link", { name: "Go to referrer home" })),
  };
}

/** Opens each route in a fresh page of the guarded referrer context, reads its facts, then captures it full-page. */
export function makePageAdapter({ context, origin, outDir, timeout = TIMEOUT }) {
  return {
    visit: async (route, viewport, file) => {
      const page = await context.newPage();
      // BUG-5265: what is still open when the page is judged, so "still loading" names what it waited for.
      const open = new Map();
      page.on("request", request => open.set(request, Date.now()));
      page.on("requestfinished", request => open.delete(request));
      page.on("requestfailed", request => open.delete(request));
      try {
        await page.setViewportSize(viewport);
        const response = await page.goto(new URL(route, origin).href, { waitUntil: "domcontentloaded", timeout });
        await settle(page, timeout);
        const url = new URL(page.url());
        const facts = {
          path: url.origin === origin ? url.pathname : null, status: response?.status() ?? null,
          redirected: Boolean(response?.request().redirectedFrom()), captured: false,
          alerts: await page.locator('[role="alert"]:visible').count(),
          ...(route === "/referrer-home" ? await readHomeFacts(page) : await readSetupFacts(page)),
        };
        if (facts.loading) {
          const now = Date.now();
          facts.pending = pendingApiRequests([...open].map(([request, startedMs]) => ({ method: request.method(), url: request.url(), startedMs })), origin, now);
        }
        await mkdir(outDir, { recursive: true });
        await page.screenshot({ path: path.join(outDir, file), fullPage: true });
        facts.captured = true;
        return facts;
      } finally {
        await page.close().catch(() => {});
      }
    },
    discard: async files => { for (const file of files) await unlink(path.join(outDir, file)).catch(error => { if (error?.code !== "ENOENT") throw error; }); },
  };
}

/** The runner-private journal: written atomically, readable by this user only; a missing file reads as null. */
export function fileJournal(file) {
  return {
    load: async () => {
      try { return JSON.parse(await readFile(file, "utf8")); } catch (error) { if (error?.code === "ENOENT") return null; throw error; }
    },
    save: async value => {
      await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
      const temp = `${file}.${process.pid}.tmp`;
      await writeFile(temp, JSON.stringify(value), { mode: 0o600 });
      await rename(temp, file);
    },
  };
}

async function readState(seeker, referrer, { bundle = false, access = false } = {}) {
  const get = (api, target) => api.read(target).catch(() => null);
  const [preferences, fresh, saved, mine, home, gate] = await Promise.all([
    get(referrer, TARGETS.preferences), get(referrer, TARGETS.fresh), get(referrer, TARGETS.saved), get(seeker, TARGETS.mine),
    bundle ? get(referrer, TARGETS.bundle) : null, access ? get(referrer, TARGETS.access) : null,
  ]);
  return {
    preferences: preferencesOf(preferences), fresh: inboxOf(fresh, "new"), saved: inboxOf(saved, "saved"), mine: seekerRowsOf(mine),
    ...(bundle ? { bundle: homeBundleOf(home) } : {}), ...(access ? { access: accessOf(gate) } : {}),
  };
}

const labelOf = change => (change.kind === "areas" ? "the job-area list" : "one saved request");

/** Whether a forward write took effect, from a fresh read: applied, not-applied or unknown. */
function outcomeOf(change, snapshot, state) {
  if (change.kind === "areas") {
    if (!state.preferences) return "unknown";
    if (sameList(state.preferences.preferAreas, FIXTURE_AREAS)) return "applied";
    return sameList(state.preferences.preferAreas, snapshot.preferences.preferAreas) ? "not-applied" : "unknown";
  }
  if (!state.fresh || !state.saved) return "unknown";
  if (state.saved.ids.includes(change.requestId)) return "applied";
  return state.fresh.ids.includes(change.requestId) ? "not-applied" : "unknown";
}

/** Undo this run's own changes, newest first, each only after a fresh read proves it is still the run's; never blind. */
async function reconcile({ seeker, referrer, record, journal }) {
  const problems = [];
  const save = async () => { try { await journal.save(record); return true; } catch { problems.push("the journal could not be updated during cleanup"); return false; } };
  const identities = await Promise.all([seeker.identity(), referrer.identity()]).catch(() => ["identity check failed"]);
  if (identities.some(Boolean)) {
    problems.push("a demo account's identity could not be confirmed; nothing was restored and the journal keeps the changes");
    await save();
    return { restoration: "failed", problems };
  }
  let state = await readState(seeker, referrer);
  for (const change of [...record.changes].reverse()) {
    if (change.state === "not-sent") continue;
    const decision = undoDecision(change, { snapshot: record.snapshot, ...state });
    if (decision === "skip") { change.state = "restored"; continue; }
    if (decision === "conflict") { change.state = "conflict"; problems.push(`${labelOf(change)} was changed by someone else during the run; it was left as found`); continue; }
    if (decision === "uncertain") { problems.push(`${labelOf(change)} could not be confirmed, so it was not touched`); continue; }
    const before = change.state;
    change.state = "undo-intent";
    await save();
    const call = undoCall(change);
    try {
      await referrer.write(call.method, call.target, call.body);
    } catch (error) {
      if (error instanceof IdentityDrift) {
        change.state = before;
        problems.push("the demo referrer's identity changed during cleanup; nothing more was restored");
        break;
      }
      // A lost answer is settled by the read below, never by sending the undo again.
    }
    state = await readState(seeker, referrer);
    if (undoDecision(change, { snapshot: record.snapshot, ...state }) === "skip") change.state = "restored";
    else problems.push(`the undo for ${labelOf(change)} did not apply`);
  }
  problems.push(...finalProblems(record.snapshot, state));
  record.restored = problems.length === 0;
  if (!(await save())) record.restored = false;
  return { restoration: record.restored ? "verified" : "failed", problems };
}

/**
 * The run with injected adapters (the CLI pins https://skipwait.me; the local e2e proof passes local ones):
 * preflight, journalled preparation, four checked captures, and restoration in `finally`.
 */
export async function runPrefsFixture({ seeker, referrer, pages, release, journal, signal, now = Date.now, deadline, reserveMs = CLEANUP_RESERVE_MS, log = () => {} }) {
  const summary = newSummary();
  const { problems } = summary;
  const end = deadline ?? now() + RUN_BUDGET_MS;
  const done = { areas: false, saved: [] };
  let record = null;
  const guard = () => {
    if (signal?.aborted) throw new Stop("the run was cancelled; it stopped before its next step and restored its changes");
    if (now() > end - reserveMs) throw new Stop("the run reached its cleanup reserve; it stopped and restored its changes");
  };
  const persist = async () => { try { await journal.save(record); } catch { throw new Stop("the runner-private journal could not be written; the run stopped"); } };

  const apply = async (change, call, snapshot) => {
    guard();
    change.state = "intent";
    record.changes.push(change);
    try { await journal.save(record); } catch { change.state = "not-sent"; throw new Stop("the runner-private journal could not be written; nothing more was sent"); }
    try {
      const reply = await referrer.write(call.method, call.target, call.body);
      change.state = reply.status === 200 ? "answered" : "uncertain";
    } catch (error) {
      if (error instanceof IdentityDrift) { change.state = "not-sent"; await persist(); throw new Stop(error.message); }
      change.state = "uncertain";
    }
    await persist();
    const state = await readState(seeker, referrer);
    const outcome = outcomeOf(change, snapshot, state);
    if (outcome !== "applied") {
      if (outcome === "not-applied") change.state = "not-applied";
      await persist();
      throw new Stop(outcome === "not-applied" ? `the change to ${labelOf(change)} did not apply; the run stopped` : `the change to ${labelOf(change)} could not be confirmed; the run stopped`);
    }
    change.state = "applied";
    if (change.kind === "areas") { done.areas = true; summary.changes.areas += 1; } else { done.saved.push(change.requestId); summary.changes.saves += 1; }
    await persist();
    stopIf(recheckProblems({ snapshot, done, ...state }));
  };

  try {
    const start = await release().catch(() => ({ web: null, api: null }));
    summary.release = { web: start?.web ?? null, api: start?.api ?? null };
    stopIf(releaseProblems(start, start));
    const identities = await Promise.all([seeker.identity(), referrer.identity()]).catch(() => ["identity check failed"]);
    if (identities.some(Boolean)) throw new Stop("a demo account is not signed in as the expected demo account; nothing was changed");
    let prior;
    try { prior = await journal.load(); } catch { throw new Stop("an earlier journal could not be read; nothing was changed (run the recovery first)"); }
    if (prior !== null && prior !== undefined) {
      const earlier = journalOf(prior);
      if (!earlier || (!earlier.restored && anyWriteSent(earlier))) throw new Stop("an earlier run's changes are not restored; nothing was changed (run the recovery first)");
    }

    const reads = await readState(seeker, referrer, { bundle: true, access: true });
    summary.preflight = {
      newCount: reads.fresh?.ids.length ?? null, savedCount: reads.saved?.ids.length ?? null,
      areasWereEmpty: reads.preferences ? reads.preferences.preferAreas.length === 0 : null, stop: null,
    };
    const checked = preflight(reads);
    summary.preflight.stop = checked.stop;
    stopIf(checked.problems);
    const { snapshot, plan } = checked;

    if (plan.setAreas || plan.save.length) {
      const fresh = { version: 1, mode: MODE, snapshot, changes: [], restored: false };
      try { await journal.save(fresh); } catch { throw new Stop("the runner-private journal could not be written; nothing was changed"); }
      record = fresh;
      if (plan.setAreas) await apply({ kind: "areas" }, { method: "PUT", target: TARGETS.preferences, body: { preferAreas: [...FIXTURE_AREAS] } }, snapshot);
      for (const requestId of plan.save) await apply({ kind: "save", requestId }, { method: "POST", target: saveTarget(requestId), body: { saved: true } }, snapshot);
    }
    stopIf(verifyPrepared({ snapshot, done, ...(await readState(seeker, referrer, { bundle: true })) }));

    const taken = [];
    const discard = async drift => {
      await pages.discard(taken).catch(() => problems.push("discarded captures could not be removed"));
      for (const entry of summary.captures) { entry.ok = false; entry.file = null; entry.problems = ["discarded: the release changed"]; }
      throw new Stop(drift);
    };
    for (const route of PREFS_ROUTES) {
      for (const viewport of PREFS_WIDTHS) {
        guard();
        if (await referrer.identity().catch(() => "identity check failed")) throw new Stop("the demo referrer's identity changed; the run stopped");
        const state = await readState(seeker, referrer);
        stopIf(recheckProblems({ snapshot, done, ...state }));
        const drift = releaseProblems(start, await release().catch(() => null));
        if (drift.length) await discard(drift);
        const file = captureName(route, viewport.width);
        const entry = { route, width: viewport.width, file: null, ok: false, problems: [] };
        summary.captures.push(entry);
        let facts = null;
        try { facts = await pages.visit(route, viewport, file); } catch { entry.problems.push("the page could not be opened or captured"); }
        if (facts) {
          if (facts.captured) { entry.file = file; taken.push(file); } else entry.problems.push("no screenshot was saved");
          entry.problems.push(...(route === "/referrer-home" ? homeProblems(facts) : setupProblems(facts, state.preferences)));
        }
        entry.ok = entry.problems.length === 0 && entry.file !== null;
        log(`${route} at ${viewport.width}: ${entry.ok ? "PASS" : "FAIL"}`);
      }
    }
    const drift = releaseProblems(start, await release().catch(() => null));
    if (drift.length) await discard(drift);
  } catch (error) {
    if (error instanceof Stop) problems.push(...error.problems);
    else problems.push(error instanceof IdentityDrift ? error.message : "the run stopped on an unexpected error");
  } finally {
    if (record && anyWriteSent(record)) {
      const result = await reconcile({ seeker, referrer, record, journal }).catch(() => ({ restoration: "failed", problems: ["cleanup stopped on an unexpected error; the journal keeps the changes"] }));
      summary.restoration = result.restoration;
      problems.push(...result.problems);
    }
  }
  return { code: exitCodeOf(summary), summary };
}

/** The workflow's always() step: reconcile from the journal a crashed, timed-out or cancelled run left behind. */
export async function recoverFromJournal({ seeker, referrer, journal }) {
  const summary = { mode: MODE, recovery: true, changes: { areas: 0, saves: 0 }, restoration: "not-needed", problems: [] };
  const finish = () => {
    if (summary.problems.length) summary.problems.push(RECOVERY_NEEDED);
    return { code: summary.problems.length || !["verified", "not-needed"].includes(summary.restoration) ? 1 : 0, summary };
  };
  let raw;
  try { raw = await journal.load(); } catch { raw = undefined; }
  if (raw === null) return finish();
  const record = journalOf(raw);
  if (!record) { summary.restoration = "failed"; summary.problems.push("the journal could not be read"); return finish(); }
  summary.changes = { areas: record.changes.filter(change => change.kind === "areas").length, saves: record.changes.filter(change => change.kind === "save").length };
  if (record.restored || !anyWriteSent(record)) return finish();
  const result = await reconcile({ seeker, referrer, record, journal }).catch(() => ({ restoration: "failed", problems: ["recovery stopped on an unexpected error"] }));
  summary.restoration = result.restoration;
  summary.problems.push(...result.problems);
  return finish();
}

const GITHUB_API = "https://api.github.com";
const REPOSITORY = /^[A-Za-z0-9-]+\/(?!\.+$)[A-Za-z0-9._-]+$/;

/**
 * Packet step 5, before any sign-in: walk this workflow's earlier dispatch runs on main, newest first, and hold while
 * the newest one whose referrer-prefs job reached its run step did not prove its journal recovery - unless the
 * repository variable names exactly that run after its restoration was verified by hand. Unreadable evidence holds.
 */
export async function runHoldGate({ repository, currentRunId, restoredRun = "", fetchJson, appendSummary = async () => {}, log = () => {} }) {
  const hold = async (runId, reason) => {
    const where = runId === null ? "" : ` (https://github.com/${repository}/actions/runs/${runId})`;
    const text = `${reason}${where}. Restore the demo referrer by hand as docs/plans/QA-automated-testers.md describes, then set the repository variable ${RESTORED_VARIABLE} to that run's id.`;
    log(`::error title=Referrer-prefs QA held::${text}`);
    await appendSummary(`## Live QA: referrer preferences fixture (HELD)\n\n${text}\n`).catch(() => {});
    return { code: 1, hold: runId };
  };
  if (typeof repository !== "string" || !REPOSITORY.test(repository) || !/^[1-9]\d{0,15}$/.test(String(currentRunId))) {
    log("::error title=Referrer-prefs QA held::the repository or run identity is malformed; nothing was read or changed");
    return { code: 1, hold: null };
  }
  const base = `${GITHUB_API}/repos/${repository}/actions`;
  let runs = null;
  try { runs = earlierRunsOf(await fetchJson(`${base}/workflows/live-qa.yml/runs?branch=main&event=workflow_dispatch&status=completed&per_page=100`), currentRunId); } catch { runs = null; }
  if (!runs) return hold(null, "Earlier Live QA runs could not be read, so this run cannot prove the demo referrer was restored");
  for (const runId of runs) {
    let verdict;
    try { verdict = runVerdict(await fetchJson(`${base}/runs/${runId}/jobs?per_page=100`)); } catch { verdict = "unreadable"; }
    if (verdict === "none") continue;
    if (verdict === "recovered") break;
    if (verdict === "unrecovered" && restoredRun === String(runId)) { log(`referrer prefs QA: run ${runId} was marked restored by hand`); break; }
    return hold(runId, verdict === "unreadable"
      ? `An earlier Live QA run's jobs could not be read, so this run cannot prove the demo referrer was restored`
      : `An earlier referrer-prefs run changed the demo referrer and did not prove its recovery`);
  }
  log("referrer prefs QA: no unrecovered earlier run");
  return { code: 0, hold: null };
}

async function releaseOf(fetchText, origin) {
  const release = { api: null, web: null };
  try {
    const health = JSON.parse(await fetchText(`${origin}/api/health/ready`));
    if (health.ok === true && health.state === "ready" && isSha(health.commitSha)) release.api = health.commitSha;
  } catch { /* an unknown or unready API release fails the run */ }
  try {
    const sha = readGitCommitMeta(await fetchText(`${origin}/`));
    if (isSha(sha)) release.web = sha;
  } catch { /* an unknown web release fails the run */ }
  return release;
}

async function signIn(request, audience, password) {
  const response = await request.post(`${ORIGIN}/api/auth/reviewer/sign-in`, { data: { email: ACCOUNTS[audience].email, password }, maxRedirects: 0, failOnStatusCode: false, timeout: TIMEOUT });
  if (response.status() !== 200) throw new Stop(`${audience}: ${signInMessage(response.status())}`);
  const api = makeAccountApi({ request, origin: ORIGIN, audience, expectedEmail: ACCOUNTS[audience].email });
  if (await api.identity().catch(() => "identity check failed")) throw new Stop(`${audience}: the signed-in identity did not match the demo account`);
  return api;
}

const missingSecrets = passwords => ["seeker", "referrer"].filter(audience => !passwords[audience]).map(audience => ACCOUNTS[audience].secret);

/** The live entry point on https://skipwait.me; every adapter is injected so the tests never reach a network. */
export async function runReferrerPrefs({
  passwords = {}, launch, newRequestContext, fetchText, journalFile, recover = false, signal,
  mkdir: makeDir = mkdir, writeFile: write = writeFile, appendSummary = async () => {}, log = () => {}, outDir = "live-qa",
} = {}) {
  const root = path.join(outDir, MODE);
  const redact = redactor(Object.values(passwords));
  const journal = fileJournal(journalFile);
  const opened = [];
  let browser = null;
  let result;
  const accounts = async () => {
    const missing = missingSecrets(passwords);
    if (missing.length) throw new Stop(`${missing.join(" and ")} ${missing.length > 1 ? "secrets are" : "secret is"} missing; nothing was read or changed`);
    const contexts = [await newRequestContext(), await newRequestContext()];
    opened.push(...contexts);
    return { seeker: await signIn(contexts[0], "seeker", passwords.seeker), referrer: await signIn(contexts[1], "referrer", passwords.referrer), referrerRequest: contexts[1] };
  };
  try {
    if (recover) {
      let raw;
      try { raw = await journal.load(); } catch { raw = undefined; }
      const record = raw ? journalOf(raw) : null;
      if (raw === null || (record && (record.restored || !anyWriteSent(record)))) result = await recoverFromJournal({ seeker: null, referrer: null, journal: { load: async () => null } });
      else {
        try {
          const { seeker, referrer } = await accounts();
          result = await recoverFromJournal({ seeker, referrer, journal });
        } catch (error) {
          result = { code: 1, summary: { mode: MODE, recovery: true, restoration: "failed", problems: [error instanceof Stop ? error.message : "the demo accounts could not be signed in", RECOVERY_NEEDED] } };
        }
      }
    } else {
      try {
        const { seeker, referrer, referrerRequest } = await accounts();
        browser = await launch();
        const context = await browser.newContext({ serviceWorkers: "block", storageState: await referrerRequest.storageState() });
        await context.addInitScript(() => { window.__swQaTraffic = true; });
        const blocked = await installPageGuard(context, ORIGIN);
        const pages = makePageAdapter({ context, origin: ORIGIN, outDir: root });
        result = await runPrefsFixture({ seeker, referrer, pages, release: () => releaseOf(fetchText, ORIGIN), journal, signal, log });
        result.summary.blockedPageRequests = blocked.count;
        result.summary.blockedPageRequestPaths = blocked.paths;
      } catch (error) {
        const summary = newSummary();
        summary.problems.push(error instanceof Stop ? error.message : "the browser or the demo accounts could not be prepared; nothing was changed");
        result = { code: 1, summary };
      }
    }
  } finally {
    for (const context of opened) await context.dispose?.().catch(() => {});
    await browser?.close().catch(() => {});
  }
  result.summary.origin = ORIGIN;
  await makeDir(root, { recursive: true });
  await write(path.join(root, recover ? "recovery.json" : "summary.json"), redact(JSON.stringify(result.summary, null, 2)));
  if (!recover) await appendSummary(redact(markdownOf(result.summary)));
  else if (result.code) log(`::error title=Referrer-prefs QA recovery needed::${redact(result.summary.problems.join("; "))}`);
  log(`referrer prefs QA${recover ? " recovery" : ""}: ${result.code ? "FAIL" : "PASS"}`);
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length === 1 && !["--recover", "--gate"].includes(args[0]))) {
    console.error("usage: node scripts/live-qa-referrer-prefs.mjs [--gate | --recover]");
    process.exit(2);
  }
  if (args[0] === "--gate") {
    const token = process.env.GH_TOKEN ?? "";
    const { code } = await runHoldGate({
      repository: process.env.GITHUB_REPOSITORY ?? "",
      currentRunId: process.env.GITHUB_RUN_ID ?? "",
      restoredRun: process.env[RESTORED_VARIABLE] ?? "",
      fetchJson: async url => {
        if (!token) throw new Error("no token");
        const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(TIMEOUT), headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" } });
        if (response.status !== 200) throw new Error("the GitHub API refused");
        return response.json();
      },
      appendSummary: value => (process.env.GITHUB_STEP_SUMMARY ? appendFile(process.env.GITHUB_STEP_SUMMARY, value) : Promise.resolve()),
      log: console.log,
    });
    process.exit(code);
  }
  const controller = new AbortController();
  for (const name of ["SIGINT", "SIGTERM"]) process.on(name, () => controller.abort());
  try {
    const { chromium, request } = await import("playwright");
    const { code } = await runReferrerPrefs({
      recover: args[0] === "--recover",
      passwords: { seeker: process.env.REVIEWER_SEEKER_PASSWORD ?? "", referrer: process.env.REVIEWER_REFERRER_PASSWORD ?? "" },
      // The browser ignores the cancellation signals so cleanup can finish; the runner closes it.
      launch: () => chromium.launch({ handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false }),
      newRequestContext: () => request.newContext(),
      fetchText: async url => {
        const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(TIMEOUT), headers: { "cache-control": "no-cache" } });
        if (response.status !== 200) throw new Error("canonical release probe failed");
        return response.text();
      },
      journalFile: path.join(process.env.RUNNER_TEMP || os.tmpdir(), "live-qa-referrer-prefs", "journal.json"),
      signal: controller.signal,
      appendSummary: value => (process.env.GITHUB_STEP_SUMMARY ? appendFile(process.env.GITHUB_STEP_SUMMARY, value) : Promise.resolve()),
      log: console.log,
    });
    process.exitCode = code;
  } catch {
    console.error("referrer prefs QA could not persist complete evidence");
    process.exitCode = 1;
  }
}
