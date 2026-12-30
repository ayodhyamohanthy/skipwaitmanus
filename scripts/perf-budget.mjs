import { z } from "zod";

export const REAL_PAGE_BUDGET_MS = 2500;
// PERF-budget-control (owner, 28 Dec 2026): a 2500ms wall-clock budget measured on a shared runner was measuring the
// runner. Three unrelated pull requests crossed it by 100 to 267 ms in the same quarter hour, none of them touching the
// client bundle or /explore, while three CI runs and a deploy were in flight. So the run times a control of its own -
// the health endpoint and one small static asset, under the same network throttle - and refuses to judge when the
// control is slow. When the control is clean the absolute budget stands exactly as it is: no ratio, no retry, no
// raised number, because a ratio would let a slow control hide a slow page.
// PERF-budget-median (owner, 28 Dec 2026): one run against a 2500ms line with +/-150ms of variance is a coin flip, and
// a coin flip is not a bar. Two shard-1 runs minutes apart on commits that touch no shared code swung 56ms on home,
// 154ms on referrer-home and 167ms on queue - larger than every overrun they produced. Each route is measured three
// times and judged on the median: a page genuinely at 2600 fails it, and a real regression shifts all three.
// Best-of-three would be too lenient - it would hide a regression that appears in one run out of three.
export const PERF_RUNS = 3;
// PERF-budget-usable (30 Dec 2026): realPageMs is taken after the harness's own `page.goto(..., waitUntil: "domcontentloaded")`
// returns, so it can never be lower than DOMContentLoaded - on home that made a page whose hero and search box are usable
// at 503 ms read as 2.9 s, because 2.9 s is when the entry graph finished. The budget below stays exactly as it is: this is
// not a replacement and nothing goes green by deletion. usableMs is the same run's predicate satisfied, clocked from
// navigation start, and it is judged against its own, much lower line - a hero that only becomes usable once the module
// graph has executed reads about 2.9 s there, while a static hero reads about 0.5 s.
export const USABLE_BUDGET_MS = 1500;

/** The middle of the samples, or null when there is no usable number. */
export function medianOfTimes(times) {
  const usable = times.filter(time => typeof time === "number" && Number.isFinite(time)).sort((left, right) => left - right);
  if (usable.length === 0) return null;
  return usable[Math.floor(usable.length / 2)];
}

export const CONTROL_BUDGET_MS = 1500;
// The control the I/O readings cannot give: a fixed workload timed inside the page. Page timings here are
// performance.now() under a CDP throttle, dominated by parse, execute, style and layout - CPU, on a machine shared with
// other jobs - so a runner can be fast at /api/health and slow at every page. This loop is the same work every run: a
// few milliseconds on a free machine, tens when the machine is starved.
export const CONTROL_CPU_BUDGET_MS = 150;
export const CONTROL_CPU_WORKLOAD = 3_000_000;

const controlSampleSchema = z.strictObject({
  cpuMs: z.number().finite().nonnegative(),
  healthMs: z.number().finite().nonnegative(),
  healthStatus: z.number().int().min(0).max(599),
  assetMs: z.number().finite().nonnegative(),
  assetStatus: z.number().int().min(0).max(599),
});

/**
 * Whether this run's timings are worth judging. A control over its budget, or a control that did not answer 200, says
 * the runner was busy or the local server was not serving - either way the page numbers below it measure that.
 */
export function judgeControl(samples) {
  const parsed = z.array(controlSampleSchema).min(1).parse(samples);
  const worst = parsed.reduce((slowest, sample) => ({
    cpuMs: Math.max(slowest.cpuMs, sample.cpuMs),
    healthMs: Math.max(slowest.healthMs, sample.healthMs),
    healthStatus: sample.healthStatus === 200 ? slowest.healthStatus : sample.healthStatus,
    assetMs: Math.max(slowest.assetMs, sample.assetMs),
    assetStatus: sample.assetStatus === 200 ? slowest.assetStatus : sample.assetStatus,
  }), { cpuMs: 0, healthMs: 0, healthStatus: 200, assetMs: 0, assetStatus: 200 });
  const slow = [];
  if (worst.cpuMs > CONTROL_CPU_BUDGET_MS) slow.push(`cpu workload ${Math.round(worst.cpuMs)}ms`);
  if (worst.healthMs > CONTROL_BUDGET_MS) slow.push(`/api/health ${Math.round(worst.healthMs)}ms`);
  if (worst.assetMs > CONTROL_BUDGET_MS) slow.push(`/manifest.webmanifest ${Math.round(worst.assetMs)}ms`);
  if (worst.healthStatus !== 200) slow.push(`/api/health answered ${worst.healthStatus}`);
  if (worst.assetStatus !== 200) slow.push(`/manifest.webmanifest answered ${worst.assetStatus}`);
  return {
    conclusive: slow.length === 0,
    reason: slow.length === 0 ? null : `inconclusive: runner under load (control over its ${CONTROL_BUDGET_MS}ms budget: ${slow.join(", ")})`,
    worst,
  };
}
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
  // The predicate satisfied, clocked from navigation start: what the person could actually use, as opposed to when the
  // document finished loading its graph.
  usableMs: timeSchema.optional(),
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
    usableMs: measurement?.usableMs ?? null,
    lcpMs: measurement?.lcpMs ?? null,
    responseStatus: measurement?.responseStatus ?? null,
    screenshot: measurement?.screenshot === `screenshots/${route.id}.png` ? measurement.screenshot : null,
  };
}

function finishReport({ mode, sourceSha = null, routes, integrityFailures, overruns, usableOverruns = [] }) {
  const ok = integrityFailures.length === 0 && (mode === "report" || overruns.length === 0);
  const valid = routes.filter(route => route.status !== "invalid").length;
  const summary = `${ok ? "PASS" : "FAIL"} | ${mode} | ${REAL_PAGE_BUDGET_MS} ms real-page budget | `
    + `${valid}/${routes.length} valid routes | ${integrityFailures.length} integrity failures | ${overruns.length} overruns`;
  // Reported beside the budget, never instead of it: usable-ms says whether the page was usable, real-page says when the
  // document finished. A run can be inside one and outside the other, and that is the point of printing both.
  const usableSummary = `usable: ${USABLE_BUDGET_MS} ms budget | ${usableOverruns.length} overruns`
    + (usableOverruns.length ? ` (${usableOverruns.map(overrun => `${overrun.id} ${overrun.usableMs}ms`).join(", ")})` : "");
  const markdown = [
    summary,
    usableSummary,
    "",
    "| Route | Audience | Path | Real page (ms) | Usable (ms) | LCP (ms) | HTTP | Result | Screenshot |",
    "| --- | --- | --- | ---: | ---: | ---: | ---: | --- | --- |",
    ...routes.map(route => `| ${route.id} | ${route.audience} | ${route.path} | ${route.realPageMs ?? "-"} | `
      + `${route.usableMs ?? "-"} | ${route.lcpMs ?? "-"} | ${route.responseStatus ?? "-"} | ${route.status} | ${route.screenshot ?? "-"} |`),
    ...(integrityFailures.length ? ["", "Integrity failures", ...integrityFailures.map(
      problem => `- ${problem.id ?? "run"}: ${problem.code}`,
    )] : []),
  ].join("\n");
  return { schemaVersion: 1, ok, mode, budgetMs: REAL_PAGE_BUDGET_MS, usableBudgetMs: USABLE_BUDGET_MS, sourceSha, routes, integrityFailures, overruns, usableOverruns, summary, usableSummary, markdown };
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
  const usableOverruns = [];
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
    if (typeof measurement.usableMs === "number" && measurement.usableMs > USABLE_BUDGET_MS) {
      usableOverruns.push({ id: route.id, usableMs: measurement.usableMs, budgetMs: USABLE_BUDGET_MS });
    }
  }
  return finishReport({ mode, sourceSha, routes, integrityFailures, overruns, usableOverruns });
}
