#!/usr/bin/env node
// ADMIN-unmatched-domains-release (D-101, D-619) pixel proof. Fictional fixtures only:
// every /api call is answered in the browser by this script; no backend, real account,
// payment or production admin data. Run:
//   node design/goal-ui/captures/unmatched-domains/capture.mjs
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { createServer } from "vite";

const directory = fileURLToPath(new URL(".", import.meta.url));
const root = fileURLToPath(new URL("../../../../", import.meta.url));
const WIDTHS = [
  { label: "1280", width: 1280, height: 900, dpr: 1 },
  { label: "390", width: 390, height: 844, dpr: 2 },
];
const ADMIN = { id: 1, name: "Ops Admin", email: "ops@example.com", role: "admin", openId: "fixture", loginMethod: "fixture" };

// ---------- synthetic fixtures (never real people, companies or requests) ----------
const ROW = {
  domain: "staff.northwind-labs.com", verifiedReferrers: 3, firstVerifiedAt: "2026-12-01T09:00:00.000Z",
  suggestedCompany: { id: 42, name: "Northwind Labs", primaryDomain: "northwind-labs.com", matchedDomain: "northwind-labs.com" },
};
const ROW_NO_MATCH = { domain: "contractors.mosaic-labs.com", verifiedReferrers: 1, firstVerifiedAt: "2026-12-10T09:00:00.000Z", suggestedCompany: null };
const REPORT = { domains: [ROW, ROW_NO_MATCH], secondaryDomainReferrers: 4 };
const EMPTY_REPORT = { domains: [], secondaryDomainReferrers: 0 };
const COMPANY = {
  id: 42, slug: "northwind-labs", name: "Northwind Labs", initials: "NL", industry: "Robotics", location: "Pune",
  functions: ["Engineering"], blurb: "Synthetic company for admin domain review.", domains: ["northwind-labs.com", "staff.northwind-labs.com"],
  openToReferrals: false, status: "listed", sortOrder: 10, primaryDomain: "northwind-labs.com", updatedAt: "2026-12-01T00:00:00.000Z",
};
const HEALTH = {
  health: {
    funnel: { requestsCreated: 100, requestsClaimed: 33, decisionsRecorded: 26, waitingForCoverage: 32 },
    coverageGaps: [{ companyDomain: "globex.example", waitingRequests: 9, verifiedCoverage: 2 }],
    instrumentation: { uploadedDocuments: 41, recordedFailures: 12 },
  },
  baseline: null,
};
const REVENUE = {
  revenue: {
    byProvider: [{ provider: "chargebee", currency: "INR", totalAmount: 229000, count: 10 }],
    totalsByCurrency: [{ currency: "INR", totalAmount: 229000, count: 10 }],
    refundedTotalByCurrency: [], recordedAt: "2026-12-19T00:00:00.000Z",
  },
};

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

const scenarios = [
  { name: "list", get: () => ({ status: 200, body: REPORT }) },
  {
    name: "attach", get: () => ({ status: 200, body: REPORT }),
    patch: () => ({ status: 200, body: { company: COMPANY } }),
    steps: async page => {
      await page.getByRole("button", { name: "Attach staff.northwind-labs.com to Northwind Labs" }).click();
      await page.getByText("Attached staff.northwind-labs.com to Northwind Labs.").waitFor({ timeout: 20_000 });
      await page.waitForFunction(() => document.querySelectorAll('[role="region"][aria-label="Unmatched work domains"] li').length === 0, null, { timeout: 20_000 });
    },
    after: { noRows: true, status: "Attached staff.northwind-labs.com to Northwind Labs." },
  },
  {
    name: "duplicate-409", get: () => ({ status: 200, body: REPORT }),
    patch: () => ({ status: 409, body: { error: "This domain already belongs to a company." } }),
    steps: async page => {
      await page.getByRole("button", { name: "Attach staff.northwind-labs.com to Northwind Labs" }).click();
      await page.getByText("This domain already belongs to a company. Reload domains to review the list.").waitFor({ timeout: 20_000 });
    },
  },
  {
    name: "unknown-404", get: () => ({ status: 200, body: REPORT }),
    patch: () => ({ status: 404, body: { error: "Company not found." } }),
    steps: async page => {
      await page.getByRole("button", { name: "Attach staff.northwind-labs.com to Northwind Labs" }).click();
      await page.getByText("The suggested company could not be found. Reload domains to review the list.").waitFor({ timeout: 20_000 });
    },
  },
  { name: "empty", get: () => ({ status: 200, body: EMPTY_REPORT }) },
  { name: "switch-off", get: () => ({ status: 404, body: { error: "Not found" } }), panel: false },
  {
    name: "denied", get: () => ({ status: 403, body: { error: "Administrator access is required." } }),
    expectAlert: "Administrator access is required.",
  },
];

async function capture(browser, base, scenario, width) {
  const context = await browser.newContext({
    viewport: { width: width.width, height: width.height }, deviceScaleFactor: width.dpr,
    isMobile: width.width < 600, hasTouch: width.width < 600, reducedMotion: "reduce", colorScheme: "light",
    locale: "en-US", timezoneId: "UTC", serviceWorkers: "block",
  });
  const page = await context.newPage();
  const errors = [];
  const unmatched = new Set();
  const calls = [];
  let patched = false;
  let patchBody = null;
  page.on("pageerror", error => errors.push(`pageerror: ${String(error).slice(0, 200)}`));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text().slice(0, 200)); });
  await context.addInitScript(() => {
    const fixed = new Date("2026-12-19T10:00:00+05:30").getTime();
    const RealDate = Date;
    class FixedDate extends RealDate { constructor(...a) { super(...(a.length ? a : [fixed])); } static now() { return fixed; } }
    globalThis.Date = FixedDate;
    try { localStorage.setItem("skipwait:cookie-consent", "all"); } catch { /* first paint */ }
  });
  await context.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (!["127.0.0.1"].includes(url.hostname)) return route.abort("blockedbyclient");
    if (!url.pathname.startsWith("/api/")) return route.continue();
    const method = request.method();
    const json = (status, body) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (url.pathname.startsWith("/api/trpc/")) {
      const procedures = url.pathname.slice("/api/trpc/".length).split(",");
      const body = procedures.map(p => ({ result: { data: { json: p === "auth.me" ? ADMIN : null } } }));
      return json(200, url.searchParams.get("batch") ? body : body[0]);
    }
    if (url.pathname === "/api/dev-auth/session") return json(200, { signedIn: true, account: ADMIN });
    if (url.pathname === "/api/account/preferences") return json(200, { preferences: { timeZone: null, dateFormat: null } });
    if (url.pathname === "/api/account/signup-language" && method === "POST") return json(200, {});
    if (url.pathname === "/api/admin/flow-health") return json(200, HEALTH);
    if (url.pathname === "/api/admin/revenue") return json(200, REVENUE);
    if (url.pathname === "/api/admin/companies/unmatched-domains" && method === "GET") {
      calls.push("GET unmatched-domains");
      if (patched && scenario.name === "attach") return json(200, EMPTY_REPORT);
      const reply = scenario.get();
      return json(reply.status, reply.body);
    }
    if (/^\/api\/admin\/companies\/\d+$/.test(url.pathname) && method === "PATCH") {
      patchBody = JSON.parse(request.postData() || "{}");
      calls.push(`PATCH ${url.pathname}`);
      patched = true;
      const reply = scenario.patch ? scenario.patch() : { status: 200, body: { company: COMPANY } };
      return json(reply.status, reply.body);
    }
    unmatched.add(`${method} ${url.pathname}`);
    return json(404, { error: "not mocked" });
  });
  await page.goto(`${base}/admin/flow-health`, { waitUntil: "domcontentloaded", timeout: 45_000 });
  await page.waitForSelector('[data-skipwait-screen="admin-flow-health"]', { timeout: 60_000 });
  await page.evaluate(() => document.fonts.ready);
  const panel = page.locator('[role="region"][aria-label="Unmatched work domains"]');
  if (scenario.panel === false) {
    await page.waitForTimeout(600);
    assert.equal(await panel.count(), 0, "switch off renders no unmatched-domains panel");
  } else if (scenario.expectAlert) {
    await panel.getByRole("alert").waitFor({ timeout: 20_000 });
    await panel.getByText(scenario.expectAlert).waitFor({ timeout: 20_000 });
  } else {
    await panel.waitFor({ timeout: 20_000 });
    if (scenario.name === "empty") await panel.getByText("No unmatched work domains.").waitFor({ timeout: 20_000 });
    else await panel.getByRole("heading", { name: "staff.northwind-labs.com" }).waitFor({ timeout: 20_000 });
    if (scenario.steps) await scenario.steps(page);
  }
  await page.waitForTimeout(250);
  await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
  const metrics = await page.evaluate(() => {
    const region = document.querySelector('[role="region"][aria-label="Unmatched work domains"]');
    const text = region?.textContent?.replace(/\s+/g, " ").trim() ?? null;
    return {
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      h1: [...document.querySelectorAll("h1")].map(node => node.textContent.trim()),
      panel: Boolean(region),
      panelText: text ? text.slice(0, 400) : null,
      rows: region ? region.querySelectorAll("li").length : 0,
    };
  });
  const result = {
    scenario: scenario.name, width: width.width, persona: "synthetic admin",
    file: `unmatched-domains-${scenario.name}-${width.label}.png`,
    viewport: { width: width.width, height: width.height, dpr: width.dpr },
    horizontalOverflowPx: Math.max(0, metrics.scrollWidth - metrics.innerWidth),
    panelRendered: metrics.panel, rows: metrics.rows, panelText: metrics.panelText,
    h1: metrics.h1, apiCalls: calls, patchBody, unmatchedApi: [...unmatched], consoleErrors: errors.slice(0, 8),
  };
  if (scenario.after?.status) assert.ok(metrics.panelText?.includes(scenario.after.status), "attach status is shown");
  if (scenario.after?.noRows) assert.equal(metrics.rows, 0, "attached row leaves the list on reload");
  assert.equal(result.horizontalOverflowPx, 0, `${scenario.name} ${width.label}: no horizontal overflow`);
  assert.deepEqual(result.unmatchedApi, [], `${scenario.name} ${width.label}: no unmocked API call`);
  await page.screenshot({ path: resolve(directory, result.file), fullPage: true, animations: "disabled" });
  await context.close();
  return result;
}

const { vite, base } = await startVite();
const browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
const results = [];
try {
  for (const width of WIDTHS) {
    for (const scenario of scenarios) {
      const result = await capture(browser, base, scenario, width);
      results.push(result);
      console.log(JSON.stringify({ scenario: result.scenario, width: result.width, rows: result.rows, overflow: result.horizontalOverflowPx, errors: result.consoleErrors.length }));
    }
  }
} finally {
  await browser.close();
  await vite.close();
  await writeFile(resolve(directory, "receipt.json"), JSON.stringify({
    task: "ADMIN-unmatched-domains-release", synthetic: true,
    source: process.env.CAPTURE_SOURCE_SHA ?? "working-tree",
    fixture: "fictional domains staff.northwind-labs.com, contractors.mosaic-labs.com and company Northwind Labs only",
    command: "node design/goal-ui/captures/unmatched-domains/capture.mjs",
    clock: "2026-12-19T10:00:00+05:30 fixed",
    results,
  }, null, 2) + "\n");
}
