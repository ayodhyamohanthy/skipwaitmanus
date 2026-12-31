// QA-admin-jobs-readback (D-1200000000): the Live QA `admin-jobs-readback` mode's pure contracts and runner.
// Manual dispatch only. Signs in as the fixed D-393 QA admin demo (admin@reviewer.skipwait.me, D-542; never the
// founder, D-400) and proves the four remaining admin-gated jobs legs in one run:
//   1. POST /api/admin/job-sources for a board that cannot be proved inside the 20 s bound answers 422
//      board_unproven within the bound and writes no source row;
//   2. POST /api/admin/companies/import with apply:false returns a plan row with non-empty registryMatches (and the
//      Companies House state: no_key while the owner's COMPANIES_HOUSE_API_KEY is unset);
//   3. GET /api/admin/jobs-coverage answers 200 and the /admin Jobs coverage panel renders signed in at 1280, 390
//      and 320 with honest loading/empty/error/retry states, matching figures, keyboard and screen-reader checks;
//   4. POST /api/admin/companies + POST /api/admin/job-sources (provider jobtech) activate the Swedish public-agency
//      company and read back /api/jobs/results and the company page. Those two rows are real production directory
//      rows left in place; the leg is idempotent (existing company or 409 already_registered is read back, never
//      duplicated) and records the ids.
//   5. D-50000000000 / D-36000000: GET /api/admin/company-referral-demand answers 200 parsed by the strict schema,
//      the /admin/flow-health wish-demand panel renders signed in at 1280, 390 and 320 matching the API, and every
//      listed company has no joined verified employee (a wished company whose verified employee joined is absent;
//      when production holds none the exclusion check is recorded unproven, never failed).
//   6. D-707 / #7519 run-record readback: GET /api/admin/jobs shows job-catalog-sync's latest run terminal
//      (not running, finishedAt set, succeeded or failed with an abandoned: error) and GET /api/admin/activity
//      (action=scheduled_job.run_notes, bounded pages) carries a job-catalog-sync publish: note after the fix window.
// The browser sends only GET and HEAD to the canonical origin; the admin writes go through the signed-in context
// request. Never prints the admin email or password: evidence is redacted before it is written or summarised.
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { ORIGIN } from "./live-qa-signed-in.mjs";
import { trpcJson } from "./liveQaJourneyContracts.mjs";
import { redactText } from "./liveQaPrivacy.mjs";
import { isSha, readGitCommitMeta } from "./releaseSmokeCore.mjs";
import { ADMIN_EMAIL, adminIdentityProblem, allowedBrowserRequest } from "./live-qa-admin-ops.mjs";

export { ADMIN_EMAIL };
export const MODE = "admin-jobs-readback";
export const CAPTURE_DIR = "live-qa/admin-jobs-readback";
export const SUMMARY_PATH = `${CAPTURE_DIR}/summary.json`;
export const PAGE_PATH = "/admin";
export const SIGN_IN_API = "/api/auth/reviewer/sign-in";
export const JOB_SOURCES_API = "/api/admin/job-sources";
export const COMPANY_IMPORT_API = "/api/admin/companies/import";
export const JOBS_COVERAGE_API = "/api/admin/jobs-coverage";
export const ADMIN_COMPANIES_API = "/api/admin/companies";
export const JOBS_RESULTS_API = "/api/jobs/results";
export const COMPANY_PAGE_API = "/api/companies";
export const COMPANY_REFERRAL_DEMAND_API = "/api/admin/company-referral-demand";
export const ADMIN_ACTIVITY_API = "/api/admin/activity";
export const DEMAND_PAGE_PATH = "/admin/flow-health";
export const DEMAND_ACTIVITY_ACTION = "company_referral_demand.request";
// D-707 / #7519 run-record readback: the two admin-gated GETs and the fixed window after the fix went live.
export const ADMIN_JOBS_API = "/api/admin/jobs";
export const JOB_CATALOG_SYNC_JOB = "job-catalog-sync";
export const RUN_NOTES_ACTIVITY_ACTION = "scheduled_job.run_notes";
export const RUN_RECORD_MIN_WINDOW = "2026-12-31T18:00Z";
export const RUN_NOTES_PAGE_LIMIT = 250;
export const RUN_NOTES_MAX_PAGES = 10;
// The product's words (client/src/pages/goal/admin-ops/CompanyReferralDemandPanel.tsx); the test pins them.
export const COMPANY_REFERRAL_DEMAND_TITLE = "Companies people asked to be referred at — no verified employee yet";
export const DEMAND_LIST_LABEL = "Companies where people asked to be referred";
export const DEMAND_LOADING = "Loading company referral demand…";
export const DEMAND_UNAVAILABLE = "Company referral demand is unavailable. Nothing is shown as zero.";
export const DEMAND_RETRY_LABEL = "Reload company referral demand";
export const DEMAND_EMPTY = "No one has asked to be referred at a company without a verified employee yet. Nothing here is estimated or filled in.";
export const DEMAND_LEAVES_NOTE = "A company leaves this list when a verified employee joins.";
export const VIEWPORTS = Object.freeze([
  Object.freeze({ width: 1280, height: 900 }),
  Object.freeze({ width: 390, height: 844 }),
  Object.freeze({ width: 320, height: 640 }),
]);
/** The server's own BOARD_READ_TIMEOUT_MS (server/jobCatalogRoutes.ts:176). */
export const BOARD_BOUND_MS = 20_000;
/** Network and scheduling allowance on top of the server bound before an answer is called late. */
export const BOARD_NETWORK_ALLOWANCE_MS = 5_000;
/** One request for a board that cannot be proved, on a seeded launch company, so no source row exists afterwards. */
export const SLOW_BOARD = Object.freeze({
  companySlug: "skipwait",
  provider: "greenhouse",
  boardToken: "skipwait-qa-unprovable-board-does-not-exist",
  evidenceUrl: "https://skipwait.me/careers",
});
/** One known company that is not a directory company, so the preview row is an add and the registries are asked. */
export const REGISTRY_PREVIEW_ROW = Object.freeze({
  name: "Nike",
  slug: "nike",
  industry: "Apparel",
  location: "United States",
  functions: Object.freeze(["Engineering", "Product", "Operations"]),
  blurb: "Find a warmer path into Nike through verified employees.",
  primaryDomain: "nike.com",
  sourceUrl: "https://www.nike.com/careers",
});
export const JOBTECH_EMPLOYER = "Arbetsförmedlingen";
export const JOBTECH_COMPANY = Object.freeze({
  name: JOBTECH_EMPLOYER,
  slug: "arbetsformedlingen",
  initials: "AF",
  industry: "Public employment service",
  location: "Sweden",
  functions: Object.freeze(["Operations", "Customer support", "Technology"]),
  blurb: "Find a warmer path into Arbetsförmedlingen through verified employees.",
  primaryDomain: "arbetsformedlingen.se",
});
export const JOBTECH_SOURCE = Object.freeze({
  provider: "jobtech",
  boardToken: JOBTECH_EMPLOYER,
  evidenceUrl: "https://arbetsformedlingen.se/om-oss/jobba-hos-oss",
});
export const PANEL_STATES = Object.freeze(["ready", "empty", "error", "retry"]);
const SIMULATED = new Set(["empty", "error"]);

// The product's words (client/src/pages/goal/admin-ops/GoalJobsCoverage.tsx, JobsCoverageTables.tsx and
// useJobsCoverage.ts); scripts/liveQaAdminJobs.test.ts pins them to the real components.
export const JOBS_COVERAGE_TITLE = "Jobs coverage";
export const JOBS_COVERAGE_STATUS_PREFIX = "SkipWait job catalog snapshot · ";
export const RECHECK_LABEL = "Recheck coverage";
export const COVERAGE_LOADING = "Loading jobs coverage…";
export const COVERAGE_CHECKING = "Checking administrator access…";
export const COVERAGE_LOAD_FAILED = "We couldn’t load jobs coverage. Try again in a minute.";
export const COVERAGE_OFFLINE = "You’re offline. Reconnect to check jobs coverage.";
export const COVERAGE_ACCESS_DENIED = "Administrator access is required.";
export const COVERAGE_NETWORK_ERROR = "We could not reach skipwait.me. Check your connection and try again.";
export const COVERAGE_UNAVAILABLE_CATALOG = "Current catalog, country and provider figures are unavailable. Recheck coverage to try again.";
export const COVERAGE_NO_OPEN_JOBS = "No open jobs in the catalog.";
export const COVERAGE_NO_READS = "No successful source reads on record.";
export const COVERAGE_NO_SOURCES = "No registered sources at listed companies.";
export const COVERAGE_NO_COUNTRIES = "No job locations resolved to a country.";
export const ADMIN_SIGN_IN_PROMPT = "Sign in with the designated administrator account";
export const SEARCH_STATES = Object.freeze({
  disabled: "Search collection is off.",
  collecting: "Collection hasn’t covered a full UTC week yet.",
  empty: "No company matches were recorded from searches that week.",
  unavailable: "Search coverage is unavailable. Recheck coverage to try again.",
});

const TIMEOUT = 45_000;
const SETTLE_MS = 250;
const LOADING_HOLD_MS = 2_000;
const READBACK_WAIT_MS = 90_000;
const READBACK_POLL_MS = 3_000;
const squash = value => String(value ?? "").replace(/\s+/g, "");
const number = value => new Intl.NumberFormat("en-IN").format(value);

export class AdminJobsQaError extends Error {
  constructor(code, detail = "") {
    super(detail ? `${code}: ${detail}` : code);
    this.name = "AdminJobsQaError";
    this.code = code;
  }
}
export class AdminJobsConfigError extends AdminJobsQaError {}

/** Only the admin demo password is read; a missing or malformed one stops the run before any request. */
export function adminJobsConfig(env = {}) {
  const value = typeof env.REVIEWER_ADMIN_PASSWORD === "string" ? env.REVIEWER_ADMIN_PASSWORD : "";
  if (!value.trim()) throw new AdminJobsConfigError("admin_credentials_missing");
  if (value.length > 256 || /[\r\n]/.test(value)) throw new AdminJobsConfigError("admin_credentials_invalid");
  return { adminPassword: value };
}

/** No password, email or other address ever reaches a persisted file or the step summary. */
export function sanitizeEvidence(text, secrets = []) {
  return redactText(text, [...secrets, ADMIN_EMAIL]);
}

// A local mirror of shared/jobsCoverage.ts (which plain Node cannot import, because its own imports are
// extensionless TypeScript). scripts/liveQaAdminJobs.test.ts proves both schemas parse the same answers alike.
const coverageCount = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const coverageLabel = z.string().trim().min(1).max(160).regex(/^[^\u0000-\u001f\u007f-\u009f]+$/);
const COVERAGE_DAY_MS = 86_400_000;
const coverageOrdered = keys => keys.every((key, index) => index === 0 || key > (keys[index - 1] ?? key));
const coverageUtcTimestamp = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
  .refine(value => Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value, "Use an exact UTC timestamp");
const coverageUtcDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(value => coverageUtcTimestamp.safeParse(`${value}T00:00:00.000Z`).success, "Use a real UTC day");
const coverageWindowSchema = z.strictObject({
  weekStart: coverageUtcDay,
  weekEndExclusive: coverageUtcTimestamp,
}).refine(value => {
  const start = Date.parse(`${value.weekStart}T00:00:00.000Z`);
  return new Date(start).getUTCDay() === 1 && Date.parse(value.weekEndExclusive) === start + 7 * COVERAGE_DAY_MS;
}, "Use one full Monday-to-Monday UTC week");
const coverageCountrySchema = z.strictObject({ code: z.string().regex(/^[A-Z]{2}$/), name: coverageLabel, openJobs: coverageCount.min(1) });
const coverageProviderSchema = z.strictObject({
  provider: z.enum([
    "greenhouse", "ashby", "lever", "workable", "personio", "teamtailor", "recruitee", "successfactors", "workday",
    "jobtech", "careers_page", "smartrecruiters", "phenom", "sitemap", "radancy",
  ]),
  sources: coverageCount.min(1),
  currentlyFailingSources: coverageCount,
}).refine(value => value.currentlyFailingSources <= value.sources, "Failures are a subset of registered sources");
const coverageCatalogSchema = z.discriminatedUnion("state", [
  z.strictObject({ state: z.literal("unavailable") }),
  z.strictObject({
    state: z.literal("ok"), openJobs: coverageCount, readableCompanies: coverageCount,
    freshMatchingCompanies: coverageCount, countMismatchCompanies: coverageCount, dueNotSweptCompanies: coverageCount,
    oldestReadAt: coverageUtcTimestamp.nullable(), newestReadAt: coverageUtcTimestamp.nullable(),
    countries: z.array(coverageCountrySchema), jobsWithoutCountry: coverageCount,
    providers: z.array(coverageProviderSchema), failureHistory: z.literal("unavailable"),
  }).refine(value => {
    const covered = value.openJobs - value.jobsWithoutCountry;
    const countryTotal = value.countries.reduce((sum, row) => sum + row.openJobs, 0);
    const sourceTotal = value.providers.reduce((sum, row) => sum + row.sources, 0);
    const nonFailing = value.providers.reduce((sum, row) => sum + row.sources - row.currentlyFailingSources, 0);
    return value.freshMatchingCompanies <= value.readableCompanies && value.readableCompanies <= nonFailing
      && value.countMismatchCompanies <= value.readableCompanies && value.dueNotSweptCompanies <= value.readableCompanies
      && value.freshMatchingCompanies + value.countMismatchCompanies + value.dueNotSweptCompanies <= value.readableCompanies
      && Number.isSafeInteger(sourceTotal) && value.jobsWithoutCountry <= value.openJobs
      && Number.isSafeInteger(countryTotal) && countryTotal >= covered && value.countries.every(row => row.openJobs <= covered)
      && coverageOrdered(value.countries.map(row => row.code)) && coverageOrdered(value.providers.map(row => row.provider))
      && (value.openJobs === 0 || sourceTotal > 0) && (value.readableCompanies === 0
        ? value.oldestReadAt === null && value.newestReadAt === null
        : value.oldestReadAt !== null && value.newestReadAt !== null && value.oldestReadAt <= value.newestReadAt);
  }, "Catalog subsets, unique sorted groups and read evidence must agree"),
]);
const coverageTopSearchedSchema = z.discriminatedUnion("state", [
  z.strictObject({ state: z.literal("disabled") }), z.strictObject({ state: z.literal("unavailable") }),
  z.strictObject({ state: z.literal("collecting") }), z.strictObject({ state: z.literal("empty") }),
  z.strictObject({ state: z.literal("ok"), sampleSize: coverageCount.min(1).max(1000), matchingCompanies: coverageCount, share: z.number().min(0).max(1) })
    .refine(value => value.matchingCompanies <= value.sampleSize && value.share === value.matchingCompanies / value.sampleSize,
      "Use the actual cohort size and exact matching-company share"),
]);
export const coverageReportSchema = z.strictObject({
  version: z.literal(1), generatedAt: coverageUtcTimestamp, window: coverageWindowSchema,
  catalog: coverageCatalogSchema, topSearched: coverageTopSearchedSchema,
}).refine(value => (value.catalog.state !== "ok" || value.catalog.newestReadAt === null || value.catalog.newestReadAt <= value.generatedAt) &&
  (value.topSearched.state !== "ok" || (value.catalog.state === "ok" && value.topSearched.matchingCompanies <= value.catalog.freshMatchingCompanies)),
"A completed-week cohort and its matching subset require current catalog evidence");

/** A local mirror of shared/companyReferralDemand.ts adminCompanyReferralDemandResponseSchema (the test proves agreement). */
export const demandResponseSchema = z.strictObject({
  companies: z.array(z.strictObject({
    companySlug: z.string(),
    seekers: z.number().int().nonnegative(),
    firstAskedAt: z.string(),
    lastAskedAt: z.string(),
  })),
});

/** A valid report to derive the simulated empty state from when the live read itself did not answer. */
const FALLBACK_REPORT = Object.freeze({
  version: 1,
  generatedAt: "2026-12-31T08:00:00.000Z",
  window: { weekStart: "2026-12-21", weekEndExclusive: "2026-12-28T00:00:00.000Z" },
  catalog: {
    state: "ok", openJobs: 0, readableCompanies: 0, freshMatchingCompanies: 0, countMismatchCompanies: 0, dueNotSweptCompanies: 0,
    oldestReadAt: null, newestReadAt: null, countries: [], jobsWithoutCountry: 0, providers: [], failureHistory: "unavailable",
  },
  topSearched: { state: "empty" },
});

/** The same envelope with an empty inventory: what the panel must read as "nothing yet", never as invented zeroes. */
export function emptyCoverageReport(report) {
  return {
    version: report.version,
    generatedAt: report.generatedAt,
    window: report.window,
    catalog: {
      state: "ok", openJobs: 0, readableCompanies: 0, freshMatchingCompanies: 0, countMismatchCompanies: 0, dueNotSweptCompanies: 0,
      oldestReadAt: null, newestReadAt: null, countries: [], jobsWithoutCountry: 0, providers: [], failureHistory: "unavailable",
    },
    topSearched: { state: "empty" },
  };
}

/**
 * The bounded job-source refusal: a 422 board_unproven answered inside the 20 s bound (plus a small network
 * allowance) that wrote no row. Verified only when the board actually exceeded the bound (elapsed at or past the
 * bound, or the server's own timeout sentence); a quick refusal is recorded honestly as unproven (D-1200000000 (3)).
 */
export function boundedRefusalVerdict({ httpStatus, code, error = "", elapsedMs, wroteRow, boundMs = BOARD_BOUND_MS, allowanceMs = BOARD_NETWORK_ALLOWANCE_MS } = {}) {
  const problems = [];
  const seconds = Math.round(boundMs / 1000);
  const exceededBound = (Number.isFinite(elapsedMs) && elapsedMs >= boundMs) || new RegExp(`did not answer within ${seconds} seconds`).test(String(error));
  const verdict = { status: "failed", exceededBound, elapsedMs: Number.isFinite(elapsedMs) ? Math.round(elapsedMs) : null, boundMs, problems };
  if (httpStatus !== 422) problems.push(`expected 422, saw ${httpStatus ?? "no answer"}`);
  if (code !== "board_unproven") problems.push(`expected code board_unproven, saw ${code ?? "none"}`);
  if (wroteRow !== false) problems.push("a job source row was written");
  if (!Number.isFinite(elapsedMs)) problems.push("elapsed time was not recorded");
  else if (elapsedMs > boundMs + allowanceMs) problems.push(`answered after the bound: ${Math.round(elapsedMs)} ms`);
  if (problems.length) return verdict;
  if (exceededBound) return { ...verdict, status: "verified" };
  return {
    ...verdict, status: "unproven",
    unprovenReason: `no board that exceeds the ${seconds} s bound was shown; the refusal answered in ${Math.round(elapsedMs)} ms and wrote no row`,
  };
}

const REGISTRY_SOURCE_KEYS = ["gleif", "sec-edgar", "companies-house"];
const REGISTRY_COMPANIES_HOUSE = "companies-house";

/** The import preview: 200, an add row for the known company, non-empty registryMatches and a recorded source state. */
export function registryPreviewVerdict({ httpStatus, plan, primaryDomain = REGISTRY_PREVIEW_ROW.primaryDomain } = {}) {
  const problems = [];
  const verdict = {
    status: "failed", httpStatus: httpStatus ?? null, decision: null, matches: 0, degraded: null, sources: null,
    companiesHouse: null, problems,
  };
  if (httpStatus !== 200) { problems.push(`expected 200, saw ${httpStatus ?? "no answer"}`); return verdict; }
  const rows = Array.isArray(plan?.rows) ? plan.rows : [];
  const row = rows.find(entry => String(entry?.primaryDomain ?? "").toLowerCase() === primaryDomain) ?? rows[0];
  if (!row) { problems.push("the preview returned no plan row"); return verdict; }
  verdict.decision = typeof row.decision === "string" ? row.decision : null;
  const matches = Array.isArray(row.registryMatches) ? row.registryMatches : null;
  verdict.matches = matches ? matches.length : 0;
  verdict.degraded = typeof row.registryDegraded === "boolean" ? row.registryDegraded : null;
  const sources = row.registrySources && typeof row.registrySources === "object" ? row.registrySources : null;
  verdict.sources = sources;
  verdict.companiesHouse = sources?.[REGISTRY_COMPANIES_HOUSE] ?? null;
  if (row.decision !== "add") problems.push(`the preview decided "${row.decision ?? "unknown"}" instead of add (is the company already in the directory?)`);
  if (!matches || matches.length === 0) problems.push("registryMatches is empty");
  if (verdict.degraded === null) problems.push("registryDegraded is missing");
  if (!sources) problems.push("registrySources is missing");
  else {
    for (const key of REGISTRY_SOURCE_KEYS) if (typeof sources[key] !== "string") problems.push(`registrySources.${key} is missing`);
    if (sources[REGISTRY_COMPANIES_HOUSE] === "failed") problems.push("the Companies House lookup failed");
  }
  if (verdict.companiesHouse !== "no_key" && verdict.companiesHouse !== "ok") problems.push(`Companies House state is ${verdict.companiesHouse ?? "unknown"}`);
  if (!problems.length) verdict.status = "verified";
  return verdict;
}

/** The JobTech readback: company present (created or existing), source present (created or 409 already_registered) and jobs served. */
export function jobTechVerdict({
  companyStatus, companyId, sourceStatus, sourceCode, sourceId, resultsStatus, results, companyJobsStatus, companyJobs,
  companyPageStatus, companyPage, employer = JOBTECH_EMPLOYER, slug = JOBTECH_COMPANY.slug,
} = {}) {
  const problems = [];
  const verdict = {
    status: "failed", companyId: Number.isInteger(companyId) ? companyId : null, companyCreated: companyStatus === 201,
    sourceId: Number.isInteger(sourceId) ? sourceId : null, sourceCreated: sourceStatus === 201,
    resultsJobs: 0, companyJobs: 0, problems,
  };
  const companyPresent = (companyStatus === 201 || companyStatus === 200) && Number.isInteger(companyId);
  if (!companyPresent) problems.push(`the company create/readback failed (status ${companyStatus ?? "none"})`);
  const sourcePresent = sourceStatus === 201 || (sourceStatus === 409 && sourceCode === "already_registered");
  if (!sourcePresent) problems.push(`the jobtech source create failed (status ${sourceStatus ?? "none"}${sourceCode ? `, code ${sourceCode}` : ""})`);
  else if (!Number.isInteger(sourceId)) problems.push("the jobtech source id was not recorded");
  const resultJobs = Array.isArray(results?.jobs) ? results.jobs : [];
  const matching = resultJobs.filter(job => job?.companySlug === slug);
  verdict.resultsJobs = matching.length;
  if (resultsStatus !== 200) problems.push(`/api/jobs/results answered ${resultsStatus ?? "nothing"}`);
  else if (matching.length === 0) problems.push(`/api/jobs/results?q=${employer} returned no ${slug} jobs`);
  const pageJobs = Array.isArray(companyJobs?.jobs) ? companyJobs.jobs : [];
  verdict.companyJobs = pageJobs.length;
  if (companyJobsStatus !== 200) problems.push(`the company jobs read answered ${companyJobsStatus ?? "nothing"}`);
  else if (pageJobs.length === 0) problems.push("the company page jobs read returned no jobs");
  if (companyPageStatus !== undefined) {
    const companySlug = companyPage?.company?.slug;
    if (companyPageStatus !== 200 || companySlug !== slug) problems.push(`the company page read answered ${companyPageStatus ?? "nothing"} for ${companySlug ?? "no company"}`);
  }
  if (!problems.length) verdict.status = "verified";
  return verdict;
}

/** What is wrong with the Jobs coverage panel's text for this report: missing heading, error state, wrong or missing figures. */
export function coveragePanelProblems(text, report) {
  const shown = squash(text);
  const problems = [];
  if (!shown.includes(squash(JOBS_COVERAGE_TITLE))) problems.push("the Jobs coverage heading is missing");
  if (shown.includes(squash(COVERAGE_LOAD_FAILED))) problems.push("the panel shows the load-failed error");
  if (shown.includes(squash(COVERAGE_ACCESS_DENIED))) problems.push("the panel shows the access-denied message");
  if (shown.includes(squash(COVERAGE_NETWORK_ERROR))) problems.push("the panel shows the network error");
  if (report?.catalog?.state === "ok") {
    const pairs = [
      ["Open jobs", report.catalog.openJobs],
      ["Readable companies", report.catalog.readableCompanies],
      ["Companies with a fresh match", report.catalog.freshMatchingCompanies],
      ["Read in time, count mismatch", report.catalog.countMismatchCompanies],
      ["Past its sweep interval, not swept", report.catalog.dueNotSweptCompanies],
    ];
    for (const [label, value] of pairs) {
      if (!shown.includes(squash(`${label}${number(value)}`))) problems.push(`figure is not "${label} ${number(value)}"`);
    }
    if (report.catalog.openJobs === 0 && !shown.includes(squash(COVERAGE_NO_OPEN_JOBS))) problems.push("the empty catalog sentence is missing");
    if (!report.catalog.oldestReadAt && !shown.includes(squash(COVERAGE_NO_READS))) problems.push("the no-reads sentence is missing");
    if (report.catalog.providers.length === 0 && !shown.includes(squash(COVERAGE_NO_SOURCES))) problems.push("the no-sources sentence is missing");
    if (report.catalog.countries.length === 0 && !shown.includes(squash(COVERAGE_NO_COUNTRIES))) problems.push("the no-country sentence is missing");
  } else if (!shown.includes(squash(COVERAGE_UNAVAILABLE_CATALOG))) problems.push("the unavailable catalog sentence is missing");
  const search = report?.topSearched?.state;
  if (search === "ok") {
    const pct = number(Number((report.topSearched.share * 100).toFixed(2)));
    const line = `Fresh matches now · ${number(report.topSearched.matchingCompanies)} of ${number(report.topSearched.sampleSize)} (${pct}%)`;
    if (!shown.includes(squash(line))) problems.push(`the fresh-matches line is missing: "${line}"`);
  } else if (search && SEARCH_STATES[search] && !shown.includes(squash(SEARCH_STATES[search]))) {
    problems.push(`the search state sentence is missing: "${SEARCH_STATES[search]}"`);
  }
  return problems;
}

/** The panel's accessibility tree must carry the named region, its headings and the Recheck coverage button. */
export function screenReaderProblems(aria) {
  const text = String(aria ?? "");
  const problems = [];
  if (!text.includes(JOBS_COVERAGE_TITLE)) problems.push("the Jobs coverage region is missing from the accessibility tree");
  if (!text.includes(RECHECK_LABEL)) problems.push(`the ${RECHECK_LABEL} button is missing from the accessibility tree`);
  if (!text.includes("heading")) problems.push("the panel headings are missing from the accessibility tree");
  return problems;
}

/** The demand API: 200 parsed by the strict schema, private, no-store recorded, a 403 named as the admin role gate. */
export function demandApiVerdict({ httpStatus, cacheControl = "", body } = {}) {
  const problems = [];
  const tokens = String(cacheControl ?? "").toLowerCase().split(",").map(value => value.trim()).filter(Boolean);
  const noStore = tokens.includes("private") && tokens.includes("no-store");
  const verdict = {
    status: "failed", httpStatus: httpStatus ?? null, cacheControl: noStore ? "private, no-store" : String(cacheControl ?? ""),
    companies: 0, problems,
  };
  if (httpStatus === 403) { problems.push("expected 200, saw 403 (the admin role was not reached)"); return verdict; }
  if (httpStatus !== 200) { problems.push(`expected 200, saw ${httpStatus ?? "no answer"}`); return verdict; }
  if (!noStore) problems.push("Cache-Control is not private, no-store");
  const parsed = demandResponseSchema.safeParse(body);
  if (!parsed.success) problems.push("the demand ranking answer failed the strict schema");
  else verdict.companies = parsed.data.companies.length;
  if (!problems.length) verdict.status = "verified";
  return verdict;
}

/** D-36000000 exclusion: no listed company has a joined employee, and a joined wished company is absent from the ranking. */
export function demandExclusionVerdict({ listedSlugs = [], wishedSlugs = [], presence = {} } = {}) {
  const norm = slug => String(slug ?? "").trim().toLowerCase();
  const listed = Array.from(new Set(listedSlugs.map(norm).filter(Boolean)));
  const wished = Array.from(new Set(wishedSlugs.map(norm).filter(Boolean)));
  const listedSet = new Set(listed);
  const presenceOf = slug => {
    const value = presence?.[slug];
    return value === "present" || value === "none" ? value : "unknown";
  };
  const listedPresent = listed.filter(slug => presenceOf(slug) === "present");
  const listedUnknown = listed.filter(slug => presenceOf(slug) === "unknown");
  const joinedWished = wished.filter(slug => presenceOf(slug) === "present");
  const joinedInRanking = joinedWished.filter(slug => listedSet.has(slug));
  const problems = [];
  if (listedPresent.length > 0) problems.push(`${listedPresent.length} listed compan${listedPresent.length === 1 ? "y has" : "ies have"} a joined verified employee`);
  if (listedUnknown.length > 0) problems.push(`public presence could not be read for ${listedUnknown.length} listed compan${listedUnknown.length === 1 ? "y" : "ies"}`);
  if (joinedInRanking.length > 0) problems.push(`${joinedInRanking.length} wished compan${joinedInRanking.length === 1 ? "y" : "ies"} with a joined verified employee ${joinedInRanking.length === 1 ? "is" : "are"} still in the ranking`);
  const base = {
    status: "failed", listedCount: listed.length, listedPresentCount: listedPresent.length, listedUnknownCount: listedUnknown.length,
    wishedCount: wished.length, joinedWishedCount: joinedWished.length,
    joinedWishedAbsent: joinedWished.length > 0 ? joinedInRanking.length === 0 : null, problems,
  };
  if (problems.length) return base;
  if (joinedWished.length > 0) return { ...base, status: "verified" };
  return {
    ...base, status: "unproven",
    unprovenReason: "no wished company with a joined verified employee was found; every listed company shows no joined verified employee",
  };
}

const demandUtc = value => `${String(value ?? "").slice(0, 16).replace("T", " ")} UTC`;

/** What is wrong with the wish-demand panel's text for this API answer: heading, error state, rows, counts and dates. */
export function demandPanelProblems(text, report) {
  const shown = squash(text);
  const problems = [];
  if (!shown.includes(squash(COMPANY_REFERRAL_DEMAND_TITLE))) problems.push("the demand panel heading is missing");
  if (shown.includes(squash(DEMAND_UNAVAILABLE))) problems.push("the panel shows the unavailable sentence");
  if (shown.includes(squash(DEMAND_LOADING))) problems.push("the panel shows the loading sentence");
  const rows = Array.isArray(report?.companies) ? report.companies : [];
  if (rows.length === 0) {
    if (!shown.includes(squash(DEMAND_EMPTY))) problems.push("the empty demand sentence is missing");
    return problems;
  }
  for (const row of rows) {
    const slug = String(row.companySlug ?? "");
    if (!shown.includes(squash(slug))) { problems.push(`company row is missing: ${slug}`); continue; }
    const asked = `${number(row.seekers)} ${row.seekers === 1 ? "person asked" : "people asked"}`;
    if (!shown.includes(squash(asked))) problems.push(`seeker count for ${slug} is not "${asked}"`);
    if (!shown.includes(squash(`first asked ${demandUtc(row.firstAskedAt)}`))) problems.push(`first-asked date for ${slug} is missing`);
    if (!shown.includes(squash(`last asked ${demandUtc(row.lastAskedAt)}`))) problems.push(`last-asked date for ${slug} is missing`);
  }
  if (!shown.includes(squash(DEMAND_LEAVES_NOTE))) problems.push("the note that a company leaves this list is missing");
  return problems;
}

function panelChecksProblems(checks, label) {
  const problems = [];
  for (const viewport of VIEWPORTS) {
    for (const state of PANEL_STATES) {
      const check = checks.find(entry => entry?.viewport === viewport.width && entry?.state === state);
      const where = `${label} ${state} at ${viewport.width}`;
      if (!check) { problems.push(`${where}: missing`); continue; }
      if (check.status !== "verified") problems.push(`${where}: ${check.status}${check.problems?.length ? ` (${check.problems.join("; ")})` : ""}`);
      if (check.simulated !== SIMULATED.has(state)) problems.push(`${where}: simulated flag wrong`);
      if (check.signedIn !== true) problems.push(`${where}: not signed in`);
      if (check.horizontalScroll !== false) problems.push(`${where}: horizontal scroll or unknown`);
      if (!Array.isArray(check.pageErrors) || check.pageErrors.length) problems.push(`${where}: page error`);
      if (typeof check.capture !== "string" || !check.capture || typeof check.snapshot !== "string" || !check.snapshot) problems.push(`${where}: evidence missing`);
      if (Array.isArray(check.problems) && check.problems.length && check.status === "verified") problems.push(`${where}: problems on a verified check`);
    }
  }
  return problems;
}

const WINDOW_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z$/;
function windowKeyMs(key) {
  if (typeof key !== "string" || !WINDOW_KEY_PATTERN.test(key)) return null;
  const ms = Date.parse(`${key.slice(0, 16)}:00Z`);
  return Number.isFinite(ms) && `${new Date(ms).toISOString().slice(0, 16)}Z` === key ? ms : null;
}
function isoMs(value) {
  if (typeof value !== "string") return null;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString() === value ? ms : null;
}
/** The catalog sweep's publish: line: read, published, unchanged (304), superseded, failed and closed counts. */
export function parsePublishNote(notes) {
  if (typeof notes !== "string") return null;
  for (const segment of notes.split(" | ")) {
    const match = /^publish:\s*(\d+)\s+read,\s*(\d+)\s+published,\s*(\d+)\s+unchanged \(304\),\s*(\d+)\s+superseded,\s*(\d+)\s+failed,\s*(\d+)\s+closed\s*$/.exec(segment.trim());
    if (!match) continue;
    const [read, published, unchanged304, superseded, failed, closed] = match.slice(1).map(Number);
    if ([read, published, unchanged304, superseded, failed, closed].every(value => Number.isSafeInteger(value) && value >= 0)) {
      return { read, published, unchanged304, superseded, failed, closed };
    }
  }
  return null;
}
function metadataObject(event) {
  const raw = event?.metadata;
  if (raw && typeof raw === "object" && !Array.isArray(raw)) return raw;
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch { return null; }
}
function privateNoStore(cacheControl) {
  return typeof cacheControl === "string" && /private/i.test(cacheControl) && /no-store/i.test(cacheControl);
}

/** GET /api/admin/jobs: job-catalog-sync's latest run is terminal, finished and either succeeded or abandoned. */
export function runRecordJobsVerdict({ httpStatus, cacheControl = "", body } = {}) {
  const problems = [];
  const result = {
    status: "failed", httpStatus: Number.isInteger(httpStatus) ? httpStatus : null,
    cacheControl: typeof cacheControl === "string" ? cacheControl : "",
    jobStatus: null, finishedAt: null, windowKey: null, processed: null, failed: null, abandoned: null, overdue: null, problems,
  };
  if (result.httpStatus !== 200) { problems.push(`GET ${ADMIN_JOBS_API} answered ${result.httpStatus ?? "nothing"}`); return result; }
  if (!privateNoStore(result.cacheControl)) problems.push(`${ADMIN_JOBS_API} is not private, no-store`);
  const jobs = Array.isArray(body?.jobs) ? body.jobs : null;
  if (!jobs) { problems.push(`${ADMIN_JOBS_API} answer has no jobs list`); return result; }
  const job = jobs.find(entry => entry?.name === JOB_CATALOG_SYNC_JOB);
  if (!job) { problems.push(`${JOB_CATALOG_SYNC_JOB} is missing from ${ADMIN_JOBS_API}`); return result; }
  result.overdue = job.overdue === true;
  const lastRun = job.lastRun;
  if (!lastRun || typeof lastRun !== "object") { problems.push(`${JOB_CATALOG_SYNC_JOB} has no latest run record`); return result; }
  result.jobStatus = typeof lastRun.status === "string" ? lastRun.status : null;
  result.windowKey = typeof lastRun.windowKey === "string" ? lastRun.windowKey : null;
  result.processed = Number.isInteger(lastRun.processed) && lastRun.processed >= 0 ? lastRun.processed : null;
  result.failed = Number.isInteger(lastRun.failed) && lastRun.failed >= 0 ? lastRun.failed : null;
  result.finishedAt = isoMs(lastRun.finishedAt) !== null ? lastRun.finishedAt : null;
  if (result.jobStatus === "running") problems.push(`${JOB_CATALOG_SYNC_JOB} latest run is still running`);
  else if (result.jobStatus === "succeeded") result.abandoned = false;
  else if (result.jobStatus === "failed") {
    const error = typeof lastRun.error === "string" ? lastRun.error.trim() : "";
    result.abandoned = /^abandoned:/i.test(error);
    if (!result.abandoned) problems.push(`${JOB_CATALOG_SYNC_JOB} latest run failed without an abandoned: error`);
  } else problems.push(`${JOB_CATALOG_SYNC_JOB} latest run status is ${result.jobStatus ?? "unknown"}`);
  if (!result.finishedAt) problems.push(`${JOB_CATALOG_SYNC_JOB} latest run has no finishedAt`);
  if (windowKeyMs(result.windowKey) === null) problems.push(`${JOB_CATALOG_SYNC_JOB} latest run windowKey is invalid`);
  if (result.processed === null || result.failed === null) problems.push(`${JOB_CATALOG_SYNC_JOB} latest run counts are invalid`);
  if (problems.length === 0) result.status = "verified";
  return result;
}

/** GET /api/admin/activity?action=scheduled_job.run_notes: a job-catalog-sync publish: row after the fix window. */
export function runRecordNotesVerdict({
  httpStatus, cacheControl = "", events = [], pagesRead = 0, bounded = false, minWindowKey = RUN_RECORD_MIN_WINDOW,
} = {}) {
  const problems = [];
  const result = {
    status: "failed", httpStatus: Number.isInteger(httpStatus) ? httpStatus : null,
    cacheControl: typeof cacheControl === "string" ? cacheControl : "",
    windowKey: null, publish: null, notesCreatedAt: null,
    pagesRead: Number.isInteger(pagesRead) && pagesRead >= 0 ? pagesRead : 0, bounded: bounded === true, problems,
  };
  if (result.httpStatus !== 200) { problems.push(`GET ${ADMIN_ACTIVITY_API} answered ${result.httpStatus ?? "nothing"}`); return result; }
  if (!privateNoStore(result.cacheControl)) problems.push(`${ADMIN_ACTIVITY_API} is not private, no-store`);
  const minMs = windowKeyMs(minWindowKey);
  const rows = Array.isArray(events) ? events : [];
  const syncRows = rows.filter(event => event?.action === RUN_NOTES_ACTIVITY_ACTION && event?.resourceId === JOB_CATALOG_SYNC_JOB);
  if (syncRows.length === 0) {
    problems.push(`no ${RUN_NOTES_ACTIVITY_ACTION} row for ${JOB_CATALOG_SYNC_JOB} with a publish: line${result.bounded ? ` within ${result.pagesRead} bounded pages` : ""}`);
    return result;
  }
  let sawMetadata = false;
  let sawPublish = false;
  let sawWindowAfter = false;
  for (const event of syncRows) {
    const meta = metadataObject(event);
    if (!meta) continue;
    sawMetadata = true;
    const publish = parsePublishNote(meta.notes);
    if (!publish) continue;
    sawPublish = true;
    const keyMs = windowKeyMs(meta.windowKey);
    if (keyMs === null || minMs === null || keyMs < minMs) continue;
    sawWindowAfter = true;
    result.windowKey = meta.windowKey;
    result.publish = publish;
    result.notesCreatedAt = isoMs(event.createdAt) !== null ? event.createdAt : null;
    break;
  }
  if (!sawMetadata) problems.push(`${JOB_CATALOG_SYNC_JOB} run-notes row metadata is unreadable`);
  else if (!sawPublish) problems.push(`${JOB_CATALOG_SYNC_JOB} run-notes row has no publish: line`);
  else if (!sawWindowAfter) problems.push(`${JOB_CATALOG_SYNC_JOB} run-notes row windowKey is before ${minWindowKey}`);
  if (result.notesCreatedAt === null && problems.length === 0) problems.push(`${JOB_CATALOG_SYNC_JOB} run-notes row has no createdAt`);
  if (problems.length === 0) result.status = "verified";
  return result;
}

/** Every leg and every panel state at every width: only the bounded refusal and a data-dependent demand exclusion may be unproven. */
export function completenessProblems(summary) {
  const problems = [];
  if (!summary?.signIn?.identityVerified) problems.push("admin demo identity not verified");
  if (!isSha(summary?.release?.api) || !isSha(summary?.release?.web)) problems.push("release identity unknown");
  if (summary?.stableRelease !== true) problems.push("release changed during the run");
  if (summary?.failureCode) problems.push(`failure: ${summary.failureCode}`);
  const legs = summary?.legs ?? {};
  const bounded = legs.boundedRefusal;
  if (!bounded) problems.push("boundedRefusal leg missing");
  else if (bounded.status !== "verified" && bounded.status !== "unproven") {
    problems.push(`boundedRefusal: ${bounded.status}${bounded.problems?.length ? ` (${bounded.problems.join("; ")})` : ""}`);
  }
  for (const key of ["registryPreview", "coverage", "jobTech", "runRecord"]) {
    const leg = legs[key];
    if (!leg) problems.push(`${key} leg missing`);
    else if (leg.status !== "verified") problems.push(`${key}: ${leg.status}${leg.problems?.length ? ` (${leg.problems.join("; ")})` : ""}`);
  }
  const demand = legs.demandRanking;
  if (!demand) problems.push("demandRanking leg missing");
  else if (demand.status !== "verified" && demand.status !== "unproven") {
    problems.push(`demandRanking: ${demand.status}${demand.problems?.length ? ` (${demand.problems.join("; ")})` : ""}`);
  } else if (demand.status === "unproven" && !demand.unprovenReason) {
    problems.push("demandRanking: unproven without a reason");
  }
  problems.push(...panelChecksProblems(Array.isArray(summary?.panel?.checks) ? summary.panel.checks : [], "coverage panel"));
  problems.push(...panelChecksProblems(Array.isArray(summary?.demandPanel?.checks) ? summary.demandPanel.checks : [], "demand panel"));
  return problems;
}

const CANONICAL = new URL(ORIGIN);
const samePath = (url, pathname) => {
  try { const parsed = new URL(url); return parsed.origin === CANONICAL.origin && parsed.pathname === pathname; } catch { return false; }
};

async function canonicalRead(target) {
  const response = await fetch(`${ORIGIN}${target}`, { redirect: "manual", signal: AbortSignal.timeout(30_000), headers: { "cache-control": "no-cache" } });
  const body = target.startsWith("/api/") ? await response.json().catch(() => null) : await response.text().catch(() => "");
  return { status: response.status, body };
}

async function releaseOf(read) {
  try {
    const health = await read("/api/health/ready");
    const home = await read("/");
    const web = readGitCommitMeta(home.body);
    if (health.status === 200 && home.status === 200 && health.body?.ok === true && health.body.state === "ready" && isSha(health.body.commitSha) && isSha(web)) {
      return { api: health.body.commitSha, web };
    }
  } catch { /* An unknown release never authorizes sign-in. */ }
  return { api: null, web: null };
}

const fail = (code, detail) => { throw new AdminJobsQaError(code, detail); };

function markdownOf(summary) {
  const legCell = key => {
    const leg = summary.legs[key];
    if (!leg) return "not run";
    return leg.status === "verified" ? "pass" : leg.status === "unproven" ? "unproven" : "FAIL";
  };
  const bounded = summary.legs.boundedRefusal;
  const registry = summary.legs.registryPreview;
  const coverage = summary.legs.coverage;
  const jobtech = summary.legs.jobTech;
  const demand = summary.legs.demandRanking;
  const runRecord = summary.legs.runRecord;
  const panelRows = VIEWPORTS.map(viewport => {
    const cells = PANEL_STATES.map(state => {
      const check = summary.panel.checks.find(entry => entry.viewport === viewport.width && entry.state === state);
      return check?.status === "verified" ? "pass" : check ? "FAIL" : "not run";
    });
    return `| ${viewport.width} | ${cells.join(" | ")} |`;
  });
  const demandPanelRows = VIEWPORTS.map(viewport => {
    const cells = PANEL_STATES.map(state => {
      const check = summary.demandPanel?.checks?.find(entry => entry.viewport === viewport.width && entry.state === state);
      return check?.status === "verified" ? "pass" : check ? "FAIL" : "not run";
    });
    return `| ${viewport.width} | ${cells.join(" | ")} |`;
  });
  return [
    "## Live QA (admin-jobs-readback)",
    "",
    `API ${summary.release.api ?? "unknown"}; web ${summary.release.web ?? "unknown"}. Admin demo identity ${summary.signIn.identityVerified ? "verified" : "NOT verified"}.`,
    "",
    "| Leg | Result | Observed |",
    "|---|---|---|",
    `| Bounded job-source refusal | ${legCell("boundedRefusal")} | status ${bounded?.httpStatus ?? "none"} · code ${bounded?.code ?? "none"} · ${bounded?.elapsedMs ?? "?"} ms of ${BOARD_BOUND_MS} ms · exceeded bound ${bounded?.exceededBound ? "yes" : "no"} · wrote row ${bounded?.wroteRow === false ? "no" : "unknown"} |`,
    `| Registry import preview | ${legCell("registryPreview")} | status ${registry?.httpStatus ?? "none"} · decision ${registry?.decision ?? "none"} · matches ${registry?.matches ?? 0} · Companies House ${registry?.companiesHouse ?? "unknown"} · degraded ${registry?.degraded ?? "unknown"} |`,
    `| Jobs coverage API | ${legCell("coverage")} | status ${coverage?.httpStatus ?? "none"} · catalog ${coverage?.catalogState ?? "unknown"} · most-searched ${coverage?.topSearchedState ?? "unknown"} |`,
    `| JobTech live readback | ${legCell("jobTech")} | company #${jobtech?.companyId ?? "?"}${jobtech?.companyCreated ? " (created)" : " (existing)"} · source #${jobtech?.sourceId ?? "?"}${jobtech?.sourceCreated ? " (created)" : " (existing)"} · results jobs ${jobtech?.resultsJobs ?? 0} · company page jobs ${jobtech?.companyJobs ?? 0} |`,
    `| Admin wish-demand ranking | ${legCell("demandRanking")} | status ${demand?.httpStatus ?? "none"} · ${demand?.cacheControl ?? "cache-control unknown"} · companies ${demand?.companies ?? 0} · listed ${demand?.listedCount ?? 0} (present ${demand?.listedPresentCount ?? 0}, unknown ${demand?.listedUnknownCount ?? 0}) · wished ${demand?.wishedCount ?? "unknown"} · joined wished ${demand?.joinedWishedCount ?? 0} · absent ${demand?.joinedWishedAbsent === true ? "yes" : demand?.joinedWishedAbsent === false ? "no" : "unproven"} |`,
    `| Job-catalog-sync run record | ${legCell("runRecord")} | admin jobs ${runRecord?.httpStatus ?? "none"} · latest ${runRecord?.jobStatus ?? "none"} · finished ${runRecord?.finishedAt ?? "none"} · window ${runRecord?.notesWindowKey ?? runRecord?.windowKey ?? "none"} · publish ${runRecord?.publish ? `${runRecord.publish.read} read, ${runRecord.publish.published} published, ${runRecord.publish.unchanged304} unchanged (304), ${runRecord.publish.superseded} superseded, ${runRecord.publish.failed} failed, ${runRecord.publish.closed} closed` : "missing"} · notes ${runRecord?.notesCreatedAt ?? "none"} · pages ${runRecord?.pagesRead ?? 0}${runRecord?.bounded ? " (bounded)" : ""} |`,
    "",
    "| Width | Jobs ready | Jobs empty (simulated) | Jobs error (simulated) | Jobs retry | Demand ready | Demand empty (simulated) | Demand error (simulated) | Demand retry |",
    "|---|---|---|---|---|---|---|---|---|",
    ...VIEWPORTS.map((viewport, index) => {
      const jobs = panelRows[index]?.replace(/^\| \d+ \| /, "").replace(/ \|$/, "");
      const demandCells = demandPanelRows[index]?.replace(/^\| \d+ \| /, "").replace(/ \|$/, "");
      return `| ${viewport.width} | ${jobs} | ${demandCells} |`;
    }),
    "",
    bounded?.status === "unproven" && bounded?.unprovenReason ? `Bounded refusal recorded unproven: ${bounded.unprovenReason}.` : "",
    demand?.status === "unproven" && demand?.unprovenReason ? `Demand exclusion recorded unproven: ${demand.unprovenReason}.` : "",
    summary.failures.length ? summary.failures.map(value => `- FAIL: ${value}`).join("\n") : "Every leg passed and every panel state passed at every width.",
    "",
    summary.certification,
    "",
  ].filter(line => line !== undefined).join("\n");
}

/** The panel's four states at one width, against the signed-in admin page the context serves. */
export function coveragePanelProver({ outDir = CAPTURE_DIR, persist = writeFile, sanitize = text => sanitizeEvidence(text), checks = [] } = {}) {
  const isCoveragePath = url => samePath(String(url), JOBS_COVERAGE_API);
  const isCoverageRead = (url, method) => method === "GET" && isCoveragePath(url);
  const regionOf = page => page.getByRole("region", { name: JOBS_COVERAGE_TITLE, exact: true });

  const settle = async (page, region, settled) => {
    const deadline = Date.now() + TIMEOUT;
    let text = "";
    for (;;) {
      text = await region.evaluate(element => element.getAttribute("aria-busy") === "true" ? "" : element.textContent ?? "").catch(() => "");
      if (text && settled(text)) return text;
      if (Date.now() > deadline) return text;
      await page.waitForTimeout(SETTLE_MS);
    }
  };

  const tabToButton = async (page, name, limit = 400) => {
    await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); }).catch(() => {});
    for (let index = 0; index < limit; index += 1) {
      await page.keyboard.press("Tab").catch(() => {});
      const active = await page.evaluate(() => {
        const element = document.activeElement;
        return element ? { tag: element.tagName, text: (element.textContent ?? "").replace(/\s+/g, " ").trim() } : null;
      }).catch(() => null);
      if (active?.tag === "BUTTON" && active.text === name) return true;
    }
    return false;
  };

  const gotoAdmin = async page => {
    const response = await page.goto(`${ORIGIN}${PAGE_PATH}`, { waitUntil: "domcontentloaded", timeout: TIMEOUT }).catch(() => null);
    if (response?.status() !== 200 || !samePath(page.url(), PAGE_PATH)) fail("page_load_failed");
  };

  const record = async (page, errors, viewport, state, { problems = [], ...extra } = {}) => {
    const check = {
      viewport: viewport.width, state, status: "failed", simulated: SIMULATED.has(state), signedIn: null,
      horizontalScroll: null, pageErrors: [...errors], capture: null, snapshot: null, problems: [...problems], ...extra,
    };
    checks.push(check);
    const region = regionOf(page);
    const shown = await region.first().isVisible().catch(() => false);
    if (!shown) { check.problems.push("the Jobs coverage panel is missing"); return check; }
    const promptCount = await page.getByText(ADMIN_SIGN_IN_PROMPT).count().catch(() => 0);
    check.signedIn = promptCount === 0;
    if (!check.signedIn) check.problems.push("the page shows the administrator sign-in prompt");
    const bounds = await page.evaluate(() => ({ innerWidth: window.innerWidth, documentWidth: document.documentElement.scrollWidth, bodyWidth: document.body.scrollWidth })).catch(() => null);
    check.horizontalScroll = bounds ? bounds.documentWidth > bounds.innerWidth || bounds.bodyWidth > bounds.innerWidth : null;
    if (check.horizontalScroll !== false) check.problems.push("the page scrolls horizontally");
    if (check.pageErrors.length) check.problems.push(`page error: ${check.pageErrors[0]}`);
    const snapshot = await region.first().ariaSnapshot({ timeout: TIMEOUT }).catch(() => "");
    check.problems.push(...screenReaderProblems(snapshot));
    const name = `coverage-${state}-${viewport.width}`;
    try {
      await region.first().screenshot({ path: path.join(outDir, `${name}.png`), timeout: TIMEOUT, animations: "disabled" });
      check.capture = `${name}.png`;
      await persist(path.join(outDir, `${name}.yml`), sanitize(snapshot));
      check.snapshot = `${name}.yml`;
    } catch {
      check.problems.push("capture failed");
    }
    if (!check.problems.length) check.status = "verified";
    return check;
  };

  const runViewport = async (context, viewport) => {
    const open = async () => {
      const page = await context.newPage();
      await page.setViewportSize(viewport);
      const errors = [];
      page.on("pageerror", error => errors.push(sanitize(error?.message ?? String(error))));
      return { page, errors };
    };
    let liveReport = null;

    // ready: the live answer, held briefly so the honest loading state is observed first.
    const ready = await open();
    try {
      await ready.page.route(url => isCoveragePath(url), async route => {
        if (route.request().method() !== "GET") return route.continue().catch(() => {});
        await new Promise(resolve => setTimeout(resolve, LOADING_HOLD_MS));
        await route.continue().catch(() => {});
      });
      const responseWait = ready.page.waitForResponse(response => isCoverageRead(response.url(), response.request().method()), { timeout: TIMEOUT }).catch(() => null);
      await gotoAdmin(ready.page);
      const region = regionOf(ready.page);
      await region.first().waitFor({ state: "visible", timeout: TIMEOUT }).catch(() => {});
      let loadingSeen = false;
      const holdDeadline = Date.now() + LOADING_HOLD_MS;
      while (Date.now() < holdDeadline) {
        const busy = await region.first().evaluate(element => element.getAttribute("aria-busy") === "true" || (element.textContent ?? "").includes(COVERAGE_LOADING)).catch(() => false);
        if (busy) { loadingSeen = true; break; }
        await ready.page.waitForTimeout(100);
      }
      const response = await responseWait;
      const problems = [];
      if (response?.status() !== 200) problems.push(`the jobs coverage read answered ${response?.status() ?? "nothing"}`);
      else {
        const parsed = coverageReportSchema.safeParse(await response.json().catch(() => null));
        if (!parsed.success) problems.push("the live report failed the jobs coverage schema");
        else liveReport = parsed.data;
      }
      const readyText = await settle(ready.page, region.first(), text => squash(text).includes(squash("Open jobs")) || squash(text).includes(squash(COVERAGE_UNAVAILABLE_CATALOG)) || squash(text).includes(squash(COVERAGE_LOAD_FAILED)));
      const figureProblems = liveReport ? coveragePanelProblems(readyText, liveReport) : [];
      problems.push(...figureProblems);
      if (!loadingSeen) problems.push("the loading state was not observed while the read was held");
      const reachable = await tabToButton(ready.page, RECHECK_LABEL);
      if (!reachable) problems.push("the Recheck coverage button was not reachable by keyboard");
      await record(ready.page, ready.errors, viewport, "ready", { problems, figuresMatch: Boolean(liveReport) && figureProblems.length === 0, keyboardReachable: reachable });
    } finally {
      await ready.page.close().catch(() => {});
    }

    // empty (simulated in this browser only): a zero report reads as nothing yet, never as invented zeroes.
    const empty = await open();
    try {
      const emptyReport = emptyCoverageReport(liveReport ?? FALLBACK_REPORT);
      await empty.page.route(url => isCoveragePath(url), route => {
        if (route.request().method() !== "GET") return route.continue().catch(() => {});
        return route.fulfill({ status: 200, contentType: "application/json", headers: { "cache-control": "private, no-store" }, body: JSON.stringify(emptyReport) }).catch(() => {});
      });
      await gotoAdmin(empty.page);
      const region = regionOf(empty.page);
      await region.first().waitFor({ state: "visible", timeout: TIMEOUT }).catch(() => {});
      const text = await settle(empty.page, region.first(), value => squash(value).includes(squash(COVERAGE_NO_OPEN_JOBS)) || squash(value).includes(squash(COVERAGE_LOAD_FAILED)) || squash(value).includes(squash(COVERAGE_ACCESS_DENIED)));
      const problems = coveragePanelProblems(text, emptyReport);
      if (!squash(text).includes(squash(COVERAGE_NO_OPEN_JOBS))) problems.push("the panel did not show the empty catalog sentence");
      await record(empty.page, empty.errors, viewport, "empty", { problems, figuresMatch: coveragePanelProblems(text, emptyReport).length === 0 });
    } finally {
      await empty.page.close().catch(() => {});
    }

    // error (simulated in this browser only): a failed read shows the network sentence, never stale or zero figures;
    // retry: Recheck coverage, activated by keyboard, reads the live answer and the panel recovers.
    const failed = await open();
    try {
      const refuse = url => isCoveragePath(url);
      await failed.page.route(refuse, route => route.request().method() === "GET" ? route.abort("failed").catch(() => {}) : route.continue().catch(() => {}));
      await gotoAdmin(failed.page);
      const region = regionOf(failed.page);
      await region.first().waitFor({ state: "visible", timeout: TIMEOUT }).catch(() => {});
      const errorText = await settle(failed.page, region.first(), value => squash(value).includes(squash(COVERAGE_NETWORK_ERROR)) || squash(value).includes(squash(COVERAGE_LOAD_FAILED)) || squash(value).includes(squash(COVERAGE_ACCESS_DENIED)));
      const errorProblems = [];
      if (!squash(errorText).includes(squash(COVERAGE_NETWORK_ERROR))) errorProblems.push("the failed read did not show the network error sentence");
      if (squash(errorText).includes(squash("Open jobs"))) errorProblems.push("figures are shown after a failed read");
      await record(failed.page, failed.errors, viewport, "error", { problems: errorProblems });
      await failed.page.unroute(refuse);
      const retryWait = failed.page.waitForResponse(response => isCoverageRead(response.url(), response.request().method()), { timeout: TIMEOUT }).catch(() => null);
      const reachable = await tabToButton(failed.page, RECHECK_LABEL);
      if (reachable) await failed.page.keyboard.press("Enter").catch(() => {});
      const response = reachable ? await retryWait : null;
      const retryProblems = [];
      if (!reachable) retryProblems.push("the Recheck coverage button was not reachable by keyboard");
      if (response?.status() !== 200) retryProblems.push(`the retry read answered ${response?.status() ?? "nothing"}`);
      let retried = null;
      if (response?.status() === 200) {
        const parsed = coverageReportSchema.safeParse(await response.json().catch(() => null));
        if (parsed.success) retried = parsed.data;
        else retryProblems.push("the retried report failed the jobs coverage schema");
      }
      const retryText = await settle(failed.page, region.first(), value => squash(value).includes(squash("Open jobs")) || squash(value).includes(squash(COVERAGE_UNAVAILABLE_CATALOG)));
      const retryFigureProblems = retried ? coveragePanelProblems(retryText, retried) : [];
      retryProblems.push(...retryFigureProblems);
      await record(failed.page, failed.errors, viewport, "retry", { problems: retryProblems, keyboardActivated: reachable, figuresMatch: Boolean(retried) && retryFigureProblems.length === 0 });
    } finally {
      await failed.page.close().catch(() => {});
    }
  };

  return { runViewport };
}

/** The wish-demand panel's four states at one width, against the signed-in /admin/flow-health page. */
export function demandPanelProver({ outDir = CAPTURE_DIR, persist = writeFile, sanitize = text => sanitizeEvidence(text), checks = [] } = {}) {
  const isDemandPath = url => samePath(String(url), COMPANY_REFERRAL_DEMAND_API);
  const isDemandRead = (url, method) => method === "GET" && isDemandPath(url);
  const regionOf = page => page.getByRole("region", { name: COMPANY_REFERRAL_DEMAND_TITLE, exact: true });

  const settle = async (page, region, settled) => {
    const deadline = Date.now() + TIMEOUT;
    let text = "";
    for (;;) {
      text = await region.evaluate(element => element.getAttribute("aria-busy") === "true" ? "" : element.textContent ?? "").catch(() => "");
      if (text && settled(text)) return text;
      if (Date.now() > deadline) return text;
      await page.waitForTimeout(SETTLE_MS);
    }
  };

  const tabTo = async (page, match, limit = 400) => {
    await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); }).catch(() => {});
    for (let index = 0; index < limit; index += 1) {
      await page.keyboard.press("Tab").catch(() => {});
      const active = await page.evaluate(() => {
        const element = document.activeElement;
        return element ? { tag: element.tagName, text: (element.textContent ?? "").replace(/\s+/g, " ").trim() } : null;
      }).catch(() => null);
      if (active && match(active)) return true;
    }
    return false;
  };

  const gotoFlowHealth = async page => {
    const response = await page.goto(`${ORIGIN}${DEMAND_PAGE_PATH}`, { waitUntil: "domcontentloaded", timeout: TIMEOUT }).catch(() => null);
    if (response?.status() !== 200 || !samePath(page.url(), DEMAND_PAGE_PATH)) fail("page_load_failed");
  };

  const record = async (page, errors, viewport, state, { problems = [], ...extra } = {}) => {
    const check = {
      viewport: viewport.width, state, status: "failed", simulated: SIMULATED.has(state), signedIn: null,
      horizontalScroll: null, pageErrors: [...errors], capture: null, snapshot: null, problems: [...problems], ...extra,
    };
    checks.push(check);
    const region = regionOf(page);
    const shown = await region.first().isVisible().catch(() => false);
    if (!shown) { check.problems.push("the demand panel is missing"); return check; }
    const promptCount = await page.getByText(ADMIN_SIGN_IN_PROMPT).count().catch(() => 0);
    check.signedIn = promptCount === 0;
    if (!check.signedIn) check.problems.push("the page shows the administrator sign-in prompt");
    const bounds = await page.evaluate(() => ({ innerWidth: window.innerWidth, documentWidth: document.documentElement.scrollWidth, bodyWidth: document.body.scrollWidth })).catch(() => null);
    check.horizontalScroll = bounds ? bounds.documentWidth > bounds.innerWidth || bounds.bodyWidth > bounds.innerWidth : null;
    if (check.horizontalScroll !== false) check.problems.push("the page scrolls horizontally");
    if (check.pageErrors.length) check.problems.push(`page error: ${check.pageErrors[0]}`);
    const snapshot = await region.first().ariaSnapshot({ timeout: TIMEOUT }).catch(() => "");
    if (!String(snapshot).includes(COMPANY_REFERRAL_DEMAND_TITLE)) check.problems.push("the demand panel region is missing from the accessibility tree");
    const name = `demand-${state}-${viewport.width}`;
    try {
      await region.first().screenshot({ path: path.join(outDir, `${name}.png`), timeout: TIMEOUT, animations: "disabled" });
      check.capture = `${name}.png`;
      await persist(path.join(outDir, `${name}.yml`), sanitize(snapshot));
      check.snapshot = `${name}.yml`;
    } catch {
      check.problems.push("capture failed");
    }
    if (!check.problems.length) check.status = "verified";
    return check;
  };

  const runViewport = async (context, viewport) => {
    const open = async () => {
      const page = await context.newPage();
      await page.setViewportSize(viewport);
      const errors = [];
      page.on("pageerror", error => errors.push(sanitize(error?.message ?? String(error))));
      return { page, errors };
    };
    let liveReport = null;

    // ready: the live answer, held briefly so the honest loading state is observed first.
    const ready = await open();
    try {
      await ready.page.route(url => isDemandPath(url), async route => {
        if (route.request().method() !== "GET") return route.continue().catch(() => {});
        await new Promise(resolve => setTimeout(resolve, LOADING_HOLD_MS));
        await route.continue().catch(() => {});
      });
      const responseWait = ready.page.waitForResponse(response => isDemandRead(response.url(), response.request().method()), { timeout: TIMEOUT }).catch(() => null);
      await gotoFlowHealth(ready.page);
      const region = regionOf(ready.page);
      await region.first().waitFor({ state: "visible", timeout: TIMEOUT }).catch(() => {});
      let loadingSeen = false;
      const holdDeadline = Date.now() + LOADING_HOLD_MS;
      while (Date.now() < holdDeadline) {
        const busy = await region.first().evaluate((element, loading) => element.getAttribute("aria-busy") === "true" || (element.textContent ?? "").includes(loading), DEMAND_LOADING).catch(() => false);
        if (busy) { loadingSeen = true; break; }
        await ready.page.waitForTimeout(100);
      }
      const response = await responseWait;
      const problems = [];
      if (response?.status() !== 200) problems.push(`the company referral demand read answered ${response?.status() ?? "nothing"}`);
      else {
        const parsed = demandResponseSchema.safeParse(await response.json().catch(() => null));
        if (!parsed.success) problems.push("the live demand answer failed the strict schema");
        else liveReport = parsed.data;
      }
      const readyText = await settle(ready.page, region.first(), text => !squash(text).includes(squash(DEMAND_LOADING)) && (squash(text).includes(squash(DEMAND_EMPTY)) || squash(text).includes(squash(DEMAND_LEAVES_NOTE)) || squash(text).includes(squash(DEMAND_UNAVAILABLE))));
      const panelProblems = liveReport ? demandPanelProblems(readyText, liveReport) : [];
      problems.push(...panelProblems);
      if (!loadingSeen) problems.push("the loading state was not observed while the read was held");
      let reachable = true;
      if (liveReport && liveReport.companies.length > 0) {
        const links = await region.first().getByRole("link").allTextContents().catch(() => []);
        if (JSON.stringify(links.map(value => value.trim())) !== JSON.stringify(liveReport.companies.map(row => row.companySlug))) problems.push("the panel links do not match the API rows in order");
        reachable = await tabTo(ready.page, active => active.tag === "A" && active.text === liveReport.companies[0].companySlug);
        if (!reachable) problems.push("the first demand row link was not reachable by keyboard");
      }
      await record(ready.page, ready.errors, viewport, "ready", { problems, figuresMatch: Boolean(liveReport) && panelProblems.length === 0, keyboardReachable: reachable });
    } finally {
      await ready.page.close().catch(() => {});
    }

    // empty (simulated in this browser only): an empty ranking reads as nothing asked yet, never as zeroes.
    const empty = await open();
    try {
      await empty.page.route(url => isDemandPath(url), route => {
        if (route.request().method() !== "GET") return route.continue().catch(() => {});
        return route.fulfill({ status: 200, contentType: "application/json", headers: { "cache-control": "private, no-store" }, body: JSON.stringify({ companies: [] }) }).catch(() => {});
      });
      await gotoFlowHealth(empty.page);
      const region = regionOf(empty.page);
      await region.first().waitFor({ state: "visible", timeout: TIMEOUT }).catch(() => {});
      const text = await settle(empty.page, region.first(), value => squash(value).includes(squash(DEMAND_EMPTY)) || squash(value).includes(squash(DEMAND_UNAVAILABLE)));
      const problems = demandPanelProblems(text, { companies: [] });
      const links = await region.first().getByRole("link").allTextContents().catch(() => []);
      if (links.length) problems.push("the empty panel shows company rows");
      await record(empty.page, empty.errors, viewport, "empty", { problems, figuresMatch: demandPanelProblems(text, { companies: [] }).length === 0 });
    } finally {
      await empty.page.close().catch(() => {});
    }

    // error (simulated in this browser only): a failed read shows the unavailable sentence and a retry, never rows or zeroes;
    // retry: Reload company referral demand, activated by keyboard, reads the live answer and the panel recovers.
    const failed = await open();
    try {
      const refuse = url => isDemandPath(url);
      await failed.page.route(refuse, route => route.request().method() === "GET" ? route.abort("failed").catch(() => {}) : route.continue().catch(() => {}));
      await gotoFlowHealth(failed.page);
      const region = regionOf(failed.page);
      await region.first().waitFor({ state: "visible", timeout: TIMEOUT }).catch(() => {});
      const errorText = await settle(failed.page, region.first(), value => squash(value).includes(squash(DEMAND_UNAVAILABLE)) || squash(value).includes(squash(DEMAND_EMPTY)));
      const errorProblems = [];
      if (!squash(errorText).includes(squash(DEMAND_UNAVAILABLE))) errorProblems.push("the failed read did not show the unavailable sentence");
      if (squash(errorText).includes(squash(DEMAND_LEAVES_NOTE))) errorProblems.push("rows are shown after a failed read");
      await record(failed.page, failed.errors, viewport, "error", { problems: errorProblems });
      await failed.page.unroute(refuse);
      const retryWait = failed.page.waitForResponse(response => isDemandRead(response.url(), response.request().method()), { timeout: TIMEOUT }).catch(() => null);
      const reachable = await tabTo(failed.page, active => active.tag === "BUTTON" && active.text === DEMAND_RETRY_LABEL);
      if (reachable) await failed.page.keyboard.press("Enter").catch(() => {});
      const response = reachable ? await retryWait : null;
      const retryProblems = [];
      if (!reachable) retryProblems.push(`the ${DEMAND_RETRY_LABEL} button was not reachable by keyboard`);
      if (response?.status() !== 200) retryProblems.push(`the retry read answered ${response?.status() ?? "nothing"}`);
      let retried = null;
      if (response?.status() === 200) {
        const parsed = demandResponseSchema.safeParse(await response.json().catch(() => null));
        if (parsed.success) retried = parsed.data;
        else retryProblems.push("the retried demand answer failed the strict schema");
      }
      const retryText = await settle(failed.page, region.first(), value => squash(value).includes(squash(DEMAND_EMPTY)) || squash(value).includes(squash(DEMAND_LEAVES_NOTE)) || squash(value).includes(squash(DEMAND_UNAVAILABLE)));
      const retryFigureProblems = retried ? demandPanelProblems(retryText, retried) : [];
      retryProblems.push(...retryFigureProblems);
      await record(failed.page, failed.errors, viewport, "retry", { problems: retryProblems, keyboardActivated: reachable, figuresMatch: Boolean(retried) && retryFigureProblems.length === 0 });
    } finally {
      await failed.page.close().catch(() => {});
    }
  };

  return { runViewport };
}

async function apiJson(context, method, pathname, { body, timeout = TIMEOUT } = {}) {
  const url = `${ORIGIN}${pathname}`;
  try {
    const response = method === "POST"
      ? await context.request.post(url, { timeout, maxRedirects: 0, failOnStatusCode: false, data: body })
      : await context.request.get(url, { timeout, maxRedirects: 0, failOnStatusCode: false });
    return { status: response.status(), body: await response.json().catch(() => null), headers: response.headers() };
  } catch {
    return { status: null, body: null, headers: {} };
  }
}

async function boundedRefusalLeg(context) {
  const { companySlug, provider, boardToken } = SLOW_BOARD;
  const before = await apiJson(context, "GET", `${JOB_SOURCES_API}?slug=${encodeURIComponent(companySlug)}&limit=200`);
  const started = performance.now();
  const posted = await apiJson(context, "POST", JOB_SOURCES_API, { body: SLOW_BOARD, timeout: BOARD_BOUND_MS + BOARD_NETWORK_ALLOWANCE_MS + 30_000 });
  const elapsedMs = performance.now() - started;
  const after = await apiJson(context, "GET", `${JOB_SOURCES_API}?slug=${encodeURIComponent(companySlug)}&limit=200`);
  const afterSources = Array.isArray(after.body?.sources) ? after.body.sources : [];
  const wroteRow = after.status === 200 ? afterSources.some(source => source?.provider === provider && source?.boardToken === boardToken) : null;
  const verdict = boundedRefusalVerdict({ httpStatus: posted.status ?? 0, code: posted.body?.code ?? null, error: posted.body?.error ?? "", elapsedMs, wroteRow });
  if (after.status !== 200) verdict.problems.push(`the no-write check answered ${after.status ?? "nothing"}`);
  if (verdict.problems.length === 0 && after.status !== 200) verdict.status = "failed";
  return {
    ...verdict, httpStatus: posted.status ?? null, code: posted.body?.code ?? null, wroteRow,
    companySlug, provider,
    matchesBefore: Array.isArray(before.body?.sources) ? before.body.sources.length : null,
    matchesAfter: after.status === 200 ? afterSources.length : null,
  };
}

async function registryPreviewLeg(context) {
  const posted = await apiJson(context, "POST", COMPANY_IMPORT_API, { body: { rows: [REGISTRY_PREVIEW_ROW], apply: false } });
  return registryPreviewVerdict({ httpStatus: posted.status ?? 0, plan: posted.body?.plan ?? null });
}

async function coverageLeg(context) {
  const got = await apiJson(context, "GET", JOBS_COVERAGE_API);
  if (got.status !== 200) return { status: "failed", httpStatus: got.status ?? null, catalogState: null, topSearchedState: null, problems: [`expected 200, saw ${got.status ?? "no answer"}`] };
  const parsed = coverageReportSchema.safeParse(got.body);
  if (!parsed.success) return { status: "failed", httpStatus: 200, catalogState: null, topSearchedState: null, problems: ["the report failed the jobs coverage schema"] };
  return { status: "verified", httpStatus: 200, catalogState: parsed.data.catalog.state, topSearchedState: parsed.data.topSearched.state, problems: [] };
}

async function findAdminCompany(context, employer, slug) {
  const listed = await apiJson(context, "GET", `${ADMIN_COMPANIES_API}?q=${encodeURIComponent(employer)}`);
  const rows = Array.isArray(listed.body?.companies) ? listed.body.companies : [];
  return rows.find(company => company?.slug === slug && Number.isInteger(company?.id)) ?? null;
}

async function jobTechLeg(context) {
  const employer = JOBTECH_EMPLOYER;
  const slug = JOBTECH_COMPANY.slug;

  let companyStatus = null;
  let companyId = null;
  const existing = await findAdminCompany(context, employer, slug);
  if (existing) {
    companyStatus = 200;
    companyId = existing.id;
  } else {
    const created = await apiJson(context, "POST", ADMIN_COMPANIES_API, { body: JOBTECH_COMPANY });
    if (created.status === 201 && Number.isInteger(created.body?.company?.id)) {
      companyStatus = 201;
      companyId = created.body.company.id;
    } else {
      const raced = created.status === 409 || created.status === 400 ? await findAdminCompany(context, employer, slug) : null;
      companyStatus = raced ? 200 : (created.status ?? null);
      companyId = raced ? raced.id : null;
    }
  }

  const sourceBody = { companySlug: slug, provider: JOBTECH_SOURCE.provider, boardToken: JOBTECH_SOURCE.boardToken, evidenceUrl: JOBTECH_SOURCE.evidenceUrl };
  const postedSource = await apiJson(context, "POST", JOB_SOURCES_API, { body: sourceBody, timeout: 120_000 });
  const sourceStatus = postedSource.status ?? null;
  const sourceCode = postedSource.body?.code ?? null;
  let sourceId = null;
  if (sourceStatus === 201 && Number.isInteger(postedSource.body?.source?.id)) sourceId = postedSource.body.source.id;
  else if (sourceStatus === 409 && sourceCode === "already_registered" && Number.isInteger(postedSource.body?.sourceId)) sourceId = postedSource.body.sourceId;
  if (sourceId === null && (sourceStatus === 201 || sourceStatus === 409)) {
    const listed = await apiJson(context, "GET", `${JOB_SOURCES_API}?slug=${encodeURIComponent(slug)}&limit=200`);
    const sources = Array.isArray(listed.body?.sources) ? listed.body.sources : [];
    const row = sources.find(source => source?.provider === JOBTECH_SOURCE.provider && source?.boardToken === JOBTECH_SOURCE.boardToken);
    if (row && Number.isInteger(row.id)) sourceId = row.id;
  }

  const resultsPath = `${JOBS_RESULTS_API}?q=${encodeURIComponent(employer)}`;
  const companyJobsPath = `${COMPANY_PAGE_API}/${slug}/jobs`;
  const companyPagePath = `${COMPANY_PAGE_API}/${slug}`;
  const deadline = Date.now() + READBACK_WAIT_MS;
  let results = { status: null, body: null };
  let companyJobs = { status: null, body: null };
  let companyPage = { status: null, body: null };
  for (;;) {
    results = await apiJson(context, "GET", resultsPath);
    companyJobs = await apiJson(context, "GET", companyJobsPath);
    companyPage = await apiJson(context, "GET", companyPagePath);
    const jobs = Array.isArray(results.body?.jobs) ? results.body.jobs : [];
    const pageJobs = Array.isArray(companyJobs.body?.jobs) ? companyJobs.body.jobs : [];
    if (results.status === 200 && jobs.some(job => job?.companySlug === slug) && companyJobs.status === 200 && pageJobs.length > 0) break;
    if (Date.now() > deadline) break;
    await new Promise(resolve => setTimeout(resolve, READBACK_POLL_MS));
  }
  return jobTechVerdict({
    companyStatus, companyId, sourceStatus, sourceCode, sourceId,
    resultsStatus: results.status, results: results.body,
    companyJobsStatus: companyJobs.status, companyJobs: companyJobs.body,
    companyPageStatus: companyPage.status, companyPage: companyPage.body,
  });
}

async function wishDemandSlugs(context) {
  const slugs = new Set();
  let before = null;
  for (let page = 0; page < 10; page += 1) {
    const query = `?action=${encodeURIComponent(DEMAND_ACTIVITY_ACTION)}&limit=250${before ? `&before=${before}` : ""}`;
    const got = await apiJson(context, "GET", `${ADMIN_ACTIVITY_API}${query}`);
    if (got.status !== 200) return { slugs: null, status: got.status ?? null };
    const events = Array.isArray(got.body?.events) ? got.body.events : [];
    for (const event of events) {
      if (typeof event?.action === "string" && event.action !== DEMAND_ACTIVITY_ACTION) continue;
      if (typeof event?.resourceId === "string" && event.resourceId.trim()) slugs.add(event.resourceId.trim().toLowerCase());
    }
    const next = got.body?.nextBefore;
    if (events.length === 0 || !Number.isInteger(next) || next <= 0 || next === before) break;
    before = next;
  }
  return { slugs: Array.from(slugs), status: 200 };
}

async function publicCompanyPresence(context, slug) {
  const got = await apiJson(context, "GET", `${COMPANY_PAGE_API}/${encodeURIComponent(slug)}`);
  if (got.status === 200) {
    const presence = got.body?.company?.referrerPresence;
    return presence === "present" || presence === "none" ? presence : "unknown";
  }
  if (got.status === 404) return "none";
  return "unknown";
}

async function demandRankingLeg(context) {
  const got = await apiJson(context, "GET", COMPANY_REFERRAL_DEMAND_API);
  const cacheControl = got.headers?.["cache-control"] ?? "";
  const api = demandApiVerdict({ httpStatus: got.status ?? 0, cacheControl, body: got.body });
  if (api.status !== "verified") {
    return {
      ...api, listedCount: 0, listedPresentCount: 0, listedUnknownCount: 0,
      wishedCount: 0, joinedWishedCount: 0, joinedWishedAbsent: null,
    };
  }
  const listedSlugs = (got.body?.companies ?? []).map(row => String(row.companySlug ?? "").trim().toLowerCase()).filter(Boolean);
  const activity = await wishDemandSlugs(context);
  const wishedSlugs = activity.slugs ?? [];
  const presence = {};
  const unique = Array.from(new Set([...listedSlugs, ...wishedSlugs]));
  await Promise.all(unique.map(async slug => {
    presence[slug] = await publicCompanyPresence(context, slug);
  }));
  const exclusion = demandExclusionVerdict({ listedSlugs, wishedSlugs, presence });
  const problems = [...api.problems, ...exclusion.problems];
  if (activity.slugs === null) {
    const listedProblems = exclusion.problems.filter(problem => !problem.includes("wished company") && !problem.includes("wished compan"));
    const status = listedProblems.length > 0 || exclusion.listedPresentCount > 0 || exclusion.listedUnknownCount > 0 ? "failed" : "unproven";
    return {
      httpStatus: api.httpStatus, cacheControl: api.cacheControl, companies: api.companies,
      ...exclusion, status, wishedCount: null, joinedWishedCount: 0, joinedWishedAbsent: null,
      problems: [...api.problems, ...listedProblems],
      ...(status === "unproven" ? { unprovenReason: `the wished-company list could not be read (status ${activity.status ?? "none"}); listed companies all show no joined verified employee` } : {}),
    };
  }
  return { ...api, ...exclusion, problems };
}

async function runRecordLeg(context) {
  const jobs = await apiJson(context, "GET", ADMIN_JOBS_API);
  const jobsVerdict = runRecordJobsVerdict({ httpStatus: jobs.status ?? 0, cacheControl: jobs.headers?.["cache-control"] ?? "", body: jobs.body });
  const events = [];
  let before = null;
  let notesStatus = null;
  let notesCacheControl = "";
  let pagesRead = 0;
  let bounded = false;
  for (let page = 0; page < RUN_NOTES_MAX_PAGES; page += 1) {
    const query = `?action=${encodeURIComponent(RUN_NOTES_ACTIVITY_ACTION)}&limit=${RUN_NOTES_PAGE_LIMIT}${before ? `&before=${before}` : ""}`;
    const got = await apiJson(context, "GET", `${ADMIN_ACTIVITY_API}${query}`);
    notesStatus = got.status ?? null;
    notesCacheControl = got.headers?.["cache-control"] ?? "";
    if (got.status !== 200) break;
    pagesRead += 1;
    const pageEvents = Array.isArray(got.body?.events) ? got.body.events : [];
    events.push(...pageEvents);
    const next = got.body?.nextBefore;
    if (pageEvents.length === 0 || !Number.isInteger(next) || next <= 0 || next === before) break;
    if (page + 1 >= RUN_NOTES_MAX_PAGES) { bounded = true; break; }
    before = next;
  }
  const notesVerdict = runRecordNotesVerdict({ httpStatus: notesStatus ?? 0, cacheControl: notesCacheControl, events, pagesRead, bounded });
  const problems = [...jobsVerdict.problems, ...notesVerdict.problems];
  return {
    status: problems.length === 0 ? "verified" : "failed",
    httpStatus: jobsVerdict.httpStatus, cacheControl: jobsVerdict.cacheControl,
    jobStatus: jobsVerdict.jobStatus, finishedAt: jobsVerdict.finishedAt, windowKey: jobsVerdict.windowKey,
    processed: jobsVerdict.processed, failed: jobsVerdict.failed, abandoned: jobsVerdict.abandoned, overdue: jobsVerdict.overdue,
    notesHttpStatus: notesVerdict.httpStatus, notesCacheControl: notesVerdict.cacheControl,
    notesWindowKey: notesVerdict.windowKey, publish: notesVerdict.publish, notesCreatedAt: notesVerdict.notesCreatedAt,
    pagesRead: notesVerdict.pagesRead, bounded: notesVerdict.bounded, problems,
  };
}

export async function runAdminJobsQa({
  env = process.env,
  launch = async () => (await import("playwright")).chromium.launch(),
  read = canonicalRead,
  outDir = CAPTURE_DIR,
  persist = writeFile,
  makeDir = mkdir,
  appendSummary = async () => {},
  setOutput = async () => {},
} = {}) {
  let password = "";
  const sanitize = text => sanitizeEvidence(text, password ? [password] : []);
  const summary = {
    origin: ORIGIN,
    mode: MODE,
    release: { api: null, web: null },
    stableRelease: false,
    signIn: { ok: false, identityVerified: false, status: null },
    legs: {},
    panel: { checks: [] },
    demandPanel: { checks: [] },
    failureCode: null,
    failures: [],
    certification: "Manual-dispatch Live QA proof as the fixed QA admin demo: bounded job-source refusal (422 board_unproven inside the 20 s bound, nothing written), registry import preview (registryMatches and the Companies House state), the jobs coverage API and the signed-in /admin Jobs coverage panel at 1280, 390 and 320 in its ready, simulated empty, simulated error and retry states, the JobTech live readback, the admin wish-demand ranking readback (GET /api/admin/company-referral-demand, the signed-in /admin/flow-health demand panel at 1280, 390 and 320 in its four states, and the D-36000000 joined-employee exclusion cross-checked against the public company read), and the D-707/#7519 job-catalog-sync run-record readback (GET /api/admin/jobs latest run terminal and GET /api/admin/activity action=scheduled_job.run_notes publish: counts after the fix window). The JobTech company and source rows are real production directory rows left in place. Captures show the panel alone and are redacted.",
  };
  let browser;
  try {
    if (env.GITHUB_ACTIONS !== "true" || env.GITHUB_EVENT_NAME !== "workflow_dispatch") fail("invalid_dispatch_context");
    password = adminJobsConfig(env).adminPassword;
    summary.release = await releaseOf(read);
    if (!summary.release.api || !summary.release.web) fail("release_unavailable");
    await makeDir(outDir, { recursive: true });
    browser = await launch();
    const context = await browser.newContext({ viewport: VIEWPORTS[0], serviceWorkers: "block" });
    await context.route("**/*", route => {
      const request = route.request();
      return allowedBrowserRequest({ method: request.method(), url: request.url() }) ? route.continue() : route.abort("blockedbyclient");
    });
    const reply = await context.request.post(`${ORIGIN}${SIGN_IN_API}`, { timeout: TIMEOUT, maxRedirects: 0, failOnStatusCode: false, data: { email: ADMIN_EMAIL, password } }).catch(() => null);
    summary.signIn.status = reply ? reply.status() : null;
    if (reply?.status() !== 200) fail("sign_in_rejected");
    summary.signIn.ok = true;
    const me = await context.request.get(`${ORIGIN}/api/trpc/auth.me`, { timeout: TIMEOUT, failOnStatusCode: false }).catch(() => null);
    const identity = me?.status() === 200 ? adminIdentityProblem(trpcJson(await me.json().catch(() => null))) : "auth.me failed";
    if (identity) fail("identity_unverified");
    summary.signIn.identityVerified = true;

    for (const [key, run] of [
      ["boundedRefusal", () => boundedRefusalLeg(context)],
      ["registryPreview", () => registryPreviewLeg(context)],
      ["coverage", () => coverageLeg(context)],
      ["jobTech", () => jobTechLeg(context)],
      ["demandRanking", () => demandRankingLeg(context)],
      ["runRecord", () => runRecordLeg(context)],
    ]) {
      try { summary.legs[key] = await run(); }
      catch (error) { summary.legs[key] = { status: "failed", problems: [sanitize(error?.message ?? String(error))] }; }
    }

    const prover = coveragePanelProver({ outDir, persist, sanitize: text => sanitize(text), checks: summary.panel.checks });
    for (const viewport of VIEWPORTS) {
      try { await prover.runViewport(context, viewport); }
      catch (error) {
        const code = error instanceof AdminJobsQaError ? error.code : "journey_failed";
        summary.failureCode ??= code;
        for (const state of PANEL_STATES) {
          if (!summary.panel.checks.some(check => check.viewport === viewport.width && check.state === state)) {
            summary.panel.checks.push({
              viewport: viewport.width, state, status: "not_run", simulated: SIMULATED.has(state), signedIn: null,
              horizontalScroll: null, pageErrors: [], capture: null, snapshot: null, problems: [sanitize(error?.message ?? code)],
            });
          }
        }
      }
    }

    const demandProver = demandPanelProver({ outDir, persist, sanitize: text => sanitize(text), checks: summary.demandPanel.checks });
    for (const viewport of VIEWPORTS) {
      try { await demandProver.runViewport(context, viewport); }
      catch (error) {
        const code = error instanceof AdminJobsQaError ? error.code : "journey_failed";
        summary.failureCode ??= code;
        for (const state of PANEL_STATES) {
          if (!summary.demandPanel.checks.some(check => check.viewport === viewport.width && check.state === state)) {
            summary.demandPanel.checks.push({
              viewport: viewport.width, state, status: "not_run", simulated: SIMULATED.has(state), signedIn: null,
              horizontalScroll: null, pageErrors: [], capture: null, snapshot: null, problems: [sanitize(error?.message ?? code)],
            });
          }
        }
      }
    }
  } catch (error) {
    summary.failureCode ??= error instanceof AdminJobsQaError ? error.code : "journey_failed";
  } finally {
    try { await browser?.close(); } catch { summary.failureCode ??= "cleanup_failed"; }
  }
  if (summary.release.api && summary.release.web) {
    const after = await releaseOf(read);
    summary.stableRelease = after.api === summary.release.api && after.web === summary.release.web;
    if (!summary.stableRelease) summary.failureCode ??= "release_drift";
  }
  summary.failures = completenessProblems(summary);
  await makeDir(outDir, { recursive: true });
  await persist(path.join(outDir, "summary.json"), sanitize(JSON.stringify(summary, null, 2)));
  await appendSummary(sanitize(markdownOf(summary)));
  if (summary.release.web) await setOutput(`web_sha=${summary.release.web}`);
  return { code: summary.failures.length ? 1 : 0, summary };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = await runAdminJobsQa({
      appendSummary: text => process.env.GITHUB_STEP_SUMMARY ? appendFile(process.env.GITHUB_STEP_SUMMARY, text) : Promise.resolve(),
      setOutput: text => process.env.GITHUB_OUTPUT ? appendFile(process.env.GITHUB_OUTPUT, `${text}\n`) : Promise.resolve(),
    });
    console.log(`admin-jobs-readback QA: ${result.code ? `FAIL (${result.summary.failures.join("; ")})` : "PASS (six admin jobs legs and the /admin Jobs coverage and demand panels at 1280, 390 and 320)"}`);
    process.exitCode = result.code;
  } catch {
    console.error("Admin jobs readback QA could not persist complete sanitized evidence");
    process.exitCode = 1;
  }
}
