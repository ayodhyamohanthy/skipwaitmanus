// ASK-presence-no-referrer (D-832): 1280/390 captures of the ask drawer on /explore/google (presence none:
// the as-they-join line and explainer) and /explore/tcs (presence present: the mark only), from the
// production build with synthetic API fixtures. Usage: node design/goal-ui/captures/ask-presence-no-referrer/capture.mjs
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { chromium } from "playwright";

const root = resolve(import.meta.dirname, "../../../..");
const publicRoot = join(root, "dist/public");
const outDir = import.meta.dirname;
const now = Date.now();
const iso = offsetMs => new Date(now + offsetMs).toISOString();
const COMPANIES = {
  google: { slug: "google", name: "Google", initials: "GO", industry: "Technology", location: "Global", functions: ["Engineering"], blurb: "Company directory fixture.", domains: ["google.com"] },
  tcs: { slug: "tcs", name: "TCS", initials: "TC", industry: "Technology services", location: "Global", functions: ["Engineering"], blurb: "Company directory fixture.", domains: ["tcs.com"] },
};
const seoDocument = (company, presence) => ({
  version: 1, state: "empty",
  identity: { kind: "directory", slug: company.slug, domain: company.domains[0] },
  canonicalPath: `/explore/${company.slug}`, name: company.name, officialWebsite: `https://${company.domains[0]}`,
  jobs: [], sources: [{ key: "source-1", provider: "greenhouse", boardUrl: `https://careers.${company.domains[0]}/jobs`, checkedAt: iso(-120_000) }],
  checkedAt: iso(-120_000), total: 0, truncated: false, generatedAt: iso(-60_000), validUntil: iso(3_600_000),
  digest: "a".repeat(64), indexable: false, presence,
});

function apiAnswer(url, scenario) {
  const p = url.pathname;
  const company = COMPANIES[scenario.slug];
  if (p === `/api/company-seo/directory/${scenario.slug}`) return seoDocument(company, scenario.presence);
  if (p === `/api/companies/${scenario.slug}`) return { company: { ...company, referrerPresence: scenario.presence } };
  if (p === `/api/companies/${scenario.slug}/opportunities`) return { opportunities: [] };
  if (p === `/api/companies/${scenario.slug}/response-signal`) return { version: 1, windowDays: 90, state: "insufficient" };
  if (p === "/api/companies") return { companies: Object.values(COMPANIES).map(item => ({ ...item, openToReferrals: true })), openCount: 2 };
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
  const context = await browser.newContext({ viewport: { width, height }, serviceWorkers: "block", reducedMotion: "reduce" });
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
    const answer = apiAnswer(url, scenario);
    if (answer === undefined) {
      const optional = ["/api/auth/device-auto-prompt/availability", `/api/companies/${scenario.slug}/outcomes`, `/api/companies/${scenario.slug}/reply-signal`, "/api/careers-site"];
      if (optional.includes(url.pathname)) { optionalNotFound.push(`${route.request().method()} ${url.pathname}`); return route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "not found" }) }); }
      unmocked.push(`${route.request().method()} ${url.pathname}`);
      return route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "not found" }) });
    }
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(answer) });
  });
  await page.goto(`${origin}/explore/${scenario.slug}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
  await page.getByRole("button", { name: "Ask for a referral" }).first().waitFor({ state: "visible", timeout: 20_000 });
  await page.getByRole("button", { name: "Ask for a referral" }).first().click();
  const drawer = page.getByTestId("goal-drawer");
  await drawer.waitFor({ state: "visible", timeout: 20_000 });
  await drawer.getByText(`Only verified ${scenario.name} employees can see it`).waitFor({ state: "visible", timeout: 20_000 });
  const facts = await drawer.evaluate((node, name) => {
    const text = node.textContent ?? "";
    const explainer = node.querySelector('[data-testid="ask-waiting-explainer"]');
    return {
      mark: text.includes(`Only verified ${name} employees can see it`),
      presenceLine: text.includes(`Request now · goes to ${name} employees as they join`) ? "none" : null,
      explainer: explainer?.textContent ?? null,
      overflowX: document.documentElement.scrollWidth > window.innerWidth,
      viewport: window.innerWidth,
      document: document.documentElement.scrollWidth,
    };
  }, scenario.name);
  const expectedExplainer = `Send your request now. It goes to verified ${scenario.name} employees as they join SkipWait, and nothing is spent until one can see it.`;
  if (!facts.mark) throw new Error(`${scenario.id} @${width}: the verified mark is missing`);
  if (scenario.presence === "none" && (facts.presenceLine !== "none" || facts.explainer !== expectedExplainer)) throw new Error(`${scenario.id} @${width}: the as-they-join line or explainer is missing`);
  if (scenario.presence === "present" && (facts.presenceLine !== null || facts.explainer !== null)) throw new Error(`${scenario.id} @${width}: a presence line appeared for a present company`);
  if (facts.overflowX) throw new Error(`${scenario.id} @${width}: horizontal overflow ${facts.document}/${facts.viewport}`);
  if (unmocked.length > 0) throw new Error(`${scenario.id} @${width}: unmocked API calls ${JSON.stringify(unmocked)}`);
  if (pageErrors.length > 0) throw new Error(`${scenario.id} @${width}: page errors ${JSON.stringify(pageErrors)}`);
  const file = `${scenario.id}-${width}.png`;
  await page.screenshot({ path: join(outDir, file), fullPage: true, animations: "disabled" });
  report.push({ scenario: scenario.id, width, path: `/explore/${scenario.slug}`, facts, unmocked, optionalNotFound, pageErrors, screenshot: file });
  console.log(`${scenario.id} @${width}: presence=${facts.presenceLine} explainer=${Boolean(facts.explainer)} document=${facts.document}/${facts.viewport}`);
  await context.close();
}

mkdirSync(outDir, { recursive: true });
try {
  for (const [width, height] of [[1280, 900], [390, 844]]) {
    await capture({ id: "drawer-google-none", slug: "google", name: "Google", presence: "none" }, width, height);
    await capture({ id: "drawer-tcs-present", slug: "tcs", name: "TCS", presence: "present" }, width, height);
  }
} finally {
  await browser.close();
  await new Promise(done => server.close(done));
}
writeFileSync(join(outDir, "manifest.json"), `${JSON.stringify({ kind: "synthetic-ask-presence-no-referrer-fixture", generatedAt: new Date().toISOString(), captures: report }, null, 2)}\n`);
console.log(JSON.stringify(report));
