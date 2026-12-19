// WALL-referrer-link (D-568 (3)(c), (4)): 1280/390 captures of the public /w/<token> page from the production
// build with a synthetic public payload. Also prints the public JSON facts the page renders.
// Usage: node design/goal-ui/captures/wall-referrer-link/capture.mjs
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { chromium } from "playwright";

const root = resolve(import.meta.dirname, "../../../..");
const publicRoot = join(root, "dist/public");
const outDir = import.meta.dirname;
const token = "a".repeat(32);
const now = Date.now();
const iso = offset => new Date(now + offset).toISOString();
const payload = {
  companyName: "Example Works",
  poster: { kind: "verified_employee" },
  posts: [
    { id: 91, roleTitle: "Platform Engineer", location: "Remote", targetRoleUrl: "https://careers.example.com/jobs/platform-engineer", postedAt: iso(-86_400_000), expiresAt: iso(29 * 86_400_000), hasRules: false },
    { id: 92, roleTitle: "Product Designer", location: "Bengaluru", targetRoleUrl: "https://careers.example.com/jobs/product-designer", postedAt: iso(-2 * 86_400_000), expiresAt: iso(28 * 86_400_000), hasRules: true },
  ],
};
const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".woff2": "font/woff2", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".ico": "image/x-icon" };
const server = createServer((req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  let file = join(publicRoot, decodeURIComponent(url.pathname));
  if (!existsSync(file) || statSync(file).isDirectory()) { if (extname(url.pathname)) { res.writeHead(404).end(); return; } file = join(publicRoot, "index.html"); }
  res.writeHead(200, { "Content-Type": mime[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
});
await new Promise(done => server.listen(0, "127.0.0.1", done));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch();
const report = [];
try {
  for (const [width, height] of [[1280, 900], [390, 844]]) {
    const context = await browser.newContext({ viewport: { width, height }, serviceWorkers: "block" });
    const page = await context.newPage();
    await context.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === `/api/wall/referrer-link/public/${token}`) return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(payload) });
      if (url.pathname.startsWith("/api/")) return route.fulfill({ status: 404, contentType: "application/json", body: "{}" });
      return route.continue();
    });
    await page.goto(`${origin}/w/${token}`, { waitUntil: "domcontentloaded", timeout: 60_000 });
    await page.locator('[data-skipwait-screen="wall-referrer-link"] h1').waitFor({ state: "visible", timeout: 30_000 });
    const heading = await page.locator('[data-skipwait-screen="wall-referrer-link"] h1').innerText();
    const askHrefs = await page.locator('[data-skipwait-screen="wall-referrer-link"] a', { hasText: "Ask for a referral" }).evaluateAll(nodes => nodes.map(node => node.getAttribute("href")));
    const dims = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth }));
    await page.screenshot({ path: join(outDir, `public-${width}.png`), fullPage: true, animations: "disabled" });
    report.push({ width, heading, askHrefs, dims });
    console.log(`public @${width}: heading=${JSON.stringify(heading)} asks=${JSON.stringify(askHrefs)} document=${dims.document}/${dims.viewport}`);
    await context.close();
  }
} finally {
  await browser.close();
  await new Promise(done => server.close(done));
}
console.log(JSON.stringify(report));
