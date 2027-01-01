// QA-admin-jobs-readback (D-1200000000): the Live QA `admin-jobs-readback` mode's pure contracts. The panel words
// are pinned to the real admin-ops components, so the live check cannot drift from what the page renders; fixtures
// are synthetic. The four legs are the bounded job-source refusal, the registry import preview, the jobs coverage
// report/panel and the JobTech live readback.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { adminCompanyCreateSchema } from "../shared/companies";
import { adminCompanyReferralDemandResponseSchema } from "../shared/companyReferralDemand";
import { companyImportRequestSchema } from "../shared/companyImport";
import { LAUNCH_COMPANY_SEED } from "../shared/companyDirectorySeed";
import { DIRECTORY_EXPANSION_SEED, DIRECTORY_EXPANSION_SEED_2 } from "../shared/companyDirectoryExpansionSeed";
import { jobCatalogProviderSchema } from "../shared/jobCatalog";
import { jobsCoverageReportSchema } from "../shared/jobsCoverage";
import { adminIdentityProblem, allowedBrowserRequest } from "./live-qa-admin-ops.mjs";
import {
  ADMIN_EMAIL, ADMIN_JOBS_API, AdminJobsConfigError, BOARD_BOUND_MS, BOARD_NETWORK_ALLOWANCE_MS, CAPTURE_DIR, COMPANY_IMPORT_API,
  COMPANY_REFERRAL_DEMAND_API, COMPANY_REFERRAL_DEMAND_TITLE, COVERAGE_ACCESS_DENIED,
  COVERAGE_LOAD_FAILED, COVERAGE_LOADING, COVERAGE_NETWORK_ERROR, COVERAGE_NO_COUNTRIES, COVERAGE_NO_OPEN_JOBS,
  COVERAGE_NO_READS, COVERAGE_NO_SOURCES, COVERAGE_UNAVAILABLE_CATALOG, DEMAND_EMPTY, DEMAND_LEAVES_NOTE,
  DEMAND_LIST_LABEL, DEMAND_LOADING, DEMAND_PAGE_PATH, DEMAND_RETRY_LABEL, DEMAND_UNAVAILABLE, JOB_SOURCES_API,
  JOBTECH_COMPANY, JOBTECH_EMPLOYER, JOBTECH_SOURCE, JOBS_COVERAGE_API, JOBS_COVERAGE_TITLE, JOBS_RESULTS_API, JOB_CATALOG_SYNC_JOB, MODE,
  PANEL_STATES, PAGE_PATH, RECHECK_LABEL, REGISTRY_PREVIEW_ROW, RUN_NOTES_ACTIVITY_ACTION, RUN_RECORD_MIN_WINDOW, SEARCH_STATES, SIGN_IN_API, SLOW_BOARD, SUMMARY_PATH,
  VIEWPORTS, adminJobsConfig, boundedRefusalVerdict, completenessProblems, coveragePanelProblems, coverageReportSchema,
  demandApiVerdict, demandExclusionVerdict, demandPanelProblems, demandResponseSchema, emptyCoverageReport,
  jobTechVerdict, registryPreviewVerdict, sanitizeEvidence, runAdminJobsQa,
  runRecordJobsVerdict, runRecordNotesVerdict,
} from "./liveQaAdminJobs.mjs";

const FIXTURE_SECRET = ["fixture", "only"].join("-");

const REPORT = {
  version: 1,
  generatedAt: "2026-12-31T08:00:00.000Z",
  window: { weekStart: "2026-12-21", weekEndExclusive: "2026-12-28T00:00:00.000Z" },
  catalog: {
    state: "ok", openJobs: 1234, readableCompanies: 6, freshMatchingCompanies: 4, countMismatchCompanies: 1,
    dueNotSweptCompanies: 1, oldestReadAt: "2026-12-30T11:15:00.000Z", newestReadAt: "2026-12-31T07:45:00.000Z",
    countries: [{ code: "IN", name: "India", openJobs: 1100 }, { code: "US", name: "United States", openJobs: 200 }],
    jobsWithoutCountry: 35,
    providers: [{ provider: "ashby", sources: 8, currentlyFailingSources: 2 }],
    failureHistory: "unavailable",
  },
  topSearched: { state: "ok", sampleSize: 9, matchingCompanies: 4, share: 4 / 9 },
} as const;

describe("admin-jobs-readback mode configuration", () => {
  it("fails closed without the admin demo password, and refuses a malformed one", () => {
    for (const env of [{}, { REVIEWER_ADMIN_PASSWORD: "" }, { REVIEWER_ADMIN_PASSWORD: "   " }]) {
      expect(() => adminJobsConfig(env)).toThrow(AdminJobsConfigError);
      try { adminJobsConfig(env); } catch (error) { expect((error as AdminJobsConfigError).code).toBe("admin_credentials_missing"); }
    }
    for (const value of ["line\nbreak", "x".repeat(257)]) {
      try { adminJobsConfig({ REVIEWER_ADMIN_PASSWORD: value }); expect.unreachable(); }
      catch (error) { expect((error as AdminJobsConfigError).code).toBe("admin_credentials_invalid"); }
    }
    expect(adminJobsConfig({ REVIEWER_ADMIN_PASSWORD: FIXTURE_SECRET, REVIEWER_SEEKER_PASSWORD: "ignored" })).toEqual({ adminPassword: FIXTURE_SECRET });
  });

  it("covers 1280x900, 390x844 and 320x640 on /admin and writes under live-qa/admin-jobs-readback", () => {
    expect(MODE).toBe("admin-jobs-readback");
    expect(VIEWPORTS).toEqual([{ width: 1280, height: 900 }, { width: 390, height: 844 }, { width: 320, height: 640 }]);
    expect(CAPTURE_DIR).toBe("live-qa/admin-jobs-readback");
    expect(SUMMARY_PATH).toBe("live-qa/admin-jobs-readback/summary.json");
    expect(PAGE_PATH).toBe("/admin");
    expect([SIGN_IN_API, JOB_SOURCES_API, COMPANY_IMPORT_API, JOBS_COVERAGE_API, JOBS_RESULTS_API]).toEqual([
      "/api/auth/reviewer/sign-in", "/api/admin/job-sources", "/api/admin/companies/import", "/api/admin/jobs-coverage", "/api/jobs/results",
    ]);
    expect(BOARD_BOUND_MS).toBe(20_000);
    expect(BOARD_NETWORK_ALLOWANCE_MS).toBeLessThanOrEqual(10_000);
    expect(PANEL_STATES).toEqual(["ready", "empty", "error", "retry"]);
  });

  it("names one slow-board request on a seeded company and one registry-preview row that is not a directory company", () => {
    expect(SLOW_BOARD).toEqual({ companySlug: "skipwait", provider: "greenhouse", boardToken: expect.any(String), evidenceUrl: expect.stringMatching(/^https:\/\//) });
    expect(jobCatalogProviderSchema.safeParse(SLOW_BOARD.provider).success).toBe(true);
    expect(LAUNCH_COMPANY_SEED.some(company => company.slug === SLOW_BOARD.companySlug)).toBe(true);
    expect(companyImportRequestSchema.safeParse({ rows: [REGISTRY_PREVIEW_ROW], apply: false }).success).toBe(true);
    const seeded = [...LAUNCH_COMPANY_SEED, ...DIRECTORY_EXPANSION_SEED, ...DIRECTORY_EXPANSION_SEED_2];
    expect(seeded.some(company => company.slug === (REGISTRY_PREVIEW_ROW.slug ?? "").toLowerCase())).toBe(false);
    expect(seeded.some(company => company.domains.includes(REGISTRY_PREVIEW_ROW.primaryDomain.toLowerCase()))).toBe(false);
    expect(REGISTRY_PREVIEW_ROW.name).toBe("Nike");
    expect(REGISTRY_PREVIEW_ROW.primaryDomain).toBe("nike.com");
  });

  it("names the Swedish public-agency company and its verified jobtech source", () => {
    expect(adminCompanyCreateSchema.safeParse(JOBTECH_COMPANY).success).toBe(true);
    expect(JOBTECH_COMPANY.slug).toBe("arbetsformedlingen");
    expect(JOBTECH_COMPANY.primaryDomain).toBe("arbetsformedlingen.se");
    expect(JOBTECH_EMPLOYER).toBe("Arbetsförmedlingen");
    expect(JOBTECH_COMPANY.name).toBe(JOBTECH_EMPLOYER);
    expect(JOBTECH_SOURCE.provider).toBe("jobtech");
    expect(jobCatalogProviderSchema.safeParse(JOBTECH_SOURCE.provider).success).toBe(true);
    expect(JOBTECH_SOURCE.boardToken).toBe(JOBTECH_EMPLOYER);
    expect(JOBTECH_SOURCE.evidenceUrl).toMatch(/^https:\/\//);
  });
});

describe("the jobs coverage schema mirror agrees with shared/jobsCoverage.ts", () => {
  const samples: unknown[] = [
    REPORT,
    emptyCoverageReport(REPORT),
    { ...REPORT, topSearched: { state: "disabled" } },
    { ...REPORT, catalog: { state: "unavailable" }, topSearched: { state: "unavailable" } },
    { ...REPORT, catalog: { ...REPORT.catalog, newestReadAt: "2027-01-01T00:00:00.000Z" } },
    { ...REPORT, catalog: { ...REPORT.catalog, freshMatchingCompanies: 7 } },
    { ...REPORT, topSearched: { state: "ok", sampleSize: 3, matchingCompanies: 2, share: 0.5 } },
    { ...REPORT, window: { weekStart: "2026-12-22", weekEndExclusive: "2026-12-29T00:00:00.000Z" } },
    { ...REPORT, catalog: { ...REPORT.catalog, providers: [{ provider: "monster", sources: 1, currentlyFailingSources: 0 }] } },
    { ...REPORT, extra: true },
  ];

  it("accepts and rejects the same answers", () => {
    for (const sample of samples) {
      const where = JSON.stringify(sample).slice(0, 120);
      expect(coverageReportSchema.safeParse(sample).success, where).toBe(jobsCoverageReportSchema.safeParse(sample).success);
    }
    expect(jobsCoverageReportSchema.safeParse(REPORT).success).toBe(true);
  });
});

describe("admin demo identity (D-400: never the founder)", () => {
  it("accepts only the admin demo address with the admin role", () => {
    expect(ADMIN_EMAIL).toBe("admin@reviewer.skipwait.me");
    expect(adminIdentityProblem({ id: 7, email: ADMIN_EMAIL, role: "admin" })).toBeNull();
    expect(adminIdentityProblem({ id: 7, email: ADMIN_EMAIL, role: "user" })).not.toBeNull();
    expect(adminIdentityProblem({ id: 7, email: "someone-else@example.test", role: "admin" })).not.toBeNull();
  });
});

describe("bounded job-source refusal", () => {
  const base = { httpStatus: 422, code: "board_unproven", error: "The board did not answer as a greenhouse board for this token: no jobs returned", wroteRow: false };

  it("verifies a 422 board_unproven answered inside the bound that wrote no row, once the bound itself was exceeded", () => {
    const timedOut = boundedRefusalVerdict({ ...base, elapsedMs: BOARD_BOUND_MS + 120, error: "The board did not answer as a greenhouse board for this token: the board did not answer within 20 seconds" });
    expect(timedOut.status).toBe("verified");
    expect(timedOut.exceededBound).toBe(true);
    expect(timedOut.problems).toEqual([]);
    const slow = boundedRefusalVerdict({ ...base, elapsedMs: BOARD_BOUND_MS + 1 });
    expect(slow.status).toBe("verified");
  });

  it("records a fast refusal as unproven (no board that exceeds the bound was shown) and never as verified", () => {
    const fast = boundedRefusalVerdict({ ...base, elapsedMs: 850 });
    expect(fast.status).toBe("unproven");
    expect(fast.exceededBound).toBe(false);
    expect(fast.problems).toEqual([]);
    expect(fast.elapsedMs).toBe(850);
  });

  it("fails a wrong status, a wrong code, a written row or an answer past the bound plus allowance", () => {
    expect(boundedRefusalVerdict({ ...base, httpStatus: 201, elapsedMs: BOARD_BOUND_MS + 50 }).status).toBe("failed");
    expect(boundedRefusalVerdict({ ...base, code: "board_empty", elapsedMs: BOARD_BOUND_MS + 50 }).status).toBe("failed");
    expect(boundedRefusalVerdict({ ...base, wroteRow: true, elapsedMs: BOARD_BOUND_MS + 50 }).problems.join(" ")).toContain("row was written");
    expect(boundedRefusalVerdict({ ...base, wroteRow: null, elapsedMs: 900 }).status).toBe("failed");
    const late = boundedRefusalVerdict({ ...base, elapsedMs: BOARD_BOUND_MS + BOARD_NETWORK_ALLOWANCE_MS + 1 });
    expect(late.status).toBe("failed");
    expect(late.problems.join(" ")).toContain("after the bound");
    expect(boundedRefusalVerdict({ ...base, elapsedMs: Number.NaN }).status).toBe("failed");
  });
});

describe("registry import preview", () => {
  const plan = (overrides: Record<string, unknown> = {}) => ({
    planHash: "a".repeat(64),
    counts: { add: 1, skip: 0, reject: 0 },
    rows: [{
      name: REGISTRY_PREVIEW_ROW.name, primaryDomain: "nike.com", slug: "nike", sourceUrl: REGISTRY_PREVIEW_ROW.sourceUrl,
      decision: "add", registryMatches: [{ registry: "gleif", registryId: "5493001KJTIIGC8Y1R12", legalName: "NIKE, INC.", country: "US", domain: null, status: "ACTIVE", sourceUrl: "https://api.gleif.org/api/v1/lei-records/5493001KJTIIGC8Y1R12" }],
      registryDegraded: true, registrySources: { gleif: "ok", "sec-edgar": "ok", "companies-house": "no_key" }, ...overrides,
    }],
  });

  it("verifies a 200 preview whose row carries registry matches and the Companies House no_key state", () => {
    const verdict = registryPreviewVerdict({ httpStatus: 200, plan: plan() });
    expect(verdict.status).toBe("verified");
    expect(verdict.matches).toBe(1);
    expect(verdict.decision).toBe("add");
    expect(verdict.degraded).toBe(true);
    expect(verdict.companiesHouse).toBe("no_key");
    expect(verdict.problems).toEqual([]);
  });

  it("accepts Companies House as ok once the owner's key is set, and records degraded as reported", () => {
    const verdict = registryPreviewVerdict({ httpStatus: 200, plan: plan({ registryDegraded: false, registrySources: { gleif: "ok", "sec-edgar": "ok", "companies-house": "ok" } }) });
    expect(verdict.status).toBe("verified");
    expect(verdict.companiesHouse).toBe("ok");
    expect(verdict.degraded).toBe(false);
  });

  it("fails a non-200, a skipped row, empty matches, a missing registry field or a failed Companies House", () => {
    expect(registryPreviewVerdict({ httpStatus: 400, plan: plan() }).status).toBe("failed");
    expect(registryPreviewVerdict({ httpStatus: 200, plan: plan({ decision: "skip" }) }).problems.join(" ")).toContain("skip");
    expect(registryPreviewVerdict({ httpStatus: 200, plan: plan({ registryMatches: [] }) }).problems.join(" ")).toContain("registryMatches is empty");
    expect(registryPreviewVerdict({ httpStatus: 200, plan: plan({ registrySources: undefined }) }).problems.join(" ")).toContain("registrySources is missing");
    expect(registryPreviewVerdict({ httpStatus: 200, plan: plan({ registrySources: { gleif: "ok", "sec-edgar": "ok", "companies-house": "failed" } }) }).problems.join(" ")).toContain("Companies House");
    expect(registryPreviewVerdict({ httpStatus: 200, plan: { rows: [] } }).problems.join(" ")).toContain("no plan row");
    expect(registryPreviewVerdict({ httpStatus: 200, plan: null }).status).toBe("failed");
  });
});

describe("JobTech live readback", () => {
  const results = { jobs: [{ id: 1, companySlug: "arbetsformedlingen", companyName: JOBTECH_EMPLOYER, title: "Handläggare" }], total: 1 };
  const companyJobs = { jobs: [{ id: 1, title: "Handläggare" }], source: { provider: "jobtech", status: "verified" }, completeness: "complete" };
  const companyPage = { company: { slug: "arbetsformedlingen", name: JOBTECH_EMPLOYER } };
  const base = { companyStatus: 201, companyId: 42, sourceStatus: 201, sourceId: 7, resultsStatus: 200, results, companyJobsStatus: 200, companyJobs, companyPageStatus: 200, companyPage };

  it("verifies the created or existing company, a created or already_registered source and both readbacks", () => {
    const created = jobTechVerdict(base);
    expect(created.status).toBe("verified");
    expect(created.companyId).toBe(42);
    expect(created.sourceId).toBe(7);
    expect(created.resultsJobs).toBe(1);
    expect(created.companyJobs).toBe(1);

    const existing = jobTechVerdict({ ...base, companyStatus: 200, sourceStatus: 409, sourceCode: "already_registered" });
    expect(existing.status).toBe("verified");
    expect(existing.companyCreated).toBe(false);
    expect(existing.sourceCreated).toBe(false);
  });

  it("fails a missing company, a failed create, a non-idempotent 409 and either empty readback", () => {
    expect(jobTechVerdict({ ...base, companyStatus: 500 }).problems.join(" ")).toContain("company create/readback failed");
    expect(jobTechVerdict({ ...base, companyId: null }).status).toBe("failed");
    expect(jobTechVerdict({ ...base, sourceStatus: 409 }).problems.join(" ")).toContain("jobtech source create failed");
    expect(jobTechVerdict({ ...base, sourceStatus: 500 }).status).toBe("failed");
    expect(jobTechVerdict({ ...base, results: { jobs: [], total: 0 } }).problems.join(" ")).toContain("returned no arbetsformedlingen jobs");
    expect(jobTechVerdict({ ...base, results: { jobs: [{ id: 2, companySlug: "another-company" }], total: 1 } }).status).toBe("failed");
    expect(jobTechVerdict({ ...base, resultsStatus: 503 }).status).toBe("failed");
    expect(jobTechVerdict({ ...base, companyJobs: { jobs: [] } }).problems.join(" ")).toContain("company page jobs read returned no jobs");
    expect(jobTechVerdict({ ...base, companyPage: { company: { slug: "other" } } }).problems.join(" ")).toContain("company page read");
  });
});

describe("jobs coverage panel", () => {
  it("builds an empty report that is still valid under the shared jobs coverage schema", () => {
    const empty = emptyCoverageReport(REPORT);
    expect(jobsCoverageReportSchema.safeParse(empty).success).toBe(true);
    expect(empty.catalog.state).toBe("ok");
    expect(empty.topSearched.state).toBe("empty");
    expect(empty.window).toEqual(REPORT.window);
    expect(jobsCoverageReportSchema.safeParse(REPORT).success).toBe(true);
  });

  it("passes when the panel shows the live report's figures and state sentences", () => {
    const text = [
      JOBS_COVERAGE_TITLE, "Open jobs 1,234", "Readable companies 6", "Companies with a fresh match 4", "Read in time, count mismatch 1",
      "Past its sweep interval, not swept 1", "Fresh matches now · 4 of 9 (44.44%)", "Successful source reads · 2026-12-30 11:15:00 UTC to 2026-12-31 07:45:00 UTC",
    ].join(" ");
    expect(coveragePanelProblems(text, REPORT)).toEqual([]);
  });

  it("flags a missing heading, a wrong figure, an error state or access denial and a missing search state sentence", () => {
    const good = [JOBS_COVERAGE_TITLE, "Open jobs 1,234", "Readable companies 6", "Companies with a fresh match 4", "Read in time, count mismatch 1", "Past its sweep interval, not swept 1", "Fresh matches now · 4 of 9 (44.44%)"].join(" ");
    expect(coveragePanelProblems(good.replace(JOBS_COVERAGE_TITLE, ""), REPORT).join(" ")).toContain("heading is missing");
    expect(coveragePanelProblems(good.replace("1,234", "1,235"), REPORT).join(" ")).toContain("Open jobs 1,234");
    expect(coveragePanelProblems(`${good} ${COVERAGE_LOAD_FAILED}`, REPORT).join(" ")).toContain("load-failed");
    expect(coveragePanelProblems(`${good} ${COVERAGE_ACCESS_DENIED}`, REPORT).join(" ")).toContain("access-denied");
    for (const state of ["disabled", "collecting", "empty", "unavailable"] as const) {
      expect(coveragePanelProblems(good, { ...REPORT, topSearched: { state } }).join(" "), state).toContain("search state sentence is missing");
      expect(coveragePanelProblems(`${good} ${SEARCH_STATES[state]}`, { ...REPORT, topSearched: { state } })).toEqual([]);
    }
  });

  it("reads an empty catalog honestly and flags the missing empty sentences", () => {
    const empty = emptyCoverageReport(REPORT);
    const text = [JOBS_COVERAGE_TITLE, "Open jobs 0", "Readable companies 0", "Companies with a fresh match 0", "Read in time, count mismatch 0", "Past its sweep interval, not swept 0", COVERAGE_NO_OPEN_JOBS, COVERAGE_NO_READS, COVERAGE_NO_SOURCES, COVERAGE_NO_COUNTRIES, SEARCH_STATES.empty].join(" ");
    expect(coveragePanelProblems(text, empty)).toEqual([]);
    expect(coveragePanelProblems(text.replace(COVERAGE_NO_OPEN_JOBS, ""), empty).join(" ")).toContain("empty catalog sentence is missing");
    expect(coveragePanelProblems(text.replace(COVERAGE_NO_READS, ""), empty).join(" ")).toContain("no-reads sentence is missing");
    const unavailable = { ...REPORT, catalog: { state: "unavailable" }, topSearched: { state: "disabled" } };
    expect(coveragePanelProblems(`${JOBS_COVERAGE_TITLE} ${COVERAGE_UNAVAILABLE_CATALOG} ${SEARCH_STATES.disabled}`, unavailable)).toEqual([]);
    expect(coveragePanelProblems(`${JOBS_COVERAGE_TITLE} ${SEARCH_STATES.disabled}`, unavailable).join(" ")).toContain("unavailable catalog sentence is missing");
  });

  it("keeps the loading words distinct from the error and empty words", () => {
    expect(COVERAGE_LOADING).toContain("Loading jobs coverage");
    expect(COVERAGE_NETWORK_ERROR).toContain("Check your connection");
    expect(RECHECK_LABEL).toBe("Recheck coverage");
  });
});

describe("admin wish-demand ranking readback (D-50000000000, D-36000000)", () => {
  const DEMAND = {
    companies: [
      { companySlug: "acme", seekers: 12, firstAskedAt: "2026-12-01T10:00:00.000Z", lastAskedAt: "2026-12-29T11:30:00.000Z" },
      { companySlug: "globex", seekers: 1, firstAskedAt: "2026-12-10T08:15:00.000Z", lastAskedAt: "2026-12-28T09:45:00.000Z" },
    ],
  };

  it("names the demand route, the flow-health panel path and its exact panel words", () => {
    expect(COMPANY_REFERRAL_DEMAND_API).toBe("/api/admin/company-referral-demand");
    expect(DEMAND_PAGE_PATH).toBe("/admin/flow-health");
    expect(COMPANY_REFERRAL_DEMAND_TITLE).toBe("Companies people asked to be referred at — no verified employee yet");
    expect(DEMAND_LOADING).toBe("Loading company referral demand…");
    expect(DEMAND_UNAVAILABLE).toBe("Company referral demand is unavailable. Nothing is shown as zero.");
    expect(DEMAND_RETRY_LABEL).toBe("Reload company referral demand");
    expect(DEMAND_EMPTY).toBe("No one has asked to be referred at a company without a verified employee yet. Nothing here is estimated or filled in.");
    expect(DEMAND_LEAVES_NOTE).toBe("A company leaves this list when a verified employee joins.");
    expect(DEMAND_LIST_LABEL).toBe("Companies where people asked to be referred");
  });

  it("mirrors the shared admin demand schema exactly", () => {
    const samples: unknown[] = [
      DEMAND,
      { companies: [] },
      { companies: [{ ...DEMAND.companies[0], email: "person@example.com" }] },
      { companies: [{ ...DEMAND.companies[0], seekers: -1 }] },
      { companies: [{ ...DEMAND.companies[0], seekers: 1.5 }] },
      { companies: [{ companySlug: "acme", seekers: 1, firstAskedAt: "x" }] },
      { companies: DEMAND.companies, extra: true },
      {},
    ];
    for (const sample of samples) {
      const where = JSON.stringify(sample).slice(0, 120);
      expect(demandResponseSchema.safeParse(sample).success, where).toBe(adminCompanyReferralDemandResponseSchema.safeParse(sample).success);
    }
    expect(adminCompanyReferralDemandResponseSchema.safeParse(DEMAND).success).toBe(true);
  });

  it("verifies a 200 strict answer with private, no-store, records the company count and fails a 403 role gate", () => {
    const verified = demandApiVerdict({ httpStatus: 200, cacheControl: "private, no-store", body: DEMAND });
    expect(verified.status).toBe("verified");
    expect(verified.httpStatus).toBe(200);
    expect(verified.cacheControl).toBe("private, no-store");
    expect(verified.companies).toBe(2);
    expect(verified.problems).toEqual([]);

    const denied = demandApiVerdict({ httpStatus: 403, cacheControl: "private, no-store", body: { error: "Not allowed." } });
    expect(denied.status).toBe("failed");
    expect(denied.httpStatus).toBe(403);
    expect(denied.problems.join(" ")).toContain("403");
    expect(denied.problems.join(" ")).toContain("admin role");

    const wrong = demandApiVerdict({ httpStatus: 503, cacheControl: "private, no-store", body: { error: "down" } });
    expect(wrong.status).toBe("failed");
    const badSchema = demandApiVerdict({ httpStatus: 200, cacheControl: "private, no-store", body: { companies: [{ companySlug: "acme", seekers: 1, firstAskedAt: "x", lastAskedAt: "y", email: "a@b.test" }] } });
    expect(badSchema.status).toBe("failed");
    const noStore = demandApiVerdict({ httpStatus: 200, cacheControl: "public, max-age=60", body: DEMAND });
    expect(noStore.status).toBe("failed");
    expect(noStore.problems.join(" ")).toContain("private, no-store");
  });

  it("verifies listed companies without a joined employee and a joined wished company absent from the ranking", () => {
    const verified = demandExclusionVerdict({
      listedSlugs: ["acme", "globex"],
      wishedSlugs: ["acme", "globex", "joined-co"],
      presence: { acme: "none", globex: "none", "joined-co": "present" },
    });
    expect(verified.status).toBe("verified");
    expect(verified.listedCount).toBe(2);
    expect(verified.listedPresentCount).toBe(0);
    expect(verified.listedUnknownCount).toBe(0);
    expect(verified.wishedCount).toBe(3);
    expect(verified.joinedWishedCount).toBe(1);
    expect(verified.joinedWishedAbsent).toBe(true);
    expect(verified.problems).toEqual([]);
    expect(JSON.stringify(verified)).not.toMatch(/acme|globex|joined-co/);
  });

  it("fails a listed company with a joined employee, a joined wished company still listed, or an unread listed presence", () => {
    const listedJoined = demandExclusionVerdict({ listedSlugs: ["acme"], wishedSlugs: ["acme"], presence: { acme: "present" } });
    expect(listedJoined.status).toBe("failed");
    expect(listedJoined.listedPresentCount).toBe(1);
    expect(listedJoined.problems.join(" ")).toContain("listed");
    const stillListed = demandExclusionVerdict({ listedSlugs: ["acme"], wishedSlugs: ["acme"], presence: { acme: "present" } });
    expect(stillListed.joinedWishedAbsent).toBe(false);
    const unknown = demandExclusionVerdict({ listedSlugs: ["acme"], wishedSlugs: [], presence: { acme: "unknown" } });
    expect(unknown.status).toBe("failed");
    expect(unknown.listedUnknownCount).toBe(1);
    expect(unknown.problems.join(" ")).toContain("presence");
  });

  it("records no joined wished company as unproven, never failed, while the listed rows are clean", () => {
    const unproven = demandExclusionVerdict({ listedSlugs: ["acme"], wishedSlugs: ["acme", "globex"], presence: { acme: "none", globex: "none" } });
    expect(unproven.status).toBe("unproven");
    expect(unproven.joinedWishedCount).toBe(0);
    expect(unproven.joinedWishedAbsent).toBeNull();
    expect(unproven.problems).toEqual([]);
    expect(unproven.unprovenReason).toMatch(/no wished company with a joined verified employee/i);
  });

  it("checks the demand panel text against the API rows, counts, dates, empty state and error states", () => {
    const good = [
      COMPANY_REFERRAL_DEMAND_TITLE, "acme", "12 people asked", "first asked 2026-12-01 10:00 UTC", "last asked 2026-12-29 11:30 UTC",
      "globex", "1 person asked", "first asked 2026-12-10 08:15 UTC", "last asked 2026-12-28 09:45 UTC", DEMAND_LEAVES_NOTE,
    ].join(" ");
    expect(demandPanelProblems(good, DEMAND)).toEqual([]);
    expect(demandPanelProblems(good.replace(COMPANY_REFERRAL_DEMAND_TITLE, ""), DEMAND).join(" ")).toContain("heading is missing");
    expect(demandPanelProblems(good.replace("12 people asked", "13 people asked"), DEMAND).join(" ")).toContain("acme");
    expect(demandPanelProblems(good.replace(DEMAND_LEAVES_NOTE, ""), DEMAND).join(" ")).toContain("leaves this list");
    expect(demandPanelProblems(`${good} ${DEMAND_UNAVAILABLE}`, DEMAND).join(" ")).toContain("unavailable");
    expect(demandPanelProblems(`${good} ${DEMAND_LOADING}`, DEMAND).join(" ")).toContain("loading");
    expect(demandPanelProblems(COMPANY_REFERRAL_DEMAND_TITLE, DEMAND).join(" ")).toContain("globex");
    expect(demandPanelProblems(`${COMPANY_REFERRAL_DEMAND_TITLE} ${DEMAND_EMPTY}`, { companies: [] })).toEqual([]);
    expect(demandPanelProblems(COMPANY_REFERRAL_DEMAND_TITLE, { companies: [] }).join(" ")).toContain("empty");
  });

  it("pins the demand panel words to the real component and the /admin/flow-health mount", () => {
    const source = (file: string) => readFileSync(path.resolve(process.cwd(), file), "utf8");
    const panel = source("client/src/pages/goal/admin-ops/CompanyReferralDemandPanel.tsx");
    expect(panel).toContain(`"${COMPANY_REFERRAL_DEMAND_TITLE}"`);
    expect(panel).toContain(DEMAND_LOADING);
    expect(panel).toContain(DEMAND_UNAVAILABLE);
    expect(panel).toContain(`>${DEMAND_RETRY_LABEL}<`);
    expect(panel).toContain(DEMAND_EMPTY);
    expect(panel).toContain(DEMAND_LEAVES_NOTE);
    expect(panel).toContain(`aria-label="${DEMAND_LIST_LABEL}"`);
    expect(source("client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx")).toContain("<CompanyReferralDemandPanel");
    expect(source("client/src/App.tsx")).toContain('<Route path="/admin/flow-health" component={AdminFlowHealth} />');
  });
});

describe("job-catalog-sync run record readback (#7519, D-707)", () => {
  const jobsBody = (lastRun: Record<string, unknown> | null, extra: Record<string, unknown> = {}) => ({
    cron: "0 * * * *",
    checkedAt: "2027-01-01T00:05:00.000Z",
    jobs: [{
      name: JOB_CATALOG_SYNC_JOB,
      description: "Syncs the job catalog",
      windowMinutes: 60,
      lastRun,
      lastSucceededAt: "2027-01-01T00:01:00.000Z",
      overdue: false,
      ...extra,
    }],
  });
  const succeededRun = {
    windowKey: "2027-01-01T00:00Z", status: "succeeded", attempt: 1,
    startedAt: "2027-01-01T00:00:00.000Z", finishedAt: "2027-01-01T00:01:00.000Z",
    processed: 12, failed: 0, error: null,
  };
  const notesEvent = (overrides: Record<string, unknown> = {}) => ({
    id: 91,
    action: RUN_NOTES_ACTIVITY_ACTION,
    outcome: "success",
    resourceType: "scheduled_job",
    resourceId: JOB_CATALOG_SYNC_JOB,
    metadata: JSON.stringify({
      windowKey: "2027-01-01T00:00Z",
      notes: "publish: 12 read, 2 published, 9 unchanged (304), 1 superseded, 0 failed, 4 closed | per-org cadence: 1 board not read this sweep",
    }),
    createdAt: "2027-01-01T00:02:00.000Z",
    ...overrides,
  });

  it("names the two admin GET routes and accepts both in the browser route allow-list", () => {
    expect(ADMIN_JOBS_API).toBe("/api/admin/jobs");
    expect(RUN_NOTES_ACTIVITY_ACTION).toBe("scheduled_job.run_notes");
    expect(JOB_CATALOG_SYNC_JOB).toBe("job-catalog-sync");
    expect(RUN_RECORD_MIN_WINDOW).toBe("2026-12-31T18:00Z");
    expect(allowedBrowserRequest({ method: "GET", url: `https://skipwait.me${ADMIN_JOBS_API}` })).toBe(true);
    expect(allowedBrowserRequest({ method: "GET", url: `https://skipwait.me/api/admin/activity?action=${RUN_NOTES_ACTIVITY_ACTION}&limit=250` })).toBe(true);
    expect(allowedBrowserRequest({ method: "POST", url: `https://skipwait.me${ADMIN_JOBS_API}` })).toBe(false);
  });

  it("verifies a terminal job-catalog-sync latest run and records its measured values", () => {
    const verdict = runRecordJobsVerdict({ httpStatus: 200, cacheControl: "private, no-store", body: jobsBody(succeededRun) });
    expect(verdict.status).toBe("verified");
    expect(verdict.problems).toEqual([]);
    expect(verdict).toMatchObject({
      httpStatus: 200, cacheControl: "private, no-store", jobStatus: "succeeded",
      finishedAt: "2027-01-01T00:01:00.000Z", windowKey: "2027-01-01T00:00Z",
      processed: 12, failed: 0, abandoned: false, overdue: false,
    });
  });

  it("accepts a failed latest run only when it carries an abandoned: error from an abandoned run", () => {
    const abandoned = runRecordJobsVerdict({
      httpStatus: 200, cacheControl: "private, no-store",
      body: jobsBody({ ...succeededRun, status: "failed", error: "abandoned: lease expired at 2027-01-01T00:05:00.000Z before the run recorded an outcome", processed: 0 }),
    });
    expect(abandoned.status).toBe("verified");
    expect(abandoned.abandoned).toBe(true);
    expect(abandoned.jobStatus).toBe("failed");
    const ordinary = runRecordJobsVerdict({
      httpStatus: 200, cacheControl: "private, no-store",
      body: jobsBody({ ...succeededRun, status: "failed", error: "database unavailable" }),
    });
    expect(ordinary.status).toBe("failed");
    expect(ordinary.problems.join(" ")).toContain("abandoned");
  });

  it("fails a latest row still running or without finishedAt, and fails a missing job, 401/403 or cacheable answer", () => {
    const running = runRecordJobsVerdict({
      httpStatus: 200, cacheControl: "private, no-store",
      body: jobsBody({ ...succeededRun, status: "running", finishedAt: null }),
    });
    expect(running.status).toBe("failed");
    expect(running.problems.join(" ")).toContain("running");
    expect(running.problems.join(" ")).toContain("finishedAt");
    const noFinish = runRecordJobsVerdict({ httpStatus: 200, cacheControl: "private, no-store", body: jobsBody({ ...succeededRun, finishedAt: null }) });
    expect(noFinish.status).toBe("failed");
    expect(noFinish.problems.join(" ")).toContain("finishedAt");
    expect(runRecordJobsVerdict({ httpStatus: 401, cacheControl: "private, no-store", body: { error: "Sign in to continue" } }).status).toBe("failed");
    expect(runRecordJobsVerdict({ httpStatus: 403, cacheControl: "private, no-store", body: { error: "Administrator access is required" } }).status).toBe("failed");
    expect(runRecordJobsVerdict({ httpStatus: 200, cacheControl: "private, no-store", body: { cron: "0 * * * *", checkedAt: "2027-01-01T00:05:00.000Z", jobs: [] } }).problems.join(" ")).toContain(JOB_CATALOG_SYNC_JOB);
    expect(runRecordJobsVerdict({ httpStatus: 200, cacheControl: "public, max-age=60", body: jobsBody(succeededRun) }).status).toBe("failed");
  });

  it("verifies a job-catalog-sync run-notes row after the fix window with the publish: counts and records only measured values", () => {
    const verdict = runRecordNotesVerdict({
      httpStatus: 200, cacheControl: "private, no-store", events: [notesEvent()], pagesRead: 1, bounded: false,
    });
    expect(verdict.status).toBe("verified");
    expect(verdict.problems).toEqual([]);
    expect(verdict).toMatchObject({
      httpStatus: 200, cacheControl: "private, no-store", windowKey: "2027-01-01T00:00Z",
      publish: { read: 12, published: 2, unchanged304: 9, superseded: 1, failed: 0, closed: 4 },
      notesCreatedAt: "2027-01-01T00:02:00.000Z", pagesRead: 1, bounded: false,
    });
    const serialized = JSON.stringify(verdict);
    expect(serialized).not.toContain(ADMIN_EMAIL);
    expect(serialized).not.toContain(FIXTURE_SECRET);
    expect(serialized).not.toContain("per-org cadence");
  });

  it("fails a missing publish: run-notes row, a missing publish line, a pre-fix window and a bounded scan that found nothing", () => {
    const empty = runRecordNotesVerdict({ httpStatus: 200, cacheControl: "private, no-store", events: [], pagesRead: 3, bounded: true });
    expect(empty.status).toBe("failed");
    expect(empty.problems.join(" ")).toContain("publish");
    const noPublish = runRecordNotesVerdict({
      httpStatus: 200, cacheControl: "private, no-store", pagesRead: 1, bounded: false,
      events: [notesEvent({ metadata: JSON.stringify({ windowKey: "2027-01-01T00:00Z", notes: "per-org cadence: 1 board not read this sweep" }) })],
    });
    expect(noPublish.status).toBe("failed");
    expect(noPublish.problems.join(" ")).toContain("publish:");
    const oldWindow = runRecordNotesVerdict({
      httpStatus: 200, cacheControl: "private, no-store", pagesRead: 1, bounded: false,
      events: [notesEvent({ metadata: JSON.stringify({ windowKey: "2026-12-31T17:00Z", notes: "publish: 1 read, 0 published, 1 unchanged (304), 0 superseded, 0 failed, 0 closed" }) })],
    });
    expect(oldWindow.status).toBe("failed");
    expect(oldWindow.problems.join(" ")).toContain(RUN_RECORD_MIN_WINDOW);
    const badMetadata = runRecordNotesVerdict({
      httpStatus: 200, cacheControl: "private, no-store", pagesRead: 1, bounded: false,
      events: [notesEvent({ metadata: "{not json" })],
    });
    expect(badMetadata.status).toBe("failed");
    expect(runRecordNotesVerdict({ httpStatus: 403, cacheControl: "private, no-store", events: [], pagesRead: 1, bounded: false }).status).toBe("failed");
    expect(runRecordNotesVerdict({ httpStatus: 200, cacheControl: "public, max-age=60", events: [notesEvent()], pagesRead: 1, bounded: false }).status).toBe("failed");
  });
});

function complete() {
  return {
    origin: "https://skipwait.me",
    mode: "admin-jobs-readback",
    release: { api: "a".repeat(40), web: "b".repeat(40) },
    stableRelease: true,
    signIn: { ok: true, identityVerified: true, status: 200 },
    legs: {
      boundedRefusal: { status: "unproven", exceededBound: false, elapsedMs: 850, boundMs: BOARD_BOUND_MS, problems: [] },
      registryPreview: { status: "verified", httpStatus: 200, decision: "add", matches: 2, degraded: true, companiesHouse: "no_key", problems: [] },
      coverage: { status: "verified", httpStatus: 200, catalogState: "ok", topSearchedState: "ok", problems: [] },
      jobTech: { status: "verified", companyId: 42, companyCreated: true, sourceId: 7, sourceCreated: true, resultsJobs: 3, companyJobs: 3, problems: [] },
      demandRanking: {
        status: "verified", httpStatus: 200, cacheControl: "private, no-store", companies: 2,
        listedCount: 2, listedPresentCount: 0, listedUnknownCount: 0, wishedCount: 3, joinedWishedCount: 1, joinedWishedAbsent: true, problems: [],
      },
      runRecord: {
        status: "verified", httpStatus: 200, cacheControl: "private, no-store",
        jobStatus: "succeeded", finishedAt: "2027-01-01T00:01:00.000Z", windowKey: "2027-01-01T00:00Z", processed: 12, failed: 0,
        abandoned: false, overdue: false, notesHttpStatus: 200, notesCacheControl: "private, no-store",
        notesWindowKey: "2027-01-01T00:00Z", publish: { read: 12, published: 2, unchanged304: 9, superseded: 1, failed: 0, closed: 4 },
        notesCreatedAt: "2027-01-01T00:02:00.000Z", pagesRead: 1, bounded: false, problems: [],
      },
    },
    panel: {
      checks: VIEWPORTS.flatMap(viewport => PANEL_STATES.map(state => ({
        viewport: viewport.width, state, status: "verified", simulated: state === "empty" || state === "error",
        signedIn: true, horizontalScroll: false, pageErrors: [],
        capture: `coverage-${state}-${viewport.width}.png`, snapshot: `coverage-${state}-${viewport.width}.yml`, problems: [],
      }))),
    },
    demandPanel: {
      checks: VIEWPORTS.flatMap(viewport => PANEL_STATES.map(state => ({
        viewport: viewport.width, state, status: "verified", simulated: state === "empty" || state === "error",
        signedIn: true, horizontalScroll: false, pageErrors: [],
        capture: `demand-${state}-${viewport.width}.png`, snapshot: `demand-${state}-${viewport.width}.yml`, problems: [],
      }))),
    },
    failureCode: null,
    failures: [],
  };
}

describe("summary completeness", () => {
  it("passes with the bounded refusal verified or unproven, the demand ranking verified or unproven, the other legs verified and every panel state at every width", () => {
    expect(completenessProblems(complete())).toEqual([]);
    const verifiedBounded = complete();
    verifiedBounded.legs.boundedRefusal = { status: "verified", exceededBound: true, elapsedMs: BOARD_BOUND_MS + 40, boundMs: BOARD_BOUND_MS, problems: [] };
    expect(completenessProblems(verifiedBounded)).toEqual([]);
    const unprovenDemand = complete();
    unprovenDemand.legs.demandRanking = { ...unprovenDemand.legs.demandRanking, status: "unproven", joinedWishedCount: 0, joinedWishedAbsent: null, unprovenReason: "no wished company with a joined verified employee was found" };
    expect(completenessProblems(unprovenDemand)).toEqual([]);
  });

  it("never accepts a missing or failed leg, or an unproven registry, coverage or JobTech leg", () => {
    for (const key of ["boundedRefusal", "registryPreview", "coverage", "jobTech", "demandRanking", "runRecord"] as const) {
      const missing = complete();
      delete (missing.legs as Record<string, unknown>)[key];
      expect(completenessProblems(missing).join(" "), key).toContain(`${key} leg missing`);
    }
    for (const key of ["boundedRefusal", "registryPreview", "coverage", "jobTech", "demandRanking", "runRecord"] as const) {
      const failed = complete();
      (failed.legs as Record<string, { status: string; problems: string[] }>)[key]!.status = "failed";
      expect(completenessProblems(failed).length, key).toBeGreaterThan(0);
    }
    for (const key of ["registryPreview", "coverage", "jobTech"] as const) {
      const unproven = complete();
      (unproven.legs as Record<string, { status: string; problems: string[] }>)[key]!.status = "unproven";
      expect(completenessProblems(unproven).length, key).toBeGreaterThan(0);
    }
  });

  it("never accepts a missing or failed panel state, a wrong simulated flag, missing evidence or an unstable release", () => {
    const missing = complete();
    missing.panel.checks = missing.panel.checks.filter(check => !(check.viewport === 320 && check.state === "retry"));
    expect(completenessProblems(missing).join(" ")).toContain("coverage panel retry at 320");
    const failed = complete();
    failed.panel.checks[0] = { ...failed.panel.checks[0], status: "failed" };
    expect(completenessProblems(failed).length).toBeGreaterThan(0);
    const simulated = complete();
    simulated.panel.checks[0] = { ...simulated.panel.checks[0], simulated: true };
    expect(completenessProblems(simulated).length).toBeGreaterThan(0);
    const noCapture = complete();
    noCapture.panel.checks[1] = { ...noCapture.panel.checks[1], capture: null as unknown as string };
    expect(completenessProblems(noCapture).length).toBeGreaterThan(0);
    const missingDemand = complete();
    missingDemand.demandPanel.checks = missingDemand.demandPanel.checks.filter(check => !(check.viewport === 390 && check.state === "error"));
    expect(completenessProblems(missingDemand).join(" ")).toContain("demand panel error at 390");
    const failedDemand = complete();
    failedDemand.demandPanel.checks[0] = { ...failedDemand.demandPanel.checks[0], status: "failed" };
    expect(completenessProblems(failedDemand).length).toBeGreaterThan(0);
    expect(completenessProblems({ ...complete(), stableRelease: false }).length).toBeGreaterThan(0);
    expect(completenessProblems({ ...complete(), failureCode: "leg_failed" }).length).toBeGreaterThan(0);
    expect(completenessProblems({ ...complete(), signIn: { ok: true, identityVerified: false, status: 200 } }).length).toBeGreaterThan(0);
    expect(completenessProblems({ ...complete(), release: { api: null, web: "b".repeat(40) } }).length).toBeGreaterThan(0);
  });
});

describe("evidence redaction", () => {
  it("removes the password and every email address", () => {
    const text = sanitizeEvidence(`signed in as ${ADMIN_EMAIL} with hunter2-secret; contact ops@example.test`, ["hunter2-secret"]);
    expect(text).not.toContain("hunter2-secret");
    expect(text).not.toContain(ADMIN_EMAIL);
    expect(text).not.toContain("ops@example.test");
  });
});

describe("the panel words match the real components", () => {
  const source = (file: string) => readFileSync(path.resolve(process.cwd(), file), "utf8");

  it("pins the Jobs coverage title, sentences and retry button to the admin-ops components and the /admin mount", () => {
    const panel = source("client/src/pages/goal/admin-ops/GoalJobsCoverage.tsx");
    expect(panel).toContain(`>${JOBS_COVERAGE_TITLE}<`);
    expect(panel).toContain("SkipWait job catalog snapshot · ");
    expect(panel).toContain(">Recheck coverage<");
    expect(panel).toContain('busyLabel="Checking coverage…"');
    expect(panel).toContain(COVERAGE_UNAVAILABLE_CATALOG);
    expect(panel).toContain(COVERAGE_NO_OPEN_JOBS);
    expect(panel).toContain(COVERAGE_NO_READS);
    expect(panel).toContain(SEARCH_STATES.disabled);
    expect(panel).toContain(SEARCH_STATES.collecting);
    expect(panel).toContain(SEARCH_STATES.empty);
    expect(panel).toContain(SEARCH_STATES.unavailable);
    const tables = source("client/src/pages/goal/admin-ops/JobsCoverageTables.tsx");
    expect(tables).toContain(COVERAGE_NO_SOURCES);
    expect(tables).toContain(COVERAGE_NO_COUNTRIES);
    const hook = source("client/src/pages/goal/admin-ops/useJobsCoverage.ts");
    expect(hook).toContain(COVERAGE_LOADING);
    expect(hook).toContain(COVERAGE_LOAD_FAILED);
    const api = source("client/src/components/admin/adminApi.ts");
    expect(api).toContain(COVERAGE_ACCESS_DENIED);
    expect(api).toContain(COVERAGE_NETWORK_ERROR);
    expect(source("client/src/pages/goal/admin/GoalAdminOverview.tsx")).toContain("<GoalJobsCoverage />");
    expect(source("client/src/App.tsx")).toContain('<Route path="/admin" component={AdminOverview} />');
  });
});

describe("the runner fails closed before any browser", () => {
  const harness = (env: Record<string, string>) => {
    const files = new Map<string, string>();
    const launch = vi.fn();
    const read = vi.fn(async () => ({ status: 200, body: null }));
    return {
      files, launch, read,
      run: () => runAdminJobsQa({ env, launch, read, persist: async (file: string, text: string) => { files.set(file, text); }, makeDir: async () => {} }),
    };
  };

  it("refuses to run outside a manual dispatch", async () => {
    const h = harness({ REVIEWER_ADMIN_PASSWORD: FIXTURE_SECRET, GITHUB_ACTIONS: "true", GITHUB_EVENT_NAME: "push" });
    const result = await h.run();
    expect(result.code).toBe(1);
    expect(result.summary.failureCode).toBe("invalid_dispatch_context");
    expect(h.launch).not.toHaveBeenCalled();
    expect(h.read).not.toHaveBeenCalled();
  });

  it("refuses without the admin demo secret and writes a summary without it", async () => {
    const h = harness({ GITHUB_ACTIONS: "true", GITHUB_EVENT_NAME: "workflow_dispatch" });
    const result = await h.run();
    expect(result.code).toBe(1);
    expect(result.summary.failureCode).toBe("admin_credentials_missing");
    expect(h.launch).not.toHaveBeenCalled();
    const written = h.files.get(SUMMARY_PATH) ?? "";
    expect(JSON.parse(written).failureCode).toBe("admin_credentials_missing");
  });
});

describe("live QA workflow wiring", () => {
  const workflow = readFileSync(path.resolve(process.cwd(), ".github/workflows/live-qa.yml"), "utf8");
  const start = workflow.indexOf("\n  admin-jobs-readback:\n");
  const end = start < 0 ? -1 : workflow.indexOf("\n\n  ", start + 1);
  const job = start < 0 ? "" : workflow.slice(start, end < 0 ? undefined : end);

  it("adds admin-jobs-readback as a manual-only dispatch mode the default job never runs", () => {
    const options = workflow.match(/options: \[(navigate[^\]\n]+)\]/)?.[1].split(", ").map(value => value.trim()) ?? [];
    expect(options).toContain("admin-jobs-readback");
    expect(workflow).toContain("admin demand ranking readback");
    expect(workflow).toContain("inputs.mode != 'admin-jobs-readback'");
    expect(workflow).toContain("needs: [demo-accounts-lease, live-qa, a11y, referrer-journey, referrer-prefs, seeker-journey, agent, inbox-signin, inbox, safety, meanwhile, push-qa, network, privacy, admin-ops, admin-flow-health, admin-jobs-readback, employer, ai, request-sharing, chat-money-guard]");
    expect(job).toContain("if: github.event_name == 'workflow_dispatch' && inputs.mode == 'admin-jobs-readback'");
    expect(job).toContain("needs: demo-accounts-lease");
    expect(job).toContain("runs-on: ubuntu-24.04");
    expect(job).toContain("ref: ${{ github.ref }}");
    expect(job).toMatch(/permissions:\n      contents: read\n    timeout-minutes:/);
    expect(job).not.toMatch(/issues: write|qa-file-bugs|GH_TOKEN|schedule|workflow_run/);
  });

  it("masks the admin demo password first, passes only it through env and uploads only the redacted evidence", () => {
    const command = "node scripts/live-qa-admin-jobs.mjs";
    expect(job.indexOf("::add-mask::$ADMIN")).toBeGreaterThan(0);
    expect(job.indexOf("::add-mask::$ADMIN")).toBeLessThan(job.indexOf(command));
    expect(job).toContain("REVIEWER_ADMIN_PASSWORD: ${{ secrets.REVIEWER_ADMIN_PASSWORD }}");
    expect(job).not.toMatch(/REVIEWER_(SEEKER|REFERRER|EMPLOYER)_PASSWORD/);
    expect(job).toContain("pnpm exec playwright install --with-deps chromium");
    expect(job).toContain("always() && hashFiles('live-qa/admin-jobs-readback/summary.json') != ''");
    expect(job).toContain("path: live-qa/admin-jobs-readback/");
    expect(job).toContain("uses: actions/upload-artifact@v4");
  });
});

describe("leg count copy matches the legs the runner runs (QA-jobs-leg-count-copy)", () => {
  const source = (file: string) => readFileSync(path.resolve(process.cwd(), file), "utf8");
  const runner = source("scripts/liveQaAdminJobs.mjs");
  const entry = source("scripts/live-qa-admin-jobs.mjs");
  // The number comes from the runner's own leg loop, so the copy cannot drift from what one run proves.
  const legKeys = [...runner.matchAll(/\["(\w+)", \(\) => \w+Leg\(context\)\]/g)].map(match => match[1]);
  const words = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
  const word = words[legKeys.length];
  const headerOf = (text: string) => text.split("\n").filter(line => line.startsWith("//")).join("\n");
  const passLine = (text: string) => text.match(/"PASS \(([^"]+)\)"/)?.[1] ?? "";

  it("finds the six legs in the runner's loop", () => {
    expect(legKeys).toEqual(["boundedRefusal", "registryPreview", "coverage", "jobTech", "demandRanking", "runRecord"]);
  });

  it("prints the same leg count on the entry and runner PASS lines", () => {
    expect(passLine(entry)).toContain(`${word} admin jobs legs`);
    expect(passLine(runner)).toContain(`${word} admin jobs legs`);
    expect(passLine(entry)).toBe(passLine(runner));
  });

  it("states the leg count in both header comments and lists every leg in the runner header", () => {
    const runnerHeader = headerOf(runner);
    expect(runnerHeader).toContain(`proves the ${word} admin-gated jobs legs in one run`);
    expect(runnerHeader).not.toContain("remaining admin-gated");
    expect([...runnerHeader.matchAll(/^\/\/ {3}(\d+)\. /gm)].map(match => Number(match[1]))).toEqual(legKeys.map((_, index) => index + 1));
    const entryHeader = headerOf(entry);
    expect(entryHeader).toContain(`proves the ${word} admin-gated legs`);
    expect(entryHeader).toContain("#7519 run-record readback");
  });
});
