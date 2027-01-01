// QA-admin-flow-health (D-1240): the Live QA `admin-flow-health` mode's pure contracts. The panel words are pinned
// to the real admin-ops components, so the live check cannot drift from what the page renders; fixtures are synthetic.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  ADMIN_EMAIL, AdminFlowHealthConfigError, CAPTURE_DIR, FLOW_ERROR, FLOW_HEALTH_API, MASKED_PANELS, MODE, PAGE_PATH,
  READ_ROUTES, REACH_API, REACH_ERROR, REACH_LOADING, REACH_TITLE, REFERRAL_FUNNEL_LABEL, REFERRAL_FUNNEL_METRICS,
  RESPONSE_LOADING, RESPONSE_TIME_API, RESPONSE_TIME_TITLE, REVENUE_API, SECTIONS, SIGN_IN_PROMPT, SUMMARY_PATH,
  UNMATCHED_DOMAINS_API, UNMATCHED_ERROR, UNMATCHED_LOADING, UNMATCHED_TITLE, UNAVAILABLE_TEXT, VIEWPORTS,
  adminFlowHealthConfig, completenessProblems, pageProblems, responseTimeState, runAdminFlowHealthQa, sanitizeEvidence,
} from "./liveQaAdminFlowHealth.mjs";
import { BASELINE_TITLE, BASELINE_UNAVAILABLE, MEDIAN_LABEL, adminIdentityProblem } from "./live-qa-admin-ops.mjs";

const REPORT = {
  version: 1, windowDays: 90, generatedAt: "2026-12-09T10:00:00.000Z",
  answered: { sampleSize: 12, medianHours: 30 },
  matured: { visibleRequests: 40, answeredWithin72Hours: 10, shareWithin72Hours: 0.25 },
  excluded: { missingVisibility: 3, invalidClock: 1, unresolvedActor: 2 },
} as const;
const EMPTY = {
  ...REPORT,
  answered: { sampleSize: 0, medianHours: null },
  matured: { visibleRequests: 0, answeredWithin72Hours: 0, shareWithin72Hours: null },
} as const;

describe("admin-flow-health mode configuration", () => {
  it("fails closed without the admin demo password, and refuses a malformed one", () => {
    for (const env of [{}, { REVIEWER_ADMIN_PASSWORD: "" }, { REVIEWER_ADMIN_PASSWORD: "   " }]) {
      expect(() => adminFlowHealthConfig(env)).toThrow(AdminFlowHealthConfigError);
      try { adminFlowHealthConfig(env); } catch (error) { expect((error as AdminFlowHealthConfigError).code).toBe("admin_credentials_missing"); }
    }
    for (const value of ["line\nbreak", "x".repeat(257)]) {
      try { adminFlowHealthConfig({ REVIEWER_ADMIN_PASSWORD: value }); expect.unreachable(); }
      catch (error) { expect((error as AdminFlowHealthConfigError).code).toBe("admin_credentials_invalid"); }
    }
    expect(adminFlowHealthConfig({ REVIEWER_ADMIN_PASSWORD: "correct horse", REVIEWER_SEEKER_PASSWORD: "ignored" })).toEqual({ adminPassword: "correct horse" });
  });

  it("covers 1280x900, 390x844 and 320x640 and writes under live-qa/admin-flow-health", () => {
    expect(MODE).toBe("admin-flow-health");
    expect(VIEWPORTS).toEqual([{ width: 1280, height: 900 }, { width: 390, height: 844 }, { width: 320, height: 640 }]);
    expect(CAPTURE_DIR).toBe("live-qa/admin-flow-health");
    expect(SUMMARY_PATH).toBe("live-qa/admin-flow-health/summary.json");
    expect(PAGE_PATH).toBe("/admin/flow-health");
  });

  it("lists every read the page makes and every section it proves", () => {
    expect(READ_ROUTES).toEqual([FLOW_HEALTH_API, REVENUE_API, RESPONSE_TIME_API, UNMATCHED_DOMAINS_API, REACH_API]);
    expect(READ_ROUTES).toEqual(["/api/admin/flow-health", "/api/admin/revenue", "/api/admin/company-response-time", "/api/admin/companies/unmatched-domains", "/api/admin/reach"]);
    expect(SECTIONS.map(section => section.key)).toEqual(["referralFunnel", "baseline", "responseTime", "unmatchedDomains", "reach"]);
    expect(SECTIONS.map(section => section.label)).toEqual([REFERRAL_FUNNEL_LABEL, BASELINE_TITLE, RESPONSE_TIME_TITLE, UNMATCHED_TITLE, REACH_TITLE]);
    expect(MASKED_PANELS).toEqual(expect.arrayContaining(["Plan and credit-pack payments", "Company coverage gaps", "Verified coverage by company", "Waiting demand by company", "Paying subscribers"]));
  });
});

describe("admin demo identity (D-400: never the founder)", () => {
  it("accepts only the admin demo address with the admin role", () => {
    expect(adminIdentityProblem({ id: 7, email: ADMIN_EMAIL, role: "admin" })).toBeNull();
    expect(adminIdentityProblem({ id: 7, email: ` ${ADMIN_EMAIL.toUpperCase()} `, role: "admin" })).toBeNull();
    expect(adminIdentityProblem({ id: 7, email: ADMIN_EMAIL, role: "user" })).not.toBeNull();
    expect(adminIdentityProblem({ id: 7, email: "someone-else@example.test", role: "admin" })).not.toBeNull();
    expect(adminIdentityProblem({ id: 7, email: ADMIN_EMAIL })).not.toBeNull();
    expect(adminIdentityProblem(null)).not.toBeNull();
  });
});

describe("the company response-time section's state", () => {
  it("reads ready, honest empty, loading, error and unknown from the section text", () => {
    expect(responseTimeState(`${MEDIAN_LABEL}30 h`, REPORT)).toBe("ready");
    expect(responseTimeState(`${MEDIAN_LABEL}—No first answer in the last 90 days yet.`, EMPTY)).toBe("empty");
    expect(responseTimeState(RESPONSE_LOADING, REPORT)).toBe("loading");
    expect(responseTimeState(UNAVAILABLE_TEXT, REPORT)).toBe("error");
    expect(responseTimeState("something else", REPORT)).toBe("unknown");
  });

  it("never reads the loading line or the unavailable note as a ready or empty state", () => {
    expect(responseTimeState(`${RESPONSE_LOADING} ${MEDIAN_LABEL}`, REPORT)).toBe("loading");
    expect(responseTimeState(`${UNAVAILABLE_TEXT} ${MEDIAN_LABEL}`, REPORT)).toBe("error");
  });
});

describe("the panel's page text", () => {
  const full = [
    ...REFERRAL_FUNNEL_METRICS, BASELINE_TITLE, RESPONSE_TIME_TITLE, UNMATCHED_TITLE,
    "Median first answer 30 h",
  ].join(" ");

  it("passes when every section is shown and no error state is", () => {
    expect(pageProblems(full)).toEqual([]);
    expect(pageProblems(`${full} ${REACH_TITLE}`, { reachShown: true })).toEqual([]);
  });

  it("flags the sign-in prompt and the flow-health error state", () => {
    expect(pageProblems(`${full} ${SIGN_IN_PROMPT}`).join(" ")).toContain("sign-in prompt");
    expect(pageProblems(`${full} ${FLOW_ERROR}`).join(" ")).toContain("error state");
  });

  it("flags each missing section and the unavailable baseline", () => {
    for (const label of [...REFERRAL_FUNNEL_METRICS, BASELINE_TITLE, RESPONSE_TIME_TITLE, UNMATCHED_TITLE]) {
      const without = full.replace(label, "");
      expect(pageProblems(without).length, label).toBeGreaterThan(0);
    }
    expect(pageProblems(`${full} ${BASELINE_UNAVAILABLE}`).join(" ")).toContain("baseline is unavailable");
  });

  it("flags a stuck or failed unmatched-domains read, and a reach section only when it is shown", () => {
    expect(pageProblems(`${full} ${UNMATCHED_LOADING}`).join(" ")).toContain("still loading");
    expect(pageProblems(`${full} ${UNMATCHED_ERROR}`).join(" ")).toContain("shows an error");
    expect(pageProblems(full, { reachShown: true }).join(" ")).toContain("search reach section is missing");
    expect(pageProblems(`${full} ${REACH_TITLE} ${REACH_LOADING}`, { reachShown: true }).join(" ")).toContain("still loading");
    expect(pageProblems(`${full} ${REACH_TITLE} ${REACH_ERROR}`, { reachShown: true }).join(" ")).toContain("shows an error");
    expect(pageProblems(full, { reachShown: false })).toEqual([]);
  });
});

function complete() {
  return {
    origin: "https://skipwait.me", mode: "admin-flow-health",
    release: { api: "a".repeat(40), web: "b".repeat(40) }, stableRelease: true,
    signIn: { ok: true, identityVerified: true, status: 200 },
    checks: VIEWPORTS.map(viewport => ({
      viewport: viewport.width, status: "verified", signedIn: true,
      sections: { referralFunnel: "shown", baseline: "shown", responseTime: "empty", unmatchedDomains: "shown", reach: "off" },
      responseTime: { state: "empty", cohorts: { answered: "empty", matured: "empty" } },
      horizontalScroll: false, pageErrors: [],
      capture: `flow-health-${viewport.width}.png`, snapshot: `flow-health-${viewport.width}.yml`, problems: [],
    })),
    failureCode: null, failures: [],
  };
}

describe("summary completeness", () => {
  it("passes only with every width verified, signed in, every section shown, no scroll, no page error and a stable release", () => {
    expect(completenessProblems(complete())).toEqual([]);
    const missing = complete();
    missing.checks = missing.checks.filter(check => check.viewport !== 320);
    expect(completenessProblems(missing).join(" ")).toContain("320");
    const failed = complete();
    failed.checks[0] = { ...failed.checks[0], status: "failed" };
    expect(completenessProblems(failed)).not.toEqual([]);
    const signedOut = complete();
    signedOut.checks[1] = { ...signedOut.checks[1], signedIn: false };
    expect(completenessProblems(signedOut)).not.toEqual([]);
    const loading = complete();
    loading.checks[0] = { ...loading.checks[0], sections: { ...loading.checks[0].sections, responseTime: "loading" } };
    expect(completenessProblems(loading)).not.toEqual([]);
    const missingSection = complete();
    missingSection.checks[2] = { ...missingSection.checks[2], sections: { ...missingSection.checks[2].sections, unmatchedDomains: "missing" } };
    expect(completenessProblems(missingSection)).not.toEqual([]);
    const reachShown = complete();
    reachShown.checks[0] = { ...reachShown.checks[0], sections: { ...reachShown.checks[0].sections, reach: "shown" } };
    expect(completenessProblems(reachShown)).toEqual([]);
    const reachBroken = complete();
    reachBroken.checks[0] = { ...reachBroken.checks[0], sections: { ...reachBroken.checks[0].sections, reach: "error" } };
    expect(completenessProblems(reachBroken)).not.toEqual([]);
    const scroll = complete();
    scroll.checks[0] = { ...scroll.checks[0], horizontalScroll: true };
    expect(completenessProblems(scroll)).not.toEqual([]);
    const pageError = complete();
    pageError.checks[0] = { ...pageError.checks[0], pageErrors: ["boom"] };
    expect(completenessProblems(pageError)).not.toEqual([]);
    const noCapture = complete();
    noCapture.checks[0] = { ...noCapture.checks[0], capture: null as unknown as string };
    expect(completenessProblems(noCapture)).not.toEqual([]);
    expect(completenessProblems({ ...complete(), signIn: { ok: true, identityVerified: false, status: 200 } })).not.toEqual([]);
    expect(completenessProblems({ ...complete(), stableRelease: false })).not.toEqual([]);
    expect(completenessProblems({ ...complete(), release: { api: null, web: "b".repeat(40) } })).not.toEqual([]);
    expect(completenessProblems({ ...complete(), failureCode: "page_load_failed" })).not.toEqual([]);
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

  it("pins every section label and state sentence to the admin-ops components", () => {
    const flowHealth = source("client/src/pages/goal/admin-ops/GoalAdminFlowHealth.tsx");
    expect(flowHealth).toContain(`aria-label="${REFERRAL_FUNNEL_LABEL}"`);
    for (const label of REFERRAL_FUNNEL_METRICS) expect(flowHealth).toContain(`label="${label}"`);
    expect(flowHealth).toContain(SIGN_IN_PROMPT);
    expect(flowHealth).toContain(FLOW_ERROR);
    const baseline = source("client/src/pages/goal/admin-ops/GoalFlowBaselinePanel.tsx");
    expect(baseline).toContain(`title="${BASELINE_TITLE}"`);
    expect(baseline).toContain(BASELINE_UNAVAILABLE);
    const responseTime = source("client/src/pages/goal/admin-ops/GoalResponseTimePanel.tsx");
    expect(responseTime).toContain(RESPONSE_LOADING);
    expect(responseTime).toContain(UNAVAILABLE_TEXT);
    expect(responseTime).toContain(MEDIAN_LABEL);
    const unmatched = source("client/src/pages/goal/admin-ops/UnmatchedCompanyDomains.tsx");
    expect(unmatched).toContain(`const TITLE = "${UNMATCHED_TITLE}";`);
    expect(unmatched).toContain(UNMATCHED_LOADING);
    expect(source("client/src/pages/goal/admin-ops/unmatchedCompanyDomainsApi.ts")).toContain(UNMATCHED_ERROR);
    const reach = source("client/src/pages/goal/admin-ops/GoalReachPanel.tsx");
    expect(reach).toContain(REACH_TITLE);
    expect(reach).toContain(REACH_LOADING);
    expect(reach).toContain(REACH_ERROR);
  });

  it("records the reach panel as off while its switch is off", () => {
    expect(source("shared/reach.ts")).toContain("export const REACH_TELEMETRY_ENABLED = false;");
  });
});

describe("the runner fails closed before any browser", () => {
  const harness = (env: Record<string, string>) => {
    const files = new Map<string, string>();
    const launch = vi.fn();
    const read = vi.fn(async () => ({ status: 200, body: null }));
    return { files, launch, read, run: () => runAdminFlowHealthQa({ env, launch, read, persist: async (file: string, text: string) => { files.set(file, text); }, makeDir: async () => {} }) };
  };

  it("refuses to run outside a manual dispatch", async () => {
    const h = harness({ REVIEWER_ADMIN_PASSWORD: "pw-123456", GITHUB_ACTIONS: "true", GITHUB_EVENT_NAME: "push" });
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
  const start = workflow.indexOf("\n  admin-flow-health:\n");
  const end = start < 0 ? -1 : workflow.indexOf("\n\n  ", start + 1);
  const job = start < 0 ? "" : workflow.slice(start, end < 0 ? undefined : end);

  it("adds admin-flow-health as a manual-only dispatch mode the default job never runs", () => {
    const options = workflow.match(/options: \[(navigate[^\]\n]+)\]/)?.[1].split(", ").map(value => value.trim()) ?? [];
    expect(options).toContain("admin-flow-health");
    expect(workflow).toContain("inputs.mode != 'admin-flow-health'");
    expect(job).toContain("if: github.event_name == 'workflow_dispatch' && inputs.mode == 'admin-flow-health'");
    expect(job).toContain("ref: ${{ github.ref }}");
    expect(job).toMatch(/permissions:\n      contents: read\n    timeout-minutes:/);
    expect(job).not.toMatch(/issues: write|qa-file-bugs|GH_TOKEN|schedule|workflow_run/);
  });

  it("masks the admin demo password first, passes only it through env and uploads only the redacted evidence", () => {
    const command = "node scripts/live-qa-admin-flow-health.mjs";
    expect(job.indexOf("::add-mask::$ADMIN")).toBeGreaterThan(0);
    expect(job.indexOf("::add-mask::$ADMIN")).toBeLessThan(job.indexOf(command));
    expect(job).toContain("REVIEWER_ADMIN_PASSWORD: ${{ secrets.REVIEWER_ADMIN_PASSWORD }}");
    expect(job).not.toMatch(/REVIEWER_(SEEKER|REFERRER|EMPLOYER)_PASSWORD/);
    expect(job).toContain("pnpm exec playwright install --with-deps chromium");
    expect(job).toContain("always() && hashFiles('live-qa/admin-flow-health/summary.json') != ''");
    expect(job).toContain("path: live-qa/admin-flow-health/");
  });
});
