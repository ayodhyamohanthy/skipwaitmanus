// QA-referrer-prefs-fixture (D-1181, D-492 proof item 7): pure checks for the manual Live QA mode referrer-prefs.
// The runner (scripts/live-qa-referrer-prefs.mjs) prepares the fixed D-393 demo referrer, captures /referrer-home and
// /referrer-setup at 1280 and 390 and restores everything; every decision it takes is made here, deterministically.
// Nothing here may carry a request id, a person or a body into evidence: problems name counts and product copy only.
import { z } from "zod";
import { isSha } from "./releaseSmokeCore.mjs";

export const MODE = "referrer-prefs";
/** More New requests than this and the run stops before any write (D-1181, raised from two to ten by D-1191): it never sweeps the queue. */
export const NEW_LIMIT = 10;
/** The one area set on an empty list: shared/jobFunctions.ts REFERRER_AREAS[0], pinned by the tests. */
export const FIXTURE_AREAS = Object.freeze(["Engineering"]);
export const PREFS_ROUTES = Object.freeze(["/referrer-home", "/referrer-setup"]);
export const PREFS_WIDTHS = Object.freeze([Object.freeze({ width: 1280, height: 900 }), Object.freeze({ width: 390, height: 844 })]);
// Product copy the captures must show (client/src/pages/goal/referrer-home/GoalReferrerHome.tsx, GoalReferrerSetup.tsx).
export const HOME_SAVED_REASON = "Your referral preferences are saved. You can update them whenever you need.";
export const SETUP_READY_HEADING = "You’re ready to review referral requests.";
export const SETUP_ROLES_HEADING = "Which roles can you judge?";

export const TARGETS = Object.freeze({
  me: "/api/trpc/auth.me",
  access: "/api/company-referrals/access",
  preferences: "/api/referrer-preferences",
  fresh: "/api/company-referrals/inbox?scope=new",
  saved: "/api/company-referrals/inbox?scope=saved",
  bundle: "/api/referrer/home-bundle",
  mine: "/api/company-referrals/mine",
});
const READS = Object.freeze({
  seeker: Object.freeze([TARGETS.me, TARGETS.mine]),
  referrer: Object.freeze([TARGETS.me, TARGETS.access, TARGETS.preferences, TARGETS.fresh, TARGETS.saved, TARGETS.bundle]),
});
const SAVE = /^\/api\/company-referrals\/([1-9]\d{0,14})\/save$/;
const plain = value => value !== null && typeof value === "object" && !Array.isArray(value);
const onlyKeys = (value, keys) => plain(value) && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
export const sameList = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, index) => item === b[index]);
const isId = value => Number.isSafeInteger(value) && value > 0;
const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** The only calls the runner may make: each account's fixed reads and the referrer's two reversible writes, exact bodies. */
export function allowedCall({ role, method, target, body }) {
  if (typeof target !== "string" || typeof role !== "string" || !Object.hasOwn(READS, role)) return false;
  if (method === "GET") return body === undefined && READS[role].includes(target);
  if (role !== "referrer") return false;
  if (method === "PUT") {
    return target === TARGETS.preferences && onlyKeys(body, ["preferAreas"])
      && (sameList(body.preferAreas, []) || sameList(body.preferAreas, FIXTURE_AREAS));
  }
  if (method === "POST") return SAVE.test(target) && onlyKeys(body, ["saved"]) && typeof body.saved === "boolean";
  return false;
}

export function saveTarget(requestId) {
  if (!isId(requestId)) throw new Error("referrer prefs: invalid request id");
  return `/api/company-referrals/${requestId}/save`;
}

/** Browser traffic: reads only, no credentials or administrator paths, and navigation only to the two routes. */
export function pageRequestAllowed({ method, url, isNavigation, origin }) {
  let parsed, pathname;
  try { parsed = new URL(url); pathname = decodeURIComponent(parsed.pathname); } catch { return false; }
  return ["GET", "HEAD", "OPTIONS"].includes(method) && ["http:", "https:"].includes(parsed.protocol)
    && !parsed.username && !parsed.password && !/(?:^|\/)admin(?:\/|$)/i.test(pathname)
    && (!isNavigation || (parsed.origin === origin && PREFS_ROUTES.includes(pathname)));
}

/**
 * BUG-5265: a request as a diagnosis may name it. Our own origin keeps the path with every numeric segment masked and
 * no query; another origin keeps its host only; an address that cannot be read says so. Never an id or a token.
 */
export function requestLabel(method, url, origin) {
  let parsed;
  try { parsed = new URL(url); } catch { return `${method} (unreadable)`; }
  if (parsed.origin !== origin) return `${method} ${parsed.host}`;
  return `${method} ${parsed.pathname.replace(/\/\d+(?=\/|$)/g, "/:id")}`;
}

/** Whether a browser request is one of our own API calls: same origin and a path under /api/. */
export function ownApiRequest(url, origin) {
  try { const parsed = new URL(url); return parsed.origin === origin && parsed.pathname.startsWith("/api/"); } catch { return false; }
}

/** Our own API calls still open when a capture is judged, longest wait first, at most five, labelled with their wait. */
export function pendingApiRequests(open, origin, nowMs) {
  return open
    .filter(entry => ownApiRequest(entry.url, origin))
    .sort((a, b) => a.startedMs - b.startedMs)
    .slice(0, 5)
    .map(entry => `${requestLabel(entry.method, entry.url, origin)} ${Math.max(0, Math.round(nowMs - entry.startedMs))}ms`);
}

/**
 * The names of the busy elements inside a page's main element: the heading it is labelled by, else its test id, else
 * its label, else its tag. Self-contained, because it runs in the page (`locator.evaluate`).
 */
export function busySectionsIn(main) {
  const names = [];
  for (const element of main.querySelectorAll('[aria-busy="true"]')) {
    const labelledBy = element.getAttribute("aria-labelledby");
    const heading = labelledBy ? element.ownerDocument.getElementById(labelledBy)?.textContent : null;
    const name = (heading || element.getAttribute("data-testid") || element.getAttribute("aria-label") || element.tagName.toLowerCase())
      .trim().replace(/\s+/g, " ").slice(0, 60);
    if (name && !names.includes(name)) names.push(name);
    if (names.length === 5) break;
  }
  return names;
}

const loadingProblem = facts => {
  const detail = [
    ...(Array.isArray(facts.busy) && facts.busy.length ? [`busy: ${facts.busy.join(", ")}`] : []),
    ...(facts.checking ? ["the next step still says it is checking"] : []),
    ...(Array.isArray(facts.pending) && facts.pending.length ? [`waiting on: ${facts.pending.join(", ")}`] : []),
  ];
  return detail.length ? `the page was still loading (${detail.join("; ")})` : "the page was still loading";
};

/** Capture file names: route and width only, never a request id or a person. */
export function captureName(route, width) {
  if (!PREFS_ROUTES.includes(route) || !PREFS_WIDTHS.some(viewport => viewport.width === width)) throw new Error("referrer prefs: invalid capture name");
  return `${route.slice(1)}-${width}.png`;
}

const idSchema = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const unique = list => new Set(list).size === list.length;
export const preferencesSchema = z.object({
  referralCapacity: z.number().int().min(1).max(15),
  preferAreas: z.array(z.string().min(1)).max(9).refine(unique),
  preferLevels: z.array(z.string().min(1)).max(5).refine(unique),
  referrerVisibility: z.enum(["anon", "named"]),
  notifyNewAsk: z.boolean(),
  notifyDigest: z.boolean(),
  paused: z.boolean(),
});
const rowsSchema = z.array(z.object({ id: idSchema, status: z.string().min(1) })).refine(rows => unique(rows.map(row => row.id)));
const inboxSchema = scope => z.object({ scope: z.literal(scope), requests: rowsSchema });
const scopeOf = rows => ({ ids: rows.map(row => row.id).sort((a, b) => a - b), rows });
const ok200 = reply => plain(reply) && reply.status === 200;
const parse = (schema, value) => { const parsed = schema.safeParse(value); return parsed.success ? parsed.data : null; };

/** GET /api/referrer-preferences: all seven fields, or null. */
export function preferencesOf(reply) {
  return ok200(reply) ? parse(preferencesSchema, reply.body?.preferences) : null;
}

/** GET /api/company-referrals/inbox?scope=new|saved: the scope the server confirms, unique positive ids, or null. */
export function inboxOf(reply, scope) {
  if (!ok200(reply)) return null;
  const parsed = parse(inboxSchema(scope), reply.body);
  return parsed ? scopeOf(parsed.requests) : null;
}

/** GET /api/company-referrals/access: codeRequired stays undefined when the server did not say. */
export function accessOf(reply) {
  if (!ok200(reply)) return null;
  return parse(z.object({ verifiedCompanyAccess: z.boolean(), workEmailDomain: z.string().nullable(), codeRequired: z.boolean().optional() }), reply.body);
}

const bundleSchema = z.object({
  access: z.object({ verifiedCompanyAccess: z.boolean(), workEmailDomain: z.string().nullable() }),
  preferences: preferencesSchema.nullable(),
  inboxNew: inboxSchema("new").nullable(),
  home: z.object({
    capacity: z.object({ total: z.number().int().min(1), allocated: z.number().int().min(0), left: z.number().int().min(0) }),
    routing: z.object({ state: z.string() }),
    waiting: z.number().int().min(0),
  }).nullable(),
  failed: z.array(z.string()),
  unavailable: z.array(z.string()),
});

/** GET /api/referrer/home-bundle: the sections the home page reads, or null. */
export function homeBundleOf(reply) {
  if (!ok200(reply)) return null;
  const parsed = parse(bundleSchema, reply.body);
  return parsed ? { ...parsed, inboxNew: parsed.inboxNew ? scopeOf(parsed.inboxNew.requests) : null } : null;
}

/** GET /api/company-referrals/mine: the demo seeker's own rows, id and status only. */
export function seekerRowsOf(reply) {
  return ok200(reply) ? parse(z.object({ requests: rowsSchema }), reply.body)?.requests ?? null : null;
}

export function samePreferences(a, b) {
  return Boolean(a && b) && Object.keys(preferencesSchema.shape).every(key => (Array.isArray(a[key]) ? sameList(a[key], b[key]) : a[key] === b[key]));
}

const pendingIds = rows => new Set((rows ?? []).filter(row => row.status === "pending").map(row => row.id));

/**
 * Before any write: complete reads, current verified access without a step-up, unpaused and below capacity, disjoint
 * pending scopes that agree with the home, at most NEW_LIMIT New requests, each the demo seeker's own pending request.
 */
export function preflight({ access, preferences, bundle, fresh, saved, mine }) {
  const missing = Object.entries({ "work-email access": access, "referrer preferences": preferences, "referrer home": bundle, "New requests": fresh, "Saved requests": saved, "the demo seeker's requests": mine })
    .filter(([, value]) => value === null || value === undefined).map(([name]) => name);
  if (missing.length) return { ok: false, stop: "reads", problems: [`required reads were denied, failed or malformed (${missing.join(", ")}); nothing was changed`] };
  if (fresh.ids.length > NEW_LIMIT) {
    return { ok: false, stop: "cap", problems: [`${fresh.ids.length} New requests are waiting, more than ${NEW_LIMIT}; nothing was changed and the precondition is unmet`] };
  }
  const problems = [];
  if (!access.verifiedCompanyAccess || !access.workEmailDomain || !bundle.access.verifiedCompanyAccess) problems.push("the demo referrer has no current verified work access");
  if (access.codeRequired !== false) problems.push("the demo referrer's session needs a work-email code step-up, or the server did not say");
  if (preferences.paused) problems.push("the demo referrer is paused");
  if (bundle.failed.length || bundle.unavailable.length) problems.push("the referrer home reported failed or unavailable sections");
  if (!bundle.home || bundle.home.routing.state !== "active" || bundle.home.capacity.left < 1) problems.push("the demo referrer is not active below capacity");
  if (!samePreferences(bundle.preferences, preferences)) problems.push("the referrer home and the preferences read disagree");
  if (!bundle.inboxNew || !sameList(bundle.inboxNew.ids, fresh.ids)) problems.push("the referrer home and the New list disagree");
  if (fresh.ids.some(id => saved.ids.includes(id))) problems.push("the New and Saved lists overlap");
  if ([...fresh.rows, ...saved.rows].some(row => row.status !== "pending")) problems.push("a New or Saved request is not pending");
  const seekers = pendingIds(mine);
  const unmatched = fresh.ids.filter(id => !seekers.has(id)).length;
  if (unmatched || !unique(mine.map(row => row.id))) problems.push(`${plural(unmatched, "New request")} ${unmatched === 1 ? "is" : "are"} not the demo seeker's own pending request${unmatched === 1 ? "" : "s"}`);
  return {
    ok: problems.length === 0, stop: problems.length ? "precondition" : null, problems,
    snapshot: { preferences, newIds: [...fresh.ids], savedIds: [...saved.ids] },
    plan: { setAreas: preferences.preferAreas.length === 0, save: [...fresh.ids] },
  };
}

const expectedAreas = (snapshot, done) => (done.areas ? FIXTURE_AREAS : snapshot.preferences.preferAreas);

/** Before each change and capture: only this run's own progress, no arrival, no departure, no foreign edit. */
export function recheckProblems({ snapshot, done, preferences, fresh, saved, mine }) {
  if (!preferences || !fresh || !saved || !mine) return ["a recheck read was denied, failed or malformed"];
  const problems = [];
  const expectedNew = snapshot.newIds.filter(id => !done.saved.includes(id));
  const expectedSaved = new Set([...snapshot.savedIds, ...done.saved]);
  const arrived = fresh.ids.filter(id => !snapshot.newIds.includes(id)).length;
  if (arrived) problems.push(`${plural(arrived, "new request")} arrived during the run; the initial set is never expanded`);
  const left = expectedNew.filter(id => !fresh.ids.includes(id)).length;
  if (left) problems.push(`${plural(left, "original request")} left the New list`);
  const extra = saved.ids.filter(id => !expectedSaved.has(id)).length;
  if (extra) problems.push(`${plural(extra, "unexpected Saved request")} appeared`);
  const gone = [...expectedSaved].filter(id => !saved.ids.includes(id)).length;
  if (gone) problems.push(`${plural(gone, "Saved request")} changed`);
  const seekers = pendingIds(mine);
  const lost = snapshot.newIds.filter(id => !seekers.has(id)).length;
  if (lost) problems.push(`${plural(lost, "original request")} ${lost === 1 ? "is" : "are"} no longer the demo seeker's pending request${lost === 1 ? "" : "s"}`);
  if (!samePreferences({ ...preferences, preferAreas: expectedAreas(snapshot, done) }, preferences) || !samePreferences({ ...snapshot.preferences, preferAreas: preferences.preferAreas }, preferences)) {
    problems.push("the referrer preferences changed during the run");
  }
  return problems;
}

/** After preparation: New empty, Saved exactly the prior saves plus this run's, a non-empty area list, the home in agreement. */
export function verifyPrepared({ snapshot, done, preferences, fresh, saved, bundle }) {
  if (!preferences || !fresh || !saved || !bundle) return ["the prepared state could not be read"];
  const problems = [];
  if (fresh.ids.length) problems.push(`${plural(fresh.ids.length, "request")} ${fresh.ids.length === 1 ? "is" : "are"} still New`);
  const wanted = [...snapshot.savedIds, ...snapshot.newIds].sort((a, b) => a - b);
  if (!sameList(saved.ids, wanted)) problems.push("the Saved list is not exactly the prior saves plus this run's saves");
  if (!preferences.preferAreas.length || !sameList(preferences.preferAreas, expectedAreas(snapshot, done))) problems.push("the saved job areas are not as prepared");
  if (!samePreferences({ ...snapshot.preferences, preferAreas: preferences.preferAreas }, preferences)) problems.push("the referrer preferences changed during the run");
  if (bundle.failed.length || bundle.unavailable.length || !bundle.home || !bundle.inboxNew) problems.push("the referrer home could not confirm the prepared state");
  else {
    if (bundle.inboxNew.ids.length || bundle.home.waiting !== 0) problems.push("the referrer home still counts waiting requests");
    if (bundle.home.routing.state !== "active") problems.push("the demo referrer is not active below capacity");
    if (!samePreferences(bundle.preferences, preferences)) problems.push("the referrer home and the preferences read disagree");
  }
  return problems;
}

/**
 * What cleanup does with one journalled change after a fresh read: undo a proven run change still in its expected
 * state, skip a value already restored, and never touch a concurrent edit (conflict) or an unknowable one (uncertain).
 */
export function undoDecision(change, { snapshot, preferences, fresh, saved, mine }) {
  if (change.kind === "areas") {
    if (!preferences) return "uncertain";
    if (sameList(preferences.preferAreas, snapshot.preferences.preferAreas)) return "skip";
    return sameList(preferences.preferAreas, FIXTURE_AREAS) && snapshot.preferences.preferAreas.length === 0 ? "undo" : "conflict";
  }
  if (change.kind !== "save" || !isId(change.requestId)) return "uncertain";
  if (snapshot.savedIds.includes(change.requestId)) return "skip";
  if (!fresh || !saved || !mine) return "uncertain";
  if (fresh.ids.includes(change.requestId) && !saved.ids.includes(change.requestId)) return "skip";
  return saved.ids.includes(change.requestId) && pendingIds(mine).has(change.requestId) ? "undo" : "uncertain";
}

/** The undo write for a change, inside the allow-list. */
export function undoCall(change) {
  return change.kind === "areas"
    ? { method: "PUT", target: TARGETS.preferences, body: { preferAreas: [] } }
    : { method: "POST", target: saveTarget(change.requestId), body: { saved: false } };
}

/** After cleanup: preferences, Saved and every original New request as in the snapshot (an arrival is reported elsewhere). */
export function finalProblems(snapshot, { preferences, fresh, saved }) {
  if (!preferences || !fresh || !saved) return ["the final state could not be read, so restoration is unverified"];
  const problems = [];
  if (!samePreferences(preferences, snapshot.preferences)) problems.push("the referrer preferences differ from the snapshot");
  if (!sameList(saved.ids, snapshot.savedIds)) problems.push(`the Saved list differs from the snapshot (${snapshot.savedIds.length} then, ${saved.ids.length} now)`);
  const missing = snapshot.newIds.filter(id => !fresh.ids.includes(id)).length;
  if (missing) problems.push(`${plural(missing, "original New request")} ${missing === 1 ? "is" : "are"} no longer New`);
  return problems;
}

export function releaseProblems(start, current) {
  if (!isSha(start?.web) || !isSha(start?.api)) return ["the exact web or API release was not ready"];
  return current?.web === start.web && current?.api === start.api ? [] : ["the web or API release changed during the run; the proof was discarded"];
}

/**
 * Whether the page's main element is past the sign-in screen and finished loading. The sign-in screen renders
 * before the auth read resolves and carries neither loading marker, so waiting only on those returned early and
 * captured the loading state (D-1181).
 */
export function pageSettled({ hasMain, screen, busy, checking }) {
  return Boolean(hasMain) && !String(screen ?? "").endsWith("-sign-in") && !busy && !checking;
}

/** How long the settled page must stay quiet before a capture reads it: the lazy panels mount after the main content. */
export const QUIET_MS = 1000;

/**
 * Whether the page is quiet right now: the settled page (past the sign-in screen, main present, no section busy, the
 * next step not saying it is checking) and no same-origin /api/ request in flight. The below-the-fold panels mount
 * lazily after the main content and fetch their own reads (D-1181), so a capture that reads as soon as the main
 * content settles catches their skeletons.
 */
export function pageQuiet({ hasMain, screen, busy, checking, inFlight }) {
  return pageSettled({ hasMain, screen, busy, checking }) && inFlight === 0;
}

/**
 * BUG-5290: one poll of the settle rule. The page settles only after the quiet state has held continuously for
 * QUIET_MS: the window starts at the first quiet poll (`quietSinceMs` null), and any poll that is not quiet — a
 * second wave of panel API calls starting inside the window, a busy section, the checking step, the sign-in screen —
 * clears it, so the next quiet poll starts a fresh window. Returns the window start to pass to the next poll.
 */
export function settleProgress({ state, apiInFlight, nowMs, quietSinceMs, quietMs = QUIET_MS }) {
  if (!pageQuiet({ ...(state ?? {}), inFlight: apiInFlight })) return { settled: false, quietSinceMs: null };
  const since = Number.isFinite(quietSinceMs) ? quietSinceMs : nowMs;
  return { settled: nowMs - since >= quietMs, quietSinceMs: since };
}

function pageProblems(facts, route) {
  if (facts.status !== 200) return [`the page answered ${facts.status ?? "nothing"}`];
  if (facts.redirected) return ["the page was reached through a redirect"];
  if (facts.path !== route) return [`the page ended on another path, not ${route}`];
  if (facts.loading) return [loadingProblem(facts)];
  return facts.alerts ? ["an error showed on the page"] : [];
}

const exactLink = (links, href) => Array.isArray(links) && links.length === 1 && links[0].href === href;

/** /referrer-home: the saved-preferences next step, Edit referral settings to /referrer-setup, and zero waiting. */
export function homeProblems(facts) {
  const problems = pageProblems(facts, "/referrer-home");
  if (problems.length) return problems;
  if (facts.reason !== HOME_SAVED_REASON) problems.push("the next step does not say the referral preferences are saved");
  if (facts.primary?.length) problems.push(`the next step offers ${facts.primary[0]} instead`);
  if (!exactLink(facts.editLinks, "/referrer-setup")) problems.push("Edit referral settings does not link once to /referrer-setup");
  if (facts.waitingCount !== 0) problems.push(facts.waitingCount === null || facts.waitingCount === undefined ? "the waiting count was not shown" : `the waiting count is ${facts.waitingCount}, not 0`);
  if (facts.waitingRows) problems.push("waiting requests are listed");
  return problems;
}

export const expectedSetupSummary = preferences => `${preferences.preferAreas.join(", ") || "No areas yet"} · ${preferences.preferLevels.join(", ") || "All levels"} · ${preferences.referralCapacity} per month`;
export const expectedNotificationLine = preferences => (!preferences.notifyNewAsk ? "New referral-request emails are off." : preferences.paused ? "New referral-request emails are paused." : "New referral-request emails are on.");
const squash = text => (typeof text === "string" ? text.replace(/\s+/g, " ").trim() : null);

/** /referrer-setup: the active Ready step with the Saved summary matching the saved preferences, never the Roles wizard. */
export function setupProblems(facts, preferences) {
  const problems = pageProblems(facts, "/referrer-setup");
  if (problems.length) return problems;
  if (facts.rolesWizard || facts.currentStep === "Roles") problems.push("the Roles wizard opened instead of the Ready step");
  else if (facts.currentStep !== "Ready") problems.push("the Ready step is not the active step");
  if (!facts.saved) problems.push("the Saved summary is not shown");
  if (squash(facts.heading) !== SETUP_READY_HEADING) problems.push("the Ready step does not say the referrer is ready to review");
  if (squash(facts.summary) !== expectedSetupSummary(preferences)) problems.push("the saved areas, levels or capacity do not match");
  if (squash(facts.notifications) !== expectedNotificationLine(preferences)) problems.push("the notification setting does not match");
  if (facts.editButtons !== 1) problems.push("Edit is not offered once");
  if (!exactLink(facts.homeLinks, "/referrer-home")) problems.push("Go to referrer home does not link once to /referrer-home");
  return problems;
}

const STATES = ["intent", "answered", "uncertain", "not-sent", "applied", "not-applied", "undo-intent", "restored", "conflict"];
const journalSchema = z.object({
  version: z.literal(1),
  mode: z.literal(MODE),
  snapshot: z.object({ preferences: preferencesSchema, newIds: z.array(idSchema), savedIds: z.array(idSchema) }),
  changes: z.array(z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("areas"), state: z.enum(STATES) }),
    z.object({ kind: z.literal("save"), requestId: idSchema, state: z.enum(STATES) }),
  ])),
  restored: z.boolean(),
});

/** The runner-private journal, or null when it is missing, foreign or incomplete. */
export function journalOf(value) {
  return parse(journalSchema, value);
}

/** True once a write may have been sent: only then can there be anything to restore. */
export const anyWriteSent = journal => journal.changes.some(change => change.state !== "not-sent");

// Packet step 5: after an interruption or a lost runner, no further fixture run starts until restoration is verified.
// The job and step names below are the ones in .github/workflows/live-qa.yml (pinned by liveQaWorkflows.test.ts).
export const JOB_NAME = "referrer-prefs";
export const RUN_STEP = "Prepare, capture and restore";
export const RECOVER_STEP = "Recover from the journal";
export const RESTORED_VARIABLE = "REFERRER_PREFS_RESTORED_RUN";
const runsSchema = z.object({ workflow_runs: z.array(z.object({ id: idSchema })) });
const jobsSchema = z.object({
  jobs: z.array(z.object({
    name: z.string(),
    conclusion: z.string().nullable(),
    steps: z.array(z.object({ name: z.string(), conclusion: z.string().nullable() })).optional(),
  })),
});

/** Earlier completed dispatch runs, newest first as GitHub lists them, without the current one; or null. */
export function earlierRunsOf(body, currentRunId) {
  const parsed = parse(runsSchema, body);
  return parsed ? parsed.workflow_runs.map(run => run.id).filter(id => String(id) !== String(currentRunId)) : null;
}

/**
 * One earlier run's referrer-prefs job: "none" when it never reached its run step (another mode, a hold, a failed
 * install), "recovered" when the journal recovery step succeeded, otherwise "unrecovered" (a failed, cancelled or
 * lost recovery, or a job without step records); "unreadable" when the answer is not the expected shape.
 */
export function runVerdict(body) {
  const parsed = parse(jobsSchema, body);
  if (!parsed) return "unreadable";
  const job = parsed.jobs.find(item => item.name === JOB_NAME);
  if (!job || job.conclusion === "skipped") return "none";
  const steps = job.steps ?? [];
  if (steps.find(item => item.name === RUN_STEP)?.conclusion === "skipped") return "none";
  return steps.find(item => item.name === RECOVER_STEP)?.conclusion === "success" ? "recovered" : "unrecovered";
}

export function newSummary() {
  return {
    mode: MODE, origin: null, release: { web: null, api: null },
    preflight: { newCount: null, savedCount: null, areasWereEmpty: null, stop: null },
    changes: { areas: 0, saves: 0 }, captures: [], restoration: "not-needed", problems: [],
  };
}

export function exitCodeOf(summary) {
  const clean = summary.problems.length === 0 && ["verified", "not-needed"].includes(summary.restoration);
  return clean && summary.captures.length === PREFS_ROUTES.length * PREFS_WIDTHS.length && summary.captures.every(entry => entry.ok) ? 0 : 1;
}

/** Counts, release SHAs, capture names and product-copy problems only. */
export function markdownOf(summary) {
  const pre = summary.preflight ?? {};
  const lines = [
    `## Live QA: referrer preferences fixture (${exitCodeOf(summary) ? "FAIL" : "PASS"})`, "",
    `Web \`${summary.release?.web ?? "unknown"}\` · API \`${summary.release?.api ?? "unknown"}\``, "",
    `- Preflight: ${pre.newCount ?? "?"} New, ${pre.savedCount ?? "?"} Saved, area list ${pre.areasWereEmpty === null ? "unread" : pre.areasWereEmpty ? "empty" : "kept"}${pre.stop ? `; stopped (${pre.stop})` : ""}`,
    `- Changes: ${summary.changes.areas} area list, ${summary.changes.saves} saves; restoration ${summary.restoration}`,
  ];
  for (const entry of summary.captures) lines.push(`- ${entry.route} at ${entry.width}: ${entry.ok ? "PASS" : `FAIL (${entry.problems.join("; ") || "no capture"})`}${entry.file ? ` · ${entry.file}` : ""}`);
  if (summary.blockedPageRequests) {
    const paths = Array.isArray(summary.blockedPageRequestPaths) && summary.blockedPageRequestPaths.length ? ` (${summary.blockedPageRequestPaths.join(", ")})` : "";
    lines.push(`- Blocked page requests: ${summary.blockedPageRequests}${paths}`);
  }
  for (const problem of summary.problems) lines.push(`- **FAIL:** ${problem}`);
  return `${lines.join("\n")}\n`;
}
