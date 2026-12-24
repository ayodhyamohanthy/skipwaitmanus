// SEARCH-remote-jobs-query (D-777): synthetic 1280/390 captures of /explore and /jobs for bare remote-job
// phrases ("remote jobs"). Fictional fixtures only; every API response is intercepted here. Run from
// the repository root with no inherited secrets:
// env -i HOME="$HOME" PATH="$PATH" LANG=en_US.UTF-8 pnpm exec tsx design/goal-ui/captures/search-remote-jobs-query/capture.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { createServer } from "vite";

const folder = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(folder, "../../../..");
const relativeFolder = path.relative(root, folder).split(path.sep).join("/");
const viewports = [{ width: 1280, height: 900 }, { width: 390, height: 844 }];
const COMPANIES = [
  { slug: "wipro", name: "Wipro", initials: "WI", industry: "Technology services", location: "Global", functions: ["Engineering", "Data"], blurb: "Fixture company.", domains: ["wipro.com"], openToReferrals: true },
  { slug: "stripe", name: "Stripe", initials: "ST", industry: "Payments", location: "Global", functions: ["Engineering", "Design"], blurb: "Fixture company.", domains: ["stripe.com"], openToReferrals: true },
];
const job = (id, title, companySlug, companyName, locations) => ({
  id, companySlug, companyName, title, locations, level: 5,
  applyUrl: `https://careers.${companySlug}-fixture.example/jobs/${id}`,
  publishedAt: "2026-12-01T12:00:00.000Z", referrerPresence: "none",
});
const REMOTE_JOBS = Array.from({ length: 20 }, (_, index) => ({
  ...job(9601 + index, index === 0 ? "Data Analyst" : `Remote Role ${index + 1}`, "northwind-labs", "Northwind Labs", ["Remote"]),
  locationMatch: true,
}));
const SEARCH_JOB = REMOTE_JOBS[0];
const RESULT_JOB = {
  ...job(9601, "Data Analyst", "northwind-labs", "Northwind Labs", ["Remote"]),
  workMode: "remote", department: "Data", jobFunction: "Data", snippet: "Build reliable data models with a small team.",
  employmentType: null, postedSalary: null,
};
const RESULT_JOB_2 = {
  ...job(9602, "Senior Data Analyst", "blue-harbor", "Blue Harbor", ["Remote"]),
  workMode: "remote", department: "Data", jobFunction: "Data", snippet: "Own the reporting pipeline.",
  employmentType: null, postedSalary: null,
};
const RESULTS_PAGE = {
  jobs: [RESULT_JOB, RESULT_JOB_2], total: 2, nextOffset: null,
  facets: {
    locations: { Remote: 2 },
    companies: [{ slug: "northwind-labs", name: "Northwind Labs", count: 1 }, { slug: "blue-harbor", name: "Blue Harbor", count: 1 }],
    workModes: { remote: 2 }, levels: { "5": 2 }, functions: { Data: 2 }, posted: { day: 2, week: 2, month: 2 },
    employmentTypes: { full_time: 2 }, postedSalary: { posted: 0 }, referrer: { verified: 0 }, industries: { Technology: 2 },
  },
};
const SETUP = { goal: "Actively looking", roles: [], level: "", links: [], city: "", countries: "", remote: true, visa: "No sponsorship needed", resume: { id: 77, fileName: "ada-resume.pdf" } };
const states = [
  { name: "explore-remote-jobs", path: "/explore?q=remote+jobs", action: "explore-remote-jobs" },
  { name: "jobs-remote-jobs", path: "/jobs?q=remote+jobs", action: "jobs-remote-jobs" },
];
const manifest = {
  kind: "synthetic-search-remote-jobs-query-fixture", status: "running", startedAt: new Date().toISOString(),
  sourceCommit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
  component: "client/src/pages/Explore.tsx, client/src/pages/explore/UniversalSearchResults.tsx, client/src/pages/explore/universalSearch.ts, client/src/pages/jobs/JobsResultsPage.tsx, server/search.ts, server/jobExplorerStore.ts",
  safety: { configFile: false, envDir: false, syntheticAuth: true, liveProviders: false, productFlagChanged: false, typeaheadForcedForFixture: true },
  scenarios: [], screenshots: [],
  unverified: ["Signed-in live identity or canonical release", "Actual server/search/catalog data", "Screen-reader or axe audit", "Non-English and real-device/installed-app journeys"],
};
let server;
let browser;
let cacheDir;

async function mockRoutes(context, state) {
  await context.addInitScript(() => {
    try {
      localStorage.setItem("skipwait:cookie-consent", "essential");
      localStorage.setItem("sw:language-consent", "1");
      localStorage.setItem("skipwait:preferred-location-source", "cleared");
    } catch { /* before the origin document exists */ }
  });
  await context.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== state.origin) return route.abort("blockedbyclient");
    if (!url.pathname.startsWith("/api/")) return route.continue();
    const method = request.method();
    const json = (status, body) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (url.pathname.startsWith("/api/trpc/")) {
      const names = url.pathname.slice("/api/trpc/".length).split(",");
      const body = names.map(() => ({ result: { data: { json: null } } }));
      return json(200, url.searchParams.get("batch") ? body : body[0]);
    }
    if (url.pathname === "/api/landing/wordmarks") return json(200, { wordmarks: ["stripe", "openai", "coinbase", "pinterest"].map(slug => ({ slug, present: false })) });
    if (url.pathname === "/api/companies") return json(200, { companies: COMPANIES, openCount: COMPANIES.length });
    if (url.pathname === "/api/jobs/results") {
      const q = (url.searchParams.get("q") ?? "").trim();
      if (/^remote\s+jobs$/i.test(q)) {
        // D-777: a bare remote-job phrase is the Remote work mode with no title words.
        return json(200, { ...RESULTS_PAGE, splitWorkMode: "remote" });
      }
      if (!q && url.searchParams.get("workMode") === "remote") return json(200, RESULTS_PAGE);
      return json(200, { ...RESULTS_PAGE, jobs: [], total: 0, facets: { ...RESULTS_PAGE.facets, locations: {}, companies: [], workModes: {} } });
    }
    if (url.pathname === "/api/search") {
      const q = url.searchParams.get("q") ?? "";
      if (/^remote\s+jobs$/i.test(q.trim())) {
        return json(200, {
          kind: "job-title", query: q, companies: [], discovered: [], jobLink: null, catalogState: "ok",
          jobs: REMOTE_JOBS, locationResult: { location: "remote", state: "matched" },
        });
      }
      return json(200, { kind: "job-title", query: q, companies: [], discovered: [], jobLink: null, jobs: [], catalogState: "ok" });
    }
    if (url.pathname === "/api/best-bets") return json(200, { profilePrompt: true, bets: [] });
    if (url.pathname.startsWith("/api/credits/summary")) return json(200, { summary: { totalAvailable: 4 } });
    if (url.pathname === "/api/profile/setup") return json(200, SETUP);
    if (url.pathname === "/api/ask-drafts") return json(200, method === "GET" ? { draft: null } : { ok: true });
    if (url.pathname === "/api/locations/default") return json(404, { error: "unavailable" });
    if (url.pathname === "/api/account/both-roles-prompt") return json(200, { show: false });
    if (url.pathname === "/api/company-response-time") return json(200, { version: 1, windowDays: 90, state: "insufficient" });
    if (url.pathname === "/api/skippie/access") return json(200, { available: false });
    if (url.pathname === "/api/company-demand") return json(200, { companies: [] });
    if (url.pathname === "/api/company-referrals/access") return json(200, { verifiedCompanyAccess: false, workEmailDomain: null, companyName: null, companyInitials: null });
    if (url.pathname === "/api/company-referrals/mine") return json(200, { requests: [] });
    if (url.pathname === "/api/seeker-job-alerts") return json(200, { alerts: [] });
    if (url.pathname === "/api/notifications/unread-count") return json(200, { count: 0 });
    if (url.pathname === "/api/notifications") return json(200, { notifications: [], unreadCount: 0 });
    if (url.pathname === "/api/account/preferences") return json(200, { preferences: { timeZone: "UTC", dateFormat: "mdy", language: "en" } });
    if (url.pathname === "/api/auth/passkey/availability") return json(200, { available: false });
    if (url.pathname === "/api/auth/passkey/list") return json(200, { passkeys: [] });
    if (url.pathname === "/api/circles") return json(200, { circles: [] });
    if (url.pathname === "/api/trust/score-summary") return json(200, { enabled: false, referrer: null, seeker: null });
    if (url.pathname === "/api/chargebee/banded/offer") return json(200, { onSale: false });
    if (url.pathname === "/api/auth/device-auto-prompt/availability") return json(200, { enabled: false, oneTap: false });
    if (url.pathname === "/api/wall/job-markers") return json(200, { markers: [] });
    if (url.pathname === "/api/opportunities") return json(200, { opportunities: [] });
    if (/^\/api\/jobs\/\d+\/description$/.test(url.pathname)) return json(200, { state: "unavailable", jobId: Number(url.pathname.split("/")[3]), reason: "no_description" });
    if (url.pathname === "/api/account/signup-language" && method === "POST") return route.fulfill({ status: 204, body: "" });
    state.unmocked.push(`${method} ${url.pathname}`);
    return json(404, { error: "Fixture route not provided" });
  });
}

async function capture(page, result, state) {
  await page.evaluate(async () => { await document.fonts.ready; });
  const overflow = await page.evaluate(() => ({ viewport: window.innerWidth, document: document.documentElement.scrollWidth, body: document.body.scrollWidth }));
  result.states.push({ state: state.name, overflow, url: page.url() });
  const file = `${state.name}-${result.viewport.width}.png`;
  await page.screenshot({ path: path.join(folder, file), fullPage: true, animations: "disabled" });
  manifest.screenshots.push(`${relativeFolder}/${file}`);
  assert.ok(overflow.document <= overflow.viewport && overflow.body <= overflow.viewport, `${state.name}: horizontal overflow at ${result.viewport.width}`);
}

async function runState(viewport, origin, state) {
  const result = { viewport, state: state.name, status: "running", states: [], unmocked: [], pageErrors: [], expectedConsoleErrors: [], unexpectedConsoleErrors: [] };
  manifest.scenarios.push(result);
  const context = await browser.newContext({ viewport, locale: "en-US", timezoneId: "UTC", reducedMotion: "reduce", serviceWorkers: "block" });
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  page.on("console", message => {
    if (message.type() !== "error") return;
    const text = message.text();
    if (text.includes("VITE_WORKOS_CLIENT_ID is not set")) result.expectedConsoleErrors.push(text);
    else result.unexpectedConsoleErrors.push(text);
  });
  page.on("pageerror", error => result.pageErrors.push(error.message));
  try {
    await mockRoutes(context, { ...state, origin, unmocked: result.unmocked });
    await page.goto(`${origin}${state.path}`, { waitUntil: "domcontentloaded" });
    if (state.action === "explore-remote-jobs") {
      // D-777: the bare remote-jobs phrase answers the Remote work-mode list and links See all jobs to /jobs?workMode=remote.
      await page.getByRole("list", { name: /Matching jobs in remote/i }).waitFor();
      await page.getByText("Data Analyst", { exact: true }).first().waitFor();
      assert.equal(await page.getByText("No matching companies yet").count(), 0);
      assert.equal(await page.getByRole("link", { name: /See all jobs/ }).getAttribute("href"), "/jobs?workMode=remote");
    } else if (state.action === "jobs-remote-jobs") {
      // The page clears the bare phrase, applies the Remote work mode filter and the /jobs?workMode=remote URL.
      await page.waitForURL(url => !url.searchParams.has("q") && url.searchParams.get("workMode") === "remote");
      await page.getByText("Data Analyst", { exact: true }).first().waitFor();
      assert.equal(await page.getByRole("searchbox", { name: "Search jobs" }).inputValue(), "");
      const workMode = page.getByRole("combobox", { name: /^Work mode/ });
      if (await workMode.count()) assert.equal(await workMode.inputValue(), "remote");
    }
    await capture(page, result, state);
    assert.equal(result.unmocked.length, 0, `unmocked API calls: ${JSON.stringify(result.unmocked)}`);
    assert.equal(result.pageErrors.length, 0, `page errors: ${JSON.stringify(result.pageErrors)}`);
    assert.equal(result.unexpectedConsoleErrors.length, 0, `console errors: ${JSON.stringify(result.unexpectedConsoleErrors)}`);
    result.status = "passed";
  } catch (error) {
    result.status = "failed";
    result.error = error instanceof Error ? error.message : String(error);
    throw error;
  } finally { await context.close(); }
}

try {
  assert.ok(!Object.keys(process.env).some(key => /(?:SECRET|TOKEN|API_KEY|DATABASE_URL|^VITE_|^WORKOS_)/i.test(key)), "Run with env -i: inherited provider/config values are forbidden");
  await mkdir(tmpdir(), { recursive: true });
  cacheDir = await mkdtemp(path.join(tmpdir(), "search-remote-jobs-query-"));
  // The production main build ships the company typeahead (and its location field) on; the local
  // fixture sets the same build flag so the /explore place field is present for the capture.
  process.env.VITE_COMPANY_TYPEAHEAD = "true";
  server = await createServer({
    configFile: path.join(root, "vite.config.ts"), mode: "production", envDir: cacheDir, envPrefix: "SEARCH_REMOTE_JOBS_QUERY_UNUSED_",
    cacheDir: path.join(cacheDir, "vite-cache"),
    define: {
      "import.meta.env.VITE_WORKOS_CLIENT_ID": JSON.stringify(""),
      "import.meta.env.VITE_CLARITY_PROJECT_ID": JSON.stringify(""),
      "import.meta.env.VITE_SENTRY_DSN": JSON.stringify(""),
    },
    server: { host: "127.0.0.1", port: 0, strictPort: true, open: false, hmr: false, fs: { allow: [root, realpathSync(path.join(root, "node_modules"))] } },
  });
  await server.listen();
  const address = server.httpServer?.address();
  assert.ok(address && typeof address !== "string" && address.address === "127.0.0.1");
  browser = await chromium.launch({ headless: true, args: ["--disable-background-networking", "--disable-component-update", "--disable-domain-reliability"] });
  manifest.browser = browser.version();
  for (const viewport of viewports) for (const state of states) await runState(viewport, `http://127.0.0.1:${address.port}`, state);
  manifest.status = "passed";
} catch (error) {
  manifest.status = "failed";
  manifest.error = error instanceof Error ? error.message : String(error);
  process.exitCode = 1;
} finally {
  await browser?.close();
  await server?.close();
  if (cacheDir) await rm(cacheDir, { recursive: true, force: true });
  manifest.finishedAt = new Date().toISOString();
  await writeFile(path.join(folder, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(JSON.stringify({ status: manifest.status, scenarios: manifest.scenarios.length, screenshots: manifest.screenshots.length, manifest: `${relativeFolder}/manifest.json`, error: manifest.error ?? null }, null, 2));
}
