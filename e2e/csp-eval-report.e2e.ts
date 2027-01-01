// PERF-zod-eval-csp-report (D-1370): a signed-out page view must raise no `eval` CSP violation and
// post no eval report to /api/csp-report. BUG-3042 regressed on 26 Dec 2026 when the goal-common
// chunk began constructing Zod schemas at module scope before main.tsx's zodJitless config call
// ran; Zod's cached allowsEval probe calls new Function("") and the enforced CSP (script-src 'self',
// no 'unsafe-eval') refuses it. This journey loads the built dist/index.js under its enforced policy.
import { expect, test } from "./fixtures";

const ROUTES = ["/", "/explore", "/explore/stripe"];

type CspViolation = { blockedURI: string; violatedDirective: string; sourceFile: string };
type CspReport = { blocked: string; directive: string };
type ProbeWindow = Window & { __swCspViolations?: CspViolation[] };
type WindowWithZodConfig = Window & { __zod_globalConfig?: { jitless?: boolean } };

/** The blocked-uri and directive of a legacy CSP report body, or null for anything else. */
function reportOf(body: string | null): CspReport | null {
  if (!body) return null;
  try {
    const parsed = JSON.parse(body) as { "csp-report"?: { "blocked-uri"?: string; "effective-directive"?: string; "violated-directive"?: string } };
    const report = parsed["csp-report"];
    if (!report) return null;
    return {
      blocked: report["blocked-uri"] ?? "",
      directive: report["effective-directive"] ?? report["violated-directive"] ?? "",
    };
  } catch {
    return null;
  }
}

test("signed-out page views raise zero eval CSP violations and post zero eval reports", async ({ newContext }) => {
  test.setTimeout(120_000);
  for (const route of ROUTES) {
    const context = await newContext();
    const evalReports: CspReport[] = [];
    context.on("request", request => {
      const url = new URL(request.url());
      if (request.method() !== "POST" || url.pathname !== "/api/csp-report") return;
      const report = reportOf(request.postData());
      if (report && report.blocked === "eval") evalReports.push(report);
    });
    await context.addInitScript(() => {
      const violations: CspViolation[] = [];
      (window as ProbeWindow).__swCspViolations = violations;
      window.addEventListener("securitypolicyviolation", event => {
        violations.push({ blockedURI: event.blockedURI, violatedDirective: event.violatedDirective, sourceFile: event.sourceFile });
      });
    });
    const page = await context.newPage();
    const goalCommon = page.waitForResponse(
      response => /\/assets\/goal-common-[^/]+\.js$/.test(new URL(response.url()).pathname),
      { timeout: 30_000 },
    );
    await page.goto(route, { waitUntil: "domcontentloaded" });
    // Every route's entry statically imports goal-common, whose module scope constructs Zod schemas.
    await goalCommon;
    await page.waitForLoadState("load");
    // Let the chunk evaluate and any CSP report POST reach the server.
    await page.waitForTimeout(750);

    const violations = await page.evaluate(() => (window as ProbeWindow).__swCspViolations ?? []);
    const evalViolations = violations.filter(violation => violation.blockedURI === "eval");
    expect(evalViolations, `${route} eval CSP violations`).toEqual([]);
    expect(evalReports, `${route} eval CSP report POSTs`).toEqual([]);
    // The early head bootstrap is what makes the probe return false before any chunk evaluates.
    expect(await page.evaluate(() => (window as WindowWithZodConfig).__zod_globalConfig?.jitless), `${route} jitless flag`).toBe(true);
    await context.close();
  }
});
