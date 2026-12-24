// SEO-door-degraded-copy (D-834): 1280/390 captures of the server-rendered company door for
// /companies/zomato.com (503 unavailable) and /companies/shopify.com (200 empty, no sources),
// before and after the D-834 wording fix. The page is the built Pages shell with the server
// HTML injected the way src/companySeoEdge.ts does it (head metadata + #root inner content),
// with the module script removed so the capture shows exactly what a crawler or no-JS visitor
// reads. Fictional fixtures only; no account, database row or production request.
// Usage: pnpm build && pnpm exec tsx design/goal-ui/captures/seo-door-degraded-copy/capture.mjs
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { JSDOM } from "jsdom";
import { chromium } from "playwright";
import { renderCompanySeoHeadHtml, renderCompanySeoHtml } from "../../../../shared/companySeoHtml.ts";

const root = resolve(import.meta.dirname, "../../../..");
const publicRoot = join(root, "dist/public");
const outDir = import.meta.dirname;
const shell = readFileSync(join(publicRoot, "index.html"), "utf8");
const now = Date.now();
const iso = offsetMs => new Date(now + offsetMs).toISOString();
const REMOVED_SELECTORS = [
  "title", 'link[rel="canonical"]', 'meta[name="description"]', 'meta[name="robots"]',
  'meta[property="og:title"]', 'meta[property="og:description"]', 'meta[property="og:url"]',
  'meta[name="twitter:title"]', 'meta[name="twitter:description"]',
  "script#skipwait-company-seo-data", "script[data-skipwait-jsonld]",
];

const zomato = {
  version: 1, state: "unavailable", identity: { kind: "worldwide", domain: "zomato.com" },
  canonicalPath: "/companies/zomato.com", name: "Zomato", officialWebsite: "https://zomato.com",
  jobs: [], sources: [], checkedAt: null, total: null, truncated: false,
  generatedAt: iso(-60_000), validUntil: iso(3_600_000), digest: "a".repeat(64),
  indexable: false, presence: "unknown",
};
const shopify = {
  version: 1, state: "empty", identity: { kind: "worldwide", domain: "shopify.com" },
  canonicalPath: "/companies/shopify.com", name: "Shopify", officialWebsite: "https://shopify.com",
  jobs: [], sources: [], checkedAt: iso(-120_000), total: 0, truncated: false,
  generatedAt: iso(-60_000), validUntil: iso(3_600_000), digest: "b".repeat(64),
  indexable: false, presence: "none",
};

// The pre-fix renderer (branch base 87ba4ed5e) is extracted to a sibling module so the "before"
// captures show the exact old server HTML; the temp file is removed in finally.
const beforePath = join(root, "shared/__capture_before_companySeoHtml.ts");
let renderBefore;
try {
  writeFileSync(beforePath, execFileSync("git", ["show", "87ba4ed5e:shared/companySeoHtml.ts"], { cwd: root, encoding: "utf8" }));
  ({ renderCompanySeoHtml: renderBefore } = await import(beforePath));
} finally {
  rmSync(beforePath, { force: true });
}

function pageHtml(rendered) {
  const dom = new JSDOM(shell);
  const doc = dom.window.document;
  for (const selector of REMOVED_SELECTORS) for (const node of doc.querySelectorAll(selector)) node.remove();
  doc.querySelector("div#root").innerHTML = rendered.rootHtml;
  doc.head.insertAdjacentHTML("beforeend", renderCompanySeoHeadHtml(rendered));
  for (const script of doc.querySelectorAll('script[type="module"]')) script.remove();
  return dom.serialize();
}

const pages = new Map();
for (const [label, document] of [["zomato", zomato], ["shopify", shopify]]) {
  pages.set(`/companies/${document.identity.domain}?variant=before`, pageHtml(renderBefore(document, now)));
  pages.set(`/companies/${document.identity.domain}?variant=after`, pageHtml(renderCompanySeoHtml(document, now)));
}

const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".woff2": "font/woff2", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".ico": "image/x-icon", ".xml": "application/xml", ".txt": "text/plain" };
const server = createServer((req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  if (pages.has(url.pathname + url.search)) {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(pages.get(url.pathname + url.search));
    return;
  }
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
const manifest = { kind: "synthetic-seo-door-degraded-copy-fixture", generatedAt: new Date().toISOString(), captures: [] };

async function capture(scenario, variant, width, height) {
  const context = await browser.newContext({ viewport: { width, height }, serviceWorkers: "block" });
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  await page.goto(`${origin}/companies/${scenario.domain}?variant=${variant}`, { waitUntil: "networkidle" });
  const facts = await page.evaluate(() => ({
    text: document.body.innerText.replace(/\s+/g, " ").trim(),
    overflowX: document.documentElement.scrollWidth > window.innerWidth,
    viewport: window.innerWidth,
    document: document.documentElement.scrollWidth,
    alert: document.querySelector('[role="alert"]')?.textContent ?? null,
    primaryHref: document.querySelector("[data-company-seo-primary]")?.getAttribute("href") ?? null,
    tryAgainHref: document.querySelector('[role="alert"] a')?.getAttribute("href") ?? null,
    websiteHref: document.querySelector('a[href^="https://"]')?.getAttribute("href") ?? null,
  }));
  const file = `${scenario.key}-${variant}-${width}.png`;
  await page.screenshot({ path: join(outDir, file), fullPage: true });
  manifest.captures.push({ scenario: scenario.key, variant, width, path: `/companies/${scenario.domain}`, file, facts, pageErrors });
  await context.close();
}

const scenarios = [
  { key: "zomato", domain: "zomato.com", state: "unavailable" },
  { key: "shopify", domain: "shopify.com", state: "empty" },
];
for (const scenario of scenarios) {
  for (const variant of ["before", "after"]) {
    for (const [width, height] of [[1280, 900], [390, 844]]) await capture(scenario, variant, width, height);
  }
}
await browser.close();
server.close();

const after = manifest.captures.filter(capture => capture.variant === "after");
const before = manifest.captures.filter(capture => capture.variant === "before");
const zomatoAfter = after.filter(capture => capture.scenario === "zomato");
const shopifyAfter = after.filter(capture => capture.scenario === "shopify");
const zomatoBefore = before.filter(capture => capture.scenario === "zomato");
const shopifyBefore = before.filter(capture => capture.scenario === "shopify");
const checks = {
  zomatoAfterHonest: zomatoAfter.every(capture => capture.facts.text.includes("We couldn’t reach Zomato’s careers board just now, so we can’t say yet which jobs it lists.")),
  zomatoAfterNoBlame: zomatoAfter.every(capture => !capture.facts.text.includes("Check your connection")),
  zomatoBeforeOldCopy: zomatoBefore.every(capture => capture.facts.text.includes("Check your connection")),
  shopifyAfterHonest: shopifyAfter.every(capture => capture.facts.text.includes("We can’t read Shopify’s job list yet. Its jobs may be on its own careers site.")),
  shopifyAfterNoFalseCheck: shopifyAfter.every(capture => !capture.facts.text.includes("successful careers check")),
  shopifyBeforeOldCopy: shopifyBefore.every(capture => capture.facts.text.includes("successful careers check")),
  noOverflow: manifest.captures.every(capture => !capture.facts.overflowX),
  noPageErrors: manifest.captures.every(capture => capture.pageErrors.length === 0),
  alertAndRetryKept: zomatoAfter.every(capture => capture.facts.alert !== null && capture.facts.tryAgainHref === "/companies/zomato.com"),
  primaryAndWebsiteKept: zomatoAfter.every(capture => capture.facts.primaryHref === "/explore?q=zomato.com" && capture.facts.websiteHref === "https://zomato.com"),
};
manifest.checks = checks;
writeFileSync(join(outDir, "manifest.json"), JSON.stringify(manifest, null, 1));
const failed = Object.entries(checks).filter(([, ok]) => !ok).map(([name]) => name);
console.log(JSON.stringify({ captures: manifest.captures.length, checks, failed }, null, 1));
if (failed.length) process.exitCode = 1;
