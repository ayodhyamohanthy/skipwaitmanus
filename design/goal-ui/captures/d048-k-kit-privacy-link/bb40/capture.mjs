import { createServer } from "node:http";
import { readFile, writeFile, stat } from "node:fs/promises";
import { resolve, extname } from "node:path";
import { createHash } from "node:crypto";
import { chromium } from "playwright";

const phase = process.argv[2];
if (!["before", "after", "navigation"].includes(phase)) throw new Error("Expected before, after or navigation");
const root = resolve("dist/public");
const output = resolve("design/goal-ui/captures/d048-k-kit-privacy-link/bb40");
const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".woff2": "font/woff2", ".json": "application/json", ".webmanifest": "application/manifest+json" };
const server = createServer(async (req, res) => {
  try {
    const pathname = new URL(req.url, "http://localhost").pathname;
    if (pathname.startsWith("/api/")) {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "not_authenticated" }));
      return;
    }
    let file = resolve(root, "." + pathname);
    if (!file.startsWith(root + "/") && file !== root) throw new Error("Invalid path");
    try {
      if ((await stat(file)).isDirectory()) file = resolve(file, "index.html");
      await stat(file);
    } catch {
      try { await stat(file + ".html"); file += ".html"; }
      catch { file = resolve(root, "index.html"); }
    }
    res.writeHead(200, { "Content-Type": mime[extname(file)] ?? "application/octet-stream", "Cache-Control": "no-store" });
    res.end(await readFile(file));
  } catch (error) { res.writeHead(500); res.end(String(error)); }
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true });
const records = [];
const hash = text => createHash("sha256").update(text).digest("hex");
try {
  for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }, { width: 320, height: 664 }]) {
    const context = await browser.newContext({ viewport, deviceScaleFactor: 1, locale: "en-US", serviceWorkers: "block", reducedMotion: "reduce" });
    const intercepted = [];
    await context.route("**/*", async route => {
      const url = route.request().url();
      if (url.startsWith(origin + "/")) {
        if (new URL(url).pathname.startsWith("/api/")) {
          intercepted.push({ url: new URL(url).pathname, method: route.request().method() });
          if (phase === "navigation" && new URL(url).pathname === "/api/trpc/auth.me") {
            const result = { result: { data: { json: null } } };
            await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(new URL(url).searchParams.has("batch") ? [result] : result) });
          } else await route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ error: "not_authenticated" }) });
        } else await route.continue();
      } else {
        intercepted.push({ external: new URL(url).origin });
        await route.abort("blockedbyclient");
      }
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    const consoleErrors = [], pageErrors = [];
    page.on("console", message => { if (message.type() === "error") consoleErrors.push(message.text()); });
    page.on("pageerror", error => pageErrors.push(error.message));
    await page.goto(origin + "/privacy", { waitUntil: "networkidle" });
    await page.getByRole("heading", { name: "Know your rights.", exact: true }).waitFor();
    await page.evaluate(() => document.fonts.ready);
    const stem = `${phase}-${viewport.width}`;
    await page.screenshot({ path: resolve(output, stem + "-full.png"), fullPage: true, animations: "disabled" });
    const control = page.getByRole("link", { name: "Open privacy controls", exact: true });
    await control.scrollIntoViewIfNeeded();
    await page.screenshot({ path: resolve(output, stem + "-section09.png"), animations: "disabled" });
    const record = await page.evaluate(() => {
      const control = [...document.querySelectorAll("a")].find(a => a.textContent === "Open privacy controls");
      const bounds = control.getBoundingClientRect(), style = getComputedStyle(control);
      const article = document.querySelector("article");
      return {
        text: article.innerText,
        links: [...article.querySelectorAll("a")].map(a => ({ text: a.textContent, href: a.getAttribute("href") })),
        control: { tag: control.tagName, href: control.getAttribute("href"), testId: control.getAttribute("data-testid"), className: control.className, primary: control.hasAttribute("data-g-primary"), enclosingButton: Boolean(control.closest("button")), bounds: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height }, font: style.fontFamily, fontSize: style.fontSize, borderRadius: style.borderRadius, borderColor: style.borderColor },
        viewportWidth: innerWidth, documentWidth: document.documentElement.scrollWidth,
        sectionHeadings: [...document.querySelectorAll("article h2")].map(h => h.textContent),
      };
    });
    record.articleSha256 = hash(record.text);
    await writeFile(resolve(output, stem + "-article.txt"), record.text);
    await control.focus();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Shift+Tab");
    record.focus = await control.evaluate(element => ({ active: document.activeElement === element, focusVisible: element.matches(":focus-visible"), boxShadow: getComputedStyle(element).boxShadow, outline: getComputedStyle(element).outline }));
    await page.screenshot({ path: resolve(output, stem + "-focus.png"), animations: "disabled" });
    await page.keyboard.press("Enter");
    await page.waitForURL(url => url.pathname === "/settings");
    record.enterDestination = new URL(page.url()).pathname;
    if (phase === "navigation") {
      await page.getByRole("heading", { name: "Control your account.", exact: true }).waitFor();
      await page.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: "Privacy", exact: true }).click();
      const signIn = page.locator("[data-skipwait-screen=settings]").getByRole("link", { name: "Sign in", exact: true });
      await signIn.waitFor();
      record.signInHref = await signIn.getAttribute("href");
      await page.screenshot({ path: resolve(output, stem + "-guest-settings.png"), animations: "disabled" });
      await page.goto(origin + "/privacy", { waitUntil: "networkidle" });
      await page.getByRole("link", { name: "Open privacy controls", exact: true }).click();
      await page.getByRole("heading", { name: "Control your account.", exact: true }).waitFor();
      record.clickDestination = new URL(page.url()).pathname;
    }
    record.guestPageText = (await page.locator("body").innerText()).slice(0, 1800);
    record.consoleErrors = consoleErrors;
    record.pageErrors = pageErrors;
    record.intercepted = intercepted;
    records.push({ viewport, ...record });
    await context.close();
  }
  await writeFile(resolve(output, `${phase}-browser.json`), JSON.stringify({ phase, browser: await browser.version(), capturedAt: new Date().toISOString(), rendering: "production build and prerender, normal client entry, clean contexts, local unauthenticated APIs only", records }, null, 2));
  console.log(JSON.stringify(records.map(({ viewport, articleSha256, control, focus, enterDestination, documentWidth, consoleErrors, pageErrors }) => ({ viewport, articleSha256, control, focus, enterDestination, documentWidth, consoleErrors, pageErrors })), null, 2));
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
