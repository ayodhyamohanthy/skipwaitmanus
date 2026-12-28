import { z } from "zod";

export const REAL_PAGE_BUDGET_MS = 2500;
// Promote this persisted setting only after the fixed route set has a passing baseline.
// D-2711 (PERF-budget-enforce-rollback): the 2500 ms band straddles the line on the shared CI runner
// (2204-2767 ms on unchanged pages), so the run reports and does not fail the workflow until it is stable.
export const PERF_BUDGET_MODE = "report";

const modeSchema = z.enum(["report", "enforce"]);
const keySchema = z.string().max(64).regex(/^[a-z][a-z0-9-]*$/);
const pathSchema = z.string().max(200).regex(/^\/(?:[a-z0-9-]+(?:\/[a-z0-9-]+)*)?$/);
const timeSchema = z.number().finite().positive();
const shaSchema = z.string().regex(/^[a-f0-9]{40}$/);
const routeSchema = z.strictObject({
  id: keySchema,
  audience: z.enum(["public", "seeker", "referrer"]),
  path: pathSchema,
  readiness: z.string().max(80).regex(/^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$/),
});
const requiredRoutesSchema = z.array(routeSchema).min(1).max(100)
  .refine(routes => new Set(routes.map(route => route.id)).size === routes.length);
const measurementSchema = z.strictObject({
  ...routeSchema.shape,
  status: z.enum(["measured", "error", "setup_failed"]),
  realPageMs: timeSchema.optional(),
  lcpMs: timeSchema.optional(),
  responseStatus: z.number().int().min(100).max(599).optional(),
  finalPath: pathSchema.optional(),
  // The producer establishes actual DOM content and successful data, never a shell/spinner.
  ready: z.boolean(),
  routeMatched: z.boolean(),
  authMatched: z.boolean(),
  identityMatched: z.boolean(),
  setupComplete: z.boolean(),
  screenshot: z.string().regex(/^screenshots\/[a-z][a-z0-9-]{0,63}\.png$/).optional(),
});
const inputSchema = z.strictObject({
  requiredRoutes: requiredRoutesSchema,
  measurements: z.array(measurementSchema).max(200),
  mode: modeSchema.default(PERF_BUDGET_MODE),
  sourceSha: shaSchema.optional(),
});

function inputFailureCode(issue) {
  switch (issue.path[0]) {
    case "mode": return "invalid_mode";
    case "sourceSha": return "invalid_source_sha";
    case "requiredRoutes": return "invalid_required_routes";
    case "measurements": return "invalid_measurement";
    default: return "invalid_input";
  }
}

function routeResult(route, measurement, status = "invalid") {
  return {
    ...route, status,
    realPageMs: measurement?.realPageMs ?? null,
    lcpMs: measurement?.lcpMs ?? null,
    responseStatus: measurement?.responseStatus ?? null,
    screenshot: measurement?.screenshot === `screenshots/${route.id}.png` ? measurement.screenshot : null,
  };
}

function finishReport({ mode, sourceSha = null, routes, integrityFailures, overruns }) {
  const ok = integrityFailures.length === 0 && (mode === "report" || overruns.length === 0);
  const valid = routes.filter(route => route.status !== "invalid").length;
  const summary = `${ok ? "PASS" : "FAIL"} | ${mode} | ${REAL_PAGE_BUDGET_MS} ms real-page budget | `
    + `${valid}/${routes.length} valid routes | ${integrityFailures.length} integrity failures | ${overruns.length} overruns`;
  const markdown = [
    summary,
    "",
    "| Route | Audience | Path | Real page (ms) | LCP (ms) | HTTP | Result | Screenshot |",
    "| --- | --- | --- | ---: | ---: | ---: | --- | --- |",
    ...routes.map(route => `| ${route.id} | ${route.audience} | ${route.path} | ${route.realPageMs ?? "-"} | `
      + `${route.lcpMs ?? "-"} | ${route.responseStatus ?? "-"} | ${route.status} | ${route.screenshot ?? "-"} |`),
    ...(integrityFailures.length ? ["", "Integrity failures", ...integrityFailures.map(
      problem => `- ${problem.id ?? "run"}: ${problem.code}`,
    )] : []),
  ].join("\n");
  return { schemaVersion: 1, ok, mode, budgetMs: REAL_PAGE_BUDGET_MS, sourceSha, routes, integrityFailures, overruns, summary, markdown };
}

/**
 * Pure report boundary. No current sample, environment variable or CLI option changes the budget/mode.
 * Descriptors are the runner's fixed route set; readiness keys name its DOM/content checks.
 * Screenshots must be produced as screenshots/<descriptor.id>.png; this helper does no file I/O.
 * @param {z.input<typeof inputSchema>} input
 */
export function buildPerfReport(input) {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) {
    const safeMode = z.object({ mode: modeSchema.default(PERF_BUDGET_MODE) }).safeParse(input);
    const safeSource = z.object({ sourceSha: shaSchema.optional() }).safeParse(input);
    const safeRoutes = z.object({ requiredRoutes: requiredRoutesSchema }).safeParse(input);
    return finishReport({
      mode: safeMode.success ? safeMode.data.mode : "invalid",
      sourceSha: safeSource.success ? safeSource.data.sourceSha : null,
      routes: safeRoutes.success ? safeRoutes.data.requiredRoutes.map(route => routeResult(route)) : [],
      // Never emit Zod messages, issue paths, unexpected ids or arbitrary input values.
      integrityFailures: [...new Set(parsed.error.issues.map(inputFailureCode))].sort().map(code => ({ code })),
      overruns: [],
    });
  }

  const { requiredRoutes, measurements, mode, sourceSha } = parsed.data;
  const expectedIds = new Set(requiredRoutes.map(route => route.id));
  const integrityFailures = [];
  const overruns = [];
  const routes = [];
  if (measurements.some(measurement => !expectedIds.has(measurement.id))) {
    integrityFailures.push({ code: "unexpected_route" });
  }
  for (const route of requiredRoutes) {
    const matches = measurements.filter(measurement => measurement.id === route.id);
    if (matches.length !== 1) {
      integrityFailures.push({ id: route.id, code: matches.length ? "duplicate_route" : "missing_route" });
      routes.push(routeResult(route));
      continue;
    }
    const [measurement] = matches;
    const codes = [];
    if (["audience", "path", "readiness"].some(field => measurement[field] !== route[field])) codes.push("route_identity_mismatch");
    if (measurement.status === "error") codes.push("measurement_failed");
    if (measurement.status === "setup_failed" || !measurement.setupComplete) codes.push("setup_failed");
    if (measurement.realPageMs === undefined) codes.push("missing_timing");
    if (!(measurement.responseStatus >= 200 && measurement.responseStatus < 300)) codes.push("http_error");
    if (!measurement.routeMatched || measurement.finalPath !== route.path) codes.push("wrong_route");
    if (!measurement.ready) codes.push("not_ready");
    if (!measurement.authMatched) codes.push("auth_failed");
    if (!measurement.identityMatched) codes.push("identity_failed");
    if (!measurement.screenshot) codes.push("missing_screenshot");
    else if (measurement.screenshot !== `screenshots/${route.id}.png`) codes.push("screenshot_mismatch");
    if (codes.length) {
      integrityFailures.push(...codes.map(code => ({ id: route.id, code })));
      routes.push(routeResult(route, measurement));
      continue;
    }
    const overrun = measurement.realPageMs > REAL_PAGE_BUDGET_MS;
    routes.push(routeResult(route, measurement, overrun ? "overrun" : "within_budget"));
    if (overrun) overruns.push({ id: route.id, realPageMs: measurement.realPageMs, budgetMs: REAL_PAGE_BUDGET_MS });
  }
  return finishReport({ mode, sourceSha, routes, integrityFailures, overruns });
}
