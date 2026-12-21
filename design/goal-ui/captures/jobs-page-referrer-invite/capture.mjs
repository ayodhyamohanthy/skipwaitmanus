// JOBS-page-referrer-invite: 1280/390 captures of the /jobs detail panel from the production
// build with synthetic API fixtures. A company with no referrer gets the employee work-email
// invitation and the share prompt; a company with referrers keeps the invitation and gets no
// share prompt. No real account, job, send or payment is touched.
// Usage (after `pnpm build`): node design/goal-ui/captures/jobs-page-referrer-invite/capture.mjs
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { chromium } from "playwright";

const root = resolve(import.meta.dirname, "../../../..");
const publicRoot = join(root, "dist/public");
const outDir = import.meta.dirname;
const now = Date.now();
const iso = offsetMs => new Date(now + offsetMs).toISOString();
const company = "Northstar Labs";
const noReferrerPath = "/jobs/9001-senior-product-designer";
const presentPath = "/jobs/9002-staff-product-designer";
const invitationText = `Work at ${company}? Verify your work email to help.`;
const note = "Referrers are never paid and never ask you for money. You decide whether to refer, following your employer’s process.";
const shareText = `Know someone at ${company}? Share this page so your request reaches them sooner.`;

const noReferrer = {
  id: 9001, companySlug: "northstar-labs", companyName: company, title: "Senior Product Designer",
  locations: ["Remote"], workMode: "remote", department: "Design", jobFunction: "Design", level: 5,
  applyUrl: "https://careers.northstarlabs.example/jobs/9001",
  snippet: "Shape the tools teams use every day, with a small product group and a direct line to customers.",
  publishedAt: iso(-2 * 86_400_000), referrerPresence: "none", employmentType: "full_time", postedSalary: null,
};
const withReferrers = {
  ...noReferrer, id: 9002, title: "Staff Product Designer", referrerPresence: "present",
  applyUrl: "https://careers.northstarlabs.example/jobs/9002",
  snippet: "Lead product design across two teams, with a clear path from discovery to shipped work.",
  publishedAt: iso(-5 * 86_400_000),
};
const results = {
  jobs: [noReferrer, withReferrers],
  total: 2,
  nextOffset: null,
  facets: {
    locations: { Remote: 2 }, companies: [{ slug: "northstar-labs", name: company, count: 2 }],
    workModes: { remote: 2 }, levels: { "5": 2 }, functions: { Design: 2 }, posted: { week: 2 },
    employmentTypes: { full_time: 2 }, postedSalary: { posted: 0 }, referrer: { verified: 0 }, industries: {},
  },
};

function apiAnswer(url) {
  const p = url.pathname;
  if (p === "/api/jobs/results") return results;
  if (p === `/api/jobs/${noReferrer.id}`) return { job: noReferrer };
  if (p === `/api/jobs/${withReferrers.id}`) return { job: withReferrers };
  if (p === "/api/wall/job-markers") return { markers: [] };
  if (p === "/api/company-demand") return { companies: [] };
  if (p === "/api/locations/default") return { place: null };
  if (p === "/api/skippie/access") return { available: false };
  if (p === "/api/seeker-job-alerts") return { alerts: [] };
  return undefined;
}

const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".woff2": "font/woff2", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".ico": "image/x-icon" };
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
    if (answer !== undefined) return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(answer) });
    const optional = url.pathname.endsWith("/description") || url.pathname === "/api/auth/device-auto-prompt/availability";
    (optional ? optionalNotFound : unmocked).push(`${route.request().method()} ${url.pathname}`);
    return route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "not found" }) });
  });
  return { context, page, unmocked, optionalNotFound, pageErrors };
}

const inViewport = locator => locator.evaluate(element => {
  const rect = element.getBoundingClientRect();
  return { top: Math.round(rect.top), bottom: Math.round(rect.bottom), left: Math.round(rect.left), right: Math.round(rect.right),
    inside: rect.top >= 0 && rect.bottom <= window.innerHeight && rect.left >= 0 && rect.right <= window.innerWidth };
});

async function captureNoReferrer(width, height) {
  const { context, page, unmocked, optionalNotFound, pageErrors } = await openPage(width, height);
  await page.goto(`${origin}${noReferrerPath}`, { waitUntil: "load", timeout: 60_000 });
  const invitation = page.getByRole("link", { name: invitationText });
  await invitation.waitFor({ state: "visible", timeout: 30_000 });
  const share = page.getByText(shareText);
  await share.waitFor({ state: "visible", timeout: 30_000 });
  const noteLine = page.getByText(note);
  await noteLine.waitFor({ state: "visible", timeout: 10_000 });
  await share.scrollIntoViewIfNeeded();
  await page.waitForTimeout(250);
  const invitationBox = await inViewport(invitation);
  const shareBox = await inViewport(share);
  const href = await invitation.getAttribute("href");
  const finalPath = `${new URL(page.url()).pathname}${new URL(page.url()).search}`;
  const file = `no-referrer-${width}.png`;
  await page.screenshot({ path: join(outDir, file), fullPage: false, animations: "disabled" });
  const evidence = await page.evaluate(() => ({
    overflowX: document.documentElement.scrollWidth > window.innerWidth,
    viewport: window.innerWidth,
    document: document.documentElement.scrollWidth,
    offerAside: document.querySelector('aside[aria-label="For employees"]')?.textContent ?? null,
    sharePrompt: [...document.querySelectorAll("p")].find(node => node.textContent?.startsWith("Know someone at "))?.textContent ?? null,
  }));
  report.push({ scenario: "job detail: company with no referrer", width, height, path: noReferrerPath, finalPath, file,
    invitationText, invitationHref: href, note, shareText, invitationBox, shareBox, evidence, unmocked, optionalNotFound, pageErrors });
  console.log(`no-referrer @${width}: href=${href} invitation=${JSON.stringify(invitationBox)} share=${JSON.stringify(shareBox)} overflow=${evidence.overflowX}`);
  await context.close();
}

async function verifyPresent(width, height) {
  const { context, page, unmocked, optionalNotFound, pageErrors } = await openPage(width, height);
  await page.goto(`${origin}${presentPath}`, { waitUntil: "load", timeout: 60_000 });
  const invitation = page.getByRole("link", { name: invitationText });
  await invitation.waitFor({ state: "visible", timeout: 30_000 });
  const finalPath = `${new URL(page.url()).pathname}${new URL(page.url()).search}`;
  const sharePromptVisible = await page.getByText(shareText).count() > 0;
  report.push({ scenario: "job detail: company with referrers (probe)", width, height, path: presentPath, finalPath,
    invitationText, invitationHref: await invitation.getAttribute("href"), noteVisible: await page.getByText(note).count() > 0,
    sharePromptVisible, unmocked, optionalNotFound, pageErrors });
  console.log(`with-referrers @${width}: invitation=${await invitation.getAttribute("href")} share=${sharePromptVisible}`);
  await context.close();
}

mkdirSync(outDir, { recursive: true });
try {
  for (const [width, height] of [[1280, 900], [390, 844]]) {
    await captureNoReferrer(width, height);
    await verifyPresent(width, height);
  }
} finally {
  await browser.close();
  await new Promise(done => server.close(done));
}
writeFileSync(join(outDir, "manifest.json"), `${JSON.stringify({
  kind: "synthetic-jobs-page-referrer-invite-fixture",
  generatedAt: new Date().toISOString(),
  source: "dist/public production build with synthetic API fixtures; no sign-in, request send, payment or real account",
  fixture: { company, noReferrer, withReferrers, results },
  captures: report,
}, null, 2)}\n`);
console.log(JSON.stringify(report));
