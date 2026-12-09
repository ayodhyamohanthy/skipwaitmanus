// Evidence for #2386: where a direct visit to /#<section> lands, measured twice per case, with viewport captures.
// Usage (from the repository root): node design/goal-ui/captures/bug-2386/tools/capture.mjs <baseUrl> <before-live|after> <outDir> [--allow-inline]
//   CHROME_BIN=<path> picks a Chromium binary; unset, Playwright uses its own.
//   --allow-inline: the local Express server answers pages with its API policy (default-src 'self'), which blocks the
//   snapshot's inline scripts; production's Pages middleware allows them. The flag makes the local run match production.
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";

const [base, phase, outDir, ...flags] = process.argv.slice(2);
const bypassCSP = flags.includes("--allow-inline");
const executablePath = process.env.CHROME_BIN || undefined;
mkdirSync(outDir, { recursive: true });
const viewports = [{ width: 390, height: 664 }, { width: 320, height: 568 }, { width: 1280, height: 800 }];
const hashes = ["how-it-goes", "fair-rules"];
const mounted = () => document.querySelector("[data-skipwait-snapshot]") === null && document.querySelector(".sw-landing") !== null;
const probe = id => {
  const shown = Array.from(document.querySelectorAll(`[id="${id}"]`)).find(el => el.getClientRects().length > 0) ?? null;
  return {
    scrollY: Math.round(window.scrollY),
    top: shown ? Math.round(shown.getBoundingClientRect().top) : null,
    web: document.querySelector('meta[name="git-commit"]')?.getAttribute("content") ?? "",
  };
};

const browser = await chromium.launch({ executablePath });
const rows = [];
let web = "";
for (const javaScriptEnabled of [true, false]) {
  for (const viewport of viewports) {
    for (const hash of hashes) {
      const runs = [];
      for (let run = 0; run < 2; run++) {
        const context = await browser.newContext({ viewport, javaScriptEnabled, serviceWorkers: "block", bypassCSP, isMobile: viewport.width < 641, hasTouch: viewport.width < 641 });
        const page = await context.newPage();
        await page.goto(`${base}/#${hash}`, { waitUntil: "load" });
        if (javaScriptEnabled) {
          await page.waitForFunction(mounted, null, { timeout: 45_000 });
          await page.waitForTimeout(2500);
        } else {
          await page.waitForTimeout(800);
        }
        const result = await page.evaluate(probe, hash);
        web ||= result.web;
        runs.push(result);
        if (run === 0 && javaScriptEnabled && viewport.width < 641) await page.screenshot({ path: `${outDir}/${phase}-${hash}-${viewport.width}x${viewport.height}.png` });
        await context.close();
      }
      const same = runs[0].scrollY === runs[1].scrollY && runs[0].top === runs[1].top;
      rows.push({ js: javaScriptEnabled ? "on" : "off", viewport: `${viewport.width}×${viewport.height}`, hash, ...runs[0], same });
    }
  }
}
let api = "";
try {
  const res = await fetch(`${base}/api/health/ready`);
  const body = await res.json();
  api = `${res.status} ${JSON.stringify(body).slice(0, 200)}`;
} catch (error) { api = `unreadable (${error.message})`; }
await browser.close();
console.log(`### ${phase} ${base}  web git-commit: ${web || "(none in this build)"}  api ready: ${api}`);
console.log("| JavaScript | Viewport | Address | `scrollY` | Section top in viewport | Two runs equal |");
console.log("|---|---|---|---|---|---|");
for (const r of rows) console.log(`| ${r.js} | ${r.viewport} | \`/#${r.hash}\` | ${r.scrollY} | ${r.top} px | ${r.same ? "yes" : "NO"} |`);
