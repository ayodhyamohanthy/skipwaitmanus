// REFER-door-invite-links local pixel proof (D-987, D-508 (5), D-511 (1)).
// Captures the signed-out /r/:token and /request-share/:token pages at 390x844 and 1280x900
// with the employer-policy door link in place. The public landing APIs are answered from the
// existing page-test fixtures (client/src/pages/AskInviteLink.test.tsx openLanding and
// client/src/pages/requestShare.test.tsx open reply) through Playwright route interception;
// no fixture route is added to the app. Reproduce against a local build:
// pnpm build && NODE_ENV=test PORT=3100 node dist/index.js then:
// node design/goal-ui/captures/refer-door-invite-links/capture.mjs http://127.0.0.1:3100
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const directory = path.dirname(fileURLToPath(import.meta.url));
const base = (process.argv[2] ?? "http://127.0.0.1:3100").replace(/\/$/, "");
const out = path.resolve(process.argv[3] ?? directory);
await mkdir(out, { recursive: true });

const INVITE_TOKEN = "K".repeat(43);
const SHARE_TOKEN = `${"B".repeat(42)}A`;
const INVITE_LANDING = { invite: { state: "open", companyName: "Acme", roleTitle: "Product Designer", jobFunction: "Design", workMode: "Hybrid", location: "Mumbai", note: null, lockedFileCount: null } };
const SHARE_LANDING = { state: "open", companyName: "Acme", roleTitle: "Senior Designer" };

const ROUTES = [
  { name: "invite", path: `/r/${INVITE_TOKEN}`, api: `/api/ask-invites/${INVITE_TOKEN}`, reply: INVITE_LANDING, link: "Use your company email", expected: `/refer?returnTo=${encodeURIComponent(`/r/${INVITE_TOKEN}`)}` },
  { name: "request-share", path: `/request-share/${SHARE_TOKEN}`, api: `/api/request-shares/${SHARE_TOKEN}`, reply: SHARE_LANDING, link: "Continue with work email", expected: `/refer?returnTo=${encodeURIComponent(`/request-share/${SHARE_TOKEN}`)}` },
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
    await page.route(`**${route.api}`, async request => {
      await request.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(route.reply) });
    });
    await page.goto(`${base}${route.path}`, { waitUntil: "domcontentloaded", timeout: 45000 });
    await page.waitForTimeout(2500);
    const measured = await page.evaluate(({ linkText, expected }) => {
      const link = Array.from(document.querySelectorAll("a")).find(a => (a.textContent || "").trim() === linkText);
      const rect = link?.getBoundingClientRect();
      return {
        found: Boolean(link),
        href: link?.getAttribute("href") ?? null,
        hrefMatches: link?.getAttribute("href") === expected,
        box: rect ? { width: Math.round(rect.width * 10) / 10, height: Math.round(rect.height * 10) / 10 } : null,
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        title: document.title,
      };
    }, { linkText: route.link, expected: route.expected });
    const shot = path.join(out, `${route.name}-${viewport.width}.png`);
    await page.screenshot({ path: shot, fullPage: false });
    results.push({ route: route.name, path: route.path, viewport, screenshot: path.basename(shot), ...measured });
    await context.close();
  }
}
await browser.close();

await writeFile(path.join(out, "results.json"), JSON.stringify({ base, generatedAt: new Date().toISOString(), fixtureSource: "client/src/pages/AskInviteLink.test.tsx openLanding and client/src/pages/requestShare.test.tsx open reply", results }, null, 2) + "\n");
const lines = ["# REFER-door-invite-links pixel proof", "", `Base: ${base}`, "", "The public landing APIs are answered from the existing page-test fixtures through Playwright route interception; no fixture route is added to the app.", "", "| route | viewport | door link found | href matches /refer?returnTo=... | box | overflow |", "|---|---|---|---|---|---|"];
for (const r of results) lines.push(`| ${r.route} | ${r.viewport.width}x${r.viewport.height} | ${r.found} | ${r.hrefMatches} | ${r.box ? `${r.box.width}x${r.box.height}` : "n/a"} | ${r.overflow} |`);
lines.push("", "## Hrefs", "");
for (const r of results) lines.push(`- ${r.route} at ${r.viewport.width}x${r.viewport.height}: \`${r.href}\``);
await writeFile(path.join(out, "PROOF.md"), lines.join("\n") + "\n");
const failed = results.filter(r => !r.found || !r.hrefMatches || r.overflow !== 0);
console.log(JSON.stringify(results.map(r => ({ route: r.route, viewport: `${r.viewport.width}x${r.viewport.height}`, found: r.found, hrefMatches: r.hrefMatches, box: r.box, overflow: r.overflow })), null, 1));
if (failed.length) { console.error("FAILED:", failed.map(r => `${r.route}@${r.viewport.width}`).join(", ")); process.exitCode = 1; }
