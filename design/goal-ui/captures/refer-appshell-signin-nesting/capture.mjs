// REFER-appshell-signin-nesting local pixel + Tab-order proof (D-1206).
// Signed out, on the six AppShell referrer routes at 1280x840, 390x844 and 320x568:
// - no a[href] button or button a[href] in the DOM
// - the Sign in control is one <a data-testid="goal-button"> with the unchanged href
// - the Tab order reaches exactly one Sign in stop
// Reproduce against a local build: pnpm build && NODE_ENV=test PORT=3100 node dist/index.js
// then: node design/goal-ui/captures/refer-appshell-signin-nesting/capture.mjs http://127.0.0.1:3100
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const directory = path.dirname(fileURLToPath(import.meta.url));
const base = (process.argv[2] ?? "http://127.0.0.1:3100").replace(/\/$/, "");
const out = path.resolve(process.argv[3] ?? directory);
await mkdir(out, { recursive: true });

const ROUTES = [
  { name: "referrer", path: "/referrer", expectHref: "/refer?returnTo=%2Freferrer-setup" },
  { name: "referrer-home", path: "/referrer-home", expectHref: "/refer?returnTo=%2Freferrer-setup" },
  { name: "referrer-setup", path: "/referrer-setup", expectHref: "/refer?returnTo=%2Freferrer-setup" },
  { name: "referrer-impact", path: "/referrer/impact", expectHref: "/refer?returnTo=%2Freferrer-setup" },
  { name: "verify", path: "/verify", expectHref: "/refer?returnTo=%2Freferrer-setup" },
  { name: "settings", path: "/settings", expectHref: "/sign-in" },
];
const VIEWPORTS = [
  { width: 1280, height: 840 },
  { width: 390, height: 844 },
  { width: 320, height: 568 },
];

const browser = await chromium.launch();
const results = [];
for (const route of ROUTES) {
  for (const viewport of VIEWPORTS) {
    const context = await browser.newContext({ viewport, deviceScaleFactor: 1, reducedMotion: "reduce" });
    const page = await context.newPage();
    await page.goto(`${base}${route.path}`, { waitUntil: "domcontentloaded", timeout: 45000 });
    await page.waitForFunction(
      () => Array.from(document.querySelectorAll("a[href]")).some(a => (a.textContent ?? "").trim() === "Sign in"),
      undefined,
      { timeout: 20000 },
    );
    await page.waitForTimeout(1200);

    const measured = await page.evaluate(() => {
      const signInLinks = Array.from(document.querySelectorAll("a[href]"))
        .filter(a => (a.textContent ?? "").trim() === "Sign in")
        .map(a => {
          const rect = a.getBoundingClientRect();
          const style = getComputedStyle(a);
          return {
            href: a.getAttribute("href"),
            testid: a.getAttribute("data-testid"),
            visible: rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none",
            box: { width: Math.round(rect.width * 10) / 10, height: Math.round(rect.height * 10) / 10 },
            nestedInteractive: a.querySelectorAll("button, a, input, select, textarea, [tabindex]").length,
            tabIndex: a.tabIndex,
          };
        });
      return {
        nestedLinkButton: document.querySelectorAll("a[href] button").length,
        nestedButtonLink: document.querySelectorAll("button a[href]").length,
        signInLinks,
        visibleSignIn: signInLinks.filter(link => link.visible),
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    });

    // Tab order from the top of the page until the cycle wraps.
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      window.scrollTo(0, 0);
    });
    const stops = [];
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press("Tab");
      const info = await page.evaluate(() => {
        const el = document.activeElement;
        if (!el || el === document.body) return null;
        const rect = el.getBoundingClientRect();
        return {
          tag: el.tagName.toLowerCase(),
          name: (el.getAttribute("aria-label") || el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 60),
          href: el.getAttribute("href"),
          testid: el.getAttribute("data-testid"),
          visible: rect.width > 0 && rect.height > 0,
        };
      });
      if (!info) break;
      if (stops.length > 0 && stops[0].tag === info.tag && stops[0].name === info.name && stops[0].href === info.href) break;
      stops.push(info);
    }
    const signInStops = stops.filter(stop => stop.name === "Sign in");

    const shot = path.join(out, `${route.name}-${viewport.width}.png`);
    await page.screenshot({ path: shot, fullPage: false });
    const phone = viewport.width < 641;
    results.push({
      route: route.name,
      path: route.path,
      viewport,
      phone,
      screenshot: path.basename(shot),
      expectHref: route.expectHref,
      ...measured,
      tabStops: stops,
      signInStops,
      pass: measured.nestedLinkButton === 0
        && measured.nestedButtonLink === 0
        && measured.visibleSignIn.length === 1
        && measured.visibleSignIn[0].href === route.expectHref
        && measured.visibleSignIn[0].testid === "goal-button"
        && measured.visibleSignIn[0].nestedInteractive === 0
        && signInStops.length === 1,
    });
    await context.close();
  }
}
await browser.close();

await writeFile(path.join(out, "results.json"), JSON.stringify({ base, generatedAt: new Date().toISOString(), results }, null, 2) + "\n");
const lines = [
  "# REFER-appshell-signin-nesting pixel + Tab-order proof",
  "",
  `Base: ${base}`,
  "",
  "Signed out on the six AppShell routes at 1280x840, 390x844 and 320x568. Each row checks: no `a[href] button` or `button a[href]` in the DOM, one visible Sign in control (`a[data-testid=\"goal-button\"]`, no nested interactive descendant, unchanged href) and exactly one `Sign in` stop in the Tab order.",
  "",
  "| route | viewport | a[href] button | button a[href] | visible Sign in | box | href | nested | Sign in Tab stops | pass |",
  "|---|---|---|---|---|---|---|---|---|---|",
];
for (const r of results) {
  const visible = r.visibleSignIn[0];
  lines.push(`| ${r.route} | ${r.viewport.width}x${r.viewport.height} | ${r.nestedLinkButton} | ${r.nestedButtonLink} | ${r.visibleSignIn.length} | ${visible ? `${visible.box.width}x${visible.box.height}` : "n/a"} | ${visible?.href ?? "n/a"} | ${visible?.nestedInteractive ?? "n/a"} | ${r.signInStops.length} | ${r.pass ? "PASS" : "FAIL"} |`);
}
lines.push("", "## Tab order", "");
for (const r of results) {
  lines.push(`### ${r.route} at ${r.viewport.width}x${r.viewport.height}`, "");
  lines.push(r.tabStops.map((s, i) => `${i + 1}. ${s.tag}${s.testid ? `[data-testid=${s.testid}]` : ""} "${s.name}"${s.href ? ` -> ${s.href}` : ""}`).join("\n"));
  lines.push("");
}
await writeFile(path.join(out, "PROOF.md"), lines.join("\n"));
const failed = results.filter(r => !r.pass);
console.log(JSON.stringify(results.map(r => ({ route: r.route, viewport: `${r.viewport.width}x${r.viewport.height}`, nestedLinkButton: r.nestedLinkButton, nestedButtonLink: r.nestedButtonLink, visibleSignIn: r.visibleSignIn.length, box: r.visibleSignIn[0]?.box, href: r.visibleSignIn[0]?.href, signInStops: r.signInStops.length, pass: r.pass })), null, 1));
if (failed.length) { console.error("FAILED:", failed.map(r => `${r.route}@${r.viewport.width}`).join(", ")); process.exitCode = 1; }
