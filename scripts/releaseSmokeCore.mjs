// REL-release-verify (D-212): the pure part of scripts/release-smoke.mjs.
// Everything here takes plain values (a status, a body, a list of runs) and
// returns a verdict, so scripts/releaseSmoke.test.ts can pin every rule
// without a network. Read-only by design: no check signs in, writes a row,
// sends a code or costs money.

export const DEPLOY_API_WORKFLOW = "Deploy API (Cloudflare Containers)";
export const DEPLOY_WEB_WORKFLOW = "Deploy Web (Cloudflare Pages)";
export const DEPLOY_WORKFLOWS = [DEPLOY_API_WORKFLOW, DEPLOY_WEB_WORKFLOW];
export const STATUS_CONTEXT = "release/verified";
export const WEB_TARGET_CONTEXT = "release/web-target";
export const INCIDENT_LABEL = "incident";
export const RELEASE_INCIDENT_PREFIX = "Release not verified: ";

/** The top-level keys client/src reads from GET /api/plans/catalog (shared/billingCatalog.ts planCatalogResponseSchema). */
export const CATALOG_KEYS = ["region", "currency", "priceNote", "free", "plans", "packs", "sessions", "creditCosts", "fairness"];

/**
 * A signed-out request to an API the client calls only when signed in
 * (NotificationBell, /notifications and /alerts fetch it behind isSignedIn).
 * It must answer 401: a 200 would leak, a 5xx means the private routes are down.
 */
export const SIGNED_OUT_PROBE = "/api/notifications";

/** The administrator sign-in redirect deploy-api.yml's admin gate checks. */
export const ADMIN_GATE_PATH = "/api/auth/workos/admin";

/**
 * The signed-out public pages scripts/live-flow-audit.mjs visits: the landing,
 * /start and its "public surfaces" list. Its unknown-route check is left out:
 * that page's own document answers 404 by design.
 */
export const PUBLIC_PAGES = ["/", "/start", "/wall", "/share", "/privacy", "/premium", "/plans", "/settings", "/components", "/post-opportunity"];

/** Rollouts converge in 15 to 40 minutes (packet REL-release-verify). */
export const API_WAIT_MINUTES = 45;

const SHA_RE = /^[0-9a-f]{40}$/;

export function isSha(value) {
  return typeof value === "string" && SHA_RE.test(value);
}

function result(name, ok, detail) {
  return { name, ok: Boolean(ok), detail: detail || "" };
}

/** Parse a JSON body; an HTML page (a Cloudflare error, the SPA shell) or junk is null. */
export function parseJsonBody(body) {
  if (typeof body !== "string") return null;
  const text = body.trim();
  if (!text || text.startsWith("<")) return null;
  try {
    const value = JSON.parse(text);
    return value !== null && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}

function statusDetail(response) {
  return `status ${response?.status ?? "none"}`;
}

/** A fetch that threw (DNS, timeout) arrives as { error }. */
function transportFailed(name, response) {
  if (!response || response.error) return result(name, false, response?.error ? `request failed: ${response.error}` : "no response");
  return null;
}

export function readGitCommitMeta(html) {
  if (typeof html !== "string") return null;
  const tag = /<meta\s+[^>]*name=["']git-commit["'][^>]*>/i.exec(html)?.[0];
  if (!tag) return null;
  return /content=["']([^"']*)["']/i.exec(tag)?.[1] ?? null;
}

export function checkHome(response, webSha) {
  const name = "home serves the web release";
  const failed = transportFailed(name, response);
  if (failed) return failed;
  if (response.status !== 200) return result(name, false, statusDetail(response));
  const live = readGitCommitMeta(response.body);
  if (!live) return result(name, false, "no git-commit meta on /");
  if (live !== webSha) return result(name, false, `git-commit ${live.slice(0, 8)}, expected ${String(webSha).slice(0, 8)}`);
  return result(name, true, `git-commit ${live.slice(0, 8)}`);
}

export function checkHealth(response, apiSha) {
  const name = "/api/health serves the API release";
  const failed = transportFailed(name, response);
  if (failed) return failed;
  const json = parseJsonBody(response.body);
  if (response.status !== 200) return result(name, false, statusDetail(response));
  if (!json) return result(name, false, "body is not JSON");
  if (json.commitSha !== apiSha) return result(name, false, `commitSha ${String(json.commitSha).slice(0, 8)}, expected ${String(apiSha).slice(0, 8)}`);
  return result(name, true, `commitSha ${apiSha.slice(0, 8)}`);
}

export function checkReady(response) {
  const name = "/api/health/ready is ready";
  const failed = transportFailed(name, response);
  if (failed) return failed;
  const json = parseJsonBody(response.body);
  if (!json) return result(name, false, `${statusDetail(response)}, body is not JSON`);
  if (response.status !== 200 || json.state !== "ready") return result(name, false, `${statusDetail(response)}, state ${json.state ?? "missing"}`);
  return result(name, true, "state ready");
}

export function checkLatency(response) {
  const name = "/api/health/latency reaches the database";
  const failed = transportFailed(name, response);
  if (failed) return failed;
  const json = parseJsonBody(response.body);
  if (response.status !== 200) return result(name, false, statusDetail(response));
  if (!json) return result(name, false, "body is not JSON");
  if (typeof json.dbRoundTripMs !== "number" || !Number.isFinite(json.dbRoundTripMs)) return result(name, false, `dbRoundTripMs ${JSON.stringify(json.dbRoundTripMs ?? null)}`);
  return result(name, true, `dbRoundTripMs ${json.dbRoundTripMs}`);
}

// DEPLOY-verify-companies (23 Dec 2026): the company list is the route the product actually breaks on - the 22:41
// cutover leaked 312 of 316 company pages, and the 19:54 deploy found /api/companies answering 503 while
// /api/health/ready said ready. A post-deploy pass that never reads it can call a broken release healthy.
export const COMPANY_LIST_KEYS = ["companies"];

export function checkCompanies(response) {
  const name = "/api/companies answers the directory list";
  const failed = transportFailed(name, response);
  if (failed) return failed;
  if (response.status !== 200) return result(name, false, statusDetail(response));
  const json = parseJsonBody(response.body);
  if (!json) return result(name, false, "body is not JSON");
  const rows = Array.isArray(json) ? json : Array.isArray(json.companies) ? json.companies : Array.isArray(json.items) ? json.items : null;
  if (!rows) return result(name, false, `no list in the body (keys: ${Object.keys(json).join(", ") || "none"})`);
  if (rows.length === 0) return result(name, false, "the list is empty");
  const slug = rows[0] && typeof rows[0] === "object" ? rows[0].slug : undefined;
  if (!slug) return result(name, false, "the first company has no slug");
  return result(name, true, `${rows.length} companies`);
}

export function checkCatalog(response) {
  const name = "/api/plans/catalog answers the client's shape";
  const failed = transportFailed(name, response);
  if (failed) return failed;
  const json = parseJsonBody(response.body);
  if (response.status !== 200) return result(name, false, statusDetail(response));
  if (!json) return result(name, false, "body is not JSON");
  const missing = CATALOG_KEYS.filter(key => !(key in json));
  if (missing.length) return result(name, false, `missing ${missing.join(", ")}`);
  return result(name, true, `${CATALOG_KEYS.length} keys`);
}

/** The live origin whose sitemap index children must stay same-origin (D-545, D-598). */
export const SITEMAP_ORIGIN = "https://skipwait.me";

function sitemapChildLocs(body) {
  const locs = [];
  const re = /<loc>\s*([^<]*?)\s*<\/loc>/gi;
  let match;
  while ((match = re.exec(body))) locs.push(match[1]);
  return locs;
}

export function checkSitemap(response, origin = SITEMAP_ORIGIN) {
  const name = "/sitemap.xml answers";
  const failed = transportFailed(name, response);
  if (failed) return failed;
  if (response.status !== 200) return result(name, false, statusDetail(response));
  const body = String(response.body);
  if (/<urlset[\s>]/.test(body)) return result(name, true, "status 200");
  if (!/<sitemapindex[\s>]/.test(body)) return result(name, false, "no <urlset>");
  const locs = sitemapChildLocs(body);
  if (!locs.length) return result(name, false, "no child sitemap");
  let expectedHost;
  try {
    expectedHost = new URL(origin).host;
  } catch {
    expectedHost = new URL(SITEMAP_ORIGIN).host;
  }
  for (const raw of locs) {
    const loc = raw.trim();
    if (!/^https?:\/\//i.test(loc)) return result(name, false, "invalid sitemap child");
    let url;
    try {
      url = new URL(loc);
    } catch {
      return result(name, false, "invalid sitemap child");
    }
    if (url.host !== expectedHost) return result(name, false, "foreign sitemap child");
    if (!loc.endsWith(".xml")) return result(name, false, "non-XML sitemap child");
  }
  return result(name, true, `status 200, sitemap index (${locs.length} children)`);
}

export function checkSignedOut(response) {
  const name = `signed-out ${SIGNED_OUT_PROBE} is refused`;
  const failed = transportFailed(name, response);
  if (failed) return failed;
  const json = parseJsonBody(response.body);
  if (response.status !== 401) return result(name, false, `${statusDetail(response)}, expected 401`);
  if (!json) return result(name, false, "401 body is not JSON");
  return result(name, true, "status 401");
}

export function checkAdminGate(response) {
  const name = "administrator sign-in redirects";
  const failed = transportFailed(name, response);
  if (failed) return failed;
  if (response.status !== 302) return result(name, false, `${statusDetail(response)}, expected 302`);
  return result(name, true, "status 302");
}

const FEDCM_NO_ACCOUNT_LINE = "Provider's accounts list is empty.";

/**
 * Console lines the browser prints for expected states: the signed-out 401s,
 * and Chrome's own FedCM line, "Provider's accounts list is empty.", when a
 * signed-out visitor has no Google account to offer One Tap (D-172). Page code
 * cannot suppress that line; like the 401 line it reports the browser's
 * expected no-account state, not a page failure.
 */
export function isExpectedConsoleError(text) {
  const line = String(text);
  return /^Failed to load resource: the server responded with a status of 401\b/.test(line) || line === FEDCM_NO_ACCOUNT_LINE;
}

/**
 * Google's sign-in library logs the FedCM rejection that follows the line
 * above. Chrome gives other FedCM failures (such as Google's accounts endpoint
 * not answering) the same NetworkError text, so this line alone does not prove
 * the no-account state: it is expected only on a page whose console also holds
 * the browser's exact no-account line (#2835, #2892, #2896).
 */
const GSI_NO_ACCOUNT_REJECTION_LINE = "[GSI_LOGGER]: FedCM get() rejects with NetworkError: Error retrieving a token.";

/**
 * One signed-out page load. Fails on a page error, any 5xx response, a request
 * that never completed on this origin, or a console error other than the
 * browser's own lines for an expected 401 or the FedCM no-account state, and
 * Google's log of that same rejection when the no-account line is present.
 */
export function evaluatePage({ route, pageErrors = [], responses = [], consoleErrors = [], navigationError = null }) {
  const name = `page ${route} loads clean`;
  const problems = [];
  if (navigationError) problems.push(`navigation: ${String(navigationError).slice(0, 160)}`);
  for (const err of pageErrors) problems.push(`page error: ${String(err).slice(0, 160)}`);
  for (const res of responses) {
    if (res.status >= 500) problems.push(`${res.status} ${templatePath(res.url)}`);
  }
  const noGoogleAccount = consoleErrors.some(text => String(text) === FEDCM_NO_ACCOUNT_LINE);
  for (const text of consoleErrors) {
    if (isExpectedConsoleError(text)) continue;
    if (noGoogleAccount && String(text) === GSI_NO_ACCOUNT_REJECTION_LINE) continue;
    problems.push(`console: ${String(text).slice(0, 160)}`);
  }
  if (problems.length) return result(name, false, problems.slice(0, 4).join("; "));
  return result(name, true, `${responses.length} responses`);
}

/** Only the path, never a query string (it may hold a token): AGENTS.md logging rule. */
export function templatePath(url) {
  try {
    return new URL(url).pathname;
  } catch {
    return String(url).split("?")[0];
  }
}

export function formatLine(check) {
  return `${check.ok ? "PASS" : "FAIL"}  ${check.name}${check.detail ? ` — ${check.detail}` : ""}`;
}

export function summarize(checks) {
  const failing = checks.filter(check => !check.ok);
  return { ok: failing.length === 0 && checks.length > 0, failing, lines: checks.map(formatLine) };
}

// ---------------------------------------------------------------- expected SHAs

function runTime(run) {
  return Date.parse(run?.run_started_at || run?.created_at || "") || 0;
}

function newestFirst(runs) {
  return [...runs].sort((a, b) => runTime(b) - runTime(a) || (b.id ?? 0) - (a.id ?? 0));
}

/**
 * Web: the head_sha of the newest successful "Deploy Web (Cloudflare Pages)"
 * run on main. A push deploys its head commit (VITE_GIT_COMMIT_SHA is
 * github.sha) whatever it touched, so path filters never enter into it.
 */
export function expectedWebSha(runs) {
  const done = (runs || []).filter(run => run.name === DEPLOY_WEB_WORKFLOW && run.head_branch === "main" && run.status === "completed" && run.conclusion === "success" && isSha(run.head_sha));
  return newestFirst(done)[0]?.head_sha ?? null;
}

/**
 * REL-web-target-verify: the commit a Deploy Web run deployed, from the
 * release/web-target status the workflow records on the run's head commit.
 * After REL-web-follows-api a run deploys the API's commit (the target), not
 * its own head_sha. The newest success whose description is a 40-hex sha;
 * anything else is null so the caller falls back to the run head.
 */
export function webTargetOf(statuses) {
  if (!Array.isArray(statuses)) return null;
  const at = status => {
    const ms = Date.parse(status?.created_at ?? status?.updated_at ?? "");
    return Number.isFinite(ms) ? ms : 0;
  };
  let newest = null;
  for (const status of statuses) {
    if (!status || status.context !== WEB_TARGET_CONTEXT || status.state !== "success" || !isSha(status.description)) continue;
    if (!newest || at(status) >= at(newest)) newest = status;
  }
  return newest ? newest.description : null;
}

/**
 * API: the commit refs/tags/api-runtime points to, from `git ls-remote origin
 * refs/tags/api-runtime`. deploy-api.yml moves that tag only after a verified
 * runtime deploy. An annotated tag lists its commit on the ^{} line.
 */
export function expectedApiSha(lsRemoteOutput) {
  let direct = null;
  let peeled = null;
  for (const line of String(lsRemoteOutput || "").split("\n")) {
    const [sha, ref] = line.trim().split(/\s+/);
    if (!isSha(sha)) continue;
    if (ref === "refs/tags/api-runtime^{}") peeled = sha;
    else if (ref === "refs/tags/api-runtime") direct = sha;
  }
  return peeled || direct;
}

const ACTIVE = new Set(["queued", "in_progress", "waiting", "requested", "pending"]);

/**
 * D-951: allow a verification while a deploy run is queued or running when the
 * live web and API already equal their expected heads. Setting this false is the
 * one-line rollback to the previous all-supersede guard (D-240/D-551).
 */
export const VERIFY_SETTLED_LIVE = true;

/**
 * D-951: the live site already serves the expected web and API heads, so a
 * queued or running deploy has not moved it yet. A verification may run without
 * smoking a moving site (D-240); the smoke re-reads both SHAs after the checks
 * and ends inconclusive if either changed.
 */
export function liveReleaseSettled({ liveWebSha, liveApiSha, webSha, apiSha }) {
  if (!VERIFY_SETTLED_LIVE) return false;
  return isSha(liveWebSha) && isSha(liveApiSha) && isSha(webSha) && isSha(apiSha)
    && liveWebSha === webSha && liveApiSha === apiSha;
}

/**
 * D-951: the post-smoke verdict. A deploy that switched the live web or API SHA
 * during the smoke makes the result inconclusive (no status, no incident); a
 * real failure with unchanged SHAs keeps the existing "Release not verified" path.
 */
export function smokeVerdict({ ok, expectedWebSha, expectedApiSha, liveWebSha, liveApiSha }) {
  const unchanged = isSha(liveWebSha) && isSha(liveApiSha)
    && liveWebSha === expectedWebSha && liveApiSha === expectedApiSha;
  if (!unchanged) return "inconclusive";
  return ok ? "verified" : "failed";
}

/**
 * Any queued, waiting, pending, requested or running deploy run on main (D-551).
 * The live site can change under a smoke while one is active, so a dispatched
 * verification is superseded rather than smoking a moving site (D-240).
 */
export function activeDeployRun(runs) {
  for (const run of runs || []) {
    if (!ACTIVE.has(run.status)) continue;
    if (!DEPLOY_WORKFLOWS.includes(run.name) || run.head_branch !== "main") continue;
    return run;
  }
  return null;
}

/**
 * A verification triggered by a deploy run is superseded when a newer run of
 * the same deploy workflow is still going (its completion triggers its own
 * verification), or when a run of the other deploy workflow is still going:
 * the live site would change under the smoke, and that run's completion
 * triggers a fresh verification too. D-951: when the live release is already
 * settled at the expected heads, the newer run has not moved it yet, so it does
 * not supersede.
 */
export function supersededBy(trigger, runs, { liveSettled = false } = {}) {
  if (!trigger || liveSettled) return null;
  const triggerTime = runTime(trigger);
  for (const run of runs || []) {
    if (run.id === trigger.id || !ACTIVE.has(run.status)) continue;
    if (!DEPLOY_WORKFLOWS.includes(run.name) || run.head_branch !== "main") continue;
    if (run.name === trigger.name) {
      if (runTime(run) > triggerTime || (runTime(run) === triggerTime && (run.id ?? 0) > (trigger.id ?? 0))) return run;
    } else {
      return run;
    }
  }
  return null;
}

/**
 * Decide what one release-verify run does, before any smoke runs.
 * - dispatch: verify the live release; the status goes on the dispatched SHA.
 * - workflow_run (D-240): every completion of either deploy is planned,
 *   whatever its conclusion. A superseded run exits without a status or an
 *   issue. Otherwise the live release is checked at the expected SHAs (web =
 *   newest successful web head, API = refs/tags/api-runtime, which a failed
 *   API run never moves), so a partial deploy checks each side at its own SHA.
 *   A successful completion puts the status on its head SHA; one that did not
 *   succeed sets no status (statusSha null: that commit did not ship) and names
 *   any incident by the web SHA the live release was expected to serve, so two
 *   completions over the same live SHAs share one incident.
 */
export function planVerification({ event, trigger = null, dispatchSha = null, runs = [], apiTagOutput = "", liveWebSha = null, liveApiSha = null, webTarget = null }) {
  // REL-web-target-verify: the deployed target the Pages run recorded on its head commit, else the run head.
  const webSha = isSha(webTarget) ? webTarget : expectedWebSha(runs);
  const apiSha = expectedApiSha(apiTagOutput);
  const settled = liveReleaseSettled({ liveWebSha, liveApiSha, webSha, apiSha });
  let statusSha;
  if (event === "workflow_dispatch") {
    // D-551: a dispatched verification (for example the release-verify catch-up) must
    // not smoke the live site while a deploy run is queued or running. D-951: when the
    // live web and API already equal the expected heads, the deploy has not moved the
    // live release yet, so the verification may run; the smoke re-reads both SHAs after
    // the checks and ends inconclusive if either changed.
    const active = activeDeployRun(runs);
    if (active && !settled) return { action: "superseded", reason: `${active.name} run ${active.id} is ${active.status}` };
    statusSha = dispatchSha;
  } else if (event === "workflow_run") {
    if (!trigger) return { action: "skip", reason: "no triggering deploy run" };
    const newer = supersededBy(trigger, runs, { liveSettled: settled });
    if (newer) return { action: "superseded", reason: `${newer.name} run ${newer.id} is ${newer.status}` };
    if (trigger.conclusion !== "success") {
      const reason = `${trigger.name} ended ${trigger.conclusion} at ${String(trigger.head_sha || "unknown").slice(0, 8)}; checking what is live, no status on that commit`;
      if (!webSha) return { action: "fail", reason: `no successful ${DEPLOY_WEB_WORKFLOW} run on main`, statusSha: null, incidentSha: null, webSha, apiSha };
      if (!apiSha) return { action: "fail", reason: "refs/tags/api-runtime not found", statusSha: null, incidentSha: webSha, webSha, apiSha };
      return { action: "verify", reason, statusSha: null, incidentSha: webSha, webSha, apiSha };
    }
    // REL-web-target-verify: release/verified goes on the deployed web target (the live web SHA the picker
    // reads), not on the run's head, which may be newer than what the run deployed.
    statusSha = webSha;
  } else {
    return { action: "skip", reason: `unsupported event ${event}` };
  }
  if (!isSha(statusSha)) return { action: "fail", reason: "no release SHA to mark", statusSha: null, webSha, apiSha };
  if (!webSha) return { action: "fail", reason: `no successful ${DEPLOY_WEB_WORKFLOW} run on main`, statusSha, webSha, apiSha };
  if (!apiSha) return { action: "fail", reason: "refs/tags/api-runtime not found", statusSha, webSha, apiSha };
  return { action: "verify", statusSha, webSha, apiSha };
}

/**
 * The SHA a "Release not verified" incident is named by: the planned
 * incidentSha when the plan carries one (a completion that did not succeed),
 * else the status SHA. A skipped or superseded plan names none.
 */
export function incidentShaFor(plan) {
  if (!plan || (plan.action !== "verify" && plan.action !== "fail")) return null;
  if (plan.incidentSha !== undefined) return plan.incidentSha || null;
  return plan.statusSha || null;
}

// ---------------------------------------------------------------- incident text

export function releaseIncidentTitle(sha) {
  return `${RELEASE_INCIDENT_PREFIX}${String(sha).slice(0, 8)}`;
}

export function isReleaseIncidentTitle(title) {
  return typeof title === "string" && title.startsWith(RELEASE_INCIDENT_PREFIX);
}

export function releaseIncidentBody({ sha, webSha, apiSha, lines, runUrl }) {
  return [
    `release-verify could not verify the live release after the deploy of \`${sha}\`.`,
    "",
    `- expected web: \`${webSha || "unknown"}\``,
    `- expected API: \`${apiSha || "unknown"}\``,
    runUrl ? `- run: ${runUrl}` : null,
    "",
    "```",
    ...(lines && lines.length ? lines : ["(no check output)"]),
    "```",
  ].filter(line => line !== null).join("\n");
}
