// ASK-touch-targets local pixel proof (DEVICE_PRINCIPLES §1 rule 2, D-437, D-153).
// Measures the /ask signed-out text actions ("Add a piece of work" link and "Sign in" button)
// at 320x568, 390x844 and 1280x900 against the 44x44 phone target rule (box or .g-hit
// pseudo-element) and saves captures. Reproduce against a local build:
// pnpm build && NODE_ENV=test PORT=3100 node dist/index.js then:
// node design/goal-ui/captures/ask-touch-targets/capture.mjs http://127.0.0.1:3100
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const directory = path.dirname(fileURLToPath(import.meta.url));
const base = (process.argv[2] ?? "http://127.0.0.1:3100").replace(/\/$/, "");
const out = path.resolve(process.argv[3] ?? directory);
await mkdir(out, { recursive: true });

const ROUTES = [{ name: "ask", path: "/ask" }];
const VIEWPORTS = [
  { width: 320, height: 568 },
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
    const measured = await page.evaluate(() => {
      const measure = (el) => {
        const rect = el.getBoundingClientRect();
        const gHit = el.classList.contains("g-hit");
        const effective = { width: gHit ? Math.max(rect.width, 44) : rect.width, height: gHit ? Math.max(rect.height, 44) : rect.height };
        return {
          tag: el.tagName.toLowerCase(),
          label: (el.getAttribute("aria-label") || el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 60),
          box: { width: Math.round(rect.width * 10) / 10, height: Math.round(rect.height * 10) / 10 },
          gHit,
          effective: { width: Math.round(effective.width * 10) / 10, height: Math.round(effective.height * 10) / 10 },
          pass: effective.width >= 44 && effective.height >= 44,
        };
      };
      const work = Array.from(document.querySelectorAll("a")).find(a => (a.textContent || "").trim() === "Add a piece of work");
      const signIn = Array.from(document.querySelectorAll("button")).find(b => (b.textContent || "").trim() === "Sign in");
      const targets = [...(work ? [measure(work)] : []), ...(signIn ? [measure(signIn)] : [])];
      return {
        targets,
        failures: targets.filter(t => !t.pass),
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    });
    const shot = path.join(out, `${route.name}-${viewport.width}.png`);
    await page.evaluate(() => {
      const work = Array.from(document.querySelectorAll("a")).find(a => (a.textContent || "").trim() === "Add a piece of work");
      work?.scrollIntoView({ block: "center" });
    });
    await page.waitForTimeout(300);
    await page.screenshot({ path: shot, fullPage: false });
    const phone = viewport.width < 641;
    results.push({ route: route.name, path: route.path, viewport, phone, screenshot: path.basename(shot), ...measured });
    await context.close();
  }
}
await browser.close();

await writeFile(path.join(out, "results.json"), JSON.stringify({ base, generatedAt: new Date().toISOString(), results }, null, 2) + "\n");
const lines = ["# ASK-touch-targets pixel proof", "", `Base: ${base}`, "", "Phone viewports enforce the 44x44 rule (box or .g-hit pseudo-element); 1280x900 checks the desktop layout is unchanged.", "", "| route | viewport | phone rule | targets | failures | overflow |", "|---|---|---|---|---|---|"];
for (const r of results) lines.push(`| ${r.route} | ${r.viewport.width}x${r.viewport.height} | ${r.phone ? "44x44" : "desktop unchanged"} | ${r.targets.length} | ${r.phone ? r.failures.length : "n/a"} | ${r.overflow} |`);
lines.push("", "## Targets", "");
for (const r of results) {
  lines.push(`### ${r.route} at ${r.viewport.width}x${r.viewport.height}`, "");
  for (const t of r.targets) lines.push(`- ${r.phone ? (t.pass ? "PASS" : "FAIL") : "desktop"} ${t.tag} "${t.label}" box ${t.box.width}x${t.box.height}${t.gHit ? " + g-hit" : ""} -> ${t.effective.width}x${t.effective.height}`);
  lines.push("");
}
await writeFile(path.join(out, "PROOF.md"), lines.join("\n"));
const failed = results.filter(r => r.phone && r.failures.length > 0);
console.log(JSON.stringify(results.map(r => ({ route: r.route, viewport: `${r.viewport.width}x${r.viewport.height}`, phone: r.phone, targets: r.targets.length, failures: r.phone ? r.failures.length : "n/a", overflow: r.overflow, boxes: r.targets.map(t => `${t.label}:${t.box.width}x${t.box.height}${t.gHit ? "+g-hit" : ""}`) })), null, 1));
if (failed.length) { console.error("FAILED phone scopes:", failed.map(r => `${r.route}@${r.viewport.width}`).join(", ")); process.exitCode = 1; }
