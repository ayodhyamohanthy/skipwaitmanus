// WALL-job-marker (D-568): 1280/390 captures of the three marked job surfaces from the production build
// with synthetic API fixtures. The marker text is plain text on a job row whose posting link matches a live
// verified-employee post; the ask action is the post's own /ask?post=<id>&job=<link>.
// Usage: node design/goal-ui/captures/wall-job-marker/capture.mjs
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { chromium } from "playwright";

const root = resolve(import.meta.dirname, "../../../..");
const publicRoot = join(root, "dist/public");
const outDir = import.meta.dirname;
const applyUrl = "https://careers.example.com/jobs/platform-engineer";
const otherUrl = "https://careers.example.com/jobs/designer";
const now = Date.now();
const iso = offsetMs => new Date(now + offsetMs).toISOString();

const company = {
  slug: "example-works", name: "Example Works", initials: "EW", industry: "Technology", location: "Remote",
  functions: ["Engineering"], blurb: "Company directory fixture.", domains: ["example.com"], referrerPresence: "present",
};
const job = {
  id: 701, companyId: 7, sourceId: 3, externalId: "engineer-1", title: "Platform Engineer",
  rawLocation: "Remote", locations: ["Remote"], workMode: "remote", department: "Platform",
  jobFunction: "Engineering", level: 5, applyUrl, snippet: "Build reliable developer infrastructure.",
  publishedAt: iso(-2 * 86_400_000),
};
const secondJob = { ...job, id: 702, externalId: "designer", title: "Product Designer", level: 4, jobFunction: "Design", applyUrl: otherUrl };
const catalog = {
  jobs: [job, secondJob], nextCursor: null,
  facets: { locations: { Remote: 2 }, levels: { "4": 1, "5": 1 }, functions: { Engineering: 1, Design: 1 } },
  source: { companyId: 7, provider: "greenhouse", boardToken: "example", evidenceUrl: "https://careers.example.com", status: "verified" },
  syncedAt: iso(-60_000), completeness: "complete",
};
const post = {
  id: 91, companyDomain: "example.com", kind: "hiring_now", roleTitle: "Platform Engineer",
  targetRoleUrl: applyUrl, location: "Remote", compensation: null, walkInAt: null, walkInEndsAt: null,
  postedAt: iso(-86_400_000), expiresAt: iso(29 * 86_400_000), poster: { kind: "anonymous" },
};
const seoDocument = {
  version: 1, state: "ready",
  identity: { kind: "directory", slug: "example-works", domain: "example.com" },
  canonicalPath: "/explore/example-works", name: "Example Works", officialWebsite: "https://example.com",
  jobs: [{ id: "j1", sourceKey: "source-1", title: "Platform Engineer", locations: ["Remote"], level: 5, jobFunction: "Engineering", publishedAt: iso(-2 * 86_400_000), applyUrl }],
  sources: [{ key: "source-1", provider: "greenhouse", boardUrl: "https://careers.example.com/jobs", checkedAt: iso(-120_000) }],
  checkedAt: iso(-120_000), total: 1, truncated: false, generatedAt: iso(-60_000), validUntil: iso(3_600_000),
  digest: "a".repeat(64), indexable: true, presence: "present", demand: { state: "few" },
};
const searchHit = {
  id: 701, companySlug: "example-works", companyName: "Example Works", title: "Platform Engineer",
  locations: ["Remote"], applyUrl, publishedAt: iso(-2 * 86_400_000), level: 5, referrerPresence: "present",
};
const searchAnswer = {
  kind: "job-title", query: "platform engineer", companies: [], discovered: [],
  jobLink: null, jobs: [searchHit], catalogState: "ok",
};
const jobsResultJob = {
  id: 701, companySlug: "example-works", companyName: "Example Works", title: "Platform Engineer",
  locations: ["Remote"], workMode: "remote", department: "Platform", jobFunction: "Engineering",
  level: 5, applyUrl, snippet: "Build reliable developer infrastructure.", publishedAt: iso(-2 * 86_400_000),
  referrerPresence: "present", employmentType: null, postedSalary: null,
};
const jobsResults = {
  jobs: [jobsResultJob], total: 1, nextOffset: null,
  facets: {
    locations: { Remote: 1 }, companies: [{ slug: "example-works", name: "Example Works", count: 1 }],
    workModes: { remote: 1 }, levels: { "5": 1 }, functions: { Engineering: 1 },
    posted: { day: 0, week: 0, month: 1 }, employmentTypes: { full_time: 1 }, postedSalary: { posted: 0 },
    referrer: { verified: 1 }, industries: { Technology: 1 },
  },
};

function apiAnswer(url) {
  const p = url.pathname;
  if (p === "/api/companies") return { companies: [company] };
  if (p === "/api/companies/example-works") return { company };
  if (p === "/api/companies/example-works/jobs") return catalog;
  if (p === "/api/companies/example-works/opportunities") return { opportunities: [post] };
  if (p === "/api/company-seo/directory/example-works") return seoDocument;
  if (p === "/api/search") return searchAnswer;
  if (p === "/api/jobs/results") return jobsResults;
  if (p === "/api/wall/job-markers") {
    const asked = url.searchParams.getAll("url");
    return { markers: asked.filter(item => item === applyUrl).map(item => ({ url: item, opportunityId: post.id })) };
  }
  if (p === "/api/seeker-job-alerts") return { alerts: [] };
  if (p === "/api/locations/default") return { place: null };
  return null;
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

async function capture(surface, path, width, height, ready) {
  const context = await browser.newContext({ viewport: { width, height }, serviceWorkers: "block" });
  const page = await context.newPage();
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (!url.pathname.startsWith("/api/")) return route.continue();
    const answer = apiAnswer(url);
    if (answer === null) return route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "not found" }) });
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(answer) });
  });
  page.on("console", message => { if (message.type() === "error") console.error(`[${surface} @${width}] console: ${message.text().slice(0, 220)}`); });
  page.on("pageerror", error => console.error(`[${surface} @${width}] pageerror: ${String(error).slice(0, 220)}`));
  await page.goto(`${origin}${path}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
  try {
    await page.locator(ready).first().waitFor({ state: "visible", timeout: 20_000 });
  } catch (error) {
    console.error(`[${surface} @${width}] text: ${(await page.locator("body").innerText().catch(() => "")).slice(0, 500).replace(/\n/g, " | ")}`);
    throw error;
  }
  const markers = await page.locator('[data-testid="wall-job-marker"]').allInnerTexts();
  const dimensions = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth }));
  await page.screenshot({ path: join(outDir, `${surface}-${width}.png`), fullPage: true, animations: "disabled" });
  report.push({ surface, width, path, markers, dimensions });
  console.log(`${surface} @${width}: markers=${JSON.stringify(markers)} document=${dimensions.document}/${dimensions.viewport}`);
  await context.close();
}

mkdirSync(outDir, { recursive: true });
try {
  for (const [width, height] of [[1280, 900], [390, 844]]) {
    await capture("company", "/explore/example-works", width, height, '[data-testid="wall-job-marker"]');
    await capture("search", "/explore?q=platform%20engineer", width, height, '[data-testid="wall-job-marker"]');
    await capture("jobs", "/jobs", width, height, '[data-testid="wall-job-marker"]');
  }
} finally {
  await browser.close();
  await new Promise(done => server.close(done));
}
console.log(JSON.stringify(report));
