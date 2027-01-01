// REFER-door-referrer-pages (D-973): 1280/390 captures of the signed-out referrer pages and the
// links into them from the production build with synthetic API fixtures. Every signed-out entry
// must go through /refer (the employer-policy door) before any work-email field, and /referrer
// must open no sign-in dialog.
// Usage: node design/goal-ui/captures/refer-door-referrer-pages/capture.mjs
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { chromium } from "playwright";

const root = resolve(import.meta.dirname, "../../../..");
const publicRoot = join(root, "dist/public");
const outDir = import.meta.dirname;

function apiAnswer(url) {
  const p = url.pathname;
  if (p === "/api/company-referrals/access") return { verifiedCompanyAccess: false, workEmailDomain: null };
  if (p === "/api/companies") return { companies: [] };
  if (p === "/api/company-demand") return { companies: [] };
  if (p === "/api/locations/default") return { place: null };
  if (p === "/api/seeker-job-alerts") return { alerts: [] };
  if (p === "/api/skippie/access") return { available: false };
  if (p === "/api/auth/passkey/referrer/availability") return { enabled: false };
  if (p === "/api/landing/wordmarks") return { wordmarks: [] };
  if (p === "/api/opportunities") return { opportunities: [] };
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

async function openPage(width, height) {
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
      const body = names.map(() => ({ result: { data: { json: null } } }));
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(url.searchParams.get("batch") ? body : body[0]) });
    }
    const answer = apiAnswer(url);
    if (answer === undefined) {
      const optional = ["/api/auth/device-auto-prompt/availability", "/api/careers-site", "/api/public-proof"];
      if (optional.includes(url.pathname)) { optionalNotFound.push(`${route.request().method()} ${url.pathname}`); return route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "not found" }) }); }
      unmocked.push(`${route.request().method()} ${url.pathname}`);
      return route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "not found" }) });
    }
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(answer) });
  });
  return { context, page, unmocked, optionalNotFound, pageErrors };
}

const overflow = page => page.evaluate(() => ({ overflowX: document.documentElement.scrollWidth > window.innerWidth, viewport: window.innerWidth, document: document.documentElement.scrollWidth }));

async function captureEntry(id, path, linkName, width, height) {
  const { context, page, unmocked, optionalNotFound, pageErrors } = await openPage(width, height);
  await page.goto(`${origin}${path}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
  const link = page.getByRole("link", { name: linkName }).first();
  await link.waitFor({ state: "visible", timeout: 20_000 });
  const href = await link.getAttribute("href");
  const dialog = await page.getByRole("dialog").count();
  const before = await overflow(page);
  const beforeFile = `${id}-${width}-before.png`;
  await page.screenshot({ path: join(outDir, beforeFile), fullPage: true, animations: "disabled" });
  await link.click();
  await page.getByText("Does your company let you refer someone you haven’t worked with?").waitFor({ state: "visible", timeout: 20_000 });
  const after = await page.evaluate(() => ({
    path: window.location.pathname,
    search: window.location.search,
    policyQuestion: document.body.innerText.includes("Does your company let you refer someone you haven’t worked with?"),
    commitHref: document.querySelector('[data-testid="refer-commit"]')?.getAttribute("href") ?? null,
  }));
  const afterOverflow = await overflow(page);
  const afterFile = `${id}-${width}-after.png`;
  await page.screenshot({ path: join(outDir, afterFile), fullPage: true, animations: "disabled" });
  report.push({ scenario: id, width, path, linkHref: href, dialogBeforeClick: dialog, before, after: { ...after, ...afterOverflow }, unmocked, optionalNotFound, pageErrors, screenshots: [beforeFile, afterFile] });
  console.log(`${id} @${width}: dialog=${dialog} href=${href} -> ${after.path} policy=${after.policyQuestion} commit=${after.commitHref} overflow=${before.overflowX || afterOverflow.overflowX}`);
  await context.close();
}

async function captureLink(id, path, linkName, width, height, selector) {
  const { context, page, unmocked, optionalNotFound, pageErrors } = await openPage(width, height);
  await page.goto(`${origin}${path}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
  const link = selector ? page.locator(selector).first() : page.getByRole("link", { name: linkName }).first();
  await link.waitFor({ state: "visible", timeout: 20_000 });
  const href = await link.getAttribute("href");
  const state = await overflow(page);
  const file = `${id}-${width}.png`;
  await page.screenshot({ path: join(outDir, file), fullPage: true, animations: "disabled" });
  report.push({ scenario: id, width, path, linkHref: href, ...state, unmocked, optionalNotFound, pageErrors, screenshots: [file] });
  console.log(`${id} @${width}: href=${href} overflow=${state.overflowX}`);
  await context.close();
}

mkdirSync(outDir, { recursive: true });
try {
  for (const [width, height] of [[1280, 900], [390, 844]]) {
    await captureEntry("referrer-signed-out", "/referrer", /Preview incoming referral requests/, width, height);
    await captureEntry("verify-signed-out", "/verify", /Sign in with work email/, width, height);
    await captureEntry("post-opportunity-signed-out", "/post-opportunity", /Verify work email/, width, height);
    await captureLink("landing-footer", "/", "Join as a referrer", width, height, 'footer a[href="/refer"]');
    await captureLink("how-it-works", "/how-it-works", /Join as a referrer/, width, height, 'a[href="/refer"]');
  }
} finally {
  await browser.close();
  await new Promise(done => server.close(done));
}
writeFileSync(join(outDir, "manifest.json"), `${JSON.stringify({ kind: "synthetic-refer-door-referrer-pages-fixture", generatedAt: new Date().toISOString(), captures: report }, null, 2)}\n`);
console.log(JSON.stringify(report));
