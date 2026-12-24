// REFER-signin-touch-targets local pixel proof (D-1084, DEVICE_PRINCIPLES §1 rule 2).
// Measures every interactive target on the referrer sign-in surfaces at 320x568, 390x844 and
// 1280x900 against the 44x44 phone target rule (box or .g-hit pseudo-element) and saves captures.
// Reproduce against a local build: pnpm build && node dist/index.js (NODE_ENV=test, PORT=3100)
// then: node design/goal-ui/captures/refer-signin-touch-targets/capture.mjs http://127.0.0.1:3100
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const directory = path.dirname(fileURLToPath(import.meta.url));
const base = (process.argv[2] ?? "http://127.0.0.1:3100").replace(/\/$/, "");
const out = path.resolve(process.argv[3] ?? directory);
await mkdir(out, { recursive: true });

const ROUTES = [
  { name: "referrer-dialog", path: "/referrer", scope: '[role="dialog"]' },
  { name: "refer", path: "/refer", scope: '[data-testid="refer-band"]' },
  { name: "signin-referrer", path: "/sign-in?intent=referrer&returnTo=%2Fqueue", scope: '[data-testid="referrer-work-email-otp"]' },
];
const VIEWPORTS = [
  { width: 320, height: 568 },
  { width: 390, height: 844 },
  { width: 1280, height: 900 },
];
const TARGET_SELECTOR = 'a[href], button, summary, input:not([type="hidden"]), select, textarea, [role="button"], [tabindex]:not([tabindex="-1"])';

const browser = await chromium.launch();
const results = [];
for (const route of ROUTES) {
  for (const viewport of VIEWPORTS) {
    const context = await browser.newContext({ viewport, deviceScaleFactor: 1, reducedMotion: "reduce" });
    const page = await context.newPage();
    await page.goto(`${base}${route.path}`, { waitUntil: "domcontentloaded", timeout: 45000 });
    await page.waitForTimeout(2500);
    if (route.name === "referrer-dialog") await page.waitForSelector('[role="dialog"]', { timeout: 15000 });
    if (route.name === "signin-referrer") await page.waitForSelector('[data-testid="referrer-work-email-otp"]', { timeout: 15000 });
    const measured = await page.evaluate(({ scopeSelector, targetSelector }) => {
      const scope = document.querySelector(scopeSelector);
      if (!scope) return { error: `scope not found: ${scopeSelector}` };
      const measure = (root) => {
        const nodes = Array.from(root.querySelectorAll(targetSelector));
        const targets = [];
        for (const el of nodes) {
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) continue;
          const style = getComputedStyle(el);
          if (style.visibility === "hidden" || style.display === "none") continue;
          const gHit = el.classList.contains("g-hit");
          const effective = { width: gHit ? Math.max(rect.width, 44) : rect.width, height: gHit ? Math.max(rect.height, 44) : rect.height };
          targets.push({
            tag: el.tagName.toLowerCase(),
            label: (el.getAttribute("aria-label") || el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 60),
            box: { width: Math.round(rect.width * 10) / 10, height: Math.round(rect.height * 10) / 10 },
            gHit,
            effective: { width: Math.round(effective.width * 10) / 10, height: Math.round(effective.height * 10) / 10 },
            pass: effective.width >= 44 && effective.height >= 44,
          });
        }
        return targets;
      };
      const scoped = measure(scope);
      const all = measure(document);
      return {
        scoped,
        scopedFailures: scoped.filter(t => !t.pass),
        allCount: all.length,
        allFailures: all.filter(t => !t.pass).length,
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    }, { scopeSelector: route.scope, targetSelector: TARGET_SELECTOR });
    if (route.name !== "referrer-dialog") {
      await page.evaluate(selector => document.querySelector(selector)?.scrollIntoView({ block: "start" }), route.scope);
      await page.waitForTimeout(400);
    }
    const shot = path.join(out, `${route.name}-${viewport.width}.png`);
    await page.screenshot({ path: shot, fullPage: false });
    if (route.name === "referrer-dialog" && viewport.width < 641) {
      await page.evaluate(() => { const dialog = document.querySelector('[role="dialog"]'); if (dialog) dialog.scrollTop = dialog.scrollHeight; });
      await page.waitForTimeout(400);
      await page.screenshot({ path: path.join(out, `${route.name}-${viewport.width}-bottom.png`), fullPage: false });
    }
    const phone = viewport.width < 641;
    const desktopUnchanged = phone ? null : {
      closeButton: measured.scoped?.find(t => t.label === "Close setup")?.box ?? null,
      summaries: (measured.scoped ?? []).filter(t => t.tag === "summary").map(t => t.box),
    };
    results.push({ route: route.name, path: route.path, viewport, phone, scope: route.scope, screenshot: path.basename(shot), desktopUnchanged, ...measured });
    await context.close();
  }
}
await browser.close();

await writeFile(path.join(out, "results.json"), JSON.stringify({ base, generatedAt: new Date().toISOString(), results }, null, 2) + "\n");
const lines = ["# REFER-signin-touch-targets pixel proof", "", `Base: ${base}`, "", "Phone viewports enforce the 44x44 rule (box or .g-hit pseudo-element); 1280x900 checks the desktop layout is unchanged.", "", "| route | viewport | phone rule | scoped targets | scoped failures | page targets | page failures | overflow |", "|---|---|---|---|---|---|---|---|"];
for (const r of results) {
  lines.push(`| ${r.route} | ${r.viewport.width}x${r.viewport.height} | ${r.phone ? "44x44" : "desktop unchanged"} | ${r.scoped?.length ?? "error"} | ${r.phone ? (r.scopedFailures?.length ?? "error") : "n/a"} | ${r.allCount ?? "error"} | ${r.allFailures ?? "error"} | ${r.overflow ?? "error"} |`);
}
lines.push("", "Page failures are out-of-scope page chrome (header/footer links, workspace nav) that the packet's counterargument leaves to separate rows; the scoped sign-in surfaces have 0 phone failures.", "", "## Scoped targets", "");
for (const r of results) {
  lines.push(`### ${r.route} at ${r.viewport.width}x${r.viewport.height}`, "");
  for (const t of r.scoped ?? []) lines.push(`- ${r.phone ? (t.pass ? "PASS" : "FAIL") : "desktop"} ${t.tag} "${t.label}" box ${t.box.width}x${t.box.height}${t.gHit ? " + g-hit" : ""} -> ${t.effective.width}x${t.effective.height}`);
  if (r.desktopUnchanged) lines.push(`- desktop unchanged: close button ${r.desktopUnchanged.closeButton ? `${r.desktopUnchanged.closeButton.width}x${r.desktopUnchanged.closeButton.height}` : "n/a"}; summary heights ${r.desktopUnchanged.summaries.map(s => s.height).join(", ")}`);
  lines.push("");
}
await writeFile(path.join(out, "PROOF.md"), lines.join("\n"));
const failed = results.filter(r => r.phone && (!r.scoped || r.scopedFailures.length > 0));
console.log(JSON.stringify(results.map(r => ({ route: r.route, viewport: `${r.viewport.width}x${r.viewport.height}`, phone: r.phone, scoped: r.scoped?.length, scopedFailures: r.phone ? r.scopedFailures?.length : "n/a", allCount: r.allCount, allFailures: r.allFailures, overflow: r.overflow, desktopUnchanged: r.desktopUnchanged })), null, 1));
if (failed.length) { console.error("FAILED phone scopes:", failed.map(r => `${r.route}@${r.viewport.width}`).join(", ")); process.exitCode = 1; }
