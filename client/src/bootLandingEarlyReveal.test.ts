import { readFileSync } from "node:fs";
import path from "node:path";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { inlineScriptString, landingEarlyRevealScript, landingIsland, landingSnapshot } from "../../scripts/prerender-public-pages";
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
    .replace('<div id="root"></div>', `<div id="root">${landingSnapshot([])}</div>`)
    .replace('<div id="sw-hero-island" data-sw-island="hero" data-sw-island-canonical="/"></div>',
      `<div id="sw-hero-island" data-sw-island="hero" data-sw-island-canonical="/">${landingIsland()}</div>`);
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
    expect(win.document.querySelector('#sw-hero-island [data-g-primary="true"]')).not.toBeNull();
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

  it("waits for the landing's own SW Instrument Sans weights, not the app's Instrument Sans weights", () => {
    // PERF-phone-budget-2500-next: the landing renders in SW Instrument Sans (the two preloaded
    // /brand/landing/fonts files); waiting for the app's four Instrument Sans weights cost 67 KB on a slow phone.
    const script = landingEarlyRevealScript();
    expect(script).toContain('fonts.load(w+\' 1em "SW Instrument Sans"\'');
    expect(script).toContain('["400","500"].map');
    expect(script).not.toContain('"Instrument Sans"');
  });
});

// CodeQL js/bad-code-sanitization on PR #2047: a value written into an inline <script> must not be able to end
// the script element or the string, whatever it holds. The key is a constant today; the serializer is tested
// with hostile input so a future change cannot reopen the hole.
describe("inline script serialization (BUG-1989)", () => {
  const hostile = "</script><script>alert(1)</script><!-- \u2028\u2029 \"' /";

  it("escapes every character that could end the script element or the string", () => {
    const literal = inlineScriptString(hostile);
    expect(literal).not.toMatch(/[<>\u2028\u2029]/);
    expect(literal).not.toContain("</");
    expect(JSON.parse(literal)).toBe(hostile);
  });

  it("keeps the early-reveal script one closed element that reads exactly the key it was given", async () => {
    const script = landingEarlyRevealScript(hostile);
    expect(script.match(/<\/script/gi)).toHaveLength(1);
    expect(script.endsWith("</script>")).toBe(true);
    const html = TEMPLATE
      .replace(/<script type="module"[\s\S]*?<\/script>/g, "")
      .replace('<div id="root"></div>', `<div id="root">${script}<p id="after">after</p></div>`);
    const dom = new JSDOM(html, {
      url: "https://skipwait.me/",
      runScripts: "dangerously",
      pretendToBeVisual: true,
      beforeParse(window: Window) { window.localStorage.setItem(hostile, "1"); },
    });
    await settle();
    const win = dom.window as BootWindow;
    expect(win.document.querySelectorAll("#root script")).toHaveLength(1);
    expect(win.document.getElementById("after")?.textContent).toBe("after");
    // The hostile key was read back intact, so the device counts as signed in and stays hidden.
    expect(win.__swLandingEarly).toBeUndefined();
    expect(win.document.documentElement.classList.contains("sw-boot")).toBe(true);
  });
});
