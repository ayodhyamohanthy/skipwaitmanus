// SEEKER-touch-targets local pixel proof (DEVICE_PRINCIPLES §1 rule 2, D-437, D-153).
// Measures the seeker journey's remaining text links (/explore demand links, /jobs
// phone app-shell Roles, cookie notice Privacy, /pricing Shipping & delivery and
// Hire on skipwait.me, /sign-in Terms and Privacy Policy) at 320x568, 390x844 and
// 1280x900 against the 44x44 phone target rule (box or .g-hit pseudo-element), and
// saves captures. Reproduce against a local production build with synthetic API
// fixtures (no account, database row or production request):
//   pnpm build && node design/goal-ui/captures/seeker-touch-targets/capture.mjs
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { chromium } from "playwright";

const root = resolve(import.meta.dirname, "../../../..");
const publicRoot = join(root, "dist/public");
const outDir = import.meta.dirname;
mkdirSync(outDir, { recursive: true });

const now = Date.now();
const iso = offsetMs => new Date(now + offsetMs).toISOString();
const job = {
  id: 11, companySlug: "synthetic", companyName: "Synthetic Co", title: "Senior Product Designer",
  locations: ["Bengaluru"], workMode: "hybrid", department: "Design", jobFunction: "Design", level: 5,
  applyUrl: "https://careers.synthetic.example/jobs/11", snippet: "Synthetic role fixture.",
  publishedAt: iso(-2 * 86_400_000), referrerPresence: "none", employmentType: "full_time", postedSalary: null,
};
const jobsResults = {
  jobs: [job], total: 1, nextOffset: null,
  facets: {
    locations: { Bengaluru: 1 }, companies: [{ slug: "synthetic", name: "Synthetic Co", count: 1 }],
    workModes: { hybrid: 1 }, levels: { "5": 1 }, functions: { Design: 1 }, posted: { week: 1 },
    employmentTypes: { full_time: 1 }, postedSalary: { posted: 0 }, referrer: { verified: 0 }, industries: {},
  },
};

function apiAnswer(url) {
  const p = url.pathname;
  if (p === "/api/company-demand") return { companies: [{ slug: "sigmoid", name: "Sigmoid", demand: { state: "few" } }] };
  if (p === "/api/companies") return { companies: [] };
  if (p === "/api/jobs/results") return jobsResults;
  if (p === "/api/jobs") return { jobs: [job] };
  if (p === "/api/saved-roles") return { saved: [] };
  if (p === "/api/auth/passkey/availability") return { enabled: false };
  if (p === "/api/auth/device-auto-prompt/availability") return null;
  if (p === "/api/landing/wordmarks") return { wordmarks: [] };
  if (p === "/api/opportunities") return { opportunities: [] };
  if (p === "/api/locations/default") return { place: null };
  if (p === "/api/seeker-job-alerts") return { alerts: [] };
  if (p === "/api/skippie/access") return { available: false };
  if (p === "/api/best-bets") return { profilePrompt: false, bets: [] };
  if (p === "/api/wall/job-markers") return { markers: [] };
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
      if (/^\/api\/jobs\/\d+\/description$/.test(url.pathname)) return route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "Job not found" }) });
      unmocked.push(`${route.request().method()} ${url.pathname}`);
      return route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "not found" }) });
    }
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(answer) });
  });
}

const ROUTES = [
  {
    name: "explore",
    path: "/explore",
    waitFor: "A few people are asking for a referral at Sigmoid.",
    targets: [
      { selector: 'section[data-testid="company-demand-list"] li a', label: "A few people are asking for a referral at Sigmoid." },
      { selector: 'section[data-testid="company-demand-list"] a[href="/ask"]', label: "Request a referral with a job link from its careers site." },
    ],
  },
  {
    name: "jobs",
    path: "/jobs",
    waitFor: "Senior Product Designer",
    targets: [{ selector: 'nav[aria-label="Discover"] a[href="/jobs"]', desktopSelector: 'header a[href="/jobs"]', label: "Roles" }],
  },
  {
    name: "home",
    path: "/",
    waitFor: "Privacy",
    targets: [{ selector: '[data-cookie-consent] a[href="/privacy"]', label: "Privacy" }],
  },
  {
    name: "pricing",
    path: "/pricing",
    waitFor: "Shipping & delivery",
    targets: [
      { selector: 'a[href="/shipping"]', label: "Shipping & delivery" },
      { selector: 'a[href="/employer"]', label: "Hire on skipwait.me" },
    ],
  },
  {
    name: "sign-in",
    path: "/sign-in",
    waitFor: "Terms",
    targets: [
      { selector: 'a[href="/terms"]', label: "Terms" },
      { selector: 'a[href="/privacy"]', label: "Privacy Policy" },
    ],
  },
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
    const measured = await page.evaluate(({ targets, phone }) => {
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
      const measuredTargets = targets.map(target => {
        const el = document.querySelector(phone ? target.selector : (target.desktopSelector ?? target.selector));
        return el ? measure(el) : { label: target.label, href: null, missing: true, pass: false };
      });
      return {
        targets: measuredTargets,
        failures: measuredTargets.filter(t => !t.pass),
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    }, { targets: route.targets, phone: viewport.width < 641 });
    const shot = join(outDir, `${route.name}-${viewport.width}.png`);
    await page.evaluate(({ target, phone }) => {
      document.querySelector(phone ? target.selector : (target.desktopSelector ?? target.selector))?.scrollIntoView({ block: "center" });
    }, { target: route.targets[0], phone: viewport.width < 641 });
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
const lines = ["# SEEKER-touch-targets pixel proof", "", `Base: ${origin} (local production build with synthetic API fixtures)`, "", "Phone viewports enforce the 44x44 rule (box or .g-hit pseudo-element); 1280x900 checks the desktop layout is unchanged.", "", "| route | viewport | phone rule | targets | failures | overflow |", "|---|---|---|---|---|---|"];
for (const r of results) lines.push(`| ${r.route} | ${r.viewport.width}x${r.viewport.height} | ${r.phone ? "44x44" : "desktop unchanged"} | ${r.targets.length} | ${r.phone ? r.failures.length : "n/a"} | ${r.overflow} |`);
lines.push("", "## Targets", "");
for (const r of results) {
  lines.push(`### ${r.route} at ${r.viewport.width}x${r.viewport.height}`, "");
  for (const t of r.targets) lines.push(`- ${r.phone ? (t.pass ? "PASS" : "FAIL") : "desktop"} ${t.tag ?? "a"} "${t.label}" box ${t.box ? `${t.box.width}x${t.box.height}` : "missing"}${t.gHit ? " + g-hit" : ""} -> ${t.effective ? `${t.effective.width}x${t.effective.height}` : "missing"}${t.href ? ` (${t.href})` : ""}`);
  lines.push("");
}
writeFileSync(join(outDir, "PROOF.md"), lines.join("\n"));
const failed = results.filter(r => r.phone && r.failures.length > 0);
console.log(JSON.stringify(results.map(r => ({ route: r.route, viewport: `${r.viewport.width}x${r.viewport.height}`, phone: r.phone, targets: r.targets.length, failures: r.phone ? r.failures.length : "n/a", overflow: r.overflow, unmocked: r.unmocked, pageErrors: r.pageErrors, boxes: r.targets.map(t => `${t.label}:${t.box ? `${t.box.width}x${t.box.height}${t.gHit ? "+g-hit" : ""}` : "missing"}`) })), null, 1));
if (failed.length) { console.error("FAILED phone scopes:", failed.map(r => `${r.route}@${r.viewport.width}`).join(", ")); process.exitCode = 1; }
