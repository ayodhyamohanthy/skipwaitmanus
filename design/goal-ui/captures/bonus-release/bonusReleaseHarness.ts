import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { BrowserContext, Locator, Page } from "playwright/test";
import { createServer, type ViteDevServer } from "vite";
import { z } from "zod";
import { expect } from "../../../../e2e/fixtures";

export const ORIGIN = "http://127.0.0.1:4382";
const root = fileURLToPath(new URL("../../../../", import.meta.url));
const captures = fileURLToPath(new URL("./", import.meta.url));
let preview: ViteDevServer | undefined;
let envDir: string | undefined;

export async function startPreview(): Promise<void> {
  const privateRoot = join(tmpdir(), "opencode", "bonus-release-82ea");
  mkdirSync(privateRoot, { recursive: true, mode: 0o700 });
  envDir = mkdtempSync(join(privateRoot, "env-"));
  preview = await createServer({
    configFile: join(root, "vite.config.ts"), mode: "production", envDir,
    define: {
      "import.meta.env.VITE_BONUS_PAGES": JSON.stringify("true"),
      "import.meta.env.VITE_WORKOS_CLIENT_ID": JSON.stringify(""),
      "import.meta.env.VITE_APP_ID": JSON.stringify("skipwait"),
      "import.meta.env.VITE_CLARITY_PROJECT_ID": JSON.stringify(""),
      "import.meta.env.VITE_SENTRY_DSN": JSON.stringify(""),
      "import.meta.env.VITE_ANALYTICS_ENDPOINT": JSON.stringify(""),
      "import.meta.env.VITE_ANALYTICS_WEBSITE_ID": JSON.stringify(""),
    },
    server: { host: "127.0.0.1", port: 4382, strictPort: true, open: false,
      proxy: { "/api": { target: "http://127.0.0.1:3182", changeOrigin: false } } },
  });
  await preview.listen();
}

export async function stopPreview(): Promise<void> {
  try { await preview?.close(); }
  finally { if (envDir) rmSync(envDir, { recursive: true }); }
}

export async function signInAdmin(context: BrowserContext): Promise<void> {
  const seed = z.object({ accounts: z.record(z.string(), z.string()) })
    .parse(JSON.parse(readFileSync(join(root, "e2e/.auth/seed.json"), "utf8")));
  const cookie = seed.accounts["qa.admin@example.com"];
  if (!cookie) throw new Error("The existing E2E server must seed the administrator session");
  await context.addCookies([{ name: "app_session_id", value: cookie, url: ORIGIN }]);
}

export async function isolate(context: BrowserContext): Promise<void> {
  await context.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== ORIGIN) return route.abort("blockedbyclient");
    // These optional searches can contact providers on the server; the bonus journey needs none.
    if (/^\/api\/(?:search(?:\/|$)|companies\/search$|discovered-companies\/jobs|careers-site|job-link\/preview)/.test(url.pathname)) {
      return route.abort("blockedbyclient");
    }
    if (request.method() !== "GET" && /^\/api\/(?:auth\/|chargebee\/|payments?\/)/.test(url.pathname)) {
      throw new Error(`Unexpected provider mutation: ${url.pathname}`);
    }
    return route.continue();
  });
  await context.routeWebSocket(/.*/, socket => {
    if (new URL(socket.url()).host === new URL(ORIGIN).host) socket.connectToServer();
    else socket.close();
  });
}

export async function openCompany(page: Page, slug: string, name: string): Promise<void> {
  const read = page.waitForResponse(response => new URL(response.url()).pathname === "/api/company-bonuses");
  await page.goto(`/explore/${slug}`);
  expect((await read).status()).toBe(200);
  await expect(page.getByRole("heading", { name: `Get referred at ${name}.`, exact: true })).toBeVisible();
}

export async function capture(page: Page, name: string, width: number, target?: Locator): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "No horizontal page overflow").toBe(true);
  const surface = target ?? page.locator('[data-skipwait-screen="explore-company"]');
  await expect(surface).toBeVisible();
  await surface.screenshot({ path: join(captures, `${name}-${width}.png`), animations: "disabled" });
}
