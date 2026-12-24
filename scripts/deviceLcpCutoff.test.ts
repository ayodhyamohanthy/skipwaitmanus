import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { installPerformanceObservers } from "../e2e/devices/measure";

// BUG-5249: on a real iPhone (WebKit) the device journey's LCP kept updating after its own scripted taps, so
// `/explore` read 17-25 s on the ask composer's paragraph, which only exists after "Request a referral" is tapped.
// The spec stops LCP at the first input; Chromium does it itself, so the observer has to do it for WebKit.

type Entry = { startTime: number; element?: { tagName: string; textContent: string } | null; url?: string };
type Page = {
  __lcp?: number; __cls?: number; __firstInputAt?: number | null;
  __lcpElement?: { tag: string; src: string; text: string };
};

const original = { window: (globalThis as Record<string, unknown>).window, observer: (globalThis as Record<string, unknown>).PerformanceObserver };
afterEach(() => {
  (globalThis as Record<string, unknown>).window = original.window;
  (globalThis as Record<string, unknown>).PerformanceObserver = original.observer;
});

/** A page with the two observers and the input listeners the function installs, driven by hand. */
function fakePage() {
  const observers = new Map<string, (list: { getEntries: () => Entry[] }) => void>();
  const listeners = new Map<string, ((event: { timeStamp: number }) => void)[]>();
  const page: Page & { addEventListener: (type: string, listener: (event: { timeStamp: number }) => void) => void } = {
    addEventListener: (type, listener) => listeners.set(type, [...(listeners.get(type) ?? []), listener]),
  };
  (globalThis as Record<string, unknown>).window = page;
  (globalThis as Record<string, unknown>).PerformanceObserver = class {
    constructor(private readonly callback: (list: { getEntries: () => Entry[] }) => void) {}
    observe(options: { type: string }) { observers.set(options.type, this.callback); }
  };
  installPerformanceObservers();
  const paint = (...entries: Entry[]) => observers.get("largest-contentful-paint")?.({ getEntries: () => entries });
  const input = (type: string, timeStamp: number) => { for (const listener of listeners.get(type) ?? []) listener({ timeStamp }); };
  return { page, paint, input, listeners };
}
const p = (text: string) => ({ tagName: "P", textContent: text });

describe("device LCP stops at the first input", () => {
  it("keeps the paint before the journey's first tap, not the composer opened after it", () => {
    const { page, paint, input } = fakePage();
    paint({ startTime: 410, element: p("Find a company") }, { startTime: 586, element: p("Ask a verified employee. Your name and reasons") });
    input("pointerdown", 2_300);
    paint({ startTime: 17_670, element: p("Referrers see your job link and reasons.") });
    expect(page.__lcp).toBe(586);
    expect(page.__lcpElement?.text).toBe("Ask a verified employee. Your name and r");
    expect(page.__firstInputAt).toBe(2_300);
  });

  it("counts a key press, a mouse press or a touch as the first input, and only the first", () => {
    for (const type of ["keydown", "mousedown", "touchstart", "pointerdown"]) {
      const { page, input, paint } = fakePage();
      input(type, 900);
      input("pointerdown", 5_000);
      paint({ startTime: 899, element: p("before") }, { startTime: 900, element: p("at the input") });
      expect(page.__firstInputAt).toBe(900);
      expect(page.__lcp).toBe(899);
    }
  });

  it("still reports every paint when nothing was tapped", () => {
    const { page, paint } = fakePage();
    paint({ startTime: 300, element: p("small") }, { startTime: 1_200, element: p("largest") });
    expect(page.__lcp).toBe(1_200);
    expect(page.__firstInputAt).toBeNull();
  });

  it("falls back to now when an engine stamps the input with zero", () => {
    const { page, input } = fakePage();
    const before = performance.now();
    input("pointerdown", 0);
    expect(page.__firstInputAt).toBeGreaterThanOrEqual(before);
  });

  it("is installed as the page script and its cut-off is reported beside the reading", () => {
    const source = readFileSync(path.join(__dirname, "..", "e2e/devices/measure.ts"), "utf8");
    expect(source).toContain("await page.addInitScript(installPerformanceObservers);");
    expect(source).toContain('{ name: "lcp_cut_at_input_ms"');
  });
});
