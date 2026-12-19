import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { chromium } from "playwright";

const base = process.argv[2] || "http://127.0.0.1:48731";
const directory = new URL("./", import.meta.url);
const fixture = JSON.parse(await readFile(new URL("fixture.json", directory), "utf8"));
const browser = await chromium.launch();
const results = [];
try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({
      viewport: { width, height: 900 }, reducedMotion: "reduce", colorScheme: "light",
    });
    await context.addInitScript(entries => {
      for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, value);
    }, fixture.localStorage);
    await context.route("**/api/**", route => {
      const url = new URL(route.request().url());
      if (url.pathname.startsWith("/api/trpc/")) {
        const data = url.pathname.slice("/api/trpc/".length).split(",").map(() => ({ result: { data: { json: null } } }));
        return route.fulfill({ json: url.searchParams.has("batch") ? data : data[0] });
      }
      if (url.pathname === "/api/dev-auth/session") return route.fulfill({ json: { signedIn: false } });
      const match = fixture.routes.find(entry => entry.path === url.pathname);
      return route.fulfill({ status: match?.status ?? 401, json: match?.body ?? { error: "fixture_signed_out" } });
    });
    const page = await context.newPage();
    await page.goto(new URL("/privacy", base).href, { waitUntil: "domcontentloaded", timeout: 60000 });
    const link = page.getByRole("link", { name: "Open privacy controls", exact: true });
    await link.waitFor({ timeout: 60000 });
    await page.evaluate(() => document.fonts.ready);
    await link.scrollIntoViewIfNeeded();
    const details = await link.evaluate(element => {
      const box = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return {
        tag: element.tagName, href: element.getAttribute("href"),
        primitive: element.getAttribute("data-testid"),
        primary: element.hasAttribute("data-g-primary"), type: element.getAttribute("type"),
        height: box.height, width: box.width, radius: style.borderRadius,
        shadow: style.boxShadow,
        horizontalOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    });
    assert.equal(details.tag, "A");
    assert.equal(details.href, "/settings");
    assert.equal(details.primitive, "goal-button");
    assert.equal(details.primary, false);
    assert.equal(details.type, null);
    assert.ok(details.height >= (width === 390 ? 44 : 40));
    assert.equal(details.horizontalOverflow, 0);
    await link.focus();
    assert.equal(await link.evaluate(element => document.activeElement === element), true);
    await page.keyboard.press("Tab");
    await page.keyboard.press("Shift+Tab");
    const keyboardFocus = await link.evaluate(element => ({
      active: document.activeElement === element,
      visible: element.matches(":focus-visible"),
    }));
    assert.deepEqual(keyboardFocus, { active: true, visible: true });
    await link.screenshot({ path: new URL(`control-${width}.png`, directory).pathname });
    await page.keyboard.press("Enter");
    await page.waitForURL(url => url.pathname === "/settings", { timeout: 15000 });
    results.push({ viewportWidth: width, ...details, keyboardFocus, enterDestination: new URL(page.url()).pathname });
    await context.close();
  }
} finally {
  await browser.close();
}
await writeFile(new URL("browser-checks.json", directory), `${JSON.stringify(results, null, 2)}\n`);
console.log(JSON.stringify(results, null, 2));
