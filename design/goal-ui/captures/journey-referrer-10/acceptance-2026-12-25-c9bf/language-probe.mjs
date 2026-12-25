// JOURNEY-referrer-10 (D-462) supported-language evidence probe, 25 Dec 2026.
// Opens the signed-out referrer entry screens on the canonical site with device
// locales es-ES, pt-BR, hi-IN and en-US at 390 and 1280, and records what the
// page actually renders: <html lang>, h1, whether any language picker or
// language suggestion is present, and horizontal overflow. Read-only: no
// sign-in, no writes, no form submission. The app currently wires only English
// (UNTRANSLATED_UI_LANGUAGES = ["es", "pt"] in client/src/lib/i18nStore.ts), so
// the expected result is English on every row with no picker or consent line.
//
// Run from the repository root with Node 22:
//   PATH="$HOME/.local/node22/bin:$PATH" node \
//     design/goal-ui/captures/journey-referrer-10/acceptance-2026-12-25-c9bf/language-probe.mjs
import { chromium } from "playwright";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const ORIGIN = "https://skipwait.me";
const OUT = process.argv[2] ?? path.dirname(new URL(import.meta.url).pathname);
await mkdir(OUT, { recursive: true });
const capturedAt = new Date().toISOString();

const locales = ["es-ES", "pt-BR", "hi-IN", "en-US"];
const routes = ["/sign-in?intent=referrer", "/refer"];
const viewports = [{ width: 390, height: 844 }, { width: 1280, height: 900 }];
const shotOf = (locale, width) => (locale === "es-ES" && width === 390) || (locale === "pt-BR" && width === 1280) || (locale === "hi-IN" && width === 390);

const browser = await chromium.launch();
const results = [];
for (const locale of locales) {
  for (const viewport of viewports) {
    const context = await browser.newContext({ locale, viewport });
    const page = await context.newPage();
    for (const route of routes) {
      const row = { locale, width: viewport.width, route };
      try {
        const response = await page.goto(ORIGIN + route, { waitUntil: "load", timeout: 60000 });
        await page.waitForSelector("h1", { timeout: 30000 }).catch(() => {});
        await page.waitForTimeout(1200);
        row.status = response ? response.status() : null;
        row.finalUrl = page.url();
        Object.assign(row, await page.evaluate(() => {
          const select = document.querySelector('select[aria-label="Language"]');
          const consent = document.querySelector('[role="region"][aria-label="Language suggestion"]');
          return {
            pageBuildCommit: document.querySelector('meta[name="git-commit"]')?.getAttribute("content") ?? null,
            htmlLang: document.documentElement.lang,
            navigatorLanguage: navigator.language,
            h1: document.querySelector("h1")?.textContent?.trim() ?? null,
            languageSelect: Boolean(select),
            consentRegion: Boolean(consent),
            horizontalOverflow: document.documentElement.scrollWidth > window.innerWidth,
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
            bodyStart: (document.body.innerText || "").trim().slice(0, 400),
          };
        }));
        if (route === "/sign-in?intent=referrer" && shotOf(locale, viewport.width)) {
          const shot = `language-${locale}-${viewport.width}.png`;
          await page.screenshot({ path: path.join(OUT, shot), fullPage: false });
          row.screenshot = shot;
        }
      } catch (error) {
        row.error = String(error?.message ?? error);
      }
      results.push(row);
    }
    await context.close();
  }
}
await browser.close();
await writeFile(path.join(OUT, "language-probe.json"), JSON.stringify({ origin: ORIGIN, capturedAt, results }, null, 2) + "\n");
for (const r of results) {
  console.log(r.locale, r.width, r.route, r.status, r.pageBuildCommit, r.htmlLang, r.navigatorLanguage, JSON.stringify((r.h1 ?? "").slice(0, 45)), r.languageSelect, r.consentRegion, r.horizontalOverflow, r.error ?? "");
}
