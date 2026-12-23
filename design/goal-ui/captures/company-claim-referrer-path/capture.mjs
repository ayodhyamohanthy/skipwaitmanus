// COMPANY-claim-referrer-path (D-825): 1280/390 captures of /company/claim and /explore/google from the
// production build with synthetic API fixtures. The signed-out claim page shows the referrer path
// ("Want to give referrals instead? Verify your work email") under the sign-in prompt, and the company
// page shows the referrer link beside the claim link near the top. Fictional fixtures only; no account,
// database row or production request.
// Usage: VITE_COMPANY_CLAIM=true pnpm build && node design/goal-ui/captures/company-claim-referrer-path/capture.mjs
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { chromium } from "playwright";

const root = resolve(import.meta.dirname, "../../../..");
const publicRoot = join(root, "dist/public");
const outDir = import.meta.dirname;
const now = Date.now();
const iso = offsetMs => new Date(now + offsetMs).toISOString();
const REFERRER_HREF = "/sign-in?intent=referrer&returnTo=%2Freferrer-setup";
const company = {
  slug: "google", name: "Google", initials: "GO", industry: "Technology", location: "Global",
  functions: ["Engineering"], blurb: "Company directory fixture.", domains: ["google.com"], referrerPresence: "none",
};
const seoDocument = {
  version: 1, state: "empty",
  identity: { kind: "directory", slug: "google", domain: "google.com" },
  canonicalPath: "/explore/google", name: "Google", officialWebsite: "https://google.com",
  jobs: [], sources: [{ key: "source-1", provider: "greenhouse", boardUrl: "https://careers.google.com/jobs", checkedAt: iso(-120_000) }],
  checkedAt: iso(-120_000), total: 0, truncated: false, generatedAt: iso(-60_000), validUntil: iso(3_600_000),
  digest: "a".repeat(64), indexable: false, presence: "none",
};

function apiAnswer(url) {
  const p = url.pathname;
  if (p === "/api/company-seo/directory/google") return seoDocument;
  if (p === "/api/companies/google") return { company };
  if (p === "/api/companies/google/opportunities") return { opportunities: [] };
  if (p === "/api/companies/google/response-signal") return { version: 1, windowDays: 90, state: "insufficient" };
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

async function mockRoutes(context, unmocked) {
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (!url.pathname.startsWith("/api/")) return route.continue();
    if (url.pathname.startsWith("/api/trpc/")) {
      const names = url.pathname.slice("/api/trpc/".length).split(",");
      const body = names.map(() => ({ result: { data: { json: null } } }));
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(url.searchParams.get("batch") ? body : body[0]) });
    }
    const answer = apiAnswer(url);
    if (answer === undefined) {
      const optional = ["/api/companies/google/outcomes", "/api/companies/google/reply-signal", "/api/careers-site", "/api/auth/device-auto-prompt/availability"];
      if (optional.includes(url.pathname)) return route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "not found" }) });
      unmocked.push(`${route.request().method()} ${url.pathname}`);
      return route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "not found" }) });
    }
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(answer) });
  });
}

async function capture(scenario, width, height) {
  const context = await browser.newContext({ viewport: { width, height }, serviceWorkers: "block" });
  const page = await context.newPage();
  const unmocked = [];
  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  await mockRoutes(context, unmocked);
  await page.goto(`${origin}${scenario.path}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await page.getByText(scenario.waitFor).first().waitFor({ state: "visible", timeout: 20_000 });
  const facts = await page.evaluate(() => {
    const links = Array.from(document.querySelectorAll("a")).map(a => ({ text: (a.textContent ?? "").trim(), href: a.getAttribute("href") }));
    return {
      links,
      overflowX: document.documentElement.scrollWidth > window.innerWidth,
      viewport: window.innerWidth,
      document: document.documentElement.scrollWidth,
    };
  });
  const file = `${scenario.id}-${width}.png`;
  await page.screenshot({ path: join(outDir, file), fullPage: true, animations: "disabled" });
  report.push({ scenario: scenario.id, width, path: scenario.path, facts, unmocked, pageErrors, screenshot: file });
  console.log(`${scenario.id} @${width}: links=${facts.links.filter(l => l.href?.includes("referrer") || l.href === "/company/claim").map(l => `${l.text} -> ${l.href}`).join(" | ")} document=${facts.document}/${facts.viewport}`);
  await context.close();
}

const scenarios = [
  { id: "claim", path: "/company/claim", waitFor: "Want to give referrals instead?" },
  { id: "explore-google", path: "/explore/google", waitFor: "No listed jobs were found in the latest careers-source check." },
];

mkdirSync(outDir, { recursive: true });
try {
  for (const [width, height] of [[1280, 900], [390, 844]]) {
    for (const scenario of scenarios) await capture(scenario, width, height);
  }
} finally {
  await browser.close();
  await new Promise(done => server.close(done));
}
writeFileSync(join(outDir, "manifest.json"), `${JSON.stringify({ kind: "synthetic-company-claim-referrer-path-fixture", generatedAt: new Date().toISOString(), captures: report }, null, 2)}\n`);
console.log(JSON.stringify(report.map(r => ({ scenario: r.scenario, width: r.width, unmocked: r.unmocked, pageErrors: r.pageErrors, overflowX: r.facts.overflowX }))));
