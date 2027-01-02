// Actual local production build, fresh phone contexts and real API responses.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { GOAL_LANDING_H1 } from "../shared/landingContent";
import type { BrowserContext, Page, Response } from "playwright/test";
import { test, expect, devSignIn, SEEDED_REFERRER_EMAIL, REFERRER_COMPANY } from "./fixtures";
import { PHONE, throttleSlow4G } from "../scripts/liveQaNetwork.mjs";
import { CONTROL_BUDGET_MS, CONTROL_CPU_BUDGET_MS, CONTROL_CPU_WORKLOAD, PERF_RUNS, REAL_PAGE_BUDGET_MS, PERF_BUDGET_MODE, buildPerfReport, judgeControl, medianOfTimes } from "../scripts/perf-budget.mjs";
import { PERF_ROUTES, newPerfEvidence, perfAccessMatches, perfDataReady, perfDomReady, readPerfIdentity, recordPerfResponse, type PerfRoute } from "./perfBudgetReady";
import { closePerfContext } from "./perfBudgetCleanup";

const phone = { viewport: PHONE, screen: PHONE, deviceScaleFactor: 1, isMobile: true, hasTouch: true, serviceWorkers: "block" as const };
test.use({ ...phone, contextOptions: phone, screenshot: "off", trace: "off", video: "off" });

interface Measurement {
  id: PerfRoute["id"];
  audience: PerfRoute["audience"];
  path: PerfRoute["path"];
  readiness: PerfRoute["readiness"];
  status: "measured" | "error" | "setup_failed";
  realPageMs?: number;
  /** The readiness predicate satisfied, clocked from navigation start: when the page was actually usable. */
  usableMs?: number;
  responseStatus?: number;
  finalPath?: PerfRoute["path"];
  ready: boolean;
  routeMatched: boolean;
  authMatched: boolean;
  identityMatched: boolean;
  setupComplete: boolean;
  screenshot?: string;
}
const seedSchema = z.object({ accounts: z.record(z.string(), z.string().min(1)) });
const authPath = "/api/trpc/auth.me?batch=1";
const observed = new Set(["/api/companies", "/api/company-referrals/mine", "/api/company-referrals/access",
  "/api/company-referrals/inbox", "/api/referrer/home-bundle", "/api/referrer-preferences"]);
// ASK-assertion-method (31 Dec 2026): the per-route anchor selectors are gone with the scroll that used them. The
// readiness predicate finds the route's own root itself (perfBudgetReady.ts, `root`), so a list of markers kept here
// only existed to scroll something into view before judging it.

async function prepareIdentity(context: BrowserContext, route: PerfRoute, origin: string): Promise<string | null> {
  let expectedEmail: string | null = null;
  if (route.audience === "seeker") expectedEmail = (await devSignIn(context)).email;
  if (route.audience === "referrer") {
    const seed = seedSchema.parse(JSON.parse(await readFile(fileURLToPath(new URL(".auth/seed.json", import.meta.url)), "utf8")));
    const cookie = seed.accounts[SEEDED_REFERRER_EMAIL];
    if (!cookie) throw new Error("seed_session_missing");
    await context.addCookies([{ name: "app_session_id", value: cookie, url: origin }]);
    expectedEmail = SEEDED_REFERRER_EMAIL;
  }
  const me = await context.request.get(new URL(authPath, origin).href);
  if (!me.ok()) throw new Error("auth_preflight_failed");
  const identity = readPerfIdentity(await me.text());
  if (identity === undefined || (expectedEmail === null ? identity !== null : identity === null || identity.email !== expectedEmail)) throw new Error("identity_preflight_failed");
  if (route.audience === "referrer") {
    const access = await context.request.get(new URL("/api/company-referrals/access", origin).href);
    if (!access.ok() || !perfAccessMatches(await access.text(), REFERRER_COMPANY)) throw new Error("access_preflight_failed");
  }
  return identity === null ? null : String(identity.id);
}

function exactRoute(page: Page, origin: string, route: PerfRoute): boolean {
  const url = new URL(page.url());
  return url.origin === origin && url.pathname === route.path && url.search === "" && url.hash === "";
}

/**
 * PERF-budget-control (owner, 28 Dec 2026): the same network throttle, the same session, two requests that say whether
 * this runner can be judged at all - the health endpoint and one small static asset. Nothing here is a page: it is the
 * floor under the page numbers, timed twice (before the routes and after them) so a burst of load either side is seen.
 */
async function measureControl(newContext: () => Promise<BrowserContext>, baseURL: string | undefined) {
  if (!baseURL) throw new Error("local_base_url_missing");
  const origin = new URL(baseURL).origin;
  const context = await newContext();
  try {
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await throttleSlow4G(cdp);
    const asset = await page.goto(new URL("/manifest.webmanifest", origin).href, { waitUntil: "load", timeout: 45_000 });
    const assetMs = await page.evaluate(() => performance.now());
    // The CPU reading: the same fixed workload every run, timed in the page. A runner can be quick at /api/health and
    // slow at every page, and this is the control that can tell the difference.
    const cpuMs = await page.evaluate((iterations: number) => {
      const started = performance.now();
      let accumulator = 0;
      for (let index = 0; index < iterations; index += 1) accumulator = (accumulator + index) % 1_000_003;
      // The accumulator is read so the loop cannot be optimised away; the time is what this returns.
      return performance.now() - started + (accumulator === Number.MIN_SAFE_INTEGER ? 1 : 0);
    }, CONTROL_CPU_WORKLOAD);
    const health = await page.evaluate(async () => {
      const started = performance.now();
      const response = await fetch("/api/health", { cache: "no-store" });
      await response.text();
      return { ms: performance.now() - started, status: response.status };
    });
    return { cpuMs, healthMs: health.ms, healthStatus: health.status, assetMs, assetStatus: asset?.status() ?? 0 };
  } finally {
    await context.close();
  }
}

/** The middle of three measurements for one route; a route that did not measure cleanly three times is an error. */
function medianOf(route: PerfRoute, samples: readonly Measurement[]): Measurement {
  const runs = samples.filter(sample => sample.id === route.id);
  const first = runs[0];
  if (!first) return { ...route, status: "setup_failed", ready: false, routeMatched: false, authMatched: false, identityMatched: false, setupComplete: false };
  const median = medianOfTimes(runs.map(run => run.realPageMs));
  // The usable reading is reported beside the budget number and is not part of what makes a route clean: a route that
  // measured three times still reports it, so a slow graph cannot hide a fast hero or the other way round.
  const usableMedian = medianOfTimes(runs.map(run => run.usableMs));
  const clean = runs.length === PERF_RUNS && runs.every(run => run.status === "measured" && Number.isFinite(run.realPageMs));
  return { ...first, status: clean ? "measured" : "error", realPageMs: median ?? undefined, usableMs: usableMedian ?? undefined };
}

for (const completeFirst of [false, true]) {
  test(`performance cleanup cancels an incomplete body (${completeFirst ? "completed identity retained" : "missing identity stays missing"})`, async ({ newContext }) => {
    test.setTimeout(10_000);
    const identity = '[{"result":{"data":{"json":null}}}]';
    const server = createServer((request, response) => {
      if (request.url?.startsWith("/api/trpc/auth.me")) {
        response.writeHead(200, { "content-type": "application/json" });
        if (request.url.includes("pending=1")) response.write(identity.slice(0, -1));
        else response.end(identity);
      } else response.end("<!doctype html><title>Response cleanup regression</title>");
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("cleanup_server_address_missing");
    const origin = `http://127.0.0.1:${address.port}`;
    const context = await newContext();
    const pending = new Set<Promise<void>>();
    const evidence = newPerfEvidence();
    let cleanup: Promise<void> | undefined;
    try {
      const page = await context.newPage();
      await page.goto(origin);
      if (completeFirst) {
        const response = await context.request.get(`${origin}/api/trpc/auth.me`);
        recordPerfResponse(evidence, { path: "/api/trpc/auth.me", status: response.status(), body: await response.text() }, null, REFERRER_COMPANY);
      }
      const responsePromise = page.waitForResponse(response => response.url().includes("pending=1"));
      await page.evaluate(() => { void fetch("/api/trpc/auth.me?pending=1"); });
      const response = await responsePromise;
      pending.add((async () => {
        try { recordPerfResponse(evidence, { path: "/api/trpc/auth.me", status: response.status(), body: await response.text() }, null, REFERRER_COMPANY); }
        catch { /* An incomplete body supplies no successful identity evidence. */ }
      })());
      let cleaned = false;
      cleanup = closePerfContext(context, pending).then(() => { cleaned = true; });
      await expect.poll(() => cleaned, { timeout: 2_000, message: "context closes before waiting for incomplete response bodies" }).toBe(true);
      expect(evidence.authMatched).toBe(completeFirst);
      expect(evidence.identityMatched).toBe(completeFirst);
    } finally {
      await context.close();
      await cleanup;
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });
}

// Uses the real app's data and DOM. No route fulfillment, cached page or synthetic baseline.
test("phone Slow 4G real-page performance budget", async ({ newContext, baseURL }, info) => {
  test.setTimeout(420_000);
  const directory = info.outputPath("perf-budget");
  await mkdir(info.outputPath("perf-budget", "screenshots"), { recursive: true });
  // The control runs before the routes and again after them; the worst of the two decides whether this run is judged.
  const controls = [await measureControl(newContext, baseURL)];
  const measurements: Measurement[] = [];
  const samples: Measurement[] = [];
  for (let pass = 0; pass < PERF_RUNS; pass += 1) {
  for (const route of PERF_ROUTES) {
    const result: Measurement = { ...route, status: "setup_failed",
      ready: false, routeMatched: false, authMatched: false, identityMatched: false, setupComplete: false };
    samples.push(result);
    const evidence = newPerfEvidence();
    let context: BrowserContext | undefined;
    let page: Page | undefined;
    let runtimeFailed = false;
    let observing = false;
    const pending = new Set<Promise<void>>();
    const started = Date.now();
    // Fixed route ids and phases only: never emit response bodies, URLs or account values.
    const checkpoint = (phase: string) => console.log(`perf sample: pass=${pass + 1} route=${route.id} phase=${phase} elapsedMs=${Date.now() - started} pending=${pending.size}`);
    checkpoint("setup");
    try {
      if (!baseURL) throw new Error("local_base_url_missing");
      const base = new URL(baseURL);
      if (base.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(base.hostname)) throw new Error("local_target_required");
      const origin = base.origin;
      context = await newContext();
      // newContext is the shared local fixture; it receives the explicit phone contextOptions above.
      const expectedId = await prepareIdentity(context, route, origin);
      page = await context.newPage();
      const samplePage = page;
      const cdp = await context.newCDPSession(page);
      await throttleSlow4G(cdp);
      await cdp.send("Runtime.evaluate", { expression: "1 + 1", returnByValue: true });
      result.setupComplete = true;
      page.on("pageerror", () => { runtimeFailed = true; });
      page.on("response", (response: Response) => {
        if (!observing || response.request().method() !== "GET") return;
        const url = new URL(response.url());
        if (url.origin !== origin || (!observed.has(url.pathname) && !url.pathname.startsWith("/api/trpc/"))) return;
        const work = (async () => {
          try { recordPerfResponse(evidence, { path: url.pathname + url.search, status: response.status(), body: await response.text() }, expectedId, REFERRER_COMPANY); }
          catch { /* No successful response evidence; the bounded readiness wait will fail. */ }
        })();
        pending.add(work);
        void work.finally(() => pending.delete(work));
      });
      observing = true;
      checkpoint("navigation");
      const navigation = await page.goto(new URL(route.path, origin).href, { waitUntil: "domcontentloaded", timeout: 45_000 });
      if (navigation) result.responseStatus = navigation.status();
      if (!navigation?.ok()) throw new Error("navigation_http_error");
      // PERF-budget-usable (30 Dec 2026): the moment the predicate first passes, on the page's own clock. performance.now()
      // counts from navigation start, so this is usable-ms from navigation, not from the end of the harness's own waits.
      // realPageMs below is deliberately left exactly as it was - it is the DCL-bound number the persisted budget judges.
      let usableMs: number | undefined;
      checkpoint("readiness");
      await expect.poll(async () => {
        if (runtimeFailed || !exactRoute(samplePage, origin, route)) throw new Error("navigation_or_runtime_failed");
        if (!perfDataReady(route.id, evidence)) return false;
        // ASK-assertion-method (31 Dec 2026): the anchor is NOT scrolled into view before it is judged. The predicate
        // requires the marker's box to intersect the viewport, so scrolling first made the visibility half of "usable"
        // the harness's own doing and a route whose content lands below the fold on a phone still read as usable. The
        // content is now judged where it lands. If this goes red on a route, that route's content sits below the fold at
        // this viewport, which is the finding and not a flake.
        const satisfied = await samplePage.evaluate(perfDomReady, { id: route.id, homeHeading: GOAL_LANDING_H1 });
        if (satisfied && usableMs === undefined) usableMs = await samplePage.evaluate(() => Math.round(performance.now()));
        return satisfied;
      }, { timeout: 45_000, intervals: [25, 50, 100], message: `${route.id}: resolved_content_missing` }).toBe(true);
      // Observe a paint opportunity after all required data and content have resolved.
      checkpoint("paint");
      await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      result.ready = await page.evaluate(perfDomReady, { id: route.id, homeHeading: GOAL_LANDING_H1 }) && perfDataReady(route.id, evidence) && !runtimeFailed;
      result.realPageMs = await page.evaluate(() => performance.now());
      result.usableMs = usableMs;
      result.routeMatched = exactRoute(page, origin, route);
      if (result.routeMatched) result.finalPath = route.path;
      result.status = result.ready && result.routeMatched ? "measured" : "error";
    } catch {
      // Only closed status/boolean failures reach artifacts, never URLs, account data or raw exceptions.
      checkpoint("measurement-failed");
      result.status = result.setupComplete ? "error" : "setup_failed";
    } finally {
      observing = false;
      if (page) {
        // Every attempted route gets the same safe screenshot path, including failed measurements.
        checkpoint("screenshot");
        try {
          await page.screenshot({ path: info.outputPath("perf-budget", "screenshots", `${route.id}.png`), timeout: 5_000, animations: "disabled" });
          result.screenshot = `screenshots/${route.id}.png`;
        } catch { /* Missing capture stays an integrity failure, never a fabricated screenshot. */ }
      }
      try { await closePerfContext(context, pending, checkpoint); } catch { result.status = "error"; }
      result.authMatched = evidence.authMatched;
      result.identityMatched = evidence.identityMatched;
      checkpoint("complete");
    }
  }
  }
  for (const route of PERF_ROUTES) measurements.push(medianOf(route, samples));
  const perRun = PERF_ROUTES.map(route => {
    const times = samples.filter(sample => sample.id === route.id).map(sample => (Number.isFinite(sample.realPageMs) ? Math.round(sample.realPageMs as number) : null));
    const usable = samples.filter(sample => sample.id === route.id).map(sample => (Number.isFinite(sample.usableMs) ? Math.round(sample.usableMs as number) : null));
    return `${route.id} ${times.map(time => (time === null ? "n/a" : `${time}ms`)).join("/")} -> median ${Math.round(measurements.find(measurement => measurement.id === route.id)?.realPageMs ?? 0)}ms`
      + ` | usable ${usable.map(time => (time === null ? "n/a" : `${time}ms`)).join("/")}`;
  });
  const sha = process.env.GITHUB_SHA;
  const sourceSha = sha && /^[a-f0-9]{40}$/.test(sha) ? sha : undefined;
  const report = buildPerfReport({ requiredRoutes: [...PERF_ROUTES], measurements, mode: PERF_BUDGET_MODE, sourceSha });
  await writeFile(`${directory}/report.json`, `${JSON.stringify(report, null, 2)}\n`);
  await writeFile(`${directory}/summary.md`, `${report.markdown}\n`);
  controls.push(await measureControl(newContext, baseURL));
  const verdict = judgeControl(controls);
  await writeFile(`${directory}/control.json`, `${JSON.stringify({ budgetMs: CONTROL_BUDGET_MS, controls, verdict }, null, 2)}\n`);
  const controlLine = `control: /api/health ${controls.map(sample => Math.round(sample.healthMs)).join("/")}ms `
    + `(budget ${CONTROL_BUDGET_MS}ms), /manifest.webmanifest ${controls.map(sample => Math.round(sample.assetMs)).join("/")}ms `
    + `(budget ${CONTROL_BUDGET_MS}ms), cpu ${controls.map(sample => Math.round(sample.cpuMs)).join("/")}ms (budget ${CONTROL_CPU_BUDGET_MS}ms)`;
  await writeFile(`${directory}/summary.md`, `${report.markdown}\n${controlLine}\n`);
  await info.attach("perf-budget-summary", { path: info.outputPath("perf-budget", "summary.md"), contentType: "text/markdown" });
  // The numbers go to the console and the artifact whether this run judges or not, so a later bisect has a green side
  // with numbers instead of "all six inside the budget".
  console.log(`runs per route (median decides): ${perRun.join(" | ")}`);
  console.log(report.markdown);
  console.log(controlLine);
  if (!verdict.conclusive) {
    // A run whose own control is slow measures the runner, not the page: it says so, prints the numbers, and does not
    // fail. When the control is clean the absolute budget below stands exactly as it is.
    info.annotations.push({ type: "inconclusive", description: verdict.reason ?? "inconclusive" });
    console.log(`perf budget ${verdict.reason}`);
    return;
  }
  expect(REAL_PAGE_BUDGET_MS, "persisted_real_page_budget_ms").toBe(2500);
  expect(report.ok, report.markdown).toBe(true);
});
