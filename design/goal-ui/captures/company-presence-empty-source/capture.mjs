// COMPANY-presence-empty-source (D-818): 1280/390 captures of the empty-state company page from the
// production build with synthetic API fixtures. The page has no listed jobs (state "empty"), so it
// renders CompanySeoSourceState; the presence line, the no-referrer explainer and the share prompt
// must stay visible after hydration, the same as on a ready company page.
// Usage: node design/goal-ui/captures/company-presence-empty-source/capture.mjs
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { chromium } from "playwright";

const root = resolve(import.meta.dirname, "../../../..");
const publicRoot = join(root, "dist/public");
const outDir = import.meta.dirname;
const now = Date.now();
const iso = offsetMs => new Date(now + offsetMs).toISOString();
const company = {
  slug: "example-works", name: "Example Works", initials: "EW", industry: "Technology", location: "Remote",
  functions: ["Engineering"], blurb: "Company directory fixture.", domains: ["example.com"], referrerPresence: "none",
};
const seoDocument = presence => ({
  version: 1, state: "empty",
  identity: { kind: "directory", slug: "example-works", domain: "example.com" },
  canonicalPath: "/explore/example-works", name: "Example Works", officialWebsite: "https://example.com",
  jobs: [], sources: [{ key: "source-1", provider: "greenhouse", boardUrl: "https://careers.example.com/jobs", checkedAt: iso(-120_000) }],
  checkedAt: iso(-120_000), total: 0, truncated: false, generatedAt: iso(-60_000), validUntil: iso(3_600_000),
  digest: "a".repeat(64), indexable: false, presence,
});

function apiAnswer(url, presence) {
  const p = url.pathname;
  if (p === "/api/company-seo/directory/example-works") return seoDocument(presence);
  if (p === "/api/companies/example-works") return { company: { ...company, referrerPresence: presence === "unknown" ? undefined : presence } };
  if (p === "/api/companies/example-works/opportunities") return { opportunities: [] };
  if (p === "/api/companies/example-works/response-signal") return { version: 1, windowDays: 90, state: "insufficient" };
  if (p === "/api/locations/default") return { place: null };
  if (p === "/api/seeker-job-alerts") return { alerts: [] };
  if (p === "/api/skippie/access") return { available: false };
  if (p.startsWith("/api/trpc/")) return null;
  return undefined;
}

const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".woff2": "font/woff2", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".ico": "image/x-icon", ".xml": "application/xml", ".txt": "text/plain" };
const server = createServer((req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  let file = join(publicRoot, decodeURIComponent(url.pathname));
  if (!existsSync(file) || statSync(file).isDirectory()) {
    if (extname(url.pathname)) { res.writeHead(404).end(); return; }
    file = join(publicRoot, "index.html");
  }
  if (!existsSync(file)) { res.writeHead(404).end(); return; }
  res.writeHead(200, { "Content-Type": mime[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
});
await new Promise(done => server.listen(0, "127.0.0.1", done));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch();
const report = [];

async function capture(scenario, width, height) {
  const context = await browser.newContext({ viewport: { width, height }, serviceWorkers: "block" });
  const page = await context.newPage();
  const unmocked = [];
  const optionalNotFound = [];
  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (!url.pathname.startsWith("/api/")) return route.continue();
    if (url.pathname.startsWith("/api/trpc/")) {
      const names = url.pathname.slice("/api/trpc/".length).split(",");
      const body = names.map(name => ({ result: { data: { json: null } } }));
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(url.searchParams.get("batch") ? body : body[0]) });
    }
    const answer = apiAnswer(url, scenario.presence);
    if (answer === undefined) {
      const optional = ["/api/auth/device-auto-prompt/availability", "/api/companies/example-works/outcomes", "/api/companies/example-works/reply-signal", "/api/careers-site"];
      if (optional.includes(url.pathname)) { optionalNotFound.push(`${route.request().method()} ${url.pathname}`); return route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "not found" }) }); }
      unmocked.push(`${route.request().method()} ${url.pathname}`);
      return route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "not found" }) });
    }
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(answer) });
  });
  await page.goto(`${origin}/explore/example-works`, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await page.getByText("No listed jobs were found in the latest careers-source check.").waitFor({ state: "visible", timeout: 20_000 });
  const facts = await page.evaluate(() => {
    const text = document.body.innerText;
    const explainer = document.querySelector('[data-testid="company-jobs-waiting-explainer"]');
    return {
      presenceLine: text.includes("Request now · goes to Example Works employees as they join") ? "none" : text.includes("Verified referrers have joined") ? "present" : null,
      explainer: explainer?.textContent ?? null,
      sharePrompt: text.includes("Know someone at Example Works? Share this page so your request reaches them sooner."),
      copyButton: Boolean(Array.from(document.querySelectorAll("button")).find(button => button.textContent?.includes("Copy company link"))),
      overflowX: document.documentElement.scrollWidth > window.innerWidth,
      viewport: window.innerWidth,
      document: document.documentElement.scrollWidth,
    };
  });
  const file = `${scenario.id}-${width}.png`;
  await page.screenshot({ path: join(outDir, file), fullPage: true, animations: "disabled" });
  report.push({ scenario: scenario.id, width, path: "/explore/example-works", facts, unmocked, optionalNotFound, pageErrors, screenshot: file });
  console.log(`${scenario.id} @${width}: presence=${facts.presenceLine} explainer=${Boolean(facts.explainer)} share=${facts.sharePrompt} copy=${facts.copyButton} document=${facts.document}/${facts.viewport}`);
  await context.close();
}

mkdirSync(outDir, { recursive: true });
try {
  for (const [width, height] of [[1280, 900], [390, 844]]) {
    await capture({ id: "empty-none", presence: "none" }, width, height);
    await capture({ id: "empty-present", presence: "present" }, width, height);
  }
} finally {
  await browser.close();
  await new Promise(done => server.close(done));
}
writeFileSync(join(outDir, "manifest.json"), `${JSON.stringify({ kind: "synthetic-company-presence-empty-source-fixture", generatedAt: new Date().toISOString(), captures: report }, null, 2)}\n`);
console.log(JSON.stringify(report));
