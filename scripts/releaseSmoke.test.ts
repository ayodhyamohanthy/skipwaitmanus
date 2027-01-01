// REL-release-verify (D-212): pins every rule of the post-deploy release smoke
// and the release-verify workflow on fixtures. No network.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { planCatalogResponseSchema } from "../shared/billingCatalog";
import {
  CATALOG_KEYS,
  DEPLOY_API_WORKFLOW,
  DEPLOY_WEB_WORKFLOW,
  activeDeployRun,
  checkAdminGate,
  checkCatalog,
  checkHealth,
  checkHome,
  checkLatency,
  checkReady,
  checkSignedOut,
  checkSitemap,
  evaluatePage,
  expectedApiSha,
  expectedWebSha,
  formatLine,
  incidentShaFor,
  liveReleaseSettled,
  parseJsonBody,
  planVerification,
  releaseIncidentBody,
  releaseIncidentTitle,
  smokeVerdict,
  summarize,
  supersededBy,
  webTargetOf,
} from "./releaseSmokeCore.mjs";

const WEB = "a".repeat(40);
const API = "b".repeat(40);
const OLD = "c".repeat(40);
const HTML_ERROR = "<!DOCTYPE html><html><head><title>Error 1101</title></head><body>Worker threw exception</body></html>";
const json = (status: number, value: unknown) => ({ status, body: JSON.stringify(value) });
const html = (status: number, body: string) => ({ status, body });

describe("HTTP checks", () => {
  it("home passes on the expected git-commit meta and fails on another SHA, a missing meta or a 5xx", () => {
    const page = (sha: string) => `<html><head><meta name="git-commit" content="${sha}" /></head></html>`;
    expect(checkHome(html(200, page(WEB)), WEB).ok).toBe(true);
    expect(checkHome(html(200, page(OLD)), WEB)).toMatchObject({ ok: false, detail: expect.stringContaining("expected aaaaaaaa") });
    expect(checkHome(html(200, "<html></html>"), WEB).ok).toBe(false);
    expect(checkHome(html(502, HTML_ERROR), WEB).ok).toBe(false);
    expect(checkHome({ error: "timeout" }, WEB).ok).toBe(false);
  });

  it("health passes on the API SHA and fails on another SHA or an HTML body", () => {
    expect(checkHealth(json(200, { ok: true, commitSha: API }), API).ok).toBe(true);
    expect(checkHealth(json(200, { ok: true, commitSha: OLD }), API).ok).toBe(false);
    expect(checkHealth(html(200, HTML_ERROR), API)).toMatchObject({ ok: false, detail: "body is not JSON" });
  });

  it("ready passes only on 200 state ready", () => {
    expect(checkReady(json(200, { state: "ready" })).ok).toBe(true);
    expect(checkReady(json(503, { state: "validating" })).ok).toBe(false);
    expect(checkReady(json(503, { state: "failed" })).ok).toBe(false);
    expect(checkReady(html(200, HTML_ERROR)).ok).toBe(false);
  });

  it("latency fails on dbRoundTripMs: null (the route answers 200 when the database fails)", () => {
    expect(checkLatency(json(200, { ok: true, dbRoundTripMs: 46 })).ok).toBe(true);
    expect(checkLatency(json(200, { ok: false, dbRoundTripMs: null }))).toMatchObject({ ok: false, detail: "dbRoundTripMs null" });
    expect(checkLatency(json(200, {})).ok).toBe(false);
    expect(checkLatency(html(200, HTML_ERROR)).ok).toBe(false);
  });

  it("catalog fails on HTML instead of JSON and on a missing key the client reads", () => {
    const full = Object.fromEntries(CATALOG_KEYS.map(key => [key, key === "plans" || key === "packs" ? [] : {}]));
    expect(checkCatalog(json(200, full)).ok).toBe(true);
    expect(checkCatalog(html(200, HTML_ERROR))).toMatchObject({ ok: false, detail: "body is not JSON" });
    const { packs: _packs, ...noPacks } = full;
    expect(checkCatalog(json(200, noPacks))).toMatchObject({ ok: false, detail: "missing packs" });
    expect(checkCatalog(json(503, { error: "offline" })).ok).toBe(false);
  });

  it("the catalog keys are exactly the keys of the schema client/src parses with", () => {
    expect([...CATALOG_KEYS].sort()).toEqual(Object.keys(planCatalogResponseSchema.shape).sort());
  });

  it("sitemap passes on 200 with a urlset and fails otherwise", () => {
    expect(checkSitemap(html(200, '<?xml version="1.0"?><urlset xmlns="x"></urlset>')).ok).toBe(true);
    expect(checkSitemap(html(200, HTML_ERROR)).ok).toBe(false);
    expect(checkSitemap(html(500, "")).ok).toBe(false);
  });

  // D-545 split /sitemap.xml into an index naming /sitemap-pages.xml and /sitemap-jobs.xml;
  // release verify must accept that valid index (D-598, #3348) and still fail a missing or foreign child.
  it("sitemap passes on a sitemapindex naming same-origin child sitemaps", () => {
    const index = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
      "  <sitemap><loc>https://skipwait.me/sitemap-pages.xml</loc></sitemap>",
      "  <sitemap><loc>https://skipwait.me/sitemap-jobs.xml</loc></sitemap>",
      "</sitemapindex>",
    ].join("\n");
    expect(checkSitemap(html(200, index))).toMatchObject({ ok: true, name: "/sitemap.xml answers" });
  });

  it("sitemap fails a sitemapindex with no child loc, a foreign-origin child or a non-XML child", () => {
    const empty = '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></sitemapindex>';
    expect(checkSitemap(html(200, empty))).toMatchObject({ ok: false, detail: "no child sitemap" });
    const foreign = '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><sitemap><loc>https://evil.example/sitemap.xml</loc></sitemap></sitemapindex>';
    expect(checkSitemap(html(200, foreign))).toMatchObject({ ok: false, detail: "foreign sitemap child" });
    const mixed = '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><sitemap><loc>https://skipwait.me/sitemap-pages.xml</loc></sitemap><sitemap><loc>https://evil.example/sitemap-jobs.xml</loc></sitemap></sitemapindex>';
    expect(checkSitemap(html(200, mixed))).toMatchObject({ ok: false, detail: "foreign sitemap child" });
    const nonXml = '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><sitemap><loc>https://skipwait.me/about</loc></sitemap></sitemapindex>';
    expect(checkSitemap(html(200, nonXml)).ok).toBe(false);
    expect(checkSitemap({ error: "timeout" })).toMatchObject({ ok: false, name: "/sitemap.xml answers" });
  });

  it("the signed-out private API must answer 401 JSON: 200 leaks, 5xx is down", () => {
    expect(checkSignedOut(json(401, { error: "Sign in" })).ok).toBe(true);
    expect(checkSignedOut(json(200, { notifications: [] })).ok).toBe(false);
    expect(checkSignedOut(json(500, { error: "x" })).ok).toBe(false);
    expect(checkSignedOut(html(401, HTML_ERROR)).ok).toBe(false);
  });

  it("the admin sign-in gate must redirect", () => {
    expect(checkAdminGate({ status: 302, body: "" }).ok).toBe(true);
    expect(checkAdminGate({ status: 403, body: "" }).ok).toBe(false);
    expect(checkAdminGate({ status: 502, body: HTML_ERROR }).ok).toBe(false);
  });

  it("parseJsonBody refuses HTML and junk", () => {
    expect(parseJsonBody(HTML_ERROR)).toBeNull();
    expect(parseJsonBody("not json")).toBeNull();
    expect(parseJsonBody('{"a":1}')).toEqual({ a: 1 });
  });
});

describe("browser pass", () => {
  it("passes a clean page and the browser's line for an expected 401", () => {
    const check = evaluatePage({
      route: "/",
      responses: [{ status: 200, url: "https://skipwait.me/" }, { status: 401, url: "https://skipwait.me/api/notifications" }],
      consoleErrors: ["Failed to load resource: the server responded with a status of 401 ()"],
    });
    expect(check.ok).toBe(true);
  });

  it("fails on an unexpected console error", () => {
    expect(evaluatePage({ route: "/", consoleErrors: ["TypeError: x is undefined"] })).toMatchObject({ ok: false, detail: expect.stringContaining("console: TypeError") });
    expect(evaluatePage({ route: "/", consoleErrors: ["Failed to load resource: the server responded with a status of 500 ()"] }).ok).toBe(false);
  });

  // #6171 (D-1386): the browser's 404 console line carries no URL, so the detail names the recorded same-origin response.
  it("names the same-origin 404 resource behind the browser's console line", () => {
    const check = evaluatePage({
      route: "/",
      responses: [{ status: 404, url: "https://skipwait.me/assets/index-ABC123.js" }, { status: 200, url: "https://skipwait.me/" }],
      consoleErrors: ["Failed to load resource: the server responded with a status of 404 ()"],
    });
    expect(check.ok).toBe(false);
    expect(check.detail).toContain("console: Failed to load resource: the server responded with a status of 404 ()");
    expect(check.detail).toContain("404 /assets/index-ABC123.js");
  });

  it("names a 404 resource by its path only, never its query string", () => {
    const check = evaluatePage({
      route: "/",
      responses: [{ status: 404, url: "https://skipwait.me/assets/index-ABC123.js?token=secret" }],
      consoleErrors: ["Failed to load resource: the server responded with a status of 404 ()"],
    });
    expect(check.ok).toBe(false);
    expect(check.detail).toContain("404 /assets/index-ABC123.js");
    expect(check.detail).not.toContain("token=secret");
  });

  it("keeps today's detail when the 404 console line has no matching recorded response", () => {
    const check = evaluatePage({
      route: "/",
      responses: [{ status: 200, url: "https://skipwait.me/" }],
      consoleErrors: ["Failed to load resource: the server responded with a status of 404 ()"],
    });
    expect(check.ok).toBe(false);
    expect(check.detail).toBe("console: Failed to load resource: the server responded with a status of 404 ()");
  });

  // #2835: Chrome prints this itself when FedCM finds no Google account to offer
  // a signed-out visitor; the smoke must not read the browser's "none" line as a defect.
  it("passes the browser's own FedCM line for a visitor with no Google account", () => {
    expect(evaluatePage({ route: "/plans", consoleErrors: ["Provider's accounts list is empty."] }).ok).toBe(true);
  });

  it("still fails a FedCM or console line that only resembles it", () => {
    for (const line of [
      "Warning: Provider's accounts list is empty.",
      "Provider's accounts list is empty. Retrying",
      "Provider's accounts list is empty",
      "Provider's accounts list is empty. ",
      "Provider's accounts list is empty.\n",
      "FedCM get() rejects with NetworkError: A network error occurred.",
      "FedCM get() rejects with AbortError: The request was aborted.",
    ]) {
      expect(evaluatePage({ route: "/plans", consoleErrors: [line] }).ok).toBe(false);
    }
    expect(evaluatePage({ route: "/plans", consoleErrors: ["Provider's accounts list is empty.", "TypeError: x is undefined"] }).ok).toBe(false);
  });

  // #2835 follow-up (#2892, #2896): Google's library logs the same FedCM rejection right after Chrome's line.
  const GSI_NO_ACCOUNT = "[GSI_LOGGER]: FedCM get() rejects with NetworkError: Error retrieving a token.";

  it("passes Google's log of the FedCM rejection on a page that also logged the no-account line", () => {
    expect(evaluatePage({ route: "/share", consoleErrors: ["Provider's accounts list is empty.", GSI_NO_ACCOUNT] }).ok).toBe(true);
    expect(evaluatePage({ route: "/share", consoleErrors: [GSI_NO_ACCOUNT, "Provider's accounts list is empty."] }).ok).toBe(true);
  });

  it("fails Google's rejection log without the browser's no-account line, so a real outage still shows", () => {
    const check = evaluatePage({ route: "/share", consoleErrors: [GSI_NO_ACCOUNT] });
    expect(check.ok).toBe(false);
    expect(check.detail).toContain("[GSI_LOGGER]");
  });

  it("still fails other Google log lines and lookalikes beside the no-account line", () => {
    for (const line of [
      "[GSI_LOGGER]: FedCM get() rejects with NetworkError: Error retrieving a token. ",
      "[GSI_LOGGER]: FedCM get() rejects with NetworkError: Error retrieving a token",
      "Warning [GSI_LOGGER]: FedCM get() rejects with NetworkError: Error retrieving a token.",
      "[GSI_LOGGER]: FedCM get() rejects with AbortError: Error retrieving a token.",
      "[GSI_LOGGER]: FedCM get() rejects with NetworkError: A network error occurred.",
      "[GSI_LOGGER]: The given origin is not allowed for the given client ID.",
    ]) {
      expect(evaluatePage({ route: "/share", consoleErrors: ["Provider's accounts list is empty.", line] }).ok).toBe(false);
    }
    expect(
      evaluatePage({ route: "/share", consoleErrors: ["Provider's accounts list is empty.", GSI_NO_ACCOUNT, "TypeError: x is undefined"] }).ok,
    ).toBe(false);
    expect(evaluatePage({ route: "/share", consoleErrors: ["Provider's accounts list is empty. ", GSI_NO_ACCOUNT] }).ok).toBe(false);
  });

  it("fails on a 5xx response on a public page, naming only the path", () => {
    const check = evaluatePage({ route: "/plans", responses: [{ status: 502, url: "https://skipwait.me/api/plans/catalog?token=secret" }] });
    expect(check.ok).toBe(false);
    expect(check.detail).toContain("502 /api/plans/catalog");
    expect(check.detail).not.toContain("secret");
  });

  it("fails on a page error or a navigation that never finished", () => {
    expect(evaluatePage({ route: "/", pageErrors: ["ReferenceError: boom"] }).ok).toBe(false);
    expect(evaluatePage({ route: "/", navigationError: "Timeout 45000ms exceeded" }).ok).toBe(false);
  });
});

describe("summary", () => {
  it("prints one line per check and fails when any check fails", () => {
    const pass = { name: "a", ok: true, detail: "fine" };
    const fail = { name: "b", ok: false, detail: "broken" };
    expect(formatLine(pass)).toBe("PASS  a — fine");
    expect(formatLine(fail)).toBe("FAIL  b — broken");
    expect(summarize([pass]).ok).toBe(true);
    expect(summarize([pass, fail])).toMatchObject({ ok: false, failing: [fail], lines: ["PASS  a — fine", "FAIL  b — broken"] });
    expect(summarize([]).ok).toBe(false);
  });
});

const run = (over: Record<string, unknown>) => ({
  id: 1,
  name: DEPLOY_WEB_WORKFLOW,
  head_branch: "main",
  head_sha: WEB,
  status: "completed",
  conclusion: "success",
  run_started_at: "2026-10-30T06:00:00Z",
  ...over,
});

describe("expected SHAs", () => {
  it("web comes from the newest successful Deploy Web run on main, never a failed, running, branch or API run", () => {
    const runs = [
      run({ id: 1, head_sha: OLD, run_started_at: "2026-10-30T05:00:00Z" }),
      run({ id: 2, head_sha: WEB, run_started_at: "2026-10-30T06:00:00Z" }),
      run({ id: 3, head_sha: "d".repeat(40), run_started_at: "2026-10-30T07:00:00Z", conclusion: "failure" }),
      run({ id: 4, head_sha: "e".repeat(40), run_started_at: "2026-10-30T08:00:00Z", status: "in_progress", conclusion: null }),
      run({ id: 5, head_sha: "f".repeat(40), run_started_at: "2026-10-30T09:00:00Z", head_branch: "agent/x" }),
      run({ id: 6, head_sha: API, run_started_at: "2026-10-30T10:00:00Z", name: DEPLOY_API_WORKFLOW }),
    ];
    expect(expectedWebSha(runs)).toBe(WEB);
    expect(expectedWebSha([])).toBeNull();
  });

  it("API comes from the api-runtime tag, peeled when annotated", () => {
    expect(expectedApiSha(`${API}\trefs/tags/api-runtime\n`)).toBe(API);
    expect(expectedApiSha(`${OLD}\trefs/tags/api-runtime\n${API}\trefs/tags/api-runtime^{}\n`)).toBe(API);
    expect(expectedApiSha("")).toBeNull();
  });
});

describe("webTargetOf", () => {
  const TARGET = "d".repeat(40);
  const status = (over: Record<string, unknown> = {}) => ({
    context: "release/web-target",
    state: "success",
    description: TARGET,
    created_at: "2026-12-22T04:00:00Z",
    updated_at: "2026-12-22T04:00:00Z",
    ...over,
  });

  it("returns the newest release/web-target success whose description is a 40-hex sha", () => {
    expect(webTargetOf([
      status({ description: OLD, created_at: "2026-12-22T03:00:00Z" }),
      status({ description: TARGET, created_at: "2026-12-22T04:00:00Z" }),
    ])).toBe(TARGET);
  });

  it("ignores other contexts, non-success states and malformed descriptions", () => {
    expect(webTargetOf([
      status({ context: "release/verified" }),
      status({ state: "failure" }),
      status({ state: "pending" }),
      status({ description: "not-a-sha" }),
      status({ description: null }),
      status({ description: "" }),
    ])).toBeNull();
    expect(webTargetOf([])).toBeNull();
    expect(webTargetOf(null)).toBeNull();
  });
});

describe("planVerification", () => {
  const tag = `${API}\trefs/tags/api-runtime\n`;
  const webTrigger = run({ id: 10, head_sha: WEB, run_started_at: "2026-10-30T06:00:00Z" });

  it("verifies a successful deploy with both expected SHAs and marks its head SHA", () => {
    expect(planVerification({ event: "workflow_run", trigger: webTrigger, runs: [webTrigger], apiTagOutput: tag })).toEqual({ action: "verify", statusSha: WEB, webSha: WEB, apiSha: API });
  });

  it("marks the deployed web target, not the run's head, when the release/web-target status names it", () => {
    const TARGET = "d".repeat(40);
    expect(planVerification({ event: "workflow_run", trigger: webTrigger, runs: [webTrigger], apiTagOutput: tag, webTarget: TARGET }))
      .toEqual({ action: "verify", statusSha: TARGET, webSha: TARGET, apiSha: API });
  });

  it("DEPLOY-web-own-target: marks a web target newer than the live API commit on its own", () => {
    // The api-runtime tag stays on the older OLD commit while the web deployed its own newer green merge TARGET.
    const TARGET = "f".repeat(40);
    const olderTag = `${OLD}\trefs/tags/api-runtime\n`;
    expect(planVerification({ event: "workflow_run", trigger: webTrigger, runs: [webTrigger], apiTagOutput: olderTag, webTarget: TARGET }))
      .toEqual({ action: "verify", statusSha: TARGET, webSha: TARGET, apiSha: OLD });
  });

  it("an API-triggered completion marks the deployed web target too", () => {
    const TARGET = "d".repeat(40);
    const NEW = "e".repeat(40);
    const apiOk = run({ id: 12, name: DEPLOY_API_WORKFLOW, head_sha: NEW, run_started_at: "2026-10-30T06:00:00Z" });
    const movedTag = `${NEW}\trefs/tags/api-runtime\n`;
    expect(planVerification({ event: "workflow_run", trigger: apiOk, runs: [webTrigger, apiOk], apiTagOutput: movedTag, webTarget: TARGET }))
      .toMatchObject({ action: "verify", statusSha: TARGET, webSha: TARGET, apiSha: NEW });
  });

  it("a malformed web target falls back to the newest successful web run's head", () => {
    expect(planVerification({ event: "workflow_run", trigger: webTrigger, runs: [webTrigger], apiTagOutput: tag, webTarget: "not-a-sha" }))
      .toEqual({ action: "verify", statusSha: WEB, webSha: WEB, apiSha: API });
  });

  it("a superseded run exits without a status when a newer deploy of the same kind is running", () => {
    const newer = run({ id: 11, head_sha: OLD, status: "in_progress", conclusion: null, run_started_at: "2026-10-30T06:05:00Z" });
    const plan = planVerification({ event: "workflow_run", trigger: webTrigger, runs: [webTrigger, newer], apiTagOutput: tag });
    expect(plan.action).toBe("superseded");
    expect(plan).not.toHaveProperty("statusSha");
  });

  it("an older run still going does not supersede, the other deploy kind running does", () => {
    const older = run({ id: 9, status: "queued", conclusion: null, run_started_at: "2026-10-30T05:00:00Z" });
    expect(supersededBy(webTrigger, [webTrigger, older])).toBeNull();
    const api = run({ id: 12, name: DEPLOY_API_WORKFLOW, status: "in_progress", conclusion: null, run_started_at: "2026-10-30T05:59:00Z" });
    expect(supersededBy(webTrigger, [webTrigger, api])).toBe(api);
  });

  // D-240 (a): replaces "a deploy that did not succeed is left to its Deploy failed issue".
  it.each(["failure", "cancelled", "timed_out"])("a failed deploy (%s) is checked against what is live and never marks its own head verified", conclusion => {
    const NEW = "d".repeat(40);
    const webDone = run({ id: 20, head_sha: WEB, run_started_at: "2026-10-30T05:00:00Z" });
    const failedApi = run({ id: 21, name: DEPLOY_API_WORKFLOW, head_sha: NEW, conclusion, run_started_at: "2026-10-30T06:00:00Z" });
    const plan = planVerification({ event: "workflow_run", trigger: failedApi, runs: [webDone, failedApi], apiTagOutput: tag });
    expect(plan).toMatchObject({ action: "verify", webSha: WEB, apiSha: API });
    expect(plan.statusSha).toBeNull();
    expect(plan.statusSha).not.toBe(NEW);
    expect(incidentShaFor(plan)).toBe(WEB);
    expect(incidentShaFor(plan)).not.toBe(NEW);
  });

  it("a failed web deploy is checked too, at the last successful web head, without marking the failed head", () => {
    const NEW = "d".repeat(40);
    const webDone = run({ id: 20, head_sha: WEB, run_started_at: "2026-10-30T05:00:00Z" });
    const failedWeb = run({ id: 22, head_sha: NEW, conclusion: "failure", run_started_at: "2026-10-30T06:00:00Z" });
    const plan = planVerification({ event: "workflow_run", trigger: failedWeb, runs: [webDone, failedWeb], apiTagOutput: tag });
    expect(plan).toMatchObject({ action: "verify", statusSha: null, webSha: WEB, apiSha: API });
  });

  describe("D-240 (b): a partial deploy checks each side at its own expected SHA", () => {
    const NEW = "d".repeat(40);
    const prevWeb = run({ id: 30, head_sha: WEB, run_started_at: "2026-10-30T05:00:00Z" });

    it("API live at the new SHA, web not: API at NEW, web at the previous successful head", () => {
      const apiOk = run({ id: 31, name: DEPLOY_API_WORKFLOW, head_sha: NEW, run_started_at: "2026-10-30T06:00:00Z" });
      const webFailed = run({ id: 32, head_sha: NEW, conclusion: "failure", run_started_at: "2026-10-30T06:01:00Z" });
      const movedTag = `${NEW}\trefs/tags/api-runtime\n`;
      const runs = [prevWeb, apiOk, webFailed];
      // REL-web-target-verify: release/verified goes on the deployed web SHA (WEB), not the API run's head.
      expect(planVerification({ event: "workflow_run", trigger: apiOk, runs, apiTagOutput: movedTag })).toMatchObject({ action: "verify", statusSha: WEB, webSha: WEB, apiSha: NEW });
      const fromWeb = planVerification({ event: "workflow_run", trigger: webFailed, runs, apiTagOutput: movedTag });
      expect(fromWeb).toMatchObject({ action: "verify", statusSha: null, webSha: WEB, apiSha: NEW });
      expect(incidentShaFor(fromWeb)).toBe(WEB);
    });

    it("web live at the new SHA, API not: web at NEW, API at the unmoved tag", () => {
      const webOk = run({ id: 33, head_sha: NEW, run_started_at: "2026-10-30T06:00:00Z" });
      const apiFailed = run({ id: 34, name: DEPLOY_API_WORKFLOW, head_sha: NEW, conclusion: "failure", run_started_at: "2026-10-30T06:01:00Z" });
      const runs = [prevWeb, webOk, apiFailed];
      expect(planVerification({ event: "workflow_run", trigger: webOk, runs, apiTagOutput: tag })).toMatchObject({ action: "verify", statusSha: NEW, webSha: NEW, apiSha: API });
      const fromApi = planVerification({ event: "workflow_run", trigger: apiFailed, runs, apiTagOutput: tag });
      expect(fromApi).toMatchObject({ action: "verify", statusSha: null, webSha: NEW, apiSha: API });
      expect(fromApi.apiSha).not.toBe(NEW);
    });
  });

  describe("D-240 (c): supersession and one incident per live state", () => {
    const NEW = "d".repeat(40);
    const webDone = run({ id: 40, head_sha: WEB, run_started_at: "2026-10-30T05:00:00Z" });
    const failedApi = run({ id: 41, name: DEPLOY_API_WORKFLOW, head_sha: NEW, conclusion: "failure", run_started_at: "2026-10-30T06:00:00Z" });

    it.each(["queued", "in_progress"])("a newer %s run of the same kind supersedes a failed completion: no status, no issue", status => {
      const newer = run({ id: 42, name: DEPLOY_API_WORKFLOW, head_sha: OLD, status, conclusion: null, run_started_at: "2026-10-30T06:05:00Z" });
      const plan = planVerification({ event: "workflow_run", trigger: failedApi, runs: [webDone, failedApi, newer], apiTagOutput: tag });
      expect(plan.action).toBe("superseded");
      expect(plan).not.toHaveProperty("statusSha");
      expect(incidentShaFor(plan)).toBeNull();
    });

    it("any running run of the other kind supersedes a failed completion", () => {
      const otherKind = run({ id: 43, head_sha: OLD, status: "in_progress", conclusion: null, run_started_at: "2026-10-30T04:00:00Z" });
      const plan = planVerification({ event: "workflow_run", trigger: failedApi, runs: [webDone, failedApi, otherKind], apiTagOutput: tag });
      expect(plan.action).toBe("superseded");
      expect(incidentShaFor(plan)).toBeNull();
    });

    it("two failed completions over the same live SHAs name one incident, not two", () => {
      const failedApiAgain = run({ id: 44, name: DEPLOY_API_WORKFLOW, head_sha: OLD, conclusion: "timed_out", run_started_at: "2026-10-30T07:00:00Z" });
      const failedWeb = run({ id: 45, head_sha: NEW, conclusion: "cancelled", run_started_at: "2026-10-30T07:30:00Z" });
      const runs = [webDone, failedApi, failedApiAgain, failedWeb];
      const titles = [failedApi, failedApiAgain, failedWeb].map(trigger => {
        const plan = planVerification({ event: "workflow_run", trigger, runs, apiTagOutput: tag });
        expect(plan).toMatchObject({ action: "verify", statusSha: null, webSha: WEB, apiSha: API });
        return releaseIncidentTitle(incidentShaFor(plan));
      });
      expect(new Set(titles)).toEqual(new Set([releaseIncidentTitle(WEB)]));
    });
  });

  it("a dispatch marks the SHA it was given", () => {
    expect(planVerification({ event: "workflow_dispatch", dispatchSha: OLD, runs: [webTrigger], apiTagOutput: tag })).toMatchObject({ action: "verify", statusSha: OLD });
  });

  // D-551: the catch-up dispatches Release verify after a completion; if another deploy starts before the
  // dispatched plan step runs, it must not smoke the moving site (no status, no issue, visible supersession).
  it.each([
    ["queued", DEPLOY_WEB_WORKFLOW],
    ["in_progress", DEPLOY_WEB_WORKFLOW],
    ["waiting", DEPLOY_API_WORKFLOW],
    ["pending", DEPLOY_API_WORKFLOW],
  ])("a dispatch is superseded without a status or incident while a deploy run is %s instead of smoking a moving site", (status, name) => {
    const active = run({ id: 50, name, head_sha: WEB, status, conclusion: null, run_started_at: "2026-12-17T07:00:00Z" });
    const plan = planVerification({ event: "workflow_dispatch", dispatchSha: OLD, runs: [webTrigger, active], apiTagOutput: tag });
    expect(plan).toMatchObject({ action: "superseded" });
    expect(plan).not.toHaveProperty("statusSha");
    expect(plan.reason).toContain(String(active.id));
    expect(incidentShaFor(plan)).toBeNull();
  });

  it("a dispatch verifies again once no deploy run is queued or running", () => {
    const done = run({ id: 51, name: DEPLOY_API_WORKFLOW, head_sha: WEB, status: "completed", conclusion: "success", run_started_at: "2026-12-17T07:00:00Z" });
    expect(planVerification({ event: "workflow_dispatch", dispatchSha: OLD, runs: [webTrigger, done], apiTagOutput: tag })).toMatchObject({ action: "verify", statusSha: OLD });
  });

  it("fails loudly when an expected SHA cannot be found", () => {
    expect(planVerification({ event: "workflow_dispatch", dispatchSha: OLD, runs: [], apiTagOutput: tag }).action).toBe("fail");
    expect(planVerification({ event: "workflow_dispatch", dispatchSha: OLD, runs: [webTrigger], apiTagOutput: "" }).action).toBe("fail");
  });
});

describe("D-951: verification on a settled live release while a deploy is queued or running", () => {
  const tag = `${API}\trefs/tags/api-runtime\n`;
  const webTrigger = run({ id: 10, head_sha: WEB, run_started_at: "2026-10-30T06:00:00Z" });
  const activeWeb = run({ id: 70, name: DEPLOY_WEB_WORKFLOW, head_sha: OLD, status: "in_progress", conclusion: null, run_started_at: "2026-10-30T06:05:00Z" });
  const activeApi = run({ id: 71, name: DEPLOY_API_WORKFLOW, head_sha: OLD, status: "queued", conclusion: null, run_started_at: "2026-10-30T06:05:00Z" });

  it("allows a dispatched verification when the live web and API equal the expected heads", () => {
    const plan = planVerification({ event: "workflow_dispatch", dispatchSha: OLD, runs: [webTrigger, activeWeb], apiTagOutput: tag, liveWebSha: WEB, liveApiSha: API });
    expect(plan).toMatchObject({ action: "verify", statusSha: OLD, webSha: WEB, apiSha: API });
    expect(planVerification({ event: "workflow_dispatch", dispatchSha: OLD, runs: [webTrigger, activeApi], apiTagOutput: tag, liveWebSha: WEB, liveApiSha: API })).toMatchObject({ action: "verify", statusSha: OLD });
  });

  it("allows a deploy-completion verification when a newer deploy is active and the live release is settled", () => {
    const plan = planVerification({ event: "workflow_run", trigger: webTrigger, runs: [webTrigger, activeWeb], apiTagOutput: tag, liveWebSha: WEB, liveApiSha: API });
    expect(plan).toMatchObject({ action: "verify", statusSha: WEB, webSha: WEB, apiSha: API });
  });

  it("keeps the existing wait/supersede semantics when the live SHAs are ahead of or behind the expected heads", () => {
    for (const live of [{ liveWebSha: OLD, liveApiSha: API }, { liveWebSha: WEB, liveApiSha: OLD }, { liveWebSha: null, liveApiSha: API }, { liveWebSha: WEB, liveApiSha: null }]) {
      const dispatch = planVerification({ event: "workflow_dispatch", dispatchSha: OLD, runs: [webTrigger, activeWeb], apiTagOutput: tag, ...live });
      expect(dispatch).toMatchObject({ action: "superseded" });
      expect(dispatch).not.toHaveProperty("statusSha");
      expect(incidentShaFor(dispatch)).toBeNull();
      const completion = planVerification({ event: "workflow_run", trigger: webTrigger, runs: [webTrigger, activeWeb], apiTagOutput: tag, ...live });
      expect(completion).toMatchObject({ action: "superseded" });
    }
  });

  it("liveReleaseSettled is true only when both live SHAs are valid and equal to the expected heads", () => {
    expect(liveReleaseSettled({ liveWebSha: WEB, liveApiSha: API, webSha: WEB, apiSha: API })).toBe(true);
    expect(liveReleaseSettled({ liveWebSha: OLD, liveApiSha: API, webSha: WEB, apiSha: API })).toBe(false);
    expect(liveReleaseSettled({ liveWebSha: WEB, liveApiSha: OLD, webSha: WEB, apiSha: API })).toBe(false);
    expect(liveReleaseSettled({ liveWebSha: null, liveApiSha: API, webSha: WEB, apiSha: API })).toBe(false);
    expect(liveReleaseSettled({ liveWebSha: WEB, liveApiSha: API, webSha: null, apiSha: API })).toBe(false);
  });

  it("smokeVerdict turns a mid-run SHA switch into inconclusive and keeps a real failure with unchanged SHAs", () => {
    expect(smokeVerdict({ ok: true, expectedWebSha: WEB, expectedApiSha: API, liveWebSha: WEB, liveApiSha: API })).toBe("verified");
    expect(smokeVerdict({ ok: false, expectedWebSha: WEB, expectedApiSha: API, liveWebSha: WEB, liveApiSha: API })).toBe("failed");
    expect(smokeVerdict({ ok: true, expectedWebSha: WEB, expectedApiSha: API, liveWebSha: OLD, liveApiSha: API })).toBe("inconclusive");
    expect(smokeVerdict({ ok: false, expectedWebSha: WEB, expectedApiSha: API, liveWebSha: WEB, liveApiSha: OLD })).toBe("inconclusive");
    expect(smokeVerdict({ ok: true, expectedWebSha: WEB, expectedApiSha: API, liveWebSha: null, liveApiSha: API })).toBe("inconclusive");
  });
});

describe("activeDeployRun", () => {
  it("finds any queued, waiting, pending, requested or running deploy run on main", () => {
    for (const status of ["queued", "waiting", "pending", "requested", "in_progress"]) {
      const active = run({ id: 60, name: DEPLOY_WEB_WORKFLOW, status, conclusion: null });
      expect(activeDeployRun([run({ id: 61 }), active])).toMatchObject({ id: 60, status });
    }
    expect(activeDeployRun([run({ id: 62, name: DEPLOY_API_WORKFLOW, status: "in_progress", conclusion: null })])).toMatchObject({ id: 62 });
  });

  it("ignores completed deploys, other branches, other workflows and nothing", () => {
    expect(activeDeployRun([run({ id: 63, status: "completed", conclusion: "success" })])).toBeNull();
    expect(activeDeployRun([run({ id: 64, status: "in_progress", conclusion: null, head_branch: "agent/x" })])).toBeNull();
    expect(activeDeployRun([run({ id: 65, name: "Some other workflow", status: "in_progress", conclusion: null })])).toBeNull();
    expect(activeDeployRun([])).toBeNull();
    expect(activeDeployRun(undefined)).toBeNull();
  });
});

describe("incident text", () => {
  it("names the release by its short SHA and carries the failing lines, no ids beyond the SHAs", () => {
    expect(releaseIncidentTitle(WEB)).toBe("Release not verified: aaaaaaaa");
    const body = releaseIncidentBody({ sha: WEB, webSha: WEB, apiSha: API, lines: ["FAIL  x — y"], runUrl: "https://github.com/o/r/actions/runs/1" });
    expect(body).toContain("FAIL  x — y");
    expect(body).toContain(API);
  });
});

const workflowText = (file: string) => readFileSync(`.github/workflows/${file}`, "utf8");
const nameLine = (text: string) => /^name:\s*(.+)$/m.exec(text)?.[1]?.trim();

/** The actions/github-script body of a workflow's "Notify sync status" step, with GitHub expressions filled in. */
function notifyScript(file: string, status: string, workflow: string, sha: string): string {
  const lines = workflowText(file).split("\n");
  const step = lines.findIndex(l => l.includes("- name: Notify sync status"));
  expect(step).toBeGreaterThan(-1);
  const scriptAt = lines.findIndex((l, i) => i > step && /^\s*script: \|\s*$/.test(l));
  expect(scriptAt).toBeGreaterThan(step);
  const indent = /^(\s*)/.exec(lines[scriptAt])![1].length;
  const body: string[] = [];
  for (let i = scriptAt + 1; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() !== "" && /^(\s*)/.exec(line)![1].length <= indent) break;
    body.push(line.slice(Math.min(indent + 2, line.length)));
  }
  return body.join("\n")
    .replace(/\$\{\{\s*job\.status\s*\}\}/g, status)
    .replace(/\$\{\{\s*github\.workflow\s*\}\}/g, workflow)
    // REL-web-follows-api: the incident names the commit the run actually deployed, which is the resolved target,
    // not the run head. The helper substitutes both so a workflow may use either.
    .replace(/\$\{\{\s*steps\.target\.outputs\.sha\s*\}\}/g, sha)
    // DEPLOY-red-fallback-loud (#5879): the summary and incident name the shipped target and main tip.
    .replace(/\$\{\{\s*needs\.resolve-target\.outputs\.target\s*\}\}/g, sha)
    .replace(/\$\{\{\s*needs\.resolve-target\.outputs\.tip\s*\}\}/g, sha)
    .replace(/\$\{\{\s*github\.sha\s*\}\}/g, sha);
}

type OpenIncident = { number: number; title: string; body?: string | null; pull_request?: object };

/** Run a workflow's "Notify sync status" script against a fake GitHub and report what it did. */
async function runNotify(file: string, status: string, workflow: string, sha: string, open: OpenIncident[]) {
  const script = notifyScript(file, status, workflow, sha);
  const comments: number[] = [], closed: number[] = [], created: Array<{ title: string; body: string }> = [];
  const github = {
    paginate: async () => open,
    rest: {
      issues: {
        listForRepo: {},
        createComment: async ({ issue_number }: { issue_number: number }) => { comments.push(issue_number); },
        update: async ({ issue_number, state }: { issue_number: number; state: string }) => { if (state === "closed") closed.push(issue_number); },
        createLabel: async () => {},
        create: async ({ title, body }: { title: string; body: string }) => { created.push({ title, body }); return { data: { number: 900 + created.length } }; },
      },
    },
  };
  const context = { repo: { owner: "o", repo: "r" }, serverUrl: "https://github.com", runId: "1" };
  const fn = new Function("github", "context", "console", `return (async () => {\n${script}\n})();`);
  await fn(github, context, { log: () => {} });
  return { comments, closed, created };
}

describe("release-verify.yml", () => {
  const wf = existsSync(".github/workflows/release-verify.yml") ? workflowText("release-verify.yml") : "";
  const stepBlock = (name: string) => {
    const start = wf.indexOf(`- name: ${name}`);
    if (start === -1) return "";
    const next = wf.indexOf("- name:", start + 1);
    return wf.slice(start, next === -1 ? undefined : next);
  };

  it("listens to the exact names of both deploy workflows", () => {
    const apiName = nameLine(workflowText("deploy-api.yml"));
    const webName = nameLine(workflowText("deploy-pages.yml"));
    expect(apiName).toBe(DEPLOY_API_WORKFLOW);
    expect(webName).toBe(DEPLOY_WEB_WORKFLOW);
    const listed = /workflows:\s*\[([^\]]*)\]/.exec(wf)?.[1] ?? "";
    const names = [...listed.matchAll(/"([^"]+)"/g)].map(match => match[1]);
    expect(names.sort()).toEqual([apiName, webName].sort());
  });

  it("runs on completed main deploys and on dispatch with a SHA input", () => {
    expect(wf).toMatch(/workflow_run:[\s\S]*types:\s*\[completed\][\s\S]*branches:\s*\[main\]/);
    expect(wf).toMatch(/workflow_dispatch:[\s\S]*inputs:[\s\S]*sha:/);
  });

  it("sets the release/verified status and opens one incident per release", () => {
    expect(wf).toContain("statuses: write");
    expect(wf).toContain("issues: write");
    expect(wf).toContain("release/verified");
    expect(wf).toContain("gh label create incident --color B60205 --force");
  });

  it("D-240: status steps run only with a status SHA, and the incident is named by the planned incident SHA", () => {
    const verified = stepBlock("Release verified");
    expect(verified).toMatch(/if: [^\n]*steps\.plan\.outputs\.status_sha != ''/);
    expect(wf).toContain("INCIDENT_SHA: ${{ steps.plan.outputs.incident_sha }}");
    expect(wf).toMatch(/title="Release not verified: \$\{release:0:8\}"/);
    expect(wf).toMatch(/release="\$\{INCIDENT_SHA/);
  });

  it("never derives a SHA from path filters", () => {
    expect(wf).not.toMatch(/git log[^\n]*--\s/);
  });

  it("D-951: an inconclusive smoke sets no status and calls no failure step", () => {
    const smoke = stepBlock("Smoke the live release");
    expect(smoke).toMatch(/code=\$\?/);
    expect(smoke).toMatch(/\[ "\$code" = 3 \][^\n]*inconclusive=true/);
    const failure = stepBlock("Release not verified");
    expect(failure).toMatch(/if: always\(\) && \(steps\.plan\.outputs\.action == 'fail' \|\| \(steps\.plan\.outputs\.action == 'verify' && steps\.refuse\.outputs\.refused != 'true' && steps\.smoke\.outputs\.verified != 'true' && steps\.smoke\.outputs\.inconclusive != 'true'\)\)/);
    const superseded = stepBlock("Release verify superseded");
    expect(superseded).toMatch(/if: steps\.plan\.outputs\.action == 'verify' && steps\.smoke\.outputs\.inconclusive == 'true'/);
    expect(superseded).not.toMatch(/gh api|gh issue|statuses\//);
  });

  it("D-951: an inconclusive or refused run leaves no release/verified status on the live commit", () => {
    // GitHub commit statuses are append-only: a pending status written before the smoke stays on the
    // live commit after an inconclusive or refused run, so no status may be written before the smoke.
    expect(wf).not.toMatch(/state=pending/);
    expect(wf).not.toContain("Mark the release pending");
    const refuse = stepBlock("Refuse the run while production is being redeployed");
    expect(refuse).toMatch(/id: refuse/);
    expect(refuse).toMatch(/echo "refused=true" >> "\$GITHUB_OUTPUT"/);
    expect(refuse).not.toMatch(/exit 1/);
    const smoke = stepBlock("Smoke the live release");
    expect(smoke).toMatch(/if: steps\.plan\.outputs\.action == 'verify' && steps\.refuse\.outputs\.refused != 'true'/);
    const refused = stepBlock("Release verify refused");
    expect(refused).toMatch(/if: steps\.plan\.outputs\.action == 'verify' && steps\.refuse\.outputs\.refused == 'true'/);
    expect(refused).not.toMatch(/gh api|gh issue|statuses\//);
  });
});

describe("deploy workflow notices", () => {
  it.each(["deploy-api.yml", "deploy-pages.yml"])("%s no longer comments on whichever issue is newest", file => {
    const text = workflowText(file);
    expect(text).not.toMatch(/state: 'all', per_page: 1/);
    expect(text).toContain("Deploy failed: ");
    expect(text).toContain("'incident'");
  });

  // #2509 was opened as "Deploy failed: Deploy API (Cloudflare Containers)", then retitled to name the bug; the
  // exact-title match never closed it after the fix deployed, so light 7 held every landing (D-212).
  it.each([
    ["deploy-api.yml", "Deploy API (Cloudflare Containers)", "Deploy Web (Cloudflare Pages)"],
    ["deploy-pages.yml", "Deploy Web (Cloudflare Pages)", "Deploy API (Cloudflare Containers)"],
  ])("%s finds its incident by title or by its body marker after a retitle", (file, workflow, other) => {
    const text = workflowText(file);
    const lines = text.split("\n");
    const title = lines.find(l => l.includes("const title = `Deploy failed: "));
    const start = lines.findIndex(l => l.includes("const marker = `— workflow: "));
    const end = lines.findIndex((l, i) => i > start && l.includes("const matching = open.filter(ours);"));
    expect(title).toBeDefined();
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    const source = [title, ...lines.slice(start, end)].join("\n").split("${{ github.workflow }}").join(workflow);
    const ours = new Function(`${source}\nreturn ours;`)() as (issue: { title: string; body?: string | null; pull_request?: object }) => boolean;
    const sha = "a".repeat(40);
    const failed = `Deploy failure — workflow: ${workflow}, commit: ${sha}, run: https://github.com/o/r/actions/runs/1`;
    expect(ours({ title: `Deploy failed: ${workflow}`, body: "anything" })).toBe(true);
    expect(ours({ title: "P0: API readiness fails during session-revocation schema validation", body: failed })).toBe(true);
    expect(ours({ title: "P0: renamed", body: `${failed}\n\nAPI did not converge` })).toBe(true);
    expect(ours({ title: "P0: renamed", body: failed.replace(workflow, other) })).toBe(false);
    expect(ours({ title: "Release not verified: abc", body: "Deploy is fine — workflow mentioned later" })).toBe(false);
    expect(ours({ title: "P0: someone quoted it", body: `See:\n${failed}` })).toBe(false);
    expect(ours({ title: "P0: no body", body: null })).toBe(false);
    expect(ours({ title: `Deploy failed: ${workflow}`, body: failed, pull_request: {} })).toBe(false);
  });

  // D-827: one failed run opened two incidents (#3846, #3847) because the did-not-converge step and the
  // notify step each created one; the next success closed only the first, so light 7 stayed red.
  it.each([
    ["deploy-api.yml", "Deploy API (Cloudflare Containers)"],
    ["deploy-pages.yml", "Deploy Web (Cloudflare Pages)"],
  ])("%s closes every matching open incident on success", async (file, workflow) => {
    const sha = "a".repeat(40);
    const failed = `Deploy failure — workflow: ${workflow}, commit: ${sha}, run: https://github.com/o/r/actions/runs/1`;
    const open = [
      { number: 3846, title: `Deploy failed: ${workflow}`, body: failed },
      { number: 3847, title: `Deploy failed: ${workflow}`, body: failed },
      { number: 12, title: "P0: unrelated incident", body: "something else" },
    ];
    const result = await runNotify(file, "success", workflow, sha, open);
    expect(result.closed.sort()).toEqual([3846, 3847]);
    expect(result.comments.sort()).toEqual([3846, 3847]);
    expect(result.created).toEqual([]);
  });

  it.each([
    ["deploy-api.yml", "Deploy API (Cloudflare Containers)"],
    ["deploy-pages.yml", "Deploy Web (Cloudflare Pages)"],
  ])("%s opens one incident on failure and comments on an existing one", async (file, workflow) => {
    const sha = "a".repeat(40);
    const opened = await runNotify(file, "failure", workflow, sha, []);
    expect(opened.created).toHaveLength(1);
    expect(opened.created[0].title).toBe(`Deploy failed: ${workflow}`);
    const existing = await runNotify(file, "failure", workflow, sha, [{ number: 7, title: `Deploy failed: ${workflow}`, body: "" }]);
    expect(existing.created).toEqual([]);
    expect(existing.comments).toEqual([7]);
  });

  it("deploy-pages.yml did-not-converge step reuses an existing incident (title or marker) and never creates a second one", () => {
    const text = workflowText("deploy-pages.yml");
    const start = text.indexOf("- name: Record that the web was not deployed because the API did not converge");
    const end = text.indexOf("- name:", start + 1);
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    const step = text.slice(start, end);
    expect(step).not.toContain("gh issue create");
    expect(step).toContain("gh issue comment");
    const match = /node -e '([^']+)'/.exec(step);
    expect(match).not.toBeNull();
    const workflow = "Deploy Web (Cloudflare Pages)";
    const title = `Deploy failed: ${workflow}`;
    const sha = "a".repeat(40);
    const failed = `Deploy failure — workflow: ${workflow}, commit: ${sha}, run: https://github.com/o/r/actions/runs/1`;
    const run = (open: unknown[]) => execFileSync(process.execPath, ["-e", match![1]], {
      input: JSON.stringify(open),
      env: { ...process.env, TITLE: title, WORKFLOW: workflow },
      encoding: "utf8",
    });
    expect(run([{ number: 3846, title: "P0: renamed", body: failed }])).toBe("3846");
    expect(run([{ number: 3847, title, body: "" }])).toBe("3847");
    expect(run([{ number: 9, title: "P0: other", body: "unrelated" }])).toBe("");
  });

  it("deploy-api.yml keeps the D-238 shape: id: deploy, both verify steps runtime-only, marker on the shipped commit", () => {
    const text = workflowText("deploy-api.yml");
    expect(text).toMatch(/- name: Deploy container image \+ worker\n\s+id: deploy\n\s+if: steps\.changes\.outputs\.classification == 'runtime'\n/);
    for (const step of ["Verify administrator sign-in gate", "Verify active Cloudflare container release"]) {
      expect(text).toMatch(new RegExp(`- name: ${step}\\n(?:\\s+#[^\\n]*\\n)*\\s+if: steps\\.changes\\.outputs\\.classification == 'runtime'\\n`));
    }
    expect(text).not.toMatch(/steps\.deploy\.outcome/);
    // DEPLOY-newest-tested: the run ships the newest commit whose own CI is green, which is not always the
    // commit it was queued for. The marker must therefore name the commit the run actually shipped, never
    // `github.sha` — a tag pointing at a commit that was not deployed is what `classify-api-changes.sh` reads
    // to decide what changed since the last deploy.
    expect(text).toContain(
      [
        "      - name: Update deployed runtime marker",
        "        if: steps.changes.outputs.classification == 'runtime'",
        "        env:",
        "          GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}",
        '        run: gh api --method PATCH "repos/$GITHUB_REPOSITORY/git/refs/tags/api-runtime" -f sha="${{ needs.resolve-target.outputs.target }}" -F force=true',
        "",
      ].join("\n"),
    );
    expect(text).not.toContain('git tag -f api-runtime "${{ github.sha }}"');
    // Everything that decides or records which commit ships reads the resolved target: the build checkout,
    // the recorded commit, the stamped release identity and every verify step's expected sha.
    for (const line of [
      "          ref: ${{ needs.resolve-target.outputs.target }}",
      '        run: echo "${{ needs.resolve-target.outputs.target }}" > commit-sha.txt',
      "          EXPECTED_SHA: ${{ needs.resolve-target.outputs.target }}",
    ]) {
      expect(text, `deploy must ship the resolved target: ${line.trim()}`).toContain(line);
    }
    const marker = text.indexOf("- name: Update deployed runtime marker");
    expect(text.indexOf("- name: Verify active Cloudflare container release")).toBeLessThan(marker);
    expect(text.indexOf("- name: Verify administrator sign-in gate")).toBeLessThan(marker);
  });
});
