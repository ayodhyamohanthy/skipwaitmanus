// DEVICE-MATRIX (owner direction, 1 Jan 2027: "Every page should be tested in every device").
//
// One route on one real device, one reading: did it load, what the console said, which requests failed, does the page
// overflow the device's own width, and a full-page screenshot kept as the record. The measurement lives here rather
// than in either entry point, so a reading means the same thing on iOS, on iPad and on Android.
//
// Nothing here signs in. The matrix is the public site seen by a visitor with no account, which is why it can run on
// every deploy without touching the demo-account lease the journeys need.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ConsoleMessage, Page, Request, Response } from "playwright/test";

/** This module's own directory (`e2e/devices`). Paths resolve from here rather than from the working directory: the
 * Android step runs with `working-directory: e2e/devices`, and a cwd-relative list asked for
 * `e2e/devices/e2e/devices/routes.json` and failed before the first page on the matrix's first run (53185686466). */
const HERE = path.dirname(fileURLToPath(import.meta.url));

export type MatrixRoute = { route: string; path: string; source: "router" | "sitemap" };

export type RouteReading = {
  route: string;
  path: string;
  source: string;
  status: number | null;
  finalPath: string;
  loaded: boolean;
  consoleErrors: string[];
  pageErrors: string[];
  failedRequests: string[];
  badResponses: string[];
  overflowPx: number;
  screenshot: string;
  ms: number;
  error?: string;
};

export type DeviceReport = {
  device: string;
  deviceName: string;
  origin: string;
  build: string;
  scope: string;
  shard: string;
  startedAt: string;
  finishedAt: string;
  routes: number;
  /** The whole set this scope should cover, so a run that enumerated fewer pages than the sources hold is visible. */
  expected?: number;
  readings: RouteReading[];
  /** Set when the provider would not start the device: no page was read, and that is not the product failing. */
  unavailable?: string;
};

export const MATRIX_ORIGIN = "https://skipwait.me";
/** The generated list: `node scripts/deviceMatrixRoutes.mjs --out e2e/devices/routes.json`. */
export const MATRIX_ROUTES_FILE = (process.env.MATRIX_ROUTES_FILE ?? "").trim() || path.join(HERE, "routes.json");
/** Screenshots and per-device reports. Uploaded as the run's artifact, which is the record a person opens. */
export const MATRIX_OUT_DIR = (process.env.MATRIX_OUT_DIR ?? "").trim() || path.join(HERE, ".matrix");

const clip = (value: string, max = 220): string => value.replace(/\s+/g, " ").trim().slice(0, max);

/** The enumerated route list. A missing list fails the run: an empty matrix must never read as a clean one. */
export function loadMatrixRoutes(file = MATRIX_ROUTES_FILE): { routes: MatrixRoute[]; scope: string; shard: string; expected: number } {
  let parsed: { routes?: MatrixRoute[]; scope?: string; shard?: string; expected?: number };
  try {
    parsed = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(`device matrix: no route list at ${file} (${(error as Error).message}); run scripts/deviceMatrixRoutes.mjs first`);
  }
  const routes = (parsed.routes ?? []).filter(entry => entry && typeof entry.path === "string" && entry.path.startsWith("/"));
  if (!routes.length) throw new Error(`device matrix: the route list at ${file} is empty; refusing to report a clean matrix over no pages`);
  const expected = Number(parsed.expected ?? routes.length);
  return { routes, scope: parsed.scope ?? "routes", shard: parsed.shard ?? "1/1", expected: Number.isFinite(expected) ? expected : routes.length };
}

/** A screenshot filename that sorts by route and survives a path with slashes, parameters or a query. */
export function slugForRoute(routePath: string): string {
  const slug = routePath.replace(/^\/+/, "").replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 120);
  return slug || "root";
}

/**
 * A device/project id as one filesystem- and artifact-safe path segment. Android's BrowserStack SDK project names
 * contain a colon (`chrome-Samsung Galaxy S23 Ultra:13.0-browserstack-mobile`), which actions/upload-artifact@v4
 * refuses; the report's own device id stays the real provider name, only the path segment is slugged.
 */
export function slugForDevice(deviceId: string): string {
  const slug = String(deviceId ?? "").replace(/[^a-zA-Z0-9._-]/g, "_");
  return slug || "device";
}

/** The screenshot path for one device and route: the device segment is slugged, the route segment as before. */
export function deviceScreenshotPath(outDir: string, deviceId: string, routePath: string): string {
  return path.join(outDir, slugForDevice(deviceId), `${slugForRoute(routePath)}.png`);
}

/** The per-device JSON report path under the matrix output directory, with a colon-free device segment. */
export function deviceReportPath(outDir: string, deviceId: string): string {
  return path.join(outDir, `${slugForDevice(deviceId)}.json`);
}

/** Visit one route and record everything a reader needs to judge it. Never throws: a broken page is a reading. */
export async function measureRoute(
  page: Page,
  route: MatrixRoute,
  options: { origin?: string; deviceId: string; outDir?: string; timeoutMs?: number },
): Promise<RouteReading> {
  const origin = options.origin ?? MATRIX_ORIGIN;
  const outDir = options.outDir ?? MATRIX_OUT_DIR;
  const started = Date.now();
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const failedRequests: string[] = [];
  const badResponses: string[] = [];
  const onConsole = (message: ConsoleMessage) => {
    if (message.type() === "error") consoleErrors.push(clip(message.text()));
  };
  const onPageError = (error: Error) => pageErrors.push(clip(error.message));
  const onRequestFailed = (request: Request) => failedRequests.push(clip(`${request.method()} ${request.url()} ${request.failure()?.errorText ?? ""}`, 260));
  const onResponse = (response: Response) => {
    const status = response.status();
    if (status >= 400) badResponses.push(`${status} ${clip(response.url(), 180)}`);
  };
  page.on("console", onConsole);
  page.on("pageerror", onPageError);
  page.on("requestfailed", onRequestFailed);
  page.on("response", onResponse);

  let status: number | null = null;
  let error: string | undefined;
  const url = `${origin}${route.path}`;
  try {
    const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: options.timeoutMs ?? 45_000 });
    status = response ? response.status() : null;
    // A route that keeps requesting is still a reading: settle for a bounded time, then measure what is there.
    await page.waitForLoadState("networkidle", { timeout: 8_000 }).catch(() => {});
  } catch (caught) {
    error = clip(caught instanceof Error ? caught.message : String(caught));
  }

  let overflowPx = 0;
  try {
    const width = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, view: window.innerWidth }));
    overflowPx = Math.max(0, Number(width.scroll) - Number(width.view) - 1);
  } catch {
    /* A page that cannot be measured is reported by its error and its screenshot, not by a guessed width. */
  }

  let finalPath = "";
  try {
    finalPath = new URL(page.url()).pathname;
  } catch {
    finalPath = "";
  }

  // The screenshot is the record, so it is the full page rather than the first screen. A full-page capture that the
  // device refuses falls back to the viewport rather than leaving no picture at all.
  const screenshot = deviceScreenshotPath(outDir, options.deviceId, route.path);
  mkdirSync(path.dirname(screenshot), { recursive: true });
  const captured = await page
    .screenshot({ path: screenshot, fullPage: true, timeout: 25_000 })
    .then(() => true)
    .catch(() => false);
  if (!captured) {
    await page.screenshot({ path: screenshot, timeout: 20_000 }).catch(() => {});
  }

  page.off("console", onConsole);
  page.off("pageerror", onPageError);
  page.off("requestfailed", onRequestFailed);
  page.off("response", onResponse);

  return {
    route: route.route,
    path: route.path,
    source: route.source,
    status,
    finalPath,
    loaded: !error && status !== null && status < 400,
    consoleErrors,
    pageErrors,
    failedRequests,
    badResponses,
    overflowPx,
    screenshot,
    ms: Date.now() - started,
    ...(error ? { error } : {}),
  };
}

export type MatrixSummary = {
  routes: number;
  loaded: number;
  notLoaded: number;
  overflow: number;
  withConsoleErrors: number;
  withPageErrors: number;
  withFailedRequests: number;
  withBadResponses: number;
};

export function summarize(readings: RouteReading[]): MatrixSummary {
  return {
    routes: readings.length,
    loaded: readings.filter(reading => reading.loaded).length,
    notLoaded: readings.filter(reading => !reading.loaded).length,
    overflow: readings.filter(reading => reading.overflowPx > 0).length,
    withConsoleErrors: readings.filter(reading => reading.consoleErrors.length > 0).length,
    withPageErrors: readings.filter(reading => reading.pageErrors.length > 0).length,
    withFailedRequests: readings.filter(reading => reading.failedRequests.length > 0).length,
    withBadResponses: readings.filter(reading => reading.badResponses.length > 0).length,
  };
}

/**
 * What fails the run. A page that did not load and a page that overflows the device are failures; console noise and
 * failed background requests are recorded but do not fail it, because a matrix that goes red on third-party chatter
 * stops being read - which is exactly how the journeys went red for ten days.
 */
export function gateFailures(
  report: DeviceReport,
  options: { discovery?: boolean; expected404?: string[] } = {},
): RouteReading[] {
  if (options.discovery) return [];
  const expected = new Set((options.expected404 ?? []).map(route => route.trim()).filter(Boolean));
  const failures = report.readings.filter(reading => {
    if (reading.overflowPx > 0) return true;
    if (reading.loaded) return false;
    // A route the product genuinely does not serve answers 404, and only an entry in the expectations file makes that
    // tolerated. A 404 for a route the router declares is never tolerated: that is a link that exists and fails.
    return !(expected.has(reading.path) && reading.status === 404);
  });
  // A device that read fewer routes than the enumeration should have given it is a lane failure, not a clean run.
  if (typeof report.expected === "number" && report.expected > 0 && report.readings.length < report.expected && report.readings.length < report.routes) {
    failures.push({
      route: "(enumeration)",
      path: "(enumeration)",
      source: "router",
      status: null,
      finalPath: "",
      loaded: false,
      consoleErrors: [],
      pageErrors: [],
      failedRequests: [],
      badResponses: [],
      overflowPx: 0,
      screenshot: "",
      ms: 0,
      error: `read ${report.readings.length} of ${report.expected} routes the enumeration produced`,
    });
  }
  return failures;
}

/** Routes that are genuinely absent from the product, so a 404 there is the correct answer rather than a break. */
export type MatrixExpectations = { expected404: string[] };

export function loadExpectations(file = path.join(HERE, "matrixExpectations.json")): MatrixExpectations {
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<MatrixExpectations>;
    return { expected404: Array.isArray(parsed.expected404) ? parsed.expected404.filter((route): route is string => typeof route === "string") : [] };
  } catch {
    return { expected404: [] };
  }
}

export function writeDeviceReport(report: DeviceReport, outDir = MATRIX_OUT_DIR): string {
  const file = deviceReportPath(outDir, report.device);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`);
  return file;
}

/** One line per device for the run log and the step summary. */
export function deviceSummaryLine(report: DeviceReport): string {
  const s = summarize(report.readings);
  const of = typeof report.expected === "number" ? ` of ${report.expected} enumerated` : "";
  return `${report.device} (${report.deviceName}): ${s.loaded}/${s.routes} loaded${of}, ${s.overflow} overflowing, ${s.withConsoleErrors} with console errors, ${s.withFailedRequests} with failed requests, ${s.withBadResponses} with 4xx/5xx`;
}
