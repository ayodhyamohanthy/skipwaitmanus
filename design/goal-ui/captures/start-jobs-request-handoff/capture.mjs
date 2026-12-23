// START-jobs-request-handoff (D-954): synthetic 1280/390 captures of /jobs → Request a referral
// opening the ask composer directly (and Paste a job link still opening /start). Fictional
// fixtures only; every API response is intercepted here. Run from the repository root with no
// inherited secrets:
// env -i HOME="$HOME" PATH="$PATH" LANG=en_US.UTF-8 pnpm exec tsx design/goal-ui/captures/start-jobs-request-handoff/capture.mjs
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
const ASHBY = "https://jobs.ashbyhq.com/zapier/b942f43e-6684-47f5-8caf-36af4cbfa7e8";
const ZAPIER = { slug: "zapier", name: "Zapier", initials: "ZA", industry: "Software", location: "Remote", functions: ["Engineering"], blurb: "Fixture company.", domains: ["zapier.com"], openToReferrals: true };
const SEEKER = { id: 7, name: "Ada Byron", email: "ada@fixture.example", role: "user" };
const SETUP = { goal: "Actively looking", roles: [], level: "", links: [], city: "", countries: "", remote: true, visa: "No sponsorship needed", resume: { id: 77, fileName: "ada-resume.pdf" } };
const PREVIEW = { canonicalUrl: ASHBY, status: "fresh", employerConfidence: "verified", companyDomain: "zapier.com", companyName: "Zapier", roleTitle: "Sr. Backend Engineer", fetched: false, catalogListed: true, reason: "This role is listed in our job catalog.", recoveryAction: "Continue to your resume." };
const JOB = { id: 1, companySlug: "zapier", companyName: "Zapier", title: "Sr. Backend Engineer", locations: ["Remote"], workMode: "remote", department: "Engineering", jobFunction: "Engineering", level: 5, applyUrl: ASHBY, snippet: "Build reliable automation for customers.", publishedAt: "2026-12-20T12:00:00.000Z", referrerPresence: "present", employmentType: "full_time", postedSalary: null };
const PAGE = {
  jobs: [JOB], total: 1, nextOffset: null,
  facets: { locations: { Remote: 1 }, companies: [{ slug: "zapier", name: "Zapier", count: 1 }], workModes: { remote: 1 }, levels: { "5": 1 }, functions: { Engineering: 1 }, posted: { day: 1, week: 1, month: 1 }, employmentTypes: { full_time: 1 }, postedSalary: { posted: 0 }, referrer: { verified: 1 }, industries: { Technology: 1 } },
};
const DESCRIPTION = { state: "available", jobId: 1, companyName: "Zapier", sourceUrl: ASHBY, readAt: "2026-12-21T05:00:00.000Z", expiresAt: "2026-12-21T05:10:00.000Z", blocks: [{ type: "paragraph", text: "Build reliable automation for customers." }] };
const states = [
  { name: "jobs-request-ask", viewportPath: "/jobs?q=engineer&location=India", action: "request", expectPosting: "From the posting: Sr. Backend Engineer at Zapier", expectPath: "/ask" },
  { name: "jobs-paste-start", viewportPath: "/jobs?q=engineer&location=India", action: "paste", expectHeading: "Paste the job link.", expectPath: "/start" },
];
const manifest = {
  kind: "synthetic-start-jobs-request-handoff-fixture", status: "running", startedAt: new Date().toISOString(),
  sourceCommit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
  component: "client/src/pages/jobs/JobsResultsPage.tsx, client/src/lib/requestRedirect.tsx, client/src/pages/Ask.tsx",
  safety: { configFile: false, envDir: false, syntheticAuth: true, liveProviders: false, productFlagChanged: false },
  scenarios: [], screenshots: [],
  unverified: ["Signed-in live identity or canonical release", "Actual server/storage/catalog lookup", "Screen-reader or axe audit", "Non-English and real-device/installed-app journeys"],
};
let server;
let browser;
let cacheDir;

async function mockRoutes(context, state) {
  await context.addInitScript(() => {
    try {
      localStorage.setItem("skipwait:cookie-consent", "essential");
      localStorage.setItem("sw:language-consent", "1");
    } catch { /* before the origin document exists */ }
  });
  await context.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== state.origin) return route.abort("blockedbyclient");
    if (url.pathname === "/favicon.ico") return route.fulfill({ status: 204, body: "" });
    if (!url.pathname.startsWith("/api/")) return route.continue();
    const method = request.method();
    const json = (status, body) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (url.pathname.startsWith("/api/trpc/")) {
      const names = url.pathname.slice("/api/trpc/".length).split(",");
      const body = names.map(name => ({ result: { data: { json: name === "auth.me" ? (state.signedIn ? SEEKER : null) : null } } }));
      return json(200, url.searchParams.get("batch") ? body : body[0]);
    }
    if (url.pathname === "/api/search") return json(200, { kind: "job-title", query: url.searchParams.get("q") || "zapier", companies: [], discovered: [], jobLink: null, jobs: [], catalogState: "ok" });
    if (url.pathname === "/api/jobs/results") return json(200, PAGE);
    if (url.pathname === "/api/jobs/1/description") return json(200, DESCRIPTION);
    if (url.pathname === "/api/jobs/1") return json(200, { job: JOB });
    if (url.pathname === "/api/wall/job-markers") return json(200, { markers: [] });
    if (url.pathname === "/api/search/company-resolution" && method === "POST") return json(202, { ok: true });
    if (url.pathname === "/api/job-link/preview" && method === "POST") return json(200, PREVIEW);
    if (url.pathname === "/api/companies") return json(200, { companies: [ZAPIER], openCount: 1 });
    if (url.pathname === "/api/companies/zapier") return json(200, { company: ZAPIER });
    if (url.pathname === "/api/companies/zapier/jobs") return json(200, { jobs: [JOB], total: 1 });
    if (url.pathname.endsWith("/opportunities")) return json(200, { opportunities: [] });
    if (url.pathname === "/api/company-referrals/quote") return json(200, { level: 1, cost: 1, totalAvailable: 4, shortfall: 0 });
    if (url.pathname === "/api/company-referrals/mine") return json(200, { requests: [] });
    if (url.pathname === "/api/company-referrals/access") return json(200, { verifiedCompanyAccess: false, workEmailDomain: null, companyName: null, companyInitials: null });
    if (url.pathname === "/api/company-demand") return json(200, { companies: [] });
    if (url.pathname === "/api/skippie/access") return json(200, { available: false });
    if (url.pathname === "/api/locations/default") return json(200, { place: null });
    if (url.pathname === "/api/work-items") return json(200, { items: [] });
    if (url.pathname === "/api/seeker/verified-employers") return json(200, { employers: [] });
    if (url.pathname === "/api/account/signup-language" && method === "POST") return route.fulfill({ status: 204, body: "" });
    if (url.pathname.startsWith("/api/credits/summary")) return json(200, { summary: { totalAvailable: 4 } });
    if (url.pathname === "/api/profile/setup") return json(200, SETUP);
    if (url.pathname === "/api/ask-drafts") return json(200, method === "GET" ? { draft: null } : { ok: true });
    if (url.pathname === "/api/company-response-time") return json(200, { version: 1, windowDays: 90, state: "insufficient" });
    if (url.pathname === "/api/notifications/unread-count") return json(200, { count: 0 });
    if (url.pathname === "/api/notifications") return json(200, { notifications: [], unreadCount: 0 });
    if (url.pathname === "/api/account/preferences") return json(200, { preferences: { timeZone: "UTC", dateFormat: "mdy", language: "en" } });
    if (url.pathname === "/api/auth/device-auto-prompt/availability") return json(200, { enabled: false, oneTap: false });
    if (url.pathname === "/api/auth/passkey/availability") return json(200, { available: false });
    if (url.pathname === "/api/auth/passkey/list") return json(200, { passkeys: [] });
    if (url.pathname === "/api/trust/score-summary") return json(200, { enabled: false, referrer: null, seeker: null });
    if (url.pathname === "/api/chargebee/banded/offer") return json(200, { onSale: false });
    state.unmocked.push(`${method} ${url.pathname}`);
    return json(404, { error: "Fixture route not provided" });
  });
}

async function capture(page, result, state, fileSuffix = "") {
  await page.evaluate(async () => { await document.fonts.ready; });
  const overflow = await page.evaluate(() => ({ viewport: window.innerWidth, document: document.documentElement.scrollWidth, body: document.body.scrollWidth }));
  result.states.push({ state: state.name, overflow });
  const file = `${state.name}${fileSuffix}-${result.viewport.width}.png`;
  await page.screenshot({ path: path.join(folder, file), fullPage: true, animations: "disabled" });
  manifest.screenshots.push(`${relativeFolder}/${file}`);
  assert.ok(overflow.document <= overflow.viewport && overflow.body <= overflow.viewport, `${state.name}: horizontal overflow at ${result.viewport.width}`);
}

async function runState(viewport, origin, state) {
  const result = { viewport, state: state.name, status: "running", states: [], previewCalls: [], unmocked: [], pageErrors: [], expectedConsoleErrors: [], unexpectedConsoleErrors: [] };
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
  page.on("response", response => { if (response.status() >= 400 && !response.url().includes("/api/")) result.httpErrors = [...(result.httpErrors ?? []), `${response.status()} ${response.url()}`]; });
  page.on("response", response => { if (response.status() >= 400 && response.url().includes("/api/")) result.httpErrors = [...(result.httpErrors ?? []), `${response.status()} ${response.url()}`]; });
  try {
    await mockRoutes(context, { ...state, origin, previewCalls: result.previewCalls, unmocked: result.unmocked });
    await page.goto(`${origin}${state.viewportPath}`, { waitUntil: "domcontentloaded" });
    await page.getByRole("list", { name: "Job results" }).waitFor();
    if (state.action === "request") {
      await page.getByRole("button", { name: /^Details for / }).first().click();
      await page.getByRole("button", { name: "Request a referral" }).click();
      await page.waitForURL(url => url.pathname === "/ask");
      assert.equal(new URL(page.url()).pathname, "/ask", "Request a referral must open the ask composer directly");
      const params = new URL(page.url()).searchParams;
      assert.equal(params.get("jobUrl"), ASHBY);
      assert.equal(params.has("q"), false);
      assert.equal(params.has("location"), false);
      await page.getByTestId("job-link-from-posting").filter({ hasText: state.expectPosting }).waitFor();
      await capture(page, result, state);
    } else {
      await page.getByRole("button", { name: "Paste a job link" }).first().click();
      await page.waitForURL(url => url.pathname === "/start");
      await page.getByRole("heading", { name: state.expectHeading }).waitFor();
      await capture(page, result, state);
    }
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
  cacheDir = await mkdtemp(path.join(tmpdir(), "start-jobs-request-handoff-"));
  server = await createServer({
    configFile: path.join(root, "vite.config.ts"), mode: "production", envDir: cacheDir, envPrefix: "START_JOBS_HANDOFF_UNUSED_",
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
