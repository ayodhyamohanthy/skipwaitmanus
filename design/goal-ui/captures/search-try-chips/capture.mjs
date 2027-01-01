// SEARCH-try-chips (D-758): synthetic 1280/390 captures of the Try: presets on /explore and the landing.
// Fictional fixtures only; every API response is intercepted here. Run from the repository root with no
// inherited secrets:
// env -i HOME="$HOME" PATH="$PATH" LANG=en_US.UTF-8 pnpm exec tsx design/goal-ui/captures/search-try-chips/capture.mjs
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
  { slug: "infosys", name: "Infosys", initials: "IN", industry: "Technology services", location: "Global", functions: ["Engineering"], blurb: "Fixture company.", domains: ["infosys.com"], openToReferrals: true },
  { slug: "accenture", name: "Accenture", initials: "AC", industry: "Consulting", location: "Global", functions: ["Engineering"], blurb: "Fixture company.", domains: ["accenture.com"], openToReferrals: true },
];
const job = (id, title, companySlug, companyName, locations, workMode) => ({
  id, companySlug, companyName, title, locations, workMode, department: "Engineering", jobFunction: "Engineering", level: 5,
  applyUrl: `https://careers.${companySlug}-fixture.example/jobs/${id}`, snippet: "Build reliable systems with a small team.",
  publishedAt: "2026-12-01T12:00:00.000Z", referrerPresence: "none", employmentType: null, postedSalary: null,
});
const REMOTE_JOBS = [
  job(9301, "Senior Backend Engineer", "northwind-labs", "Northwind Labs", ["Remote"], "remote"),
  job(9302, "Platform Engineer", "blue-harbor", "Blue Harbor", ["Remote"], "remote"),
  job(9303, "Frontend Engineer", "quiet-pine", "Quiet Pine", ["Remote"], "remote"),
];
const REMOTE_RESULTS = {
  jobs: REMOTE_JOBS, total: 3, nextOffset: null,
  facets: {
    locations: { Remote: 3 },
    companies: [{ slug: "northwind-labs", name: "Northwind Labs", count: 1 }, { slug: "blue-harbor", name: "Blue Harbor", count: 1 }, { slug: "quiet-pine", name: "Quiet Pine", count: 1 }],
    workModes: { remote: 3 }, levels: { "5": 3 }, functions: { Engineering: 3 }, posted: { month: 3 },
    employmentTypes: { full_time: 3 }, postedSalary: { posted: 0 }, referrer: { verified: 0 }, industries: { Technology: 3 },
  },
};
const SEARCH_JOB = { id: 9401, companySlug: "wipro", companyName: "Wipro", title: "Engineering Manager", locations: ["Bengaluru, Karnataka, India"], applyUrl: "https://careers.wipro-fixture.example/jobs/9401", publishedAt: "2026-12-01T12:00:00.000Z", level: 5, referrerPresence: "none", locationMatch: true };
const SETUP = { goal: "Actively looking", roles: [], level: "", links: [], city: "", countries: "", remote: true, visa: "No sponsorship needed", resume: { id: 77, fileName: "ada-resume.pdf" } };
const states = [
  { name: "explore-remote-roles", path: "/explore", action: "explore-remote" },
  { name: "landing-remote-roles", path: "/", action: "landing-remote" },
  { name: "landing-engineer-bengaluru", path: "/", action: "landing-bengaluru" },
];
const manifest = {
  kind: "synthetic-search-try-chips-fixture", status: "running", startedAt: new Date().toISOString(),
  sourceCommit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
  component: "client/src/pages/Explore.tsx, client/src/pages/goal/home/GlobalLandingHero.tsx, client/src/pages/goal/home/heroIslandWidgets.tsx",
  safety: { configFile: false, envDir: false, syntheticAuth: true, liveProviders: false, productFlagChanged: false, typeaheadForcedForFixture: true },
  scenarios: [], screenshots: [],
  unverified: ["Signed-in live identity or canonical release", "Actual server/search/catalog data", "Screen-reader or axe audit", "Non-English and real-device/installed-app journeys"],
};
let server;
let browser;
let cacheDir;
let islandMarkup = "";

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
    if (url.origin !== state.origin) {
      // Never contact a live provider; answer with an empty script so the browser logs no blocked-request error.
      return route.fulfill({ status: 200, contentType: "application/javascript", body: "" });
    }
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
      const workMode = url.searchParams.get("workMode");
      if (workMode === "remote") return json(200, REMOTE_RESULTS);
      return json(200, { ...REMOTE_RESULTS, jobs: [], total: 0, facets: { ...REMOTE_RESULTS.facets, locations: {}, workModes: {}, companies: [] } });
    }
    if (url.pathname === "/api/search") {
      const q = url.searchParams.get("q") ?? "";
      const loc = url.searchParams.get("loc") ?? "";
      const matched = /engineer/i.test(q) && /bengaluru/i.test(loc);
      return json(200, {
        kind: "job-title", query: q, companies: [], discovered: [], jobLink: null, catalogState: "ok",
        jobs: matched ? [SEARCH_JOB] : [],
        ...(loc ? { locationResult: { location: loc, state: matched ? "matched" : "none" } } : {}),
      });
    }
    if (url.pathname === "/api/best-bets") return json(200, { profilePrompt: true, bets: [] });
    if (url.pathname.startsWith("/api/credits/summary")) return json(200, { summary: { totalAvailable: 4 } });
    if (url.pathname === "/api/profile/setup") return json(200, SETUP);
    if (url.pathname === "/api/ask-drafts") return json(200, method === "GET" ? { draft: null } : { ok: true });
    if (url.pathname === "/api/locations/default") return json(200, { place: null });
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
    if (state.action === "explore-remote") {
      const tries = page.getByRole("group", { name: "Try a search" });
      await tries.waitFor();
      await tries.getByRole("button", { name: "Remote roles" }).click();
      await page.waitForURL(`${origin}/jobs?workMode=remote`);
      await page.getByText("Senior Backend Engineer", { exact: true }).first().waitFor();
      await page.getByText("3 jobs match this search.", { exact: true }).waitFor();
      const workMode = page.getByLabel("Work mode");
      if (await workMode.count()) assert.equal(await workMode.inputValue(), "remote");
    } else if (state.action === "landing-remote") {
      const input = page.getByTestId("landing-bar-input");
      await input.waitFor();
      assert.equal(await page.locator("#sw-hero-island").count(), 1, "landing must serve the prerendered hero island");
      assert.equal(await page.locator("#root h1").count(), 0, "React must not render a second hero over the island");
      await input.fill("engineer");
      const tries = page.locator("#sw-island-try-chips [data-testid='landing-try-chips']");
      await tries.waitFor();
      await tries.getByRole("button", { name: "Remote roles" }).click();
      await page.waitForURL(`${origin}/jobs?workMode=remote`);
      await page.getByText("Senior Backend Engineer", { exact: true }).first().waitFor();
      await page.getByText("3 jobs match this search.", { exact: true }).waitFor();
      const workMode = page.getByLabel("Work mode");
      if (await workMode.count()) assert.equal(await workMode.inputValue(), "remote");
    } else if (state.action === "landing-bengaluru") {
      const input = page.getByTestId("landing-bar-input");
      await input.waitFor();
      assert.equal(await page.locator("#sw-hero-island").count(), 1, "landing must serve the prerendered hero island");
      assert.equal(await page.locator("#root h1").count(), 0, "React must not render a second hero over the island");
      await input.fill("engineer");
      const tries = page.locator("#sw-island-try-chips [data-testid='landing-try-chips']");
      await tries.waitFor();
      await tries.getByRole("button", { name: "Engineer in Bengaluru" }).click();
      await page.waitForURL(`${origin}/explore?q=Engineer&location=Bengaluru`);
      await page.getByRole("combobox", { name: "Your location" }).waitFor();
      assert.equal(await page.getByRole("combobox", { name: "Your location" }).inputValue(), "Bengaluru");
      await page.getByText("Engineering Manager", { exact: true }).first().waitFor();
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
  cacheDir = await mkdtemp(path.join(tmpdir(), "search-try-chips-"));
  // The production main build ships the company typeahead (and its location field) on; the local
  // fixture sets the same build flag so the /explore place field is present for the capture.
  process.env.VITE_COMPANY_TYPEAHEAD = "true";
  server = await createServer({
    configFile: path.join(root, "vite.config.ts"), mode: "production", envDir: cacheDir, envPrefix: "SEARCH_TRY_CHIPS_UNUSED_",
    cacheDir: path.join(cacheDir, "vite-cache"),
    plugins: [{
      name: "capture-hero-island",
      // The production landing serves the prerendered hero island; Vite dev serves the empty placeholder.
      // Fill it with the same landingIsland() markup so the landing captures exercise the island path.
      transformIndexHtml(html) {
        return islandMarkup ? html.replace(/<div id="sw-hero-island"([^>]*)><\/div>/, `<div id="sw-hero-island"$1>${islandMarkup}</div>`) : html;
      },
    }],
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
  const { landingIsland } = await server.ssrLoadModule(`/@fs${path.join(root, "scripts/prerender-public-pages.tsx")}`);
  islandMarkup = landingIsland("en");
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
