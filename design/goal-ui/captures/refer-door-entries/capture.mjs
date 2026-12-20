// REFER-door-entries (D-948): 1280/390 captures of the signed-out referrer entries from the
// production build with synthetic API fixtures. The company-page employee invitation and the
// app shell's "Give a referral" link must land on /refer (the employer-policy door) before any
// work-email field, not on /sign-in?intent=referrer.
// Usage: node design/goal-ui/captures/refer-door-entries/capture.mjs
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
  slug: "google", name: "Google", initials: "G", industry: "Internet and software", location: "Global",
  functions: ["Engineering", "Product", "Data"], blurb: "Find a warmer path into Google through verified employees.",
  domains: ["google.com"], referrerPresence: "none",
};
const seoDocument = {
  version: 1, state: "empty",
  identity: { kind: "directory", slug: "google", domain: "google.com" },
  canonicalPath: "/explore/google", name: "Google", officialWebsite: "https://www.google.com",
  jobs: [], sources: [{ key: "source-1", provider: "greenhouse", boardUrl: "https://careers.google.com", checkedAt: iso(-120_000) }],
  checkedAt: iso(-120_000), total: 0, truncated: false, generatedAt: iso(-60_000), validUntil: iso(3_600_000),
  digest: "a".repeat(64), indexable: false, presence: "none",
};

function apiAnswer(url) {
  const p = url.pathname;
  if (p === "/api/company-seo/directory/google") return seoDocument;
  if (p === "/api/companies") return { companies: [company] };
  if (p === "/api/companies/google") return { company };
  if (p === "/api/companies/google/opportunities") return { opportunities: [] };
  if (p === "/api/companies/google/response-signal") return { version: 1, windowDays: 90, state: "insufficient" };
  if (p === "/api/company-demand") return { companies: [] };
  if (p === "/api/company-demand/google") return { demand: { state: "none" } };
  if (p === "/api/locations/default") return { place: null };
  if (p === "/api/seeker-job-alerts") return { alerts: [] };
  if (p === "/api/skippie/access") return { available: false };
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
    const answer = apiAnswer(url);
    if (answer === undefined) {
      const optional = ["/api/auth/device-auto-prompt/availability", "/api/companies/google/outcomes", "/api/companies/google/reply-signal", "/api/careers-site"];
      if (optional.includes(url.pathname)) { optionalNotFound.push(`${route.request().method()} ${url.pathname}`); return route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "not found" }) }); }
      unmocked.push(`${route.request().method()} ${url.pathname}`);
      return route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "not found" }) });
    }
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(answer) });
  });
  await page.goto(`${origin}${scenario.path}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
  const link = scenario.selector ? page.locator(`${scenario.selector}:visible`).first() : page.getByRole("link", { name: scenario.linkName });
  await link.waitFor({ state: "visible", timeout: 20_000 });
  const href = await link.getAttribute("href");
  const before = await page.evaluate(() => ({
    overflowX: document.documentElement.scrollWidth > window.innerWidth,
    viewport: window.innerWidth,
    document: document.documentElement.scrollWidth,
  }));
  const beforeFile = `${scenario.id}-${width}-before.png`;
  await page.screenshot({ path: join(outDir, beforeFile), fullPage: true, animations: "disabled" });
  await link.click();
  await page.getByText("Does your company let you refer someone you haven’t worked with?").waitFor({ state: "visible", timeout: 20_000 });
  const after = await page.evaluate(() => ({
    path: window.location.pathname,
    policyQuestion: document.body.innerText.includes("Does your company let you refer someone you haven’t worked with?"),
    commitHref: document.querySelector('[data-testid="refer-commit"]')?.getAttribute("href") ?? null,
    overflowX: document.documentElement.scrollWidth > window.innerWidth,
    viewport: window.innerWidth,
    document: document.documentElement.scrollWidth,
  }));
  const afterFile = `${scenario.id}-${width}-after.png`;
  await page.screenshot({ path: join(outDir, afterFile), fullPage: true, animations: "disabled" });
  report.push({ scenario: scenario.id, width, path: scenario.path, linkHref: href, before, after, unmocked, optionalNotFound, pageErrors, screenshots: [beforeFile, afterFile] });
  console.log(`${scenario.id} @${width}: href=${href} -> ${after.path} policy=${after.policyQuestion} commit=${after.commitHref} overflow=${before.overflowX || after.overflowX}`);
  await context.close();
}

mkdirSync(outDir, { recursive: true });
try {
  for (const [width, height] of [[1280, 900], [390, 844]]) {
    await capture({ id: "company-invitation", path: "/explore/google", linkName: "Work at Google? Verify your work email" }, width, height);
    await capture({ id: "shell-give-referral", path: "/explore", selector: '[data-testid="goal-give-referral"]' }, width, height);
  }
} finally {
  await browser.close();
  await new Promise(done => server.close(done));
}
writeFileSync(join(outDir, "manifest.json"), `${JSON.stringify({ kind: "synthetic-refer-door-entries-fixture", generatedAt: new Date().toISOString(), captures: report }, null, 2)}\n`);
console.log(JSON.stringify(report));
