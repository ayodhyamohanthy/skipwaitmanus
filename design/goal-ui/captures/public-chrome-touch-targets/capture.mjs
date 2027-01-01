// D-1121. From the repo root after pnpm build, run this file with node. Use
// --choices for VITE_CLARITY_PROJECT_ID=test-project builds; otherwise expect
// “Got it”. --site and --baseline take a dist/public directory or loopback
// origin. --out changes the output directory; --raw keeps per-control data.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { isDeepStrictEqual, parseArgs } from "node:util";
import express from "express";
import { chromium } from "playwright";
import { measureHitArea } from "./measure-targets.mjs";

const { values: args } = parseArgs({ options: {
  site: { type: "string", default: "dist/public" }, baseline: { type: "string" },
  out: { type: "string", default: import.meta.dirname },
  choices: { type: "boolean" }, raw: { type: "boolean" },
} });
const labels = args.choices ? ["Essential only", "Accept all"] : ["Got it"];
const out = resolve(args.out, args.choices ? "choices" : "default");
mkdirSync(out, { recursive: true });
const save = (name, data) => writeFileSync(join(out, `${name}.json`), JSON.stringify(data, null, 2) + "\n");
const routes = ["/", "/how-it-works", "/pricing", "/privacy", "/what-is-skipwait"];
const servers = [];
async function origin(site) {
  if (/^http:\/\/(127\.0\.0\.1|localhost):\d+\/?$/.test(site)) return new URL(site).origin;
  assert(!site.includes("://"), "Only local static sites are allowed");
  const app = express();
  app.use(express.static(resolve(site), { extensions: ["html"], redirect: false }));
  const server = app.listen(0, "127.0.0.1");
  servers.push(server);
  await new Promise(done => server.once("listening", done));
  return `http://127.0.0.1:${server.address().port}`;
}

// The landing's own .sw-header, featured badges and floating cookie card
// aren't PublicHeader, LandingFooter column links or the slim phone bar.
const header = 'header:has(nav[aria-label="Site"])';
const logo = `${header} a[aria-label="skipwait.me home"][href="/"]`;
const crumb = 'nav[aria-label="Breadcrumb"]';
const guides = 'nav[aria-label="Other guides"]';
const bar = '[data-testid="cookie-consent-bar"]';
const center = loc => loc.evaluate(el => el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" }));

async function inspect(site, path, width, height, baseline = false) {
  const phone = width < 641, home = path === "/", marketing = home || path === "/how-it-works";
  const guide = path === "/what-is-skipwait", name = `${path.slice(1) || "home"}-${width}`;
  const ctx = await browser.newContext({ viewport: { width, height }, isMobile: phone, hasTouch: phone,
    reducedMotion: "reduce", locale: "en-US", timezoneId: "UTC", serviceWorkers: "block" });
  const targets = [], errors = [];
  try {
    await ctx.route("**/*", route => {
      const request = route.request(), url = new URL(request.url());
      if (url.origin !== site || request.method() !== "GET") return route.abort("blockedbyclient");
      if (url.pathname.startsWith("/api/")) return route.fulfill({ status: 503, json: { error: "temporarily_unavailable" } });
      return route.continue();
    });
    await ctx.routeWebSocket("**/*", ws => ws.close());
    const page = await ctx.newPage();
    page.setDefaultTimeout(12000);
    page.on("pageerror", err => errors.push(err.name));
    page.on("response", res => {
      const { pathname } = new URL(res.url());
      if (res.status() >= 400 && !pathname.startsWith("/api/")) errors.push(`${res.status()} ${pathname}`);
    });
    const response = await page.goto(site + path);
    assert.equal(response?.status(), 200, name);
    assert.equal(page.url(), site + path);
    await page.waitForFunction(() => window.__swMounted && document.querySelectorAll("#root footer").length === 1);
    const root = page.locator("#root");
    await root.locator("h1").first().waitFor({ state: "visible" });
    const layout = await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
      const page = document.scrollingElement;
      const regions = document.querySelectorAll("#root :is(header,main,footer,footer nav,footer li,nav[aria-label],nav li,[data-cookie-consent])");
      return { size: [innerWidth, innerHeight], overflow: Math.max(page.scrollWidth, document.body.scrollWidth) - page.clientWidth,
        height: page.scrollHeight, regions: [...regions].map(el => {
          const r = el.getBoundingClientRect();
          return [r.x, r.y, r.width, r.height];
        }) };
    });
    assert.deepEqual(layout.size, [width, height], name);
    const buttons = root.locator("[data-cookie-consent] button");
    assert.deepEqual(await buttons.allTextContents(), marketing ? labels : [], name);
    assert.equal(await root.locator(bar).count(), Number(phone && home), name);
    if (phone && home) {
      const classes = await buttons.evaluateAll(nodes => nodes.map(el => el.className));
      assert.equal(new Set(classes).size, 1, "Cookie options must have identical styling");
    }
    const groups = [
      ["logo", logo, home ? 0 : 1], ["breadcrumb", `${crumb} a[href="/"]`, marketing ? 0 : 1],
      ["guide", `${guides} a[href]`, guide ? 13 : 0],
      ["footer", "footer nav a[href]", marketing ? 16 : 9],
      ["bar", `${bar} button`, phone && home ? labels.length : 0],
    ];
    for (const [group, selector, expected] of groups) {
      const controls = await root.locator(selector).all();
      assert.equal(controls.length, expected, `${name} ${group}: ${controls.length}/${expected}`);
      for (const control of controls) {
        assert(await control.isVisible(), `${name} hidden ${group}`);
        await center(control);
        targets.push({ group, ...await control.evaluate(measureHitArea) });
      }
    }
    if (!baseline) {
      const snap = async (part, control) => {
        await center(control);
        await control.screenshot({ path: join(out, `${name}-${part}.png`), animations: "disabled", scale: "css" });
      };
      if (!home) await snap("header", root.locator(header));
      if (!marketing) await snap("breadcrumb", root.locator(crumb));
      if (guide) await snap("wrap", root.locator(`${guides} li`).filter({ hasText: "without knowing anyone" }));
      if (marketing && phone) {
        for (const column of ["Product", "People", "Guides", "Legal"]) {
          await snap(column, root.locator(`footer nav[aria-label="${column}"]`));
        }
      } else await snap("footer", root.locator("footer > div").first());
      if (phone && home) await snap("bar", root.locator(bar));
    }
    assert.deepEqual(errors, [], name);
    if (args.raw) save(`${baseline ? "before-" : ""}${name}`, { layout, targets });
    return { name, layout, targets };
  } finally { await ctx.close(); }
}

// Compare in document coordinates, as two pseudo-elements can overlap even
// when neither intersects the other control's visible border box.
function intersects([x, y, w, h], [a, b, u, v]) {
  return x < a + u && x + w > a && y < b + v && y + h > b;
}

const browser = await chromium.launch({ args: ["--disable-background-networking", "--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE 127.0.0.1,EXCLUDE localhost"] });
const results = [], failures = [];
try {
  if (args.baseline) assert.notEqual(resolve(args.site), resolve(args.baseline), "Baseline must be a different build");
  const site = await origin(args.site), baseline = args.baseline && await origin(args.baseline);
  assert.notEqual(site, baseline, "Use distinct origins for comparison");
  for (const [width, height] of [[320, 568], [390, 844], [1280, 900]]) {
    let count = 0;
    for (const path of routes) {
      const { name, layout, targets } = await inspect(site, path, width, height);
      const row = { name, count: targets.length, overflow: layout.overflow };
      count += targets.length;
      if (layout.overflow) failures.push({ name, overflow: layout.overflow });
      if (width < 641) {
        for (const t of targets) {
          t.collisions = targets.filter(other => other !== t && intersects(t.geometry.hit, other.geometry.hit)).map(other => other.label);
        }
        const bad = targets.filter(t => !t.min44boolean || t.horizontalOverflow || t.samples.length !== 9
          || t.center44?.tested !== 1936 || t.collisions.length || (t.group === "bar" && t.height !== 32));
        row.passed = targets.length - bad.length;
        row.clipped = targets.filter(t => t.clipped).length;
        row.overlap = targets.filter(t => t.overlapOtherControl || t.collisions.length).length;
        row.missedPixels = targets.reduce((sum, t) => sum + t.center44.misses, 0);
        for (const t of bad) failures.push({ name, label: t.label, raw: [t.width, t.height], hit: [t.hitRect.width, t.hitRect.height],
          fragments: t.fragments, missed: t.center44.misses, clipped: t.clipped, overlap: t.overlaps, collisions: t.collisions,
          missedSamples: t.samples.filter(s => !s.hitsTarget).map(s => s.point) });
      } else if (baseline) {
        const before = await inspect(baseline, path, width, height, true);
        if (!isDeepStrictEqual(layout, before.layout)) failures.push({ name, changed: "page layout" });
        const changed = targets.filter((target, i) => {
          const prior = before.targets[i];
          return target.label !== prior.label || target.href !== prior.href || !isDeepStrictEqual(target.geometry, prior.geometry);
        });
        row.unchanged = targets.length - changed.length;
        for (const field of ["boxes", "hit", "text"]) {
          row[`${field}Changed`] = targets.filter((t, i) => !isDeepStrictEqual(t.geometry[field], before.targets[i].geometry[field])).length;
        }
        if (changed.length) failures.push({ name, changed: changed.map(t => t.label) });
      }
      results.push(row);
      console.log(JSON.stringify(row));
    }
    assert.equal(count, 79 + (width < 641 ? labels.length : 0));
  }
  save("results", { chromium: browser.version(), labels, desktopCompared: Boolean(baseline), results, failures });
  if (!baseline) console.warn("Desktop comparison unverified: supply --baseline");
  if (failures.length) { console.error(JSON.stringify(failures)); process.exitCode = 1; }
} finally {
  await browser.close();
  for (const server of servers) server.close();
}
