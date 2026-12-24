// REFER-review-link-dead-end (D-952): 1280/390 captures of the goal /email-review error state
// after the fix: the exact server reason, Try again and a working "Open My Company Inbox" link.
// Fictional fixtures only; every /api request is answered here; nothing leaves loopback.
// Reproduce from the repository root: pnpm build && node design/goal-ui/captures/refer-review-link-dead-end/capture.mjs
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { chromium } from "playwright";

const root = resolve(import.meta.dirname, "../../../..");
const publicRoot = join(root, "dist/public");
const outDir = import.meta.dirname;
const identity = {
  id: 49031, name: "Mira Vale", email: "mira.vale@example.com", role: "user",
  openId: "fixture", loginMethod: "fixture",
  createdAt: "2026-09-01T00:00:00.000Z", updatedAt: "2026-09-01T00:00:00.000Z", lastSignedIn: "2026-10-08T00:00:00.000Z",
};
const scenarios = [
  { name: "invalid", path: "/email-review/invalid-token-xyz", status: 400, reason: "This private review link is invalid" },
  { name: "unavailable", path: "/email-review/used-token-xyz", status: 409, reason: "This private review link is unavailable" },
];
const optionalPaths = ["/api/auth/device-auto-prompt/availability", "/api/auth/passkey/availability"];

const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".woff2": "font/woff2", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".ico": "image/x-icon", ".xml": "application/xml", ".txt": "text/plain" };
const server = createServer((req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  let file = join(publicRoot, decodeURIComponent(url.pathname));
  if (!existsSync(file) || statSync(file).isDirectory()) {
    if (extname(url.pathname)) { res.writeHead(404).end(); return; }
    file = join(publicRoot, "index.html");
  }
  if (!existsSync(file)) { res.writeHead(404).end(); return; }
  res.writeHead(200, { "Content-Type": mime[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
});
await new Promise(done => server.listen(0, "127.0.0.1", done));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch();
const manifest = { origin: "loopback preview", fictional: true, build: "dist/public", captures: [] };
mkdirSync(outDir, { recursive: true });

for (const [label, width, height, isMobile] of [["1280", 1280, 900, false], ["390", 390, 844, true]]) {
  for (const scenario of scenarios) {
    const context = await browser.newContext({
      viewport: { width, height }, deviceScaleFactor: 1, isMobile, hasTouch: isMobile,
      serviceWorkers: "block", reducedMotion: "reduce", colorScheme: "light", locale: "en-US", timezoneId: "Asia/Kolkata",
    });
    const page = await context.newPage();
    const pageErrors = [];
    const unexpected = [];
    const optional = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    await context.route("**/*", route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== origin) return route.abort();
      const json = (status, body) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
      if (url.pathname.startsWith("/api/trpc/") && request.method() === "GET") {
        const names = url.pathname.slice("/api/trpc/".length).split(",");
        const body = names.map(name => ({ result: { data: { json: name === "auth.me" ? identity : null } } }));
        return json(200, url.searchParams.get("batch") ? body : body[0]);
      }
      if (url.pathname === "/api/auth/passkey/referrer/availability") return json(200, { enabled: false });
      if (url.pathname === "/api/account/preferences") return json(200, { preferences: { timeZone: null, dateFormat: null, language: null } });
      if (url.pathname === "/api/account/signup-language" && request.method() === "POST") return json(200, { ok: true });
      if (url.pathname.startsWith("/api/referrer-review-links/")) return json(scenario.status, { error: scenario.reason });
      if (optionalPaths.includes(url.pathname)) { optional.push(`${request.method()} ${url.pathname}`); return json(404, { error: "Not available in this fictional preview" }); }
      if (url.pathname.startsWith("/api/")) { unexpected.push(`${request.method()} ${url.pathname}`); return json(404, { error: "Not available in this fictional preview" }); }
      return route.continue();
    });

    await page.goto(`${origin}${scenario.path}`, { waitUntil: "networkidle" });
    await page.getByRole("heading", { name: "Review link unavailable" }).waitFor();
    await page.getByText(scenario.reason, { exact: true }).waitFor();
    const inbox = page.getByRole("link", { name: "Open My Company Inbox" });
    await inbox.waitFor();
    const inboxHref = await inbox.getAttribute("href");
    const tryAgain = await page.getByRole("button", { name: "Try again" }).count();
    await page.waitForTimeout(250);

    const file = `error-${scenario.name}-${label}.png`;
    await page.screenshot({ path: join(outDir, file), fullPage: true });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.equal(inboxHref, "/inbox", `${scenario.name} ${label}: inbox link`);
    assert.equal(tryAgain, 1, `${scenario.name} ${label}: Try again`);
    assert.equal(overflow, 0, `${scenario.name} ${label}: horizontal overflow`);
    assert.deepEqual(pageErrors, [], `${scenario.name} ${label}: page errors`);
    assert.deepEqual(unexpected, [], `${scenario.name} ${label}: unmocked API calls`);
    manifest.captures.push({
      file, scenario: scenario.name, viewport: `${width}x${height}`, path: scenario.path,
      status: scenario.status, reason: scenario.reason, heading: "Review link unavailable",
      inboxHref, tryAgain: tryAgain === 1, overflow, pageErrors, optional, unexpected,
    });
    await context.close();
  }
}

await browser.close();
await new Promise(done => server.close(done));
writeFileSync(join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
console.log(`captured ${manifest.captures.length} error-state views in ${outDir}`);
