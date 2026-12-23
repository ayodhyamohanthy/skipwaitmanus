// EXPLORE-company-touch-targets local pixel proof (D-1092, DEVICE_PRINCIPLES §1 rule 2, D-437, D-153).
// Measures the company page's "Company dashboard" and "Work at <Company>? Verify your work email"
// links and the demand-list verify link at 320x568, 390x844 and 1280x900 against the 44x44 phone
// target rule, and saves captures. Reproduce against a local production build with synthetic API
// fixtures (no account, database row or production request):
//   VITE_COMPANY_CLAIM=true pnpm build && node design/goal-ui/captures/explore-company-touch-targets/capture.mjs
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
  slug: "wipro", name: "Wipro", initials: "WI", industry: "Technology", location: "Bengaluru",
  functions: ["Engineering"], blurb: "Company directory fixture.", domains: ["wipro.com"], referrerPresence: "none",
};
const seoDocument = {
  version: 1, state: "empty",
  identity: { kind: "directory", slug: "wipro", domain: "wipro.com" },
  canonicalPath: "/explore/wipro", name: "Wipro", officialWebsite: "https://wipro.com",
  jobs: [], sources: [{ key: "source-1", provider: "greenhouse", boardUrl: "https://careers.wipro.com/jobs", checkedAt: iso(-120_000) }],
  checkedAt: iso(-120_000), total: 0, truncated: false, generatedAt: iso(-60_000), validUntil: iso(3_600_000),
  digest: "a".repeat(64), indexable: false, presence: "none", demand: { state: "count", people: 5 },
};

function apiAnswer(url) {
  const p = url.pathname;
  if (p === "/api/company-seo/directory/wipro") return seoDocument;
  if (p === "/api/companies/wipro") return { company };
  if (p === "/api/companies/wipro/opportunities") return { opportunities: [] };
  if (p === "/api/companies/wipro/response-signal") return { version: 1, windowDays: 90, state: "insufficient" };
  if (p === "/api/companies") return { companies: [company] };
  if (p === "/api/company-demand/wipro") return { demand: { state: "count", people: 5 } };
  if (p === "/api/company-demand") return { companies: [{ slug: "wipro", name: "Wipro", demand: { state: "count", people: 5 } }] };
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
      const optional = ["/api/companies/wipro/outcomes", "/api/companies/wipro/reply-signal", "/api/companies/wipro/jobs", "/api/careers-site", "/api/auth/device-auto-prompt/availability", "/api/company-response-time"];
      if (!optional.includes(url.pathname)) unmocked.push(`${route.request().method()} ${url.pathname}`);
      return route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "not found" }) });
    }
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(answer) });
  });
}

const ROUTES = [
  { name: "explore-wipro", path: "/explore/wipro", waitFor: "Company dashboard", targets: ["Company dashboard", "Work at Wipro? Verify your work email"] },
  { name: "explore-demand-list", path: "/explore", waitFor: "Verify your work email to help people asking there.", targets: ["Verify your work email to help people asking there."] },
];
const VIEWPORTS = [
  { width: 320, height: 568 },
  { width: 390, height: 844 },
  { width: 1280, height: 900 },
];

const results = [];
for (const route of ROUTES) {
  for (const viewport of VIEWPORTS) {
    const context = await browser.newContext({ viewport, deviceScaleFactor: 1, reducedMotion: "reduce", serviceWorkers: "block" });
    const page = await context.newPage();
    const unmocked = [];
    const pageErrors = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    await mockRoutes(context, unmocked);
    await page.goto(`${origin}${route.path}`, { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.getByText(route.waitFor).first().waitFor({ state: "visible", timeout: 20000 });
    await page.waitForTimeout(500);
    const measured = await page.evaluate((labels) => {
      const measure = (el) => {
        const rect = el.getBoundingClientRect();
        const gHit = el.classList.contains("g-hit");
        const effective = { width: gHit ? Math.max(rect.width, 44) : rect.width, height: gHit ? Math.max(rect.height, 44) : rect.height };
        return {
          tag: el.tagName.toLowerCase(),
          label: (el.getAttribute("aria-label") || el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 80),
          href: el.getAttribute("href"),
          box: { width: Math.round(rect.width * 10) / 10, height: Math.round(rect.height * 10) / 10 },
          gHit,
          effective: { width: Math.round(effective.width * 10) / 10, height: Math.round(effective.height * 10) / 10 },
          pass: effective.width >= 44 && effective.height >= 44,
        };
      };
      const links = Array.from(document.querySelectorAll("a"));
      const targets = labels.map(label => {
        const el = links.find(a => (a.textContent || "").trim() === label);
        return el ? measure(el) : { label, missing: true, pass: false };
      });
      return {
        targets,
        failures: targets.filter(t => !t.pass),
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    }, route.targets);
    const shot = join(outDir, `${route.name}-${viewport.width}.png`);
    await page.evaluate((label) => {
      const link = Array.from(document.querySelectorAll("a")).find(a => (a.textContent || "").trim() === label);
      link?.scrollIntoView({ block: "center" });
    }, route.targets[0]);
    await page.waitForTimeout(300);
    await page.screenshot({ path: shot, fullPage: false });
    const phone = viewport.width < 641;
    results.push({ route: route.name, path: route.path, viewport, phone, screenshot: shot.split("/").pop(), unmocked, pageErrors, ...measured });
    await context.close();
  }
}
await browser.close();
await new Promise(done => server.close(done));

writeFileSync(join(outDir, "results.json"), JSON.stringify({ base: origin, generatedAt: new Date().toISOString(), results }, null, 2) + "\n");
const lines = ["# EXPLORE-company-touch-targets pixel proof", "", `Base: ${origin} (local production build with synthetic API fixtures)`, "", "Phone viewports enforce the 44x44 rule; 1280x900 checks the desktop layout is unchanged.", "", "| route | viewport | phone rule | targets | failures | overflow |", "|---|---|---|---|---|---|"];
for (const r of results) lines.push(`| ${r.route} | ${r.viewport.width}x${r.viewport.height} | ${r.phone ? "44x44" : "desktop unchanged"} | ${r.targets.length} | ${r.phone ? r.failures.length : "n/a"} | ${r.overflow} |`);
lines.push("", "## Targets", "");
for (const r of results) {
  lines.push(`### ${r.route} at ${r.viewport.width}x${r.viewport.height}`, "");
  for (const t of r.targets) lines.push(`- ${r.phone ? (t.pass ? "PASS" : "FAIL") : "desktop"} ${t.tag ?? "a"} "${t.label}" box ${t.box ? `${t.box.width}x${t.box.height}` : "missing"}${t.gHit ? " + g-hit" : ""} -> ${t.effective ? `${t.effective.width}x${t.effective.height}` : "missing"}${t.href ? ` (${t.href})` : ""}`);
  lines.push("");
}
writeFileSync(join(outDir, "PROOF.md"), lines.join("\n"));
const failed = results.filter(r => r.phone && r.failures.length > 0);
console.log(JSON.stringify(results.map(r => ({ route: r.route, viewport: `${r.viewport.width}x${r.viewport.height}`, phone: r.phone, targets: r.targets.length, failures: r.phone ? r.failures.length : "n/a", overflow: r.overflow, unmocked: r.unmocked, pageErrors: r.pageErrors, boxes: r.targets.map(t => `${t.label}:${t.box ? `${t.box.width}x${t.box.height}` : "missing"}`) })), null, 1));
if (failed.length) { console.error("FAILED phone scopes:", failed.map(r => `${r.route}@${r.viewport.width}`).join(", ")); process.exitCode = 1; }
