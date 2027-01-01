import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { describeLcpElement, installPerformanceObservers } from "../e2e/devices/measure";

// BUG-5249: on a real iPhone (WebKit) the device journey's LCP kept updating after its own scripted taps, so
// `/explore` read 17-25 s on the ask composer's paragraph, which only exists after "Request a referral" is tapped.
// The spec stops LCP at the first input; Chromium does it itself, so the observer has to do it for WebKit.

type Entry = { startTime: number; element?: { tagName: string; textContent: string } | null; url?: string; size?: number };
type Page = {
  __lcp?: number; __cls?: number; __firstInputAt?: number | null;
  __lcpElement?: { tag: string; src: string; text: string; size?: number };
  __swMounted?: boolean; __appMountedAt?: number | null;
  __bootGone?: { shell: number | null; snapshot: number | null };
};

const original = { window: (globalThis as Record<string, unknown>).window, observer: (globalThis as Record<string, unknown>).PerformanceObserver };
afterEach(() => {
  (globalThis as Record<string, unknown>).window = original.window;
  (globalThis as Record<string, unknown>).PerformanceObserver = original.observer;
});

/** A page with the two observers and the input listeners the function installs, driven by hand. */
function fakePage(initial: Partial<Page> = {}) {
  const observers = new Map<string, (list: { getEntries: () => Entry[] }) => void>();
  const listeners = new Map<string, ((event: { timeStamp: number }) => void)[]>();
  const page: Page & { addEventListener: (type: string, listener: (event: { timeStamp: number }) => void) => void } = {
    addEventListener: (type, listener) => listeners.set(type, [...(listeners.get(type) ?? []), listener]),
    ...initial,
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

// EXPLORE-real-device-paint (D-1212 (3)(c)): on a real iPhone the `/explore` reading was 126 ms with its element "not
// reported" (run 51622198256). The first-visit boot paints the static shell or the page's prerendered snapshot, and the
// app removes that layer when it mounts. WebKit then hands the observer a paint whose element is already detached, so
// "not reported" hid which layer painted, and when the app itself arrived.
describe("device LCP names a paint whose element was removed before the read", () => {
  it("keeps the size of a paint whose element is gone, instead of dropping it as not reported", () => {
    const { page, paint } = fakePage();
    paint({ startTime: 126, element: null, size: 41_000 });
    expect(page.__lcp).toBe(126);
    expect(page.__lcpElement).toEqual({ tag: "detached", src: "", text: "", size: 41_000 });
  });

  it("records when the app mounted, from the page's own __swMounted flag", () => {
    const { page } = fakePage();
    expect(page.__appMountedAt).toBeNull();
    const before = performance.now();
    page.__swMounted = true;
    expect(page.__swMounted).toBe(true);
    expect(page.__appMountedAt).toBeGreaterThanOrEqual(before);
    const first = page.__appMountedAt;
    page.__swMounted = true;
    expect(page.__appMountedAt).toBe(first);
  });

  it("names the boot layer that was on the page at the paint and removed after it", () => {
    const element = { tag: "detached", src: "", text: "", size: 41_000 };
    expect(describeLcpElement(element, 126, { shell: 2_400, snapshot: null })).toBe("detached 41000px², painted by the static shell (removed at 2400 ms)");
    expect(describeLcpElement(element, 126, { shell: null, snapshot: 1_900 })).toBe("detached 41000px², painted by the prerendered snapshot (removed at 1900 ms)");
    expect(describeLcpElement(element, 126, { shell: 2_400, snapshot: 2_410 }))
      .toBe("detached 41000px², painted by the static shell (removed at 2400 ms) or the prerendered snapshot (removed at 2410 ms)");
  });

  it("never credits a layer removed before the paint, and says so when no layer explains it", () => {
    const element = { tag: "detached", src: "", text: "", size: 41_000 };
    expect(describeLcpElement(element, 3_000, { shell: 2_400, snapshot: null })).toBe("detached 41000px², removed before the read by an unknown layer");
    expect(describeLcpElement(element, 3_000, null)).toBe("detached 41000px², removed before the read by an unknown layer");
  });

  it("describes a connected element, an image and a missing reading as before", () => {
    expect(describeLcpElement({ tag: "p", src: "", text: "Ask a verified employee." }, 586, null)).toBe('p "Ask a verified employee."');
    expect(describeLcpElement({ tag: "img", src: "https://skipwait.me/logo.png", text: "" }, 900, null)).toBe("img skipwait.me/logo.png");
    expect(describeLcpElement(null, null, null)).toBe("not reported by this engine");
  });

  it("reports the app's mount time and the boot layers beside the reading", () => {
    const source = readFileSync(path.join(__dirname, "..", "e2e/devices/measure.ts"), "utf8");
    expect(source).toContain('{ name: "app_mounted_ms"');
    expect(source).toContain("describeLcpElement(read.lcpElement, read.lcp, read.bootGone)");
  });

  // EXPLORE-real-device-paint (D-1212 (3)(c)): on the real iPhone the init script can arrive after the app mounted
  // (run 51913865581: `app_mounted_ms=not reported`, `lcp_element=detached ... unknown layer`). The page's own
  // boot-timing script (scripts/prerender-public-pages.tsx) records the mount and the boot layers while the HTML is
  // parsed; the late init script must keep those readings instead of resetting them to "not reported".
  it("keeps the boot timing the page recorded before the init script arrives", () => {
    const { page, paint } = fakePage({
      __swMounted: true,
      __appMountedAt: 412,
      __bootGone: { shell: 4_923, snapshot: 4_948 },
    });
    // The buffered paint arrives after the late init script; the layer names come from what the page recorded.
    paint({ startTime: 136, element: null, size: 18_785 });
    expect(page.__appMountedAt).toBe(412);
    expect(page.__swMounted).toBe(true);
    expect(page.__bootGone).toEqual({ shell: 4_923, snapshot: 4_948 });
    expect(page.__lcp).toBe(136);
    expect(describeLcpElement(page.__lcpElement ?? null, page.__lcp ?? null, page.__bootGone ?? null))
      .toBe("detached 18785px², painted by the static shell (removed at 4923 ms) or the prerendered snapshot (removed at 4948 ms)");
  });
});
