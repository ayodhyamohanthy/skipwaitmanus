// @vitest-environment jsdom
// FIRSTVISIT-speed-a11y (§2.28): global skip link and early first paint for prerendered pages and shells.
import { readFileSync } from "node:fs";
import path from "node:path";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../../..");
const TEMPLATE = readFileSync(path.join(ROOT, "index.html"), "utf8");
const CSS = readFileSync(path.join(ROOT, "src/index.css"), "utf8");

type BootWindow = Window & { __swLandingEarly?: boolean };

function boot(options: { url: string; canonical?: string; snapshot?: string; signedIn?: boolean }) {
  let html = TEMPLATE
    .replace(/<script type="module"[\s\S]*?<\/script>/g, "")
    .replace('<div id="root"></div>', `<div id="root">${options.snapshot ?? ""}</div>`);
  if (options.canonical !== undefined) {
    html = html.replace(/<link rel="canonical"[^>]*>/, options.canonical === null ? "" : `<link rel="canonical" href="${options.canonical}" />`);
  }
  const dom = new JSDOM(html, {
    url: options.url,
    runScripts: "dangerously",
    pretendToBeVisual: true,
    beforeParse(window: Window) {
      if (options.signedIn) window.localStorage.setItem("sw-signed-in", "1");
    },
  });
  return dom.window as BootWindow;
}

const settle = () => new Promise(resolve => setTimeout(resolve, 180));

describe("skip link and static shell markup", () => {
  it("puts one skip link before the app and the static shell, targeting the main landmark", () => {
    expect(TEMPLATE).toMatch(/<a[^>]*id="sw-skip-link"[^>]*href="#main-content"[^>]*>Skip to main content<\/a>/);
    expect(TEMPLATE).toContain('id="sw-static-shell"');
    expect(CSS).toContain(".sw-skip-link");
    expect(CSS).toContain("#sw-static-shell");
    const dom = new JSDOM(TEMPLATE.replace(/<script type="module"[\s\S]*?<\/script>/g, ""), { url: "https://skipwait.me/" });
    const skip = dom.window.document.getElementById("sw-skip-link");
    const firstFocusable = dom.window.document.body.querySelector('a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])');
    expect(skip).not.toBeNull();
    expect(firstFocusable).toBe(skip);
  });

  it("moves keyboard focus to the page's main content", async () => {
    const win = boot({ url: "https://skipwait.me/requests", canonical: "https://skipwait.me/requests", snapshot: "<main><h1>Requests</h1><button type=\"button\">Review</button></main>" });
    await settle();
    const skip = win.document.getElementById("sw-skip-link") as HTMLAnchorElement;
    skip.click();
    const main = win.document.querySelector("main");
    expect(win.document.activeElement).toBe(main);
    expect(main?.getAttribute("tabindex")).toBe("-1");
  });
});

describe("first paint before React mounts", () => {
  it("reveals a non-landing prerendered snapshot early, without waiting for the app bundle", async () => {
    const win = boot({ url: "https://skipwait.me/plans", canonical: "https://skipwait.me/plans", snapshot: '<main data-skipwait-snapshot="plans"><h1>Plans and prices.</h1></main>' });
    await settle();
    expect(win.document.documentElement.classList.contains("sw-boot")).toBe(false);
  });

  it("shows the neutral static shell on a bare route shell while the app bundle loads", async () => {
    const win = boot({ url: "https://skipwait.me/sign-in", canonical: "https://skipwait.me/" });
    await settle();
    expect(win.document.documentElement.classList.contains("sw-static-shell-visible")).toBe(true);
    expect(win.document.documentElement.classList.contains("sw-boot")).toBe(true);
  });

  it("shows the static shell, never the landing snapshot, on a fallback route served the landing HTML", async () => {
    const win = boot({ url: "https://skipwait.me/ask", canonical: "https://skipwait.me/", snapshot: '<div data-skipwait-snapshot="landing"><h1>Landing</h1></div>' });
    await settle();
    expect(win.document.documentElement.classList.contains("sw-static-shell-visible")).toBe(true);
    expect(win.document.documentElement.classList.contains("sw-boot")).toBe(true);
  });

  it("shows the neutral static shell for a signed-in visit to the landing, keeping the landing hidden", async () => {
    const win = boot({ url: "https://skipwait.me/", canonical: "https://skipwait.me/", snapshot: '<div data-skipwait-snapshot="landing"><h1>Landing</h1></div>', signedIn: true });
    await settle();
    expect(win.document.documentElement.classList.contains("sw-static-shell-visible")).toBe(true);
    expect(win.document.documentElement.classList.contains("sw-boot")).toBe(true);
    expect(win.__swLandingEarly).toBeUndefined();
  });
});
