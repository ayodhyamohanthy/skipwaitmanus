// REGISTRATION-door (D-709) proof: 1280x900 and 390x844 captures of the landing account
// door (en, es, pt-BR) and the seeker sign-in help line, from the built dist/public.
// Reproduce: pnpm build && node design/goal-ui/captures/registration-door/capture.mjs [dist dir] [out dir]
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { chromium } from "playwright";

const directory = path.dirname(fileURLToPath(import.meta.url));
const dist = path.resolve(process.argv[2] ?? path.join(directory, "../../../../dist/public"));
const out = path.resolve(process.argv[3] ?? directory);
await mkdir(out, { recursive: true });

// Only the proof pages are served; their HTML is read once at startup, so the request
// handler never touches the file system or builds a path from a request value.
const PROOF_PAGES = { "/": "index.html", "/es": "es.html", "/pt-br": "pt-br.html", "/sign-in": "sign-in.html" };
const pages = new Map();
for (const [route, file] of Object.entries(PROOF_PAGES)) {
  pages.set(route, await readFile(path.join(dist, file), "utf8"));
}
const app = express();
app.use(express.static(dist, { index: false }));
app.get("*", (request, response) => {
  response.type("html").send(pages.get(request.path) ?? pages.get("/"));
});
const server = await new Promise(resolve => { const listening = app.listen(0, "127.0.0.1", () => resolve(listening)); });
const address = server.address();
const base = `http://127.0.0.1:${address.port}`;

const shots = [
  { name: "landing-en-1280", path: "/", w: 1280, h: 900 },
  { name: "landing-en-390", path: "/", w: 390, h: 844 },
  { name: "landing-es-1280", path: "/es", w: 1280, h: 900 },
  { name: "landing-es-390", path: "/es", w: 390, h: 844 },
  { name: "landing-ptbr-1280", path: "/pt-br", w: 1280, h: 900 },
  { name: "landing-ptbr-390", path: "/pt-br", w: 390, h: 844 },
  { name: "signin-seeker-desktop-1280", path: "/sign-in?intent=seeker", w: 1280, h: 900 },
  { name: "signin-seeker-phone-390", path: "/sign-in?intent=seeker", w: 390, h: 844 },
];

const results = [];
const browser = await chromium.launch();
for (const shot of shots) {
  const context = await browser.newContext({
    viewport: { width: shot.w, height: shot.h },
    deviceScaleFactor: 1,
    isMobile: shot.w < 600,
    hasTouch: shot.w < 600,
    serviceWorkers: "block",
  });
  const page = await context.newPage();
  await page.goto(base + shot.path, { waitUntil: "networkidle", timeout: 45000 }).catch(() => {});
  await page.waitForTimeout(1200);
  const facts = await page.evaluate(() => {
    const link = document.querySelector('[data-testid="landing-create-account"]');
    const rect = link?.getBoundingClientRect();
    const help = Array.from(document.querySelectorAll("p,span,div")).map(el => el.textContent || "").find(text => text.includes("This creates your free account"));
    return {
      href: link?.getAttribute("href") ?? null,
      text: link?.textContent?.trim() ?? null,
      rect: rect ? { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.width), h: Math.round(rect.height) } : null,
      hasHelp: Boolean(help),
      overflowX: document.documentElement.scrollWidth > window.innerWidth,
      title: document.title,
    };
  });
  results.push({ ...shot, ...facts });
  await page.screenshot({ path: path.join(out, `${shot.name}.png`), fullPage: false });
  await context.close();
}
await browser.close();
server.close();
await writeFile(path.join(out, "results.json"), `${JSON.stringify(results, null, 2)}\n`);
console.log(JSON.stringify(results, null, 2));
