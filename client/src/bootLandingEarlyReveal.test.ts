import { readFileSync } from "node:fs";
import path from "node:path";
import { JSDOM } from "jsdom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { inlineScriptString, landingEarlyRevealScript, landingSnapshot } from "../../scripts/prerender-public-pages";
import { SIGNED_IN_HINT_KEY } from "./lib/signedInHint";

// BUG-1989: on a slow phone the landing stayed hidden until the whole app bundle had downloaded, parsed and
// committed (about 4 s on the live check's slow-4G profile), although the prerendered landing is a working
// page with a real GET search form. A signed-out device now sees that snapshot as soon as the brand font is
// ready; a device where someone signed in keeps the old order (D-414 rule 2), and any other route served the
// landing's HTML still never shows it (BOOT-no-wrong-snapshot).

type BootWindow = Window & { __swLandingEarly?: boolean; __swReveal?: () => void };
const TEMPLATE = readFileSync(path.resolve(__dirname, "../index.html"), "utf8");
const windows: JSDOM[] = [];
afterEach(() => { windows.splice(0).forEach(dom => dom.window.close()); });

/** The built landing page: the shell template with the prerendered snapshot inside #root, scripts run. */
function boot(url: string, signedInHint: boolean, loadFonts?: (font: string) => Promise<FontFace[]>, configure?: (window: Window) => void): BootWindow {
  const html = TEMPLATE
    .replace(/<script type="module"[\s\S]*?<\/script>/g, "")
    .replace('<div id="root"></div>', `<div id="root">${landingSnapshot([])}</div>`);
  const dom = new JSDOM(html, {
    url,
    runScripts: "dangerously",
    pretendToBeVisual: true,
    beforeParse(window: Window) {
      if (signedInHint) window.localStorage.setItem(SIGNED_IN_HINT_KEY, "1");
      if (loadFonts) Object.defineProperty(window.document, "fonts", { value: { load: loadFonts } });
      configure?.(window);
    },
  });
  windows.push(dom);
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

  it("loads exactly the two self-hosted landing font weights before revealing", async () => {
    const loadFonts = vi.fn((_font: string) => Promise.resolve<FontFace[]>([]));
    const win = boot("https://skipwait.me/", false, loadFonts);
    expect(loadFonts.mock.calls.map(call => call[0])).toEqual(['400 1em "SW Instrument Sans"', '500 1em "SW Instrument Sans"']);
    await settle();
    expect(win.document.documentElement.classList.contains("sw-boot")).toBe(false);
  });

  it("still reveals when a font request rejects", async () => {
    const win = boot("https://skipwait.me/", false, () => Promise.reject(new Error("Font unavailable")));
    await settle();
    expect(win.document.documentElement.classList.contains("sw-boot")).toBe(false);
    expect(win.__swLandingEarly).toBe(true);
  });

  it("keeps the 1800ms cap for stalled fonts and reveals only once", () => {
    const timers = new Map<number, () => void>();
    const win = boot("https://skipwait.me/", false, () => new Promise<FontFace[]>(() => {}), target => {
      vi.spyOn(target, "setTimeout").mockImplementation((callback, delay) => {
        if (typeof callback !== "function") throw new Error("Expected a timer callback");
        timers.set(delay ?? 0, () => callback());
        return 1;
      });
      vi.spyOn(target, "requestAnimationFrame").mockImplementation(callback => { callback(0); return 1; });
    });
    const reveal = vi.spyOn(win, "__swReveal");
    expect(win.document.documentElement.classList.contains("sw-boot")).toBe(true);
    const fallback = timers.get(1800);
    if (!fallback) throw new Error("Missing the 1800ms font fallback");
    fallback();
    fallback();
    expect(reveal).toHaveBeenCalledTimes(1);
    expect(win.document.documentElement.classList.contains("sw-boot")).toBe(false);
  });

  it("does not reveal early or request fonts when storage is blocked", async () => {
    const loadFonts = vi.fn(() => Promise.resolve<FontFace[]>([]));
    const win = boot("https://skipwait.me/", false, loadFonts, target => {
      Object.defineProperty(target, "localStorage", { get() { throw new Error("Storage blocked"); } });
    });
    await settle();
    expect(win.__swLandingEarly).toBeUndefined();
    expect(win.document.documentElement.classList.contains("sw-boot")).toBe(true);
    expect(loadFonts).not.toHaveBeenCalled();
  });

  it("keeps the landing hidden on a device where someone is signed in, so they never see it flash", async () => {
    const loadFonts = vi.fn(() => Promise.resolve<FontFace[]>([]));
    const win = boot("https://skipwait.me/", true, loadFonts);
    await settle();
    expect(win.document.documentElement.classList.contains("sw-boot")).toBe(true);
    expect(win.__swLandingEarly).toBeUndefined();
    expect(loadFonts).not.toHaveBeenCalled();
  });

  it("never reveals the landing early on another page that was served the landing's HTML", async () => {
    const loadFonts = vi.fn(() => Promise.resolve<FontFace[]>([]));
    const win = boot("https://skipwait.me/requests", false, loadFonts);
    await settle();
    expect(win.document.documentElement.classList.contains("sw-boot")).toBe(true);
    expect(win.__swLandingEarly).toBeUndefined();
    expect(loadFonts).not.toHaveBeenCalled();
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
    windows.push(dom);
    await settle();
    const win = dom.window as BootWindow;
    expect(win.document.querySelectorAll("#root script")).toHaveLength(1);
    expect(win.document.getElementById("after")?.textContent).toBe("after");
    // The hostile key was read back intact, so the device counts as signed in and stays hidden.
    expect(win.__swLandingEarly).toBeUndefined();
    expect(win.document.documentElement.classList.contains("sw-boot")).toBe(true);
  });
});
