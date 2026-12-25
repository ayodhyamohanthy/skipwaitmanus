// Signed-out browser regression only: no account, provider, database or writes.
import { expect, test } from "playwright/test";
import { writeFile } from "node:fs/promises";
import { createServer, type ViteDevServer } from "vite";

const ORIGIN = "http://127.0.0.1:3176";
const AUTH_WARNING = "[auth] VITE_WORKOS_CLIENT_ID is not set; falling back to server-session-only auth";
const ISOLATED_ENV_KEYS = ["VITE_WORKOS_CLIENT_ID", "VITE_SENTRY_DSN", "VITE_CLARITY_PROJECT_ID", "VITE_ANALYTICS_ENDPOINT", "VITE_ANALYTICS_WEBSITE_ID"] as const;
const originalEnv = new Map<string, string | undefined>();
let preview: ViteDevServer | undefined;
// Override device defaults from the regular e2e config too: PNG pixels = CSS pixels.
test.use({ deviceScaleFactor: 1, serviceWorkers: "block", reducedMotion: "reduce", storageState: { cookies: [], origins: [] } });
test.setTimeout(120_000);
test.beforeAll(async () => {
  for (const key of ISOLATED_ENV_KEYS) {
    originalEnv.set(key, process.env[key]);
    process.env[key] = "";
  }
  preview = await createServer({
    configFile: new URL("../vite.config.ts", import.meta.url).pathname,
    mode: "production",
    server: { host: "127.0.0.1", port: 3176, strictPort: true },
  });
  await preview.listen();
});
test.afterAll(async () => {
  try {
    await preview?.close();
  } finally {
    for (const [key, value] of originalEnv) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

for (const [width, height] of [[320, 568], [360, 640], [390, 664], [1280, 800]]) {
  test(`referrer overview fits ${width}x${height}`, async ({ page, context }, testInfo) => {
    await page.setViewportSize({ width, height });
    const unexpected: string[] = [];
    const errors: string[] = [];
    const consoleMessages: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => {
      consoleMessages.push(`${message.type()}: ${message.text()}`);
      if (["error", "warning"].includes(message.type()) && message.text() !== AUTH_WARNING) errors.push(message.text());
    });
    await context.route("**/*", async route => {
      const request = route.request();
      const url = new URL(request.url());
      const json = (body: object, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
      // Cloudflare Web Analytics beacon (client/index.html, 33f9eb080): an intentional production script, not
      // app traffic. Answer it locally so this signed-out regression stays hermetic and does not count it.
      if (url.origin === "https://static.cloudflareinsights.com" && url.pathname === "/beacon.min.js") {
        return route.fulfill({ status: 200, contentType: "text/javascript", body: "" });
      }
      if (url.origin !== ORIGIN) {
        unexpected.push(`Blocked external ${request.method()} ${url.origin}${url.pathname}`);
        return route.abort("blockedbyclient");
      }
      if (request.method() !== "GET") {
        unexpected.push(`${request.method()} ${url.pathname}`);
        return json({ error: "Read-only browser regression" }, 405);
      }
      if (!url.pathname.startsWith("/api/")) return route.continue();
      const procedures = url.pathname.startsWith("/api/trpc/") ? url.pathname.slice("/api/trpc/".length).split(",") : [];
      if (procedures.length && procedures.every(procedure => procedure === "auth.me")) {
        const replies = procedures.map(() => ({ result: { data: { json: null } } }));
        return json(url.searchParams.get("batch") === "1" ? replies : replies[0]);
      }
      // PERF-first-api-cold-start (D-1024): the shell starts the API container at parse time on a route with no
      // prefetch of its own. Session-free, reads nothing, writes nothing.
      if (url.pathname === "/api/health") return json({ ok: true });
      if (url.pathname === "/api/auth/device-auto-prompt/availability") return json({ enabled: false });
      // Released D-408: the signed-out referrer dialog probes its public passkey availability.
      if (url.pathname === "/api/auth/passkey/referrer/availability") return json({ enabled: false });
      unexpected.push(`${request.method()} ${url.pathname}`);
      return json({ error: "Unregistered synthetic read" }, 501);
    });
    await page.goto(`${ORIGIN}/referrer`);
    const main = page.locator("main[data-skipwait-screen]");
    await expect(main.getByRole("heading", { name: "Getting referral requests in your DMs? Send them your SkipWait link.", exact: true })).toBeVisible();
    // D-973: signed-out /referrer opens no sign-in dialog; its next step goes through the door.
    // CONSENT-shell-mount: the cookie notice is mounted once above every route in App.tsx, so the one dialog this page
    // carries is that notice - not a sign-in dialog. This page had no notice before the mount moved.
    const dialogs = page.getByRole("dialog");
    await expect(dialogs).toHaveCount(1);
    await expect(dialogs.first()).toHaveAttribute("aria-label", /^Cookie (choices|notice)$/);
    await expect(page.getByRole("dialog", { name: /sign in|sign-in|log in/i })).toHaveCount(0);
    await expect(main.getByRole("link", { name: "Preview incoming referral requests", exact: true })).toHaveAttribute("href", "/refer?returnTo=%2Freferrer");
    await expect(main.getByRole("link", { name: "Set up as a referrer", exact: true })).toHaveAttribute("href", "/refer?returnTo=%2Freferrer");
    await page.evaluate(() => document.fonts.ready);
    const geometry = await page.evaluate(() => {
      const main = document.querySelector<HTMLElement>("main[data-skipwait-screen]");
      const grid = main?.querySelector<HTMLElement>(":scope > div > section, :scope > section");
      const card = main?.querySelector<HTMLElement>('section[aria-labelledby="goal-next-step-heading"]');
      const button = card?.querySelector<HTMLElement>("[data-g-primary]");
      const list = grid?.querySelector<HTMLElement>("ul");
      if (!main || !grid || !card || !button || !list) throw new Error("Referrer overview geometry target missing");
      const rect = (value: DOMRect) => ({ left: value.left, right: value.right, top: value.top, bottom: value.bottom, width: value.width, height: value.height });
      const measure = (element: Element) => {
        const box = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return {
          ...rect(box), clientWidth: element.clientWidth, scrollWidth: element.scrollWidth,
          content: { left: box.left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft), right: box.right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight) },
          padding: { left: style.paddingLeft, right: style.paddingRight },
          font: { family: style.fontFamily, size: style.fontSize, weight: style.fontWeight, lineHeight: style.lineHeight },
          overflowX: style.overflowX, overflowY: style.overflowY, whiteSpace: style.whiteSpace,
        };
      };
      const walker = document.createTreeWalker(button, NodeFilter.SHOW_TEXT);
      const label = [];
      while (walker.nextNode()) {
        if (!walker.currentNode.textContent?.trim() || walker.currentNode.parentElement?.closest("svg")) continue;
        const range = document.createRange();
        range.selectNodeContents(walker.currentNode);
        label.push(...Array.from(range.getClientRects(), rect));
      }
      const icon = button.querySelector("svg");
      if (!icon) throw new Error("Preview arrow missing");
      return {
        viewport: { width: innerWidth, height: innerHeight }, fontsLoaded: document.fonts.check('14px "Instrument Sans"'),
        root: measure(document.documentElement), body: measure(document.body), main: measure(main), grid: measure(grid),
        card: measure(card), reassuranceList: measure(list), rows: Array.from(list.children, measure),
        button: measure(button), label, icon: measure(icon),
        ancestors: [button.parentElement, card.parentElement].filter(element => element !== null).map(measure),
      };
    });
    const fullPagePng = await page.screenshot({ path: testInfo.outputPath(`referrer-${width}x${height}.png`), fullPage: true });
    expect.soft(fullPagePng.readUInt32BE(16), "Full-page PNG width equals viewport").toBe(width);
    await writeFile(testInfo.outputPath(`geometry-${width}.json`), JSON.stringify({ geometry, unexpected, errors, consoleMessages }, null, 2));
    const within = (name: string, inner: { left: number; right: number }, outer: { left: number; right: number }) => {
      expect.soft(inner.left, `${name} left`).toBeGreaterThanOrEqual(outer.left - 1);
      expect.soft(inner.right, `${name} right`).toBeLessThanOrEqual(outer.right + 1);
    };
    for (const [name, box] of [["root", geometry.root], ["body", geometry.body]] as const) {
      expect.soft(box.scrollWidth, `${name} scroll width`).toBeLessThanOrEqual(width + 1);
      within(name, box, { left: 0, right: width });
    }
    for (const [index, box] of [geometry.grid, geometry.card, geometry.reassuranceList, ...geometry.rows].entries()) {
      within(`overview ${index} in main`, box, geometry.main.content);
      within(`overview ${index} in viewport`, box, { left: 0, right: width });
    }
    within("preview in card content", geometry.button, geometry.card.content);
    for (const [index, box] of [...geometry.label, geometry.icon].entries()) {
      within(`preview content ${index}`, box, geometry.button.content);
      expect.soft(box.top, `preview content ${index} top`).toBeGreaterThanOrEqual(geometry.button.top);
      expect.soft(box.bottom, `preview content ${index} bottom`).toBeLessThanOrEqual(geometry.button.bottom);
    }
    expect.soft(geometry.label.length).toBeGreaterThan(0);
    expect.soft(geometry.icon.width).toBe(16);
    expect.soft(geometry.icon.height).toBe(16);
    expect.soft(geometry.fontsLoaded).toBe(true);
    for (const box of [geometry.root, geometry.body, geometry.main, geometry.grid, geometry.card, geometry.reassuranceList, ...geometry.rows, ...geometry.ancestors, geometry.button]) {
      expect.soft(["hidden", "clip"], "No overflow-masking repair").not.toContain(box.overflowX);
    }
    await expect.soft(main.locator("[data-g-primary]")).toHaveCount(1);
    const preview = main.getByRole("link", { name: "Preview incoming referral requests", exact: true });
    await preview.scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath(`referrer-preview-${width}x${height}.png`), fullPage: false });
    await preview.click();
    await expect(page).toHaveURL(`${ORIGIN}/refer?returnTo=%2Freferrer`);
    await expect(page.getByText("Does your company let you refer someone you haven’t worked with?")).toBeVisible();
    const commit = page.getByTestId("refer-commit");
    await expect(commit).toHaveAttribute("href", "/sign-in?intent=referrer&returnTo=%2Freferrer");
    await commit.click();
    await expect(page).toHaveURL(`${ORIGIN}/sign-in?intent=referrer&returnTo=%2Freferrer`);
    // D-030/D-494: the work-email account only — code first, password fallback, never social.
    // Phone uses the compact form ("Work email"); desktop uses the full form ("Company email").
    const emailField = page.getByLabel(/^(Work email|Company email)$/);
    await expect(emailField).toHaveAttribute("type", "email");
    await expect(page.locator('input[type="password"]')).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Google|Microsoft|GitHub|LinkedIn|Slack/i })).toHaveCount(0);
    await expect(page.getByRole("link", { name: /Google|Microsoft|GitHub|LinkedIn|Slack/i })).toHaveCount(0);
    await page.getByRole("button", { name: "Sign in with password instead" }).click();
    await expect(page.getByLabel("Password")).toBeVisible();
    await expect(page.getByLabel(/^(Work email|Company email)$/)).toBeVisible();
    await page.goto(`${ORIGIN}/referrer`);
    await page.reload();
    // CONSENT-shell-mount: the cookie notice is mounted once above every route, so the one dialog this page carries
    // after a reload is that notice - not a sign-in dialog, which is what this line used to assert by counting zero.
    const afterReload = page.getByRole("dialog");
    await expect(afterReload).toHaveCount(1);
    await expect(afterReload.first()).toHaveAttribute("aria-label", /^Cookie (choices|notice)$/);
    await expect(main.getByRole("link", { name: "Set up as a referrer", exact: true })).toHaveAttribute("href", "/refer?returnTo=%2Freferrer");
    await writeFile(testInfo.outputPath(`activity-${width}.json`), JSON.stringify({ unexpected, errors, consoleMessages }, null, 2));
    expect(unexpected).toEqual([]);
    expect(errors).toEqual([]);
  });
}
