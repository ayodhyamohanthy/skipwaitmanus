#!/usr/bin/env node
// EXPLORE-directory-chunk (D-590) before/after pixel proof. Fictional fixture only
// (companies-520.json); no real account, no production write.
//   before: the live /explore page (pre-change) with GET /api/companies answered by the fixture.
//   after:  the local client from this branch (Vite) with the same fixture.
// Run: node design/goal-ui/captures/explore-directory-chunk/capture.mjs
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { createServer } from "vite";

const directory = fileURLToPath(new URL(".", import.meta.url));
const root = fileURLToPath(new URL("../../../../", import.meta.url));
const fixture = JSON.parse(readFileSync(resolve(directory, "companies-520.json"), "utf8"));
assert.equal(fixture.companies.length, 520, "fixture must hold 520 companies");

const WIDTHS = [
  { label: "1280", width: 1280, height: 900 },
  { label: "390", width: 390, height: 844 },
];
const LIVE = "https://skipwait.me";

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
    if (url.pathname === "/api/companies") return json(200, fixture);
    if (url.pathname === "/api/best-bets") return json(200, { profilePrompt: true, bets: [] });
    if (url.pathname.startsWith("/api/credits/summary")) return json(200, { summary: { totalAvailable: 4 } });
    if (url.pathname === "/api/profile/setup") {
      return json(200, { goal: "Actively looking", roles: [], level: "", links: [], city: "", countries: "", remote: true, visa: "No sponsorship needed", resume: { id: 77, fileName: "ada-resume.pdf" } });
    }
    if (url.pathname === "/api/ask-drafts") return json(200, method === "GET" ? { draft: null } : { ok: true });
    if (url.pathname.startsWith("/api/search")) {
      const q = url.searchParams.get("q") ?? "";
      return json(200, { kind: "job-title", query: q, companies: [], discovered: [], jobLink: null, jobs: [], catalogState: "ok" });
    }
    if (url.pathname === "/api/locations/default") return json(404, { error: "unavailable" });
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
    if (url.pathname.startsWith("/api/trpc/")) {
      const names = url.pathname.slice("/api/trpc/".length).split(",");
      const body = names.map(() => ({ result: { data: { json: null } } }));
      return json(200, url.searchParams.get("batch") ? body : body[0]);
    }
    if (url.pathname.startsWith("/api/companies/")) return json(404, { error: "missing fixture company" });
    return json(200, {});
  });
}

async function measure(page) {
  return await page.evaluate(() => {
    const list = document.querySelector('ul[aria-label="Companies"]');
    const heading = Array.from(document.querySelectorAll("h2")).find(node => node.textContent?.trim() === "How it goes");
    const more = Array.from(document.querySelectorAll("button")).filter(node => node.textContent?.trim() === "Show more companies");
    return {
      documentHeight: document.documentElement.scrollHeight,
      companyRows: list ? list.querySelectorAll("a").length : 0,
      domNodes: document.querySelectorAll("*").length,
      howItGoesTop: heading ? Math.round(heading.getBoundingClientRect().top + window.scrollY) : null,
      showMoreButtons: more.length,
      summary: document.querySelector('[data-testid="goal-directory-summary"]')?.textContent?.trim() ?? null,
      overflow: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
    };
  });
}

async function capture(browser, base, phase, width, out) {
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
  await page.goto(`${base}/explore`, { waitUntil: "networkidle", timeout: 90_000 });
  await page.locator('[data-testid="goal-directory-summary"]').waitFor({ timeout: 30_000 });
  await page.evaluate(() => document.fonts.ready);
  const initial = await measure(page);
  const file = `${phase}-${width.label}.png`;
  let fullPage = false;
  if (phase === "after") {
    await page.screenshot({ path: resolve(out, file), fullPage: true, animations: "disabled" });
    fullPage = true;
  } else {
    await page.screenshot({ path: resolve(out, file), fullPage: false, animations: "disabled" });
  }
  const result = { phase, file, fullPage, width: width.width, initial, errors };
  if (phase === "after") {
    let clicks = 0;
    while (await page.getByRole("button", { name: "Show more companies" }).count()) {
      await page.getByRole("button", { name: "Show more companies" }).click();
      clicks += 1;
      assert.ok(clicks < 40, "Show more companies never stops");
    }
    result.clicks = clicks;
    result.final = await measure(page);
  }
  await context.close();
  return result;
}

const out = directory;
mkdirSync(out, { recursive: true });
const results = [];
const browser = await chromium.launch();
let seen = 0;
try {
  for (const phase of ["before", "after"]) {
    let vite;
    let base = LIVE;
    if (phase === "after") ({ vite, base } = await startVite());
    try {
      for (const width of WIDTHS) {
        const result = await capture(browser, base, phase, width, out);
        results.push(result);
        console.log(JSON.stringify(result));
        assert.equal(result.initial.overflow, 0, `${phase}/${width.label} horizontal overflow`);
        assert.deepEqual(result.errors, [], `${phase}/${width.label} page errors`);
      }
    } finally {
      await vite?.close();
    }
  }
  const after390 = results.find(item => item.phase === "after" && item.width === 390);
  assert.equal(after390.initial.companyRows, 24, "after 390 first chunk rows");
  assert.equal(after390.initial.showMoreButtons, 1, "after 390 Show more companies");
  assert.equal(after390.final.companyRows, 520, "after 390 all companies reachable");
  assert.equal(after390.final.showMoreButtons, 0, "after 390 button gone");
  assert.equal(after390.initial.summary, "520 companies", "after summary keeps the full count");
  assert.ok(after390.initial.documentHeight < 5000, `after 390 height ${after390.initial.documentHeight}`);
  for (const item of results.filter(entry => entry.phase === "after")) {
    assert.ok(item.initial.documentHeight < 5000, `after ${item.width} height ${item.initial.documentHeight}`);
    assert.ok(item.initial.howItGoesTop !== null && item.initial.howItGoesTop < 6000, `after ${item.width} How it goes position`);
  }
  seen = results.length;
} finally {
  await browser.close();
}
writeFileSync(resolve(out, "receipt.json"), `${JSON.stringify({
  task: "EXPLORE-directory-chunk",
  decision: "D-590",
  fixture: "companies-520.json (520 fictional companies)",
  measuredAt: new Date().toISOString(),
  beforeBase: LIVE,
  afterBase: "local Vite from the branch",
  results,
}, null, 2)}\n`);
console.log(`wrote receipt.json with ${seen} captures`);
