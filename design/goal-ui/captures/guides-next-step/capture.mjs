// GUIDES-next-step (D-150, D-442, D-528): signed-out 1280/390 captures and
// axe WCAG 2.2 AA check of every public guide on the built app. Serves
// dist/public the way Cloudflare Pages does (clean route -> <route>.html).
// Reproduce: pnpm build && node design/goal-ui/captures/guides-next-step/capture.mjs
import { createServer } from "node:http";
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { extname, join, resolve, sep } from "node:path";
import { chromium } from "playwright";
import AxeBuilder from "@axe-core/playwright";
import { WCAG_TAGS, primaryNameProblems, summarizeScan } from "../../../../scripts/liveQaA11y.mjs";

const here = import.meta.dirname;
const root = resolve(here, "../../../..");
const publicRoot = join(root, "dist/public");
const outDir = join(here, "captures-20261218");
mkdirSync(outDir, { recursive: true });
if (!existsSync(join(publicRoot, "how-to-ask-for-a-referral.html"))) throw new Error("Run `pnpm build` first");

const EN_SEEKER = ["/job-referral-platforms", "/choosing-a-job-referral-platform", "/what-is-skipwait", "/skipwait-vs-job-boards", "/how-to-apply-for-jobs", "/job-applying-platforms", "/referral-request-message-template", "/how-to-ask-for-a-referral", "/how-to-get-a-referral-without-knowing-anyone", "/linkedin-referral-message-examples", "/referral-vs-cold-application", "/job-referral-platform-india"];
const EN_REFERRER = ["/how-employees-refer-candidates", "/for-employees"];
const STEPS = {
  en: { seeker: { heading: "Your next step", cta: "Find your company", href: "/explore" }, referrer: { heading: "Your next step", cta: "Open the referrer door", href: "/refer" } },
  hi: { heading: "आपका अगला कदम", cta: "अपनी कंपनी खोजें", href: "/explore" },
  es: { heading: "Tu siguiente paso", cta: "Busca tu empresa", href: "/explore" },
  "pt-BR": { heading: "Seu próximo passo", cta: "Encontre sua empresa", href: "/explore" },
};
const ROUTES = [
  ...EN_SEEKER.map(route => ({ route, locale: "en", referrer: false })),
  ...EN_REFERRER.map(route => ({ route, locale: "en", referrer: true })),
  { route: "/hi/job-referral-kaise-maange", locale: "hi", referrer: false },
  { route: "/hi/job-referral-platform", locale: "hi", referrer: false },
  { route: "/es/como-pedir-un-referido", locale: "es", referrer: false },
  { route: "/es/elegir-plataforma-de-referidos", locale: "es", referrer: false },
  { route: "/pt-br/como-pedir-uma-indicacao", locale: "pt-BR", referrer: false },
  { route: "/pt-br/como-escolher-plataforma-de-indicacoes", locale: "pt-BR", referrer: false },
].map(item => {
  const step = item.locale === "en" ? (item.referrer ? STEPS.en.referrer : STEPS.en.seeker) : STEPS[item.locale];
  return { ...item, expected: step, slug: item.route.slice(1).replace(/\//g, "-") };
});
const VIEWPORTS = [{ width: 1280, height: 900 }, { width: 390, height: 844 }];
const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml",
  ".png": "image/png", ".ico": "image/x-icon", ".txt": "text/plain; charset=utf-8", ".woff2": "font/woff2",
  ".webmanifest": "application/manifest+json",
};

function resolveFile(urlPath) {
  const clean = decodeURIComponent((urlPath ?? "/").split("?")[0]);
  if (clean === "/") return join(publicRoot, "index.html");
  const route = clean.replace(/\/+$/, "");
  const exact = join(publicRoot, `${route.slice(1)}.html`);
  if (exact.startsWith(publicRoot + sep) && existsSync(exact) && statSync(exact).isFile()) return exact;
  const candidate = resolve(publicRoot, `.${clean}`);
  if (!candidate.startsWith(publicRoot + sep)) return null;
  if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  return join(publicRoot, "index.html");
}

const server = createServer((req, res) => {
  const file = resolveFile(req.url);
  if (!file) { res.writeHead(403).end("Forbidden"); return; }
  res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
  createReadStream(file).pipe(res);
});
await new Promise(resolveListen => server.listen(0, "127.0.0.1", resolveListen));
const { port } = server.address();
const baseURL = `http://127.0.0.1:${port}`;

const report = { capturedAt: new Date().toISOString(), baseURL, routes: [] };
const browser = await chromium.launch();
try {
  for (const viewport of VIEWPORTS) {
    for (const item of ROUTES) {
      const context = await browser.newContext({ viewport, deviceScaleFactor: 1, locale: "en-US", timezoneId: "UTC", reducedMotion: "reduce", serviceWorkers: "block" });
      const page = await context.newPage();
      const pageErrors = [];
      const consoleErrors = [];
      const failedRequests = [];
      page.on("pageerror", error => pageErrors.push(error.message.slice(0, 200)));
      page.on("console", message => { if (message.type() === "error") consoleErrors.push(message.text().slice(0, 200)); });
      page.on("response", response => { if (response.status() >= 400) failedRequests.push(`${response.status()} ${new URL(response.url()).pathname}`); });
      let status = null;
      let navigationError = null;
      try {
        const response = await page.goto(`${baseURL}${item.route}`, { waitUntil: "networkidle", timeout: 45_000 });
        status = response?.status() ?? null;
        await page.locator('section[aria-labelledby="goal-next-step-heading"]').waitFor({ state: "visible", timeout: 20_000 });
      } catch (error) {
        navigationError = error instanceof Error ? error.message.slice(0, 180) : "navigation failed";
      }
      await page.evaluate(() => document.fonts.ready.catch(() => undefined));
      const facts = await page.evaluate(() => {
        const blocks = [...document.querySelectorAll('section[aria-labelledby="goal-next-step-heading"]')];
        const block = blocks[0];
        const primary = [...document.querySelectorAll("[data-g-primary]")];
        const link = block?.querySelector("a");
        const rect = block?.getBoundingClientRect();
        const style = block ? getComputedStyle(block) : null;
        return {
          title: document.title,
          h1Count: document.querySelectorAll("h1").length,
          mainCount: document.querySelectorAll("main").length,
          nextStepCount: blocks.length,
          primaryCount: primary.length,
          primaryInsideNextStep: Boolean(block && primary[0] && block.contains(primary[0])),
          nextStepHeading: (block?.querySelector("h2")?.textContent ?? "").replace(/\s+/g, " ").trim(),
          nextStepReason: (block?.querySelector("p")?.textContent ?? "").replace(/\s+/g, " ").trim(),
          nextStepCta: (link?.textContent ?? "").replace(/\s+/g, " ").trim(),
          nextStepHref: link?.getAttribute("href") ?? null,
          nextStepVisible: Boolean(block && rect && rect.width > 0 && rect.height > 0 && style && style.display !== "none" && style.visibility !== "hidden"),
          nextStepText: (block?.textContent ?? "").replace(/\s+/g, " ").trim(),
          hasFaqHeading: document.querySelectorAll('main section h2[id$="-faq"]').length === 1,
          overflow: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth,
        };
      });
      const primaryProblems = await primaryNameProblems(page).catch(() => ["primary check failed"]);
      const axe = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
      const scan = summarizeScan({ route: item.route, width: viewport.width, violations: axe.violations });
      const linkCheck = item.expected.href ? await page.request.get(`${baseURL}${item.expected.href}`).catch(() => null) : null;
      const screenshot = join(outDir, `${item.slug}-${viewport.width}.png`);
      await page.screenshot({ path: screenshot, fullPage: true, animations: "disabled" });
      report.routes.push({
        route: item.route, slug: item.slug, locale: item.locale, expected: item.expected, width: viewport.width,
        status, navigationError, ...facts,
        primaryNameProblems: primaryProblems,
        axe: { browser: axe.testEngine.version, seriousOrCritical: scan.fails, minorOrModerate: scan.findings, violations: axe.violations.map(v => ({ id: v.id, impact: v.impact, nodes: v.nodes.length })) },
        failedRequests: [...new Set(failedRequests)], pageErrors, consoleErrors,
        nextStepTargetStatus: linkCheck?.status() ?? null,
        screenshot: screenshot.slice(root.length + 1),
      });
      await context.close();
    }
  }
} finally {
  await browser.close();
  await new Promise(resolveClose => server.close(resolveClose));
}

writeFileSync(join(here, "results.json"), `${JSON.stringify(report, null, 2)}\n`);
const bad = report.routes.filter(r => r.navigationError || r.status !== 200 || r.nextStepCount !== 1 || r.primaryCount !== 1 || !r.primaryInsideNextStep || !r.nextStepVisible || r.primaryNameProblems.length || r.pageErrors.length || r.axe.seriousOrCritical.length || r.overflow > 0 || !r.nextStepHeading || r.nextStepHeading !== r.expected.heading || r.nextStepCta !== r.expected.cta || r.nextStepHref !== r.expected.href || r.nextStepTargetStatus !== 200);
console.log(JSON.stringify({ captured: report.routes.length, bad: bad.map(r => `${r.slug}@${r.width}:${r.navigationError ?? "check"}`), overflow: report.routes.filter(r => r.overflow > 0).map(r => `${r.slug}@${r.width}:${r.overflow}`), axe: report.routes.filter(r => r.axe.seriousOrCritical.length).map(r => `${r.slug}@${r.width}:${r.axe.seriousOrCritical.join("; ")}`), targetStatuses: [...new Set(report.routes.map(r => `${r.nextStepHref}=${r.nextStepTargetStatus}`))] }, null, 2));
if (bad.length) {
  for (const r of bad) console.error("BAD", r.slug, r.width, JSON.stringify({ status: r.status, nextStepCount: r.nextStepCount, primaryCount: r.primaryCount, primaryInside: r.primaryInsideNextStep, visible: r.nextStepVisible, heading: r.nextStepHeading, expectedHeading: r.expected.heading, cta: r.nextStepCta, href: r.nextStepHref, targetStatus: r.nextStepTargetStatus, primaryNameProblems: r.primaryNameProblems, pageErrors: r.pageErrors, axe: r.axe.seriousOrCritical }));
  process.exitCode = 1;
}
