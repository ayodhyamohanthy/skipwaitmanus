#!/usr/bin/env node
// Refs #1946: render the actual bell with synthetic auth and read-only notifications.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import AxeBuilder from "@axe-core/playwright";
import { chromium } from "playwright";

const root = fileURLToPath(new URL("../../", import.meta.url));
const output = path.resolve(process.argv[2] ?? "/private/tmp/bug-1946-notification-name");
const before = process.argv.includes("--expect-failure");
const authId = "virtual:bug-1946-auth";
const entryId = "/__qa/notification-bell.tsx";
const server = await createServer({
  configFile: false,
  appType: "custom",
  root: path.join(root, "client"),
  resolve: { alias: [
    { find: "@/_core/auth", replacement: authId },
    { find: "@", replacement: path.join(root, "client/src") },
    { find: "@shared", replacement: path.join(root, "shared") },
  ] },
  plugins: [react(), tailwindcss(), {
    name: "bug-1946-fixture",
    resolveId(id) { if (id === authId || id === entryId) return `\0${id}`; },
    load(id) {
      if (id === `\0${authId}`) return `const getToken = async () => null; export const useAuth = () => ({ isSignedIn: !location.search.includes('signed-out'), getToken });`;
      if (id === `\0${entryId}`) return `import React from 'react'; import { createRoot } from 'react-dom/client'; import { NotificationBell } from '/src/components/NotificationBell.tsx'; import '/src/index.css'; createRoot(document.getElementById('root')).render(React.createElement('main', { className: 'g-scope p-8' }, React.createElement('h1', null, 'Notification bell accessibility fixture'), React.createElement('div', { className: 'mt-8' }, React.createElement(NotificationBell))));`;
    },
  }],
  server: { host: "127.0.0.1", port: 3196, strictPort: true },
});
server.middlewares.use(async (request, response, next) => {
  if (request.url?.split("?")[0] !== "/__qa/notification-bell") return next();
  const html = await server.transformIndexHtml(request.url, `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Notification bell accessibility fixture</title></head><body><div id="root"></div><script type="module" src="${entryId}"></script></body></html>`);
  response.setHeader("Content-Type", "text/html");
  response.end(html);
});
await mkdir(output, { recursive: true });
let browser;
const results = [];
try {
  await server.listen();
  browser = await chromium.launch({ headless: true });
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: width === 390 ? 664 : 800 }, serviceWorkers: "block" });
    for (const unread of before ? [19, 19] : [0, 1, 9, 10, 19, 99]) {
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", error => { errors.push(error.message); console.error("Fixture page error:", error.message); });
      page.on("console", message => { if (message.type() === "error") console.error("Fixture console:", message.text()); });
      await page.route("**/api/notifications", route => route.fulfill({ contentType: "application/json", body: JSON.stringify({ notifications: Array.from({ length: unread }, (_, id) => ({ id, readAt: null })) }) }));
      await page.goto("http://127.0.0.1:3196/__qa/notification-bell", { waitUntil: "networkidle" });
      const button = page.locator("[data-skipwait-notification-bell]");
      await button.waitFor();
      if (unread) await page.locator(`[data-skipwait-notification-count="${unread}"]`).waitFor();
      const report = await new AxeBuilder({ page }).include("[data-skipwait-notification-bell]").withRules(["label-content-name-mismatch", "target-size"]).analyze();
      const badge = unread ? await button.locator("[data-skipwait-notification-count]").textContent() : "";
      const name = await button.getAttribute("aria-label");
      const mismatches = report.violations.filter(violation => violation.id === "label-content-name-mismatch");
      const result = { width, unread, badge, name, violations: report.violations.map(({ id, impact }) => ({ id, impact })), pageErrors: errors };
      results.push(result);
      if (unread === 19) await page.screenshot({ path: path.join(output, `${before ? "before" : "after"}-${width}-${results.length}.png`) });
      if (before) assert(mismatches.length > 0, "The original capped badge must reproduce the reported mismatch");
      else {
        assert.equal(report.violations.length, 0, JSON.stringify(result));
        assert(!badge || name.includes(badge), "Voice-control name includes the visible count");
        assert(unread === 0 || name.includes(`${unread} unread`), "Screen reader retains the exact count");
        await page.keyboard.press("Tab");
        await button.evaluate(element => { if (document.activeElement !== element) throw new Error("Bell is not keyboard reachable"); });
        await page.keyboard.press("Enter");
        await page.waitForURL("**/notifications");
      }
      assert.deepEqual(errors, []);
      await page.close();
    }
    await context.close();
  }
} finally {
  await browser?.close();
  await server.close();
  await writeFile(path.join(output, "results.json"), JSON.stringify(results, null, 2) + "\n");
}
console.log(JSON.stringify(results, null, 2));
