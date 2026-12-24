import { readFileSync } from "node:fs";
import path from "node:path";
import { JSDOM } from "jsdom";
import { afterEach, describe, expect, it, vi } from "vitest";

// BOOT-no-wrong-snapshot: Pages serves the landing's prerendered HTML for every route that has no snapshot of its
// own. index.html's 2.5s failsafe used to reveal it while a slow phone was still downloading the app, so the
// landing page flashed before /requests, /sign-in and the rest. It now reveals only the page's own snapshot.

const TEMPLATE = readFileSync(path.resolve(__dirname, "../index.html"), "utf8");

function boot(url: string, canonical: string | null, nowMs?: number) {
  const html = canonical === null ? TEMPLATE.replace(/<link rel="canonical"[^>]*>/, "") : TEMPLATE.replace(/<link rel="canonical"[^>]*>/, `<link rel="canonical" href="${canonical}" />`);
  const dom = new JSDOM(html.replace(/<script type="module"[\s\S]*?<\/script>/g, ""), {
    url,
    runScripts: "dangerously",
    beforeParse(window: Window) { if (nowMs !== undefined) window.performance.now = () => nowMs; },
  });
  return dom.window.document.documentElement;
}

describe("boot snapshot reveal (BOOT-no-wrong-snapshot)", () => {
  afterEach(() => vi.useRealTimers());

  it("still has a canonical link in the template to compare against", () => {
    expect(TEMPLATE).toMatch(/<link rel="canonical" href="https:\/\/skipwait\.me\/" \/>/);
  });

  it("reveals the landing snapshot at 2.5s on the landing page itself", async () => {
    const root = boot("https://skipwait.me/", "https://skipwait.me/");
    expect(root.classList.contains("sw-boot")).toBe(true);
    await new Promise(resolve => setTimeout(resolve, 2700));
    expect(root.classList.contains("sw-boot")).toBe(false);
  }, 10_000);

  it("reveals a page's own snapshot, trailing slash or not", async () => {
    const root = boot("https://skipwait.me/jobs/", "https://skipwait.me/jobs");
    await new Promise(resolve => setTimeout(resolve, 2700));
    expect(root.classList.contains("sw-boot")).toBe(false);
  }, 10_000);

  it("keeps the landing snapshot hidden at 2.5s on another page, so it never flashes before that page", async () => {
    const root = boot("https://skipwait.me/requests", "https://skipwait.me/");
    await new Promise(resolve => setTimeout(resolve, 2700));
    expect(root.classList.contains("sw-boot")).toBe(true);
  }, 10_000);

  it("keeps the old behaviour when no canonical link is present", async () => {
    const root = boot("https://skipwait.me/requests", null);
    await new Promise(resolve => setTimeout(resolve, 2700));
    expect(root.classList.contains("sw-boot")).toBe(false);
  }, 10_000);

  it("measures the 2.5s failsafe from navigation start when a blocking stylesheet delayed the boot script (Refs #2879)", async () => {
    // The inline script runs after a slow stylesheet at ~3s navigation time: the remaining delay is zero,
    // so the page's own snapshot is shown at once instead of staying blank until 5.5s.
    const root = boot("https://skipwait.me/explore/wipro", "https://skipwait.me/explore/wipro", 3000);
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(root.classList.contains("sw-boot")).toBe(false);
  });

  it("still waits until 2.5s from navigation start when the boot script runs immediately", async () => {
    const root = boot("https://skipwait.me/explore/wipro", "https://skipwait.me/explore/wipro", 0);
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(root.classList.contains("sw-boot")).toBe(true);
    await new Promise(resolve => setTimeout(resolve, 2650));
    expect(root.classList.contains("sw-boot")).toBe(false);
  }, 10_000);
});
