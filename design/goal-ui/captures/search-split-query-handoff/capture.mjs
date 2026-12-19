// SEARCH-split-query-handoff (D-759): synthetic 1280/390 captures of /explore?q=Engineer%20in%20Bengaluru
// after the split-query handoff and /jobs?q=Engineer&location=Bengaluru. Fictional fixtures only; every API
// response is intercepted here. Run from the repository root with no inherited secrets:
// env -i HOME="$HOME" PATH="$PATH" LANG=en_US.UTF-8 VITE_COMPANY_TYPEAHEAD=true pnpm exec tsx design/goal-ui/captures/search-split-query-handoff/capture.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { createServer } from "vite";

const directory = fileURLToPath(new URL(".", import.meta.url));
const root = fileURLToPath(new URL("../../../../", import.meta.url));
const WIDTHS = [
  { label: "1280", width: 1280, height: 900 },
  { label: "390", width: 390, height: 844 },
];
const UPDATED_AT = "2026-12-19T15:00:22Z";

const job = (id, over = {}) => ({
  id, companySlug: "acme", companyName: "Acme", title: `Engineer ${id}`, locations: ["Bengaluru"],
  workMode: "hybrid", department: "Platform", jobFunction: "Engineering", level: 5,
  applyUrl: `https://careers.acme.example/jobs/${id}`, snippet: "Build reliable systems.",
  publishedAt: "2026-12-01T12:00:00.000Z", referrerPresence: "none", employmentType: null, postedSalary: null, ...over,
});
const facets = {
  locations: { Bengaluru: 334, London: 1200 }, companies: [{ slug: "acme", name: "Acme", count: 334 }],
  workModes: { hybrid: 300 }, levels: { "5": 334 }, functions: { Engineering: 334 },
  posted: { day: 4, week: 12, month: 16 }, employmentTypes: { full_time: 300 }, postedSalary: { posted: 8 },
  referrer: { verified: 3 }, industries: { Technology: 334 },
};
const pageJobs = (count, offset = 0) => Array.from({ length: count }, (_, index) => job(offset + index + 1, { locationMatch: true }));
const searchJobs = Array.from({ length: 20 }, (_, index) => ({
  id: 5000 + index, companySlug: "acme", companyName: "Acme", title: `Engineer ${5000 + index}`,
  locations: ["Bengaluru"], applyUrl: `https://careers.acme.example/jobs/${5000 + index}`,
  publishedAt: "2026-12-01T12:00:00.000Z", level: 5, referrerPresence: "none", locationMatch: true,
}));

async function startVite() {
  const vite = await createServer({
    configFile: resolve(root, "vite.config.ts"),
    mode: "production",
    envDir: resolve(root),
    define: {
      "import.meta.env.VITE_WORKOS_CLIENT_ID": '""',
      "import.meta.env.VITE_SENTRY_DSN": '""',
      "import.meta.env.VITE_CLARITY_PROJECT_ID": '""',
    },
    server: { host: "127.0.0.1", port: 0, strictPort: true, open: false, hmr: false, fs: { allow: [root] } },
  });
  await vite.listen();
  const address = vite.httpServer?.address();
  if (!address || typeof address === "string") throw new Error("Vite did not bind a port");
  return { vite, base: `http://127.0.0.1:${address.port}` };
}

async function stubApis(context) {
  await context.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (!["127.0.0.1", "skipwait.me"].includes(url.hostname)) return route.abort("blockedbyclient");
    if (!url.pathname.startsWith("/api/")) return route.continue();
    const method = request.method();
    const json = (status, body) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (url.pathname === "/api/companies") return json(200, { companies: [], openCount: 0 });
    if (url.pathname === "/api/best-bets") return json(200, { profilePrompt: true, bets: [] });
    if (url.pathname.startsWith("/api/credits/summary")) return json(200, { summary: { totalAvailable: 4 } });
    if (url.pathname === "/api/profile/setup") return json(200, { goal: "", roles: [], level: "", links: [], city: "", countries: "", remote: true, visa: "", resume: null });
    if (url.pathname === "/api/ask-drafts") return json(200, method === "GET" ? { draft: null } : { ok: true });
    if (url.pathname === "/api/search") {
      const q = url.searchParams.get("q") ?? "";
      const split = q.trim().toLowerCase() === "engineer in bengaluru";
      return json(200, {
        kind: "job-title", query: q, companies: [], discovered: [], jobLink: null,
        jobs: split ? searchJobs : [], catalogState: "ok", updatedAt: UPDATED_AT,
        ...(split ? { locationResult: { location: "Bengaluru", state: "matched", query: "Engineer" } } : {}),
      });
    }
    if (url.pathname === "/api/jobs/results") {
      const offset = Number(url.searchParams.get("offset") ?? 0);
      const loc = url.searchParams.get("loc");
      const q = url.searchParams.get("q") ?? "";
      const total = q === "Engineer" ? 11706 : 1;
      return json(200, {
        jobs: pageJobs(50, offset), total,
        ...(loc ? { locationTotal: 334 } : {}),
        facets, nextOffset: offset + 50 < total ? offset + 50 : null, updatedAt: UPDATED_AT,
      });
    }
    if (url.pathname === "/api/locations/default") return json(404, { error: "unavailable" });
    if (/^\/api\/jobs\/\d+\/description$/.test(url.pathname)) return json(404, { error: "Not found" });
    if (url.pathname === "/api/account/both-roles-prompt") return json(200, { show: false });
    if (url.pathname === "/api/company-response-time") return json(200, { version: 1, windowDays: 90, state: "insufficient" });
    if (url.pathname === "/api/skippie/access") return json(200, { available: false });
    if (url.pathname === "/api/company-demand") return json(200, { companies: [] });
    if (url.pathname === "/api/company-referrals/access") return json(200, { verifiedCompanyAccess: false, workEmailDomain: null, companyName: null, companyInitials: null });
    if (url.pathname === "/api/notifications/unread-count") return json(200, { count: 0 });
    if (url.pathname === "/api/notifications") return json(200, { notifications: [], unreadCount: 0 });
    if (url.pathname === "/api/account/preferences") return json(200, { preferences: { timeZone: "UTC", dateFormat: "mdy", language: "en" } });
    if (url.pathname === "/api/auth/passkey/availability") return json(200, { available: false });
    if (url.pathname === "/api/auth/passkey/list") return json(200, { passkeys: [] });
    if (url.pathname === "/api/circles") return json(200, { circles: [] });
    if (url.pathname === "/api/trust/score-summary") return json(200, { enabled: false, referrer: null, seeker: null });
    if (url.pathname === "/api/seeker-job-alerts") return json(200, { alerts: [] });
    if (url.pathname.startsWith("/api/wall/job-markers")) return json(200, { markers: [] });
    if (url.pathname.startsWith("/api/trpc/")) {
      const names = url.pathname.slice("/api/trpc/".length).split(",");
      const body = names.map(() => ({ result: { data: { json: null } } }));
      return json(200, url.searchParams.get("batch") ? body : body[0]);
    }
    if (url.pathname.startsWith("/api/companies/")) return json(404, { error: "missing fixture company" });
    return json(200, {});
  });
}

async function capture(browser, base, scenario, width) {
  const context = await browser.newContext({ viewport: { width: width.width, height: width.height }, reducedMotion: "reduce", colorScheme: "light", locale: "en-US", timezoneId: "UTC", serviceWorkers: "block" });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await context.addInitScript(() => {
    try {
      localStorage.setItem("skipwait:cookie-consent", "essential");
      localStorage.setItem("sw:language-consent", "1");
    } catch { /* opaque initial document */ }
  });
  await stubApis(context);
  await page.goto(`${base}${scenario.path}`, { waitUntil: "networkidle", timeout: 90_000 });
  await page.locator(scenario.waitFor).first().waitFor({ timeout: 30_000 });
  await page.evaluate(() => document.fonts.ready);
  const facts = await page.evaluate(() => ({
    overflow: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
    text: document.body.textContent ?? "",
    seeAll: Array.from(document.querySelectorAll("a")).find(link => link.textContent?.includes("See all jobs"))?.getAttribute("href") ?? null,
    statuses: Array.from(document.querySelectorAll('[role="status"]')).map(node => node.textContent?.replace(/\s+/g, " ").trim()),
  }));
  for (const expected of scenario.expect) {
    assert.ok(facts.text.includes(expected), `${scenario.name}/${width.label} missing ${JSON.stringify(expected)}`);
  }
  if (scenario.expectSeeAll) assert.equal(facts.seeAll, scenario.expectSeeAll, `${scenario.name}/${width.label} See all jobs href`);
  const file = `${scenario.name}-${width.label}.png`;
  await page.screenshot({ path: resolve(directory, file), fullPage: true, animations: "disabled" });
  await context.close();
  return { scenario: scenario.name, file, width: width.width, overflow: facts.overflow, seeAll: facts.seeAll, statuses: facts.statuses, errors };
}

const manifest = {
  kind: "synthetic-search-split-query-handoff-fixture", status: "running", startedAt: new Date().toISOString(),
  sourceCommit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
  component: "client/src/pages/explore/UniversalSearchResults.tsx, client/src/pages/explore/SearchJobsPaged.tsx",
  safety: { configFile: false, envDir: false, syntheticAuth: true, liveProviders: false, productFlagChanged: false },
  scenarios: [], screenshots: [],
  unverified: ["Signed-in live identity or canonical release", "Actual server/catalog data", "Screen-reader or axe audit", "Non-English and real-device/installed-app journeys"],
};
const scenarios = [
  {
    name: "explore-split", path: "/explore?q=Engineer%20in%20Bengaluru", waitFor: 'ul[aria-label="Matching jobs in Bengaluru"]',
    expect: ["334 in Bengaluru · 11,706 across all locations", "See all jobs for “Engineer in Bengaluru”", "“Engineer” in Bengaluru"],
    expectSeeAll: "/jobs?q=Engineer&location=Bengaluru",
  },
  {
    name: "jobs-split", path: "/jobs?q=Engineer&location=Bengaluru", waitFor: 'ul[aria-label="Job results"]',
    expect: ["11,706", "jobs match this search."],
  },
];

const browser = await chromium.launch();
let vite;
const results = [];
try {
  const started = await startVite();
  vite = started.vite;
  for (const scenario of scenarios) {
    for (const width of WIDTHS) {
      const result = await capture(browser, started.base, scenario, width);
      assert.equal(result.overflow, 0, `${scenario.name}/${width.label} horizontal overflow`);
      assert.deepEqual(result.errors, [], `${scenario.name}/${width.label} page errors`);
      results.push(result);
      console.log(JSON.stringify(result));
    }
  }
  manifest.scenarios = scenarios.map(scenario => ({ name: scenario.name, path: scenario.path, expect: scenario.expect }));
  manifest.screenshots = results.map(result => result.file);
  manifest.results = results;
  manifest.status = "passed";
} finally {
  await browser.close();
  await vite?.close();
}
writeFileSync(resolve(directory, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`wrote manifest.json with ${results.length} captures`);
