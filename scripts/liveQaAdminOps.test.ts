// @vitest-environment jsdom
// QA-admin-ops-mode (D-1228): the Live QA `admin-ops` mode's pure contracts. The panel expectations are pinned to the
// real GoalResponseTimePanel, so the live check cannot drift from the product's words; fixtures are synthetic.
import { readFileSync } from "node:fs";
import path from "node:path";
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { companyResponseTimeAdminResponseSchema } from "@shared/companyResponseTime";
import { GoalResponseTimePanel } from "@/pages/goal/admin-ops/GoalResponseTimePanel";
import {
  ADMIN_EMAIL, AdminOpsConfigError, CAPTURE_DIR, RESPONSE_TIME_TITLE, STATES, SUMMARY_PATH, UNAVAILABLE_TEXT, VIEWPORTS,
  adminIdentityProblem, adminOpsConfig, cohortsOf, adminReportSchema, allowedBrowserRequest, completenessProblems, emptyReport,
  expectedPanel, panelProblems, runAdminOpsQa, sanitizeEvidence,
} from "./live-qa-admin-ops.mjs";

const REPORT = {
  version: 1, windowDays: 90, generatedAt: "2026-12-09T10:00:00.000Z",
  answered: { sampleSize: 12, medianHours: 30 },
  matured: { visibleRequests: 40, answeredWithin72Hours: 10, shareWithin72Hours: 0.25 },
  excluded: { missingVisibility: 3, invalidClock: 1, unresolvedActor: 2 },
} as const;
const SLOW = {
  version: 1, windowDays: 90, generatedAt: "2026-12-09T10:00:00.000Z",
  answered: { sampleSize: 1234567, medianHours: 101 },
  matured: { visibleRequests: 3, answeredWithin72Hours: 1, shareWithin72Hours: 1 / 3 },
  excluded: { missingVisibility: 0, invalidClock: 0, unresolvedActor: 0 },
} as const;

afterEach(cleanup);

function renderedText(status: "loading" | "error" | "ready", report: unknown): string {
  render(React.createElement(GoalResponseTimePanel, { status, report: report as never }));
  return screen.getByRole("region", { name: RESPONSE_TIME_TITLE }).textContent ?? "";
}

describe("admin-ops mode configuration", () => {
  it("fails closed without the admin demo password, and refuses a malformed one", () => {
    for (const env of [{}, { REVIEWER_ADMIN_PASSWORD: "" }, { REVIEWER_ADMIN_PASSWORD: "   " }]) {
      expect(() => adminOpsConfig(env)).toThrow(AdminOpsConfigError);
      try { adminOpsConfig(env); } catch (error) { expect((error as AdminOpsConfigError).code).toBe("admin_credentials_missing"); }
    }
    for (const value of ["line\nbreak", "x".repeat(257)]) {
      try { adminOpsConfig({ REVIEWER_ADMIN_PASSWORD: value }); expect.unreachable(); }
      catch (error) { expect((error as AdminOpsConfigError).code).toBe("admin_credentials_invalid"); }
    }
    expect(adminOpsConfig({ REVIEWER_ADMIN_PASSWORD: "correct horse", REVIEWER_SEEKER_PASSWORD: "ignored" })).toEqual({ adminPassword: "correct horse" });
  });

  it("covers 1280, 390 and 320 and four states, and writes under live-qa/admin-ops", () => {
    expect(VIEWPORTS.map(viewport => viewport.width)).toEqual([1280, 390, 320]);
    expect(STATES).toEqual(["ready", "empty", "error", "retry"]);
    expect(CAPTURE_DIR).toBe("live-qa/admin-ops");
    expect(SUMMARY_PATH).toBe("live-qa/admin-ops/summary.json");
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

describe("the response-time report", () => {
  it("parses exactly what the shared admin schema parses", () => {
    const cases: unknown[] = [
      REPORT, SLOW, emptyReport(REPORT),
      { ...REPORT, answered: { sampleSize: 0, medianHours: 5 } },
      { ...REPORT, matured: { visibleRequests: 4, answeredWithin72Hours: 1, shareWithin72Hours: 0.3 } },
      { ...REPORT, matured: { visibleRequests: 4, answeredWithin72Hours: 20, shareWithin72Hours: 5 } },
      { ...REPORT, windowDays: 28 },
      { ...REPORT, extra: true },
      { ...REPORT, answered: { sampleSize: 2, medianHours: 100 }, matured: { visibleRequests: 2, answeredWithin72Hours: 2, shareWithin72Hours: 1 } },
      null,
    ];
    for (const value of cases) {
      expect(adminReportSchema.safeParse(value).success, JSON.stringify(value)).toBe(companyResponseTimeAdminResponseSchema.safeParse(value).success);
    }
  });

  it("says which cohorts an answer holds, without its counts", () => {
    expect(cohortsOf(REPORT)).toEqual({ answered: "present", matured: "present" });
    expect(cohortsOf(emptyReport(REPORT))).toEqual({ answered: "empty", matured: "empty" });
    expect(JSON.stringify(cohortsOf(SLOW))).not.toMatch(/\d/);
  });

  it("builds an empty report from the live one without changing its envelope", () => {
    const empty = emptyReport(REPORT);
    expect(empty).toEqual({
      version: 1, windowDays: 90, generatedAt: REPORT.generatedAt,
      answered: { sampleSize: 0, medianHours: null },
      matured: { visibleRequests: 0, answeredWithin72Hours: 0, shareWithin72Hours: null },
      excluded: { missingVisibility: 0, invalidClock: 0, unresolvedActor: 0 },
    });
    expect(companyResponseTimeAdminResponseSchema.safeParse(empty).success).toBe(true);
  });
});

describe("the panel expectations match the real component", () => {
  it("finds every figure and caption the panel renders for a ready report", () => {
    for (const report of [REPORT, SLOW, emptyReport(REPORT)]) {
      const text = renderedText("ready", report);
      expect(panelProblems(text, report)).toEqual([]);
      for (const line of Object.values(expectedPanel(report))) expect(text).toContain(line);
      cleanup();
    }
  });

  it("reads the answered and matured captions, days past 72 hours and Indian digit grouping", () => {
    expect(expectedPanel(REPORT)).toMatchObject({ median: "30 h", share: "25%" });
    expect(expectedPanel(REPORT).answeredCaption).toBe("Answered cohort: 12 requests whose first accept or decline came in the last 90 days.");
    expect(expectedPanel(REPORT).maturedCaption).toBe("Matured cohort: 10 of 40 requests that first reached employees 72 hours to 90 days ago. Unanswered requests are counted.");
    expect(expectedPanel(SLOW)).toMatchObject({ median: "4.2 d", share: "33%" });
    expect(expectedPanel(SLOW).answeredCaption).toContain("12,34,567 requests");
    expect(expectedPanel(emptyReport(REPORT))).toEqual({
      median: "—",
      answeredCaption: "No first answer in the last 90 days yet.",
      share: "—",
      maturedCaption: "No request has been with employees for 72 hours in this window yet.",
    });
  });

  it("flags a panel showing different figures, and the unavailable state is never read as a ready one", () => {
    const shown = renderedText("ready", SLOW);
    expect(panelProblems(shown, REPORT)).not.toEqual([]);
    cleanup();
    const failed = renderedText("error", null);
    expect(failed).toContain(UNAVAILABLE_TEXT);
    expect(panelProblems(failed, REPORT)).not.toEqual([]);
    expect(panelProblems(failed, emptyReport(REPORT))).not.toEqual([]);
  });
});

describe("browser requests stay read-only on the canonical origin", () => {
  it("lets through only GET and HEAD to https://skipwait.me", () => {
    expect(allowedBrowserRequest({ method: "GET", url: "https://skipwait.me/admin/flow-health" })).toBe(true);
    expect(allowedBrowserRequest({ method: "HEAD", url: "https://skipwait.me/api/admin/company-response-time" })).toBe(true);
    expect(allowedBrowserRequest({ method: "POST", url: "https://skipwait.me/api/admin/flow-health" })).toBe(false);
    expect(allowedBrowserRequest({ method: "GET", url: "https://www.clarity.ms/tag/x" })).toBe(false);
    expect(allowedBrowserRequest({ method: "GET", url: "https://skipwait.me.evil.test/" })).toBe(false);
    expect(allowedBrowserRequest({ method: "GET", url: "not a url" })).toBe(false);
  });
});

function complete() {
  return {
    origin: "https://skipwait.me", mode: "admin-ops",
    release: { api: "a".repeat(40), web: "b".repeat(40) }, stableRelease: true,
    signIn: { ok: true, identityVerified: true, status: 200 },
    checks: VIEWPORTS.flatMap(viewport => STATES.map(state => ({
      viewport: viewport.width, state, status: "verified", simulated: state === "empty" || state === "error",
      baseline: "shown", capture: `${state}-${viewport.width}.png`, snapshot: `${state}-${viewport.width}.yml`, problems: [],
    }))),
    failureCode: null, failures: [],
  };
}

describe("summary completeness", () => {
  it("passes only with every state verified at every width, identity proven and a stable release", () => {
    expect(completenessProblems(complete())).toEqual([]);
    const missing = complete();
    missing.checks = missing.checks.filter(check => !(check.viewport === 320 && check.state === "retry"));
    expect(completenessProblems(missing).join(" ")).toContain("320");
    const failed = complete();
    failed.checks[0] = { ...failed.checks[0], status: "failed" };
    expect(completenessProblems(failed)).not.toEqual([]);
    const lostBaseline = complete();
    lostBaseline.checks[2] = { ...lostBaseline.checks[2], baseline: "missing" };
    expect(completenessProblems(lostBaseline)).not.toEqual([]);
    const unlabelled = complete();
    unlabelled.checks[1] = { ...unlabelled.checks[1], simulated: false };
    expect(completenessProblems(unlabelled)).not.toEqual([]);
    const noCapture = complete();
    noCapture.checks[3] = { ...noCapture.checks[3], capture: null as unknown as string };
    expect(completenessProblems(noCapture)).not.toEqual([]);
    expect(completenessProblems({ ...complete(), signIn: { ok: true, identityVerified: false, status: 200 } })).not.toEqual([]);
    expect(completenessProblems({ ...complete(), stableRelease: false })).not.toEqual([]);
    expect(completenessProblems({ ...complete(), release: { api: null, web: "b".repeat(40) } })).not.toEqual([]);
    expect(completenessProblems({ ...complete(), failureCode: "baseline_missing" })).not.toEqual([]);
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

describe("the runner fails closed before any browser", () => {
  const harness = (env: Record<string, string>) => {
    const files = new Map<string, string>();
    const launch = vi.fn();
    const read = vi.fn(async () => ({ status: 200, body: null }));
    return { files, launch, read, run: () => runAdminOpsQa({ env, launch, read, persist: async (file: string, text: string) => { files.set(file, text); }, makeDir: async () => {} }) };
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
  // jsdom gives this module an http URL, so the workflow is read from the repository root vitest runs in.
  const workflow = readFileSync(path.resolve(process.cwd(), ".github/workflows/live-qa.yml"), "utf8");
  const start = workflow.indexOf("\n  admin-ops:\n");
  const end = start < 0 ? -1 : workflow.indexOf("\n\n  ", start + 1);
  const job = start < 0 ? "" : workflow.slice(start, end < 0 ? undefined : end);

  it("adds admin-ops as a manual-only dispatch mode the default job never runs", () => {
    const options = workflow.match(/options: \[(navigate[^\]\n]+)\]/)?.[1].split(", ").map(value => value.trim()) ?? [];
    expect(options).toContain("admin-ops");
    expect(workflow).toContain("inputs.mode != 'admin-ops'");
    expect(job).toContain("if: github.event_name == 'workflow_dispatch' && inputs.mode == 'admin-ops'");
    expect(job).toContain("ref: ${{ github.ref }}");
    expect(job).toMatch(/permissions:\n      contents: read\n    timeout-minutes:/);
    expect(job).not.toMatch(/issues: write|qa-file-bugs|GH_TOKEN|schedule|workflow_run/);
  });

  it("masks the admin demo password first, passes only it through env and uploads only the redacted evidence", () => {
    const command = "node scripts/live-qa-admin-ops.mjs";
    expect(job.indexOf("::add-mask::$ADMIN")).toBeGreaterThan(0);
    expect(job.indexOf("::add-mask::$ADMIN")).toBeLessThan(job.indexOf(command));
    expect(job).toContain("REVIEWER_ADMIN_PASSWORD: ${{ secrets.REVIEWER_ADMIN_PASSWORD }}");
    expect(job).not.toMatch(/REVIEWER_(SEEKER|REFERRER|EMPLOYER)_PASSWORD/);
    expect(job).toContain("pnpm exec playwright install --with-deps chromium");
    expect(job).toContain("always() && hashFiles('live-qa/admin-ops/summary.json') != ''");
    expect(job).toContain("path: live-qa/admin-ops/");
  });
});
