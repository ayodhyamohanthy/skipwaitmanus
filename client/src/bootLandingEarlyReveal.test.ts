import { readFileSync } from "node:fs";
import path from "node:path";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { landingSnapshot } from "../../scripts/prerender-public-pages";
import { SIGNED_IN_HINT_KEY } from "./lib/signedInHint";

// BUG-1989: on a slow phone the landing stayed hidden until the whole app bundle had downloaded, parsed and
// committed (about 4 s on the live check's slow-4G profile), although the prerendered landing is a working
// page with a real GET search form. A signed-out device now sees that snapshot as soon as the brand font is
// ready; a device where someone signed in keeps the old order (D-414 rule 2), and any other route served the
// landing's HTML still never shows it (BOOT-no-wrong-snapshot).

type BootWindow = Window & { __swLandingEarly?: boolean };
const TEMPLATE = readFileSync(path.resolve(__dirname, "../index.html"), "utf8");

/** The built landing page: the shell template with the prerendered snapshot inside #root, scripts run. */
function boot(url: string, signedInHint: boolean): BootWindow {
  const html = TEMPLATE
    .replace(/<script type="module"[\s\S]*?<\/script>/g, "")
    .replace('<div id="root"></div>', `<div id="root">${landingSnapshot([])}</div>`);
  const dom = new JSDOM(html, {
    url,
    runScripts: "dangerously",
    pretendToBeVisual: true,
    beforeParse(window: Window) { if (signedInHint) window.localStorage.setItem(SIGNED_IN_HINT_KEY, "1"); },
  });
  return dom.window;
}
const settle = () => new Promise(resolve => setTimeout(resolve, 150));

describe("landing snapshot early reveal (BUG-1989)", () => {
  it("shows a signed-out visitor the landing at once instead of waiting for the app bundle", async () => {
    const win = boot("https://skipwait.me/", false);
    await settle();
    expect(win.document.documentElement.classList.contains("sw-boot")).toBe(false);
    expect(win.__swLandingEarly).toBe(true);
    expect(win.document.querySelector('#root [data-g-primary="true"]')).not.toBeNull();
  });

  it("keeps the landing hidden on a device where someone is signed in, so they never see it flash", async () => {
    const win = boot("https://skipwait.me/", true);
    await settle();
    expect(win.document.documentElement.classList.contains("sw-boot")).toBe(true);
    expect(win.__swLandingEarly).toBeUndefined();
  });

  it("never reveals the landing early on another page that was served the landing's HTML", async () => {
    const win = boot("https://skipwait.me/requests", false);
    await settle();
    expect(win.document.documentElement.classList.contains("sw-boot")).toBe(true);
    expect(win.__swLandingEarly).toBeUndefined();
  });
});
