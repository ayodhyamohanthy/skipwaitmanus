import { readFileSync } from "node:fs";
import path from "node:path";
import { JSDOM } from "jsdom";
import { ScriptTarget, transpileModule } from "typescript";
import { afterEach, describe, expect, it, vi } from "vitest";

// BOOT-no-wrong-snapshot: Pages serves the landing's prerendered HTML for every route that has no snapshot of its
// own. index.html's 2.5s failsafe used to reveal it while a slow phone was still downloading the app, so the
// landing page flashed before /requests, /sign-in and the rest. It now reveals only the page's own snapshot.

const TEMPLATE = readFileSync(path.resolve(__dirname, "../index.html"), "utf8");
const MAIN = readFileSync(path.resolve(__dirname, "main.tsx"), "utf8");
const revealStart = MAIN.indexOf("function revealWhenFontsReady()");
const revealEnd = MAIN.indexOf("void bootstrapSmoke", revealStart);
if (revealStart < 0 || revealEnd < 0) throw new Error("Missing app boot reveal functions");
// Execute the production reveal boundary without importing/mounting the whole application.
const REVEAL_SCRIPT = transpileModule(MAIN.slice(revealStart, revealEnd), {
  compilerOptions: { target: ScriptTarget.ES2022 },
}).outputText;
const flush = () => new Promise<void>(resolve => setImmediate(resolve));

function boot(url: string, canonical: string | null) {
  const html = canonical === null ? TEMPLATE.replace(/<link rel="canonical"[^>]*>/, "") : TEMPLATE.replace(/<link rel="canonical"[^>]*>/, `<link rel="canonical" href="${canonical}" />`);
  const dom = new JSDOM(html.replace(/<script type="module"[\s\S]*?<\/script>/g, ""), { url, runScripts: "dangerously" });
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
});

describe("font readiness after the app's first commit", () => {
  const windows: JSDOM[] = [];
  afterEach(() => { windows.splice(0).forEach(dom => dom.window.close()); });

  function appBoot(pathname: string, snapshot = '<main class="sw-landing">Snapshot</main>') {
    const dom = new JSDOM('<aside class="sw-landing"></aside><div id="root"></div>', {
      url: `https://skipwait.me${pathname}`, runScripts: "outside-only",
    });
    windows.push(dom);
    const win = dom.window;
    const root = win.document.getElementById("root");
    if (!root) throw new Error("Missing test app root");
    root.innerHTML = snapshot;
    win.document.documentElement.classList.add("sw-boot");
    const reveal = vi.fn(() => win.document.documentElement.classList.remove("sw-boot"));
    Object.defineProperty(win, "__swReveal", { value: reveal });
    let resolveFonts = () => {};
    let rejectFonts = (_error: Error) => {};
    const ready = new Promise<FontFace[]>((resolve, reject) => {
      resolveFonts = () => resolve([]);
      rejectFonts = reject;
    });
    const load = vi.fn((_font: string, _text?: string) => ready);
    Object.defineProperty(win.document, "fonts", { configurable: true, value: { load } });
    const frames: FrameRequestCallback[] = [];
    win.requestAnimationFrame = callback => { frames.push(callback); return frames.length; };
    const timers: { callback: () => void; delay: number }[] = [];
    Object.defineProperty(win, "setTimeout", { value: (callback: () => void, delay: number) => {
      timers.push({ callback, delay }); return timers.length;
    } });
    win.eval(`${REVEAL_SCRIPT}\nrevealAfterFirstCommit();`);
    return {
      win, reveal, load, timers, resolveFonts, rejectFonts,
      commit: async (markup: string) => { root.innerHTML = markup; await flush(); },
      paint: () => frames.shift()?.(0),
    };
  }

  it("waits for the committed landing's two font faces and two paint frames", async () => {
    const app = appBoot("/", "<p>Loading</p>");
    expect(app.load).not.toHaveBeenCalled();
    expect(app.reveal).not.toHaveBeenCalled();
    await app.commit('<main class="sw-landing">Landing</main>');
    expect(app.load.mock.calls.map(([font]) => font)).toEqual([
      '400 1em "SW Instrument Sans"', '500 1em "SW Instrument Sans"',
    ]);
    expect(app.reveal).not.toHaveBeenCalled();
    app.resolveFonts();
    await flush();
    expect(app.reveal).not.toHaveBeenCalled();
    app.paint();
    expect(app.reveal).not.toHaveBeenCalled();
    app.paint();
    expect(app.reveal).toHaveBeenCalledOnce();
    expect(app.win.document.documentElement.classList.contains("sw-boot")).toBe(false);
    await app.commit("<main>Another commit</main>");
    expect(app.load).toHaveBeenCalledTimes(2);
  });

  it.each(["/", "/requests"])("keeps all four global weights for a portal committed at %s", async pathname => {
    const app = appBoot(pathname);
    expect(app.load).not.toHaveBeenCalled();
    await app.commit("<main>Signed-in portal</main>");
    expect(app.load.mock.calls.map(([font]) => font)).toEqual([
      '400 1em "Instrument Sans"', '500 1em "Instrument Sans"',
      '600 1em "Instrument Sans"', '700 1em "Instrument Sans"',
    ]);
    // Neither the landing snapshot replaced by this commit nor an element outside #root selects its font.
    app.resolveFonts();
    await flush();
    app.paint();
    app.paint();
    expect(app.reveal).toHaveBeenCalledOnce();
  });

  it("retains the 1.8s font timeout when the selected faces never settle", async () => {
    const app = appBoot("/");
    await app.commit('<main class="sw-landing">Landing</main>');
    expect(app.reveal).not.toHaveBeenCalled();
    expect(app.timers.map(timer => timer.delay)).toEqual([1800]);
    app.timers[0]?.callback();
    await flush();
    app.paint();
    app.paint();
    expect(app.reveal).toHaveBeenCalledOnce();
  });

  it("still reveals after a font load rejects", async () => {
    const app = appBoot("/");
    await app.commit('<main class="sw-landing">Landing</main>');
    app.rejectFonts(new Error("Font unavailable"));
    await flush();
    app.paint();
    app.paint();
    expect(app.reveal).toHaveBeenCalledOnce();
  });

  it.each([undefined, {}])("reveals after commit when the Font Loading API is unavailable (%j)", async fonts => {
    const app = appBoot("/");
    Object.defineProperty(app.win.document, "fonts", { value: fonts });
    expect(app.reveal).not.toHaveBeenCalled();
    await app.commit('<main class="sw-landing">Landing</main>');
    expect(app.load).not.toHaveBeenCalled();
    expect(app.reveal).toHaveBeenCalledOnce();
  });
});
