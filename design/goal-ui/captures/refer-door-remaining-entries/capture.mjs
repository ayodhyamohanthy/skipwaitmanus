// REFER-door-remaining-entries local pixel proof (D-1017, D-508 (5), D-511 (1)).
// Captures the signed-out /referrer-home, /referrer-setup, /queue and /inbox pages at 390x844
// and 1280x900 with the employer-policy door link in place. Reproduce against a local build:
// pnpm build && NODE_ENV=test PORT=3100 node dist/index.js then:
// node design/goal-ui/captures/refer-door-remaining-entries/capture.mjs http://127.0.0.1:3100
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const directory = path.dirname(fileURLToPath(import.meta.url));
const base = (process.argv[2] ?? "http://127.0.0.1:3100").replace(/\/$/, "");
const out = path.resolve(process.argv[3] ?? directory);
await mkdir(out, { recursive: true });

const ROUTES = [
  { name: "referrer-home", path: "/referrer-home", expected: `/refer?returnTo=${encodeURIComponent("/referrer-home")}` },
  { name: "referrer-setup", path: "/referrer-setup", expected: `/refer?returnTo=${encodeURIComponent("/referrer-setup")}` },
  { name: "queue", path: "/queue", expected: `/refer?returnTo=${encodeURIComponent("/queue")}` },
  { name: "inbox", path: "/inbox", expected: `/refer?returnTo=${encodeURIComponent("/inbox")}` },
];
const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 1280, height: 900 },
];

const browser = await chromium.launch();
const results = [];
for (const route of ROUTES) {
  for (const viewport of VIEWPORTS) {
    const context = await browser.newContext({ viewport, deviceScaleFactor: 1, reducedMotion: "reduce" });
    const page = await context.newPage();
    await page.goto(`${base}${route.path}`, { waitUntil: "domcontentloaded", timeout: 45000 });
    await page.waitForTimeout(2500);
    const measured = await page.evaluate(({ expected }) => {
      const links = Array.from(document.querySelectorAll("a"));
      const door = links.find(a => a.getAttribute("href") === expected) ?? links.find(a => (a.getAttribute("href") ?? "").startsWith("/refer?returnTo="));
      const rect = door?.getBoundingClientRect();
      return {
        found: Boolean(door),
        label: door ? (door.textContent || "").trim().replace(/\s+/g, " ") : null,
        href: door?.getAttribute("href") ?? null,
        hrefMatches: door?.getAttribute("href") === expected,
        box: rect ? { width: Math.round(rect.width * 10) / 10, height: Math.round(rect.height * 10) / 10 } : null,
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    }, { expected: route.expected });
    const shot = path.join(out, `${route.name}-${viewport.width}.png`);
    await page.screenshot({ path: shot, fullPage: false });
    results.push({ route: route.name, path: route.path, viewport, screenshot: path.basename(shot), ...measured });
    await context.close();
  }
}
await browser.close();

await writeFile(path.join(out, "results.json"), JSON.stringify({ base, generatedAt: new Date().toISOString(), results }, null, 2) + "\n");
const lines = ["# REFER-door-remaining-entries pixel proof", "", `Base: ${base}`, "", "Signed-out pages at 390x844 and 1280x900; the door link is the anchor whose href equals the expected `/refer?returnTo=...` for the route.", "", "| route | viewport | door link found | label | href matches | box | overflow |", "|---|---|---|---|---|---|---|"];
for (const r of results) lines.push(`| ${r.route} | ${r.viewport.width}x${r.viewport.height} | ${r.found} | ${r.label ?? "n/a"} | ${r.hrefMatches} | ${r.box ? `${r.box.width}x${r.box.height}` : "n/a"} | ${r.overflow} |`);
lines.push("", "## Hrefs", "");
for (const r of results) lines.push(`- ${r.route} at ${r.viewport.width}x${r.viewport.height}: \`${r.href}\``);
await writeFile(path.join(out, "PROOF.md"), lines.join("\n") + "\n");
const failed = results.filter(r => !r.found || !r.hrefMatches || r.overflow !== 0);
console.log(JSON.stringify(results.map(r => ({ route: r.route, viewport: `${r.viewport.width}x${r.viewport.height}`, found: r.found, hrefMatches: r.hrefMatches, box: r.box, overflow: r.overflow })), null, 1));
if (failed.length) { console.error("FAILED:", failed.map(r => `${r.route}@${r.viewport.width}`).join(", ")); process.exitCode = 1; }
