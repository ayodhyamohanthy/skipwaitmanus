// QA-device-cloud: the numbers a device run reports next to its pass or fail.
//
// The benchmarks lane asked for device proof of the things headless Chrome cannot show: real-device LCP, the tap-target
// sizes a thumb actually meets, the keyboard focus ring and tab order, and what a person sees offline. Screen-reader
// traversal (VoiceOver on iOS, TalkBack on Android) is NOT measurable from a Playwright session on a real device: it
// drives the platform's accessibility service, not the page, so this module records it as unverified rather than
// guessing.
//
// Every measurement is failure-tolerant by design: a measurement that cannot be taken is recorded as unverified with
// its reason and never turns a working journey into a failing one. A number with no measurement behind it is not a
// claim, and neither is a measurement that quietly disappeared.
import type { Page } from "playwright/test";

export type Measurement = { name: string; value: number | string | null; detail?: string };
export type MeasurementSet = { device: string; taken: Measurement[]; unverified: string[] };

const INTERACTIVE = "a[href], button, input, select, textarea, [role=button], [role=link], [tabindex]:not([tabindex='-1'])";

/**
 * The page-side observers. Self-contained, because Playwright serializes it into every new document: it names nothing
 * outside itself. LCP stops at the first input, as the specification says. Chromium stops on its own, but WebKit on a
 * real iPhone kept reporting after the journey's scripted taps, so its `/explore` "LCP" was the ask composer opened
 * 17-25 s into the journey (#5249). The time of that first input is kept beside the reading.
 */
export function installPerformanceObservers(): void {
  const w = window as unknown as {
    __lcp?: number; __cls?: number; __firstInputAt?: number | null;
    __lcpElement?: { tag: string; src: string; text: string; size?: number };
    __swMounted?: boolean; __appMountedAt?: number | null;
    __bootGone?: { shell: number | null; snapshot: number | null };
  };
  w.__lcp = 0;
  w.__cls = 0;
  w.__firstInputAt = null;
  // EXPLORE-real-device-paint: on the real iPhone this init script can arrive after the app mounted (run 51913865581:
  // `app_mounted_ms=not reported`). The page's own boot-timing script (scripts/prerender-public-pages.tsx) has then
  // already recorded the mount time and the boot layers' removal times; keep them instead of resetting the reading.
  if (typeof w.__appMountedAt !== "number") w.__appMountedAt = null;
  if (!w.__bootGone || typeof w.__bootGone !== "object") w.__bootGone = { shell: null, snapshot: null };
  // EXPLORE-real-device-paint: the app announces its mount with `window.__swMounted = true` (client/src/main.tsx).
  // The time of that write is when the app replaced the boot layers, which no paint entry reports on its own.
  try {
    let mounted = w.__swMounted;
    Object.defineProperty(w, "__swMounted", {
      configurable: true,
      enumerable: true,
      get: () => mounted,
      set: (value: boolean | undefined) => {
        mounted = value;
        if (value && w.__appMountedAt === null) w.__appMountedAt = globalThis.performance.now();
      },
    });
  } catch { /* the flag stays a plain property; the mount time is then not reported */ }
  // The first-visit boot paints the static shell (#sw-static-shell) or the page's prerendered snapshot
  // ([data-skipwait-snapshot]) before the app mounts, then removes it. A paint of either reaches the LCP observer with
  // its element already detached, so the time each layer left the page is kept to say which one painted.
  try {
    const watcher = new MutationObserver(records => {
      const gone = w.__bootGone;
      if (!gone) return;
      for (const record of records) {
        for (const node of Array.from(record.removedNodes)) {
          if (!(node instanceof Element)) continue;
          const now = globalThis.performance.now();
          if (gone.shell === null && (node.id === "sw-static-shell" || node.querySelector("#sw-static-shell"))) gone.shell = now;
          if (gone.snapshot === null && (node.matches("[data-skipwait-snapshot]") || node.querySelector("[data-skipwait-snapshot]"))) gone.snapshot = now;
        }
      }
      // Both layers are accounted for, or the app has been up for ten seconds: nothing left to learn, so stop watching
      // the journey's own DOM churn.
      const settled = typeof w.__appMountedAt === "number" && globalThis.performance.now() - w.__appMountedAt > 10_000;
      if ((gone.shell !== null && gone.snapshot !== null) || settled) watcher.disconnect();
    });
    watcher.observe(document, { childList: true, subtree: true });
  } catch { /* no document yet on this engine; the layers are then reported as unknown */ }
  const firstInput = (event: Event) => {
    if (typeof w.__firstInputAt === "number") return;
    // Some engines stamp an input with 0; the read then falls back to the clock the paint entries share.
    w.__firstInputAt = event.timeStamp > 0 ? event.timeStamp : globalThis.performance.now();
  };
  for (const type of ["pointerdown", "mousedown", "touchstart", "keydown"]) {
    try { window.addEventListener(type, firstInput, { capture: true, passive: true }); } catch { /* no listener */ }
  }
  try {
    new PerformanceObserver(list => {
      for (const entry of list.getEntries()) {
        if (typeof w.__firstInputAt === "number" && entry.startTime >= w.__firstInputAt) continue;
        if (entry.startTime < (w.__lcp ?? 0)) continue;
        w.__lcp = entry.startTime;
        // Which element was the largest paint. A number without this invites a correction: "17.6 s" is one page, and
        // "17.6 s, waiting on a hotlinked Wikimedia logo" is a finding with a cause. Not every engine reports the
        // element, so its absence is recorded as such rather than guessed.
        const paint = entry as unknown as { element?: Element | null; url?: string; size?: number };
        const element = paint.element ?? null;
        // A paint with no element and no image url had its element removed before this callback ran (the spec hides
        // a node that is no longer connected). Its size is still known, and the boot layers above say who removed it.
        const detached = element === null && !paint.url;
        w.__lcpElement = {
          tag: element?.tagName?.toLowerCase() ?? (paint.url ? "image" : "detached"),
          src: paint.url ?? (element as HTMLImageElement | null)?.currentSrc ?? (element as HTMLImageElement | null)?.src ?? "",
          text: (element?.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 40),
          ...(detached && typeof paint.size === "number" ? { size: paint.size } : {}),
        };
      }
    }).observe({ type: "largest-contentful-paint", buffered: true });
  } catch { /* not supported on this engine */ }
  try {
    new PerformanceObserver(list => {
      for (const entry of list.getEntries() as unknown as { value: number; hadRecentInput: boolean }[]) {
        if (!entry.hadRecentInput) w.__cls = (w.__cls ?? 0) + entry.value;
      }
    }).observe({ type: "layout-shift", buffered: true });
  } catch { /* not supported on this engine */ }
}

/**
 * The largest paint's element in words. A detached element (its node was gone before the observer ran) is named by the
 * boot layer that was on the page when it painted and left after it, from the removal times the page script kept.
 */
export function describeLcpElement(
  element: { tag: string; src: string; text: string; size?: number } | null,
  lcp: number | null,
  bootGone: { shell: number | null; snapshot: number | null } | null,
): string {
  if (!element) return "not reported by this engine";
  if (element.tag === "detached") {
    const at = lcp ?? 0;
    const layers = [
      bootGone?.shell != null && bootGone.shell > at ? `the static shell (removed at ${Math.round(bootGone.shell)} ms)` : null,
      bootGone?.snapshot != null && bootGone.snapshot > at ? `the prerendered snapshot (removed at ${Math.round(bootGone.snapshot)} ms)` : null,
    ].filter((layer): layer is string => layer !== null);
    const size = typeof element.size === "number" ? ` ${Math.round(element.size)}px²` : "";
    return layers.length
      ? `detached${size}, painted by ${layers.join(" or ")}`
      : `detached${size}, removed before the read by an unknown layer`;
  }
  return `${element.tag}${element.src ? ` ${element.src.replace(/^https?:\/\//, "").slice(0, 80)}` : ""}${element.text ? ` "${element.text}"` : ""}`;
}

/** Installs the performance observers a later read needs. Call before the first navigation. */
export async function watchPerformance(page: Page): Promise<void> {
  await page.addInitScript(installPerformanceObservers);
}

/**
 * Real-device LCP and CLS for the page currently shown, with what the page was waiting on.
 *
 * Run 51299348666 read /explore at 17,635 ms of LCP on the same device that read /plans at 0 (no entry at all). One
 * number that large is either the page or the device's connection, and a reading cannot tell which on its own - so the
 * network the device reported and the slowest request the page made are recorded beside it, every time.
 */
export async function performance(page: Page): Promise<Measurement[]> {
  const read = await page.evaluate(() => {
    const w = window as unknown as {
      __lcp?: number; __cls?: number; __firstInputAt?: number | null;
      __lcpElement?: { tag: string; src: string; text: string; size?: number };
      __appMountedAt?: number | null; __bootGone?: { shell: number | null; snapshot: number | null };
    };
    const connection = (navigator as unknown as { connection?: { effectiveType?: string; downlink?: number; rtt?: number } }).connection;
    const resources = performance.getEntriesByType("resource") as PerformanceResourceTiming[];
    const slowest = [...resources].sort((a, b) => b.duration - a.duration);
    // 201 requests for a search page is a problem on its own, and where they go decides what kind of problem: our API,
    // our chunks, third-party fetches, or images (the company logos are hotlinked). Counted, never assumed.
    const hosts = new Map<string, number>();
    const buckets = { ownApi: 0, assets: 0, thirdParty: 0, images: 0 };
    for (const entry of resources) {
      let url: URL;
      try { url = new URL(entry.name, location.href); } catch { continue; }
      hosts.set(url.host, (hosts.get(url.host) ?? 0) + 1);
      const image = entry.initiatorType === "img" || /\.(png|jpe?g|svg|webp|avif|gif)$/i.test(url.pathname);
      if (url.origin === location.origin) {
        if (url.pathname.startsWith("/api/")) buckets.ownApi += 1;
        else if (url.pathname.startsWith("/assets/")) buckets.assets += 1;
      } else {
        buckets.thirdParty += 1;
      }
      if (image) buckets.images += 1;
    }
    const topHosts = [...hosts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5)
      .map(([host, count]) => `${host} ${count}`).join(" | ");
    const describe = (entry?: PerformanceResourceTiming) => entry
      ? `${entry.name.replace(location.origin, "").split("?")[0].slice(0, 60)} ${Math.round(entry.duration)}ms`
      : "none";
    // A largest paint 29x later on iOS than on Android for the same page and the same requests is either a late first
    // paint (the whole page is slow there) or a late largest element after an early first paint (something on the page
    // is slow to appear). The two have different causes, so both timestamps are recorded, with the document's own
    // milestones, instead of guessing from the LCP alone.
    const paint = performance.getEntriesByType("paint") as PerformanceEntry[];
    const firstPaint = paint.find(entry => entry.name === "first-contentful-paint") ?? paint.find(entry => entry.name === "first-paint");
    const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    return {
      lcp: w.__lcp ?? null,
      cls: w.__cls ?? null,
      firstInputAt: typeof w.__firstInputAt === "number" ? w.__firstInputAt : null,
      lcpElement: w.__lcpElement ?? null,
      appMountedAt: typeof w.__appMountedAt === "number" ? w.__appMountedAt : null,
      bootGone: w.__bootGone ?? null,
      fcp: firstPaint ? firstPaint.startTime : null,
      domContentLoaded: navigation ? navigation.domContentLoadedEventEnd : null,
      loadEnd: navigation ? navigation.loadEventEnd : null,
      ttfb: navigation ? navigation.responseStart : null,
      network: connection
        ? `${connection.effectiveType ?? "?"} ${connection.downlink ?? "?"}Mbps ${connection.rtt ?? "?"}ms rtt`
        : "not reported",
      slowest: describe(slowest[0]),
      slowestApi: describe(slowest.find(entry => entry.name.includes("/api/"))),
      slowRequests: resources.filter(entry => entry.duration >= 1000).length,
      requests: resources.length,
      buckets,
      topHosts,
    };
  }).catch(() => null);
  if (!read) return [{ name: "lcp_ms", value: null }, { name: "cls", value: null }];
  return [
    { name: "lcp_ms", value: read.lcp === null ? null : Math.round(read.lcp) },
    { name: "cls", value: read.cls === null ? null : Math.round(read.cls * 1000) / 1000 },
    { name: "lcp_element", value: describeLcpElement(read.lcpElement, read.lcp, read.bootGone) },
    // EXPLORE-real-device-paint: when the app replaced the boot layers. A first paint from the static shell or the
    // prerendered snapshot is a real paint, and this says how long the page then took to become the app.
    { name: "app_mounted_ms", value: read.appMountedAt === null ? "not reported" : Math.round(read.appMountedAt) },
    // #5249: the reading stops at the first input; this says when that was, or that the page saw none.
    { name: "lcp_cut_at_input_ms", value: read.firstInputAt === null ? "no input before the read" : Math.round(read.firstInputAt) },
    // From #5215: the paints and document milestones beside the largest paint, so a slow first paint is
    // told apart from a slow app.
    { name: "fcp_ms", value: read.fcp === null ? null : Math.round(read.fcp) },
    { name: "lcp_after_fcp_ms", value: read.fcp !== null && read.lcp !== null ? Math.round(read.lcp - read.fcp) : null },
    { name: "ttfb_ms", value: read.ttfb === null ? null : Math.round(read.ttfb) },
    { name: "dom_content_loaded_ms", value: read.domContentLoaded === null ? null : Math.round(read.domContentLoaded) },
    { name: "load_end_ms", value: read.loadEnd === null ? null : Math.round(read.loadEnd) },
    { name: "network", value: read.network },
    { name: "slowest_request", value: read.slowest },
    { name: "slowest_api_request", value: read.slowestApi },
    { name: "requests_over_1s", value: `${read.slowRequests} of ${read.requests}` },
    { name: "requests_own_api", value: read.buckets.ownApi },
    { name: "requests_assets", value: read.buckets.assets },
    { name: "requests_third_party", value: read.buckets.thirdParty },
    { name: "requests_images", value: read.buckets.images },
    { name: "requests_by_host", value: read.topHosts },
  ];
}

/**
 * Waits until the page has stopped fetching, so a measurement describes the page a person sees and not its skeleton.
 * A settled page is the difference between "one control, all big enough" and a real sample.
 */
async function settle(page: Page): Promise<void> {
  await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
  await page.waitForTimeout(750);
}

type TargetSample = { total: number; small: number; worst: { label: string; width: number; height: number }[] } | null;

async function readTargets(page: Page, minimum: number): Promise<TargetSample> {
  return page.evaluate(({ selector, min }) => {
    const elements = [...document.querySelectorAll(selector)] as HTMLElement[];
    const visible = elements.filter(element => {
      const box = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return box.width > 0 && box.height > 0 && style.visibility !== "hidden" && style.display !== "none";
    });
    const small = visible
      .map(element => {
        const box = element.getBoundingClientRect();
        const label = (element.getAttribute("aria-label") || element.textContent || element.getAttribute("name") || element.tagName)
          .trim().replace(/\s+/g, " ").slice(0, 40);
        return { label, width: Math.round(box.width), height: Math.round(box.height), side: Math.min(box.width, box.height) };
      })
      .filter(entry => entry.side < min);
    return { total: visible.length, small: small.length, worst: small.slice(0, 8) };
  }, { selector: INTERACTIVE, min: minimum }).catch(() => null) as Promise<TargetSample>;
}

/**
 * Tap-target sizes on the page currently shown. `minimum` is 44 for iOS (HIG, points) and 48 for Android (Material,
 * dp); both are compared against the CSS pixel box the device actually renders.
 */
export async function tapTargets(page: Page, minimum: number): Promise<Measurement[]> {
  await settle(page);
  let result = await readTargets(page, minimum);
  // A page that is still mounting can answer with a single control and read as clean. Take a thin sample again before
  // believing it: "1 checked, 0 under 44" is not a claim about the page.
  if (result && result.total < 3) {
    await page.waitForTimeout(2_500);
    result = (await readTargets(page, minimum)) ?? result;
  }
  if (!result) return [{ name: "tap_targets", value: null, detail: "unreadable" }];
  return [
    { name: "tap_targets_checked", value: result.total },
    { name: `tap_targets_under_${minimum}`, value: result.small },
    { name: "tap_targets_sample", value: result.total < 3 ? "thin" : "ok" },
    { name: "tap_targets_worst", value: result.worst.map(entry => `${entry.label} ${entry.width}x${entry.height}`).join(" | ") || "none" },
  ];
}

/**
 * Spacing between neighbouring tap targets. Material asks for 8dp between touch targets and HIG for comfortable
 * separation; touching or overlapping boxes are the failure that makes a thumb hit the wrong control. Reported as a
 * count with the worst pair named, never as a pass.
 */
export async function tapSpacing(page: Page, minimumGap: number): Promise<Measurement[]> {
  await settle(page);
  const result = await page.evaluate(({ selector, gap }) => {
    const boxes = ([...document.querySelectorAll(selector)] as HTMLElement[])
      .filter(element => {
        const box = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return box.width > 0 && box.height > 0 && style.visibility !== "hidden" && style.display !== "none";
      })
      .map(element => {
        const box = element.getBoundingClientRect();
        const label = (element.getAttribute("aria-label") || element.textContent || element.tagName).trim().replace(/\s+/g, " ").slice(0, 30);
        return { label, left: box.left, right: box.right, top: box.top, bottom: box.bottom };
      });
    const close: string[] = [];
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) {
        const a = boxes[i];
        const b = boxes[j];
        const horizontal = Math.max(b.left - a.right, a.left - b.right);
        const vertical = Math.max(b.top - a.bottom, a.top - b.bottom);
        const distance = Math.max(horizontal, vertical);
        if (distance < gap) close.push(`${a.label} / ${b.label} ${Math.round(distance)}px`);
      }
    }
    return { checked: boxes.length, close: close.length, worst: close.slice(0, 6) };
  }, { selector: INTERACTIVE, gap: minimumGap }).catch(() => null);
  if (!result) return [{ name: "tap_spacing", value: null, detail: "unreadable" }];
  return [
    { name: "tap_spacing_checked", value: result.checked },
    { name: `tap_spacing_under_${minimumGap}`, value: result.close },
    { name: "tap_spacing_worst", value: result.worst.join(" | ") || "none" },
  ];
}

/**
 * The safe-area inset the device actually resolves, and whether a bar pinned to the bottom accounts for it. An iPhone
 * with a home indicator draws over anything that ignores it, so this is measured rather than assumed.
 */
export async function safeArea(page: Page): Promise<Measurement[]> {
  await settle(page);
  const result = await page.evaluate(() => {
    const probe = document.createElement("div");
    probe.style.cssText = "position:fixed;left:0;bottom:0;width:1px;height:env(safe-area-inset-bottom);pointer-events:none;";
    document.body.appendChild(probe);
    const inset = Math.round(probe.getBoundingClientRect().height);
    probe.remove();
    const pinned = ([...document.querySelectorAll("body *")] as HTMLElement[])
      .filter(element => {
        const style = getComputedStyle(element);
        if (style.position !== "fixed" && style.position !== "sticky") return false;
        const box = element.getBoundingClientRect();
        return box.height > 0 && box.bottom >= window.innerHeight - 2 && box.width > window.innerWidth / 3;
      })
      .map(element => {
        const style = getComputedStyle(element);
        const padding = Math.round(parseFloat(style.paddingBottom || "0"));
        const label = (element.getAttribute("aria-label") || element.textContent || element.tagName).trim().replace(/\s+/g, " ").slice(0, 30);
        return { label, padding };
      });
    return { inset, pinned };
  }).catch(() => null);
  if (!result) return [{ name: "safe_area", value: null, detail: "unreadable" }];
  const ignoring = result.pinned.filter(entry => entry.padding < result.inset);
  return [
    { name: "safe_area_inset_px", value: result.inset },
    { name: "safe_area_pinned_bars", value: result.pinned.length },
    { name: "safe_area_bars_ignoring_inset", value: ignoring.length },
    { name: "safe_area_worst", value: ignoring.map(entry => `${entry.label} padding ${entry.padding}px`).join(" | ") || "none" },
  ];
}

/**
 * Overlays against the primary action: a consent bar or a sign-in prompt that covers the one control the page exists for
 * is a first-visit experience problem, not a tap-target one. Measured at the device's own width (a phone renders at its
 * own width; the narrow and wide cases belong to the headless lane and to the small-device rows of the full matrix).
 */
export async function overlaysVsPrimaryAction(page: Page): Promise<Measurement[]> {
  await settle(page);
  const result = await page.evaluate(() => {
    const visible = (element: Element) => {
      const box = element.getBoundingClientRect();
      const style = getComputedStyle(element as HTMLElement);
      return box.width > 0 && box.height > 0 && style.visibility !== "hidden" && style.display !== "none";
    };
    const overlays = [...document.querySelectorAll('[role="dialog"],[aria-modal="true"],[data-state="open"],aside,[class*="fixed"],[class*="sticky"]')]
      .filter(visible)
      .filter(element => {
        const style = getComputedStyle(element as HTMLElement);
        return style.position === "fixed" || style.position === "sticky";
      })
      .map(element => {
        const rect = element.getBoundingClientRect();
        return {
          label: (element.getAttribute("aria-label") || element.textContent || element.tagName).trim().replace(/\s+/g, " ").slice(0, 40),
          top: Math.round(rect.top), bottom: Math.round(rect.bottom), height: Math.round(rect.height),
        };
      });
    const primary = document.querySelector('[data-g-primary="true"], main form button[type="submit"], main a[href], main button') as HTMLElement | null;
    if (!primary) return { overlays, primary: null };
    const rect = primary.getBoundingClientRect();
    const centre = { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) };
    const hit = document.elementFromPoint(centre.x, centre.y) as HTMLElement | null;
    const reachable = Boolean(hit && (hit === primary || primary.contains(hit)));
    const coveredBy = overlays.filter(overlay => overlay.top < centre.y + rect.height / 2 && overlay.bottom > centre.y - rect.height / 2 && overlay.height > 40);
    return {
      overlays,
      primary: {
        label: (primary.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 40),
        box: { y: Math.round(rect.y), h: Math.round(rect.height) },
        reachable,
        coveredBy: coveredBy.map(overlay => `${overlay.label} (${overlay.top}-${overlay.bottom})`),
      },
    };
  }).catch(() => null);
  if (!result) return [{ name: "overlay_primary", value: null, detail: "unreadable" }];
  return [
    { name: "overlay_fixed_visible", value: result.overlays.length },
    { name: "overlay_labels", value: result.overlays.map(overlay => overlay.label).join(" | ") || "none" },
    { name: "overlay_primary_action", value: result.primary ? result.primary.label : "no primary action found" },
    { name: "overlay_primary_reachable", value: result.primary ? (result.primary.reachable ? "yes" : "no") : "unknown" },
    { name: "overlay_primary_covered_by", value: result.primary ? (result.primary.coveredBy.join(" | ") || "none") : "unknown" },
  ];
}

/**
 * The same surfaces the headless audit measured, on the device in hand: LCP, CLS and 44/48 tap targets per page, plus the
 * keyboard's first stops on the entry page. Each page is measured from a fresh load. A page that cannot be read is
 * reported by its own line instead of ending the audit, so one broken route never hides the other numbers.
 */
export async function pageAudit(page: Page, targets: { label: string; url: string }[], minimum: number): Promise<Measurement[]> {
  const out: Measurement[] = [];
  for (const [index, target] of targets.entries()) {
    try {
      await page.goto(target.url, { waitUntil: "domcontentloaded", timeout: 45_000 });
      await settle(page);
      for (const entry of await performance(page)) out.push({ ...entry, name: `${target.label}.${entry.name}` });
      for (const entry of await tapTargets(page, minimum)) out.push({ ...entry, name: `${target.label}.${entry.name}` });
      for (const entry of await tapSpacing(page, 8)) out.push({ ...entry, name: `${target.label}.${entry.name}` });
      for (const entry of await safeArea(page)) out.push({ ...entry, name: `${target.label}.${entry.name}` });
      for (const entry of await overlaysVsPrimaryAction(page)) out.push({ ...entry, name: `${target.label}.${entry.name}` });
      if (index === 0) {
        for (const entry of await focusWalk(page, 10)) out.push({ ...entry, name: `${target.label}.${entry.name}` });
      }
      out.push({ name: `${target.label}.landed`, value: page.url().replace(/\?.*$/, "") });
    } catch (error) {
      out.push({ name: `${target.label}.unreadable`, value: (error as Error)?.message ?? String(error) });
    }
  }
  return out;
}

/** The keyboard's first stops: does focus move in a sane order and is it visible? */
export async function focusWalk(page: Page, stops = 10): Promise<Measurement[]> {
  const seen: string[] = [];
  let visibleRings = 0;
  for (let index = 0; index < stops; index += 1) {
    await page.keyboard.press("Tab").catch(() => {});
    const stop = await page.evaluate(() => {
      const element = document.activeElement as HTMLElement | null;
      if (!element || element === document.body) return null;
      const style = getComputedStyle(element);
      const ring = (style.outlineStyle !== "none" && parseFloat(style.outlineWidth || "0") > 0) || style.boxShadow !== "none";
      const label = (element.getAttribute("aria-label") || element.textContent || element.getAttribute("name") || element.tagName)
        .trim().replace(/\s+/g, " ").slice(0, 40);
      return { label, ring };
    }).catch(() => null);
    if (!stop) continue;
    seen.push(stop.label);
    if (stop.ring) visibleRings += 1;
  }
  return [
    { name: "focus_stops", value: seen.length },
    { name: "focus_visible_ring", value: visibleRings },
    { name: "focus_order", value: seen.join(" > ") || "no stop took focus" },
  ];
}

/** What a person sees with no network: the service worker's offline shell, or a browser error. */
export async function offlineNavigation(page: Page, path = "/requests"): Promise<Measurement[]> {
  const context = page.context();
  try {
    await context.setOffline(true);
    const response = await page.goto(`https://skipwait.me${path}`, { waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => null);
    const text = await page.locator("body").innerText({ timeout: 8_000 }).then(value => value.replace(/\s+/g, " ").slice(0, 160)).catch(() => "");
    // ASK-assertion-method (31 Dec 2026): what the product controls, read instead of a text match any page satisfies.
    // The service worker (client/public/sw.js:17) answers a failed navigation by redirecting to /offline and serving that
    // document from its own cache, so the offline shell is two facts the product owns: the navigation ends on /offline,
    // and the service worker is what fulfilled it. A page served from the browser's own HTTP cache says "skipwait" too,
    // which is why the text alone could never support "the offline shell answered".
    const landedPath = (() => { try { return new URL(page.url()).pathname; } catch { return "unreadable"; } })();
    const fromWorker = response ? response.fromServiceWorker() : false;
    const shell = landedPath === "/offline" && fromWorker;
    const screen = await page.evaluate(() => document.querySelector("[data-skipwait-screen]")?.getAttribute("data-skipwait-screen") ?? "none").catch(() => "unreadable");
    return [
      { name: "offline_status", value: response ? response.status() : "no response" },
      { name: "offline_landed_path", value: landedPath },
      { name: "offline_document_from_service_worker", value: response ? (fromWorker ? "yes" : "no") : "no response" },
      { name: "offline_screen", value: screen },
      { name: "offline_shows_shell", value: shell ? "yes" : "no" },
      { name: "offline_text", value: text || "empty" },
    ];
  } catch (error) {
    return [{ name: "offline", value: null, detail: `unverified: ${(error as Error)?.message ?? error}` }];
  } finally {
    await context.setOffline(false).catch(() => {});
  }
}

/** Folds a set of measurements into the log and a JSON artifact, keeping unverified lines visible. */
export function report(set: MeasurementSet): string {
  const lines = set.taken.map(entry => `${entry.name}=${entry.value ?? "unverified"}${entry.detail ? ` (${entry.detail})` : ""}`);
  for (const line of set.unverified) lines.push(`unverified: ${line}`);
  return `${set.device}: ${lines.join("; ")}`;
}

/** A box in the page's layout coordinates, rounded to whole pixels. */
export type ClearanceBox = { x: number; y: number; width: number; height: number };

/**
 * What a tap on a control would land on, read inside the page (QA-device-hit-checks, #5395, #5219): the control's box,
 * the phone's bottom bar, both viewports, and the element `document.elementFromPoint` finds at the control's own centre.
 * Everything here is in layout coordinates, the ones `getBoundingClientRect` and `elementFromPoint` share, so the
 * reading does not depend on how the browser pans or scales the visual viewport while the keyboard is open. Playwright's
 * own hit check maps its point through the visual viewport, and on the S23 that mapping reported an element of the
 * sheet's scrolling body as covering Send when nothing did.
 */
export type ControlClearance = {
  /** The button name the page received; null when the device bridge dropped the argument. */
  control: string | null;
  found: boolean;
  box: ClearanceBox | null;
  bottomBar: ClearanceBox | null;
  layout: { width: number; height: number };
  visual: { offsetTop: number; height: number; scale: number } | null;
  /** The element at the control's centre, described with enough attributes to find it in the source. */
  hit: string;
  /** True only when the element at the centre is the control itself or inside it. */
  clear: boolean;
};

/**
 * The page-side reading. Self-contained, because Playwright serializes it into the page: it names nothing outside itself.
 * The control is the first visible button whose text or accessible label is exactly `name`. The name arrives inside an
 * object: on the real iPhones (run 51688746759) a bare string argument never reached the page, while every object
 * argument the other device reads pass did.
 *
 * It is an arrow function, like the other device reads that pass an object argument (`readTargets`, `tapSpacing`): run
 * 51732267554 showed the object argument still did not reach a named `function` declaration on the real iPhones, while
 * the arrow reads on the same phone in the same run returned their values. Playwright sends only the function's source
 * text over the device bridge, so the arrow form is the one the bridge carries with its argument.
 */
export const readControlClearance = (argument: { name: string }): ControlClearance => {
  const name = typeof argument?.name === "string" ? argument.name : null;
  const round = (box: DOMRect) => ({ x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) });
  const shown = (element: Element) => {
    const box = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return box.width > 0 && box.height > 0 && style.visibility !== "hidden" && style.display !== "none";
  };
  const describe = (element: Element | null): string => {
    if (!element) return "nothing (the centre is outside the page)";
    const one = (node: Element) => {
      const attributes = ["id", "data-testid", "role", "aria-label", "aria-live"]
        .map(attribute => [attribute, node.getAttribute(attribute)] as const)
        .filter(([, value]) => value)
        .map(([attribute, value]) => `${attribute}="${(value ?? "").slice(0, 40)}"`);
      const className = typeof node.className === "string" ? node.className.trim().replace(/\s+/g, " ").slice(0, 80) : "";
      if (className) attributes.push(`class="${className}"`);
      return `<${[node.tagName.toLowerCase(), ...attributes].join(" ")}>`;
    };
    const text = (element.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 40);
    const parent = element.parentElement;
    return `${one(element)}${text ? ` "${text}"` : ""}${parent ? ` inside ${one(parent)}` : ""}`;
  };
  // The button's name as a screen reader hears it: its text without the parts hidden from assistive technology (the
  // composer's Send carries keyboard-shortcut keycaps in an aria-hidden span), or its aria-label.
  const spoken = (element: Element) => {
    const copy = element.cloneNode(true) as Element;
    for (const hidden of copy.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
    return (copy.textContent ?? "").trim().replace(/\s+/g, " ");
  };
  const control = name === null ? null : [...document.querySelectorAll("button")].find(element => shown(element)
    && (spoken(element) === name || element.getAttribute("aria-label") === name)) ?? null;
  const bar = [...document.querySelectorAll("[data-goal-bottom-bar]")].find(shown) ?? null;
  const viewport = window.visualViewport;
  const layout = { width: document.documentElement.clientWidth, height: document.documentElement.clientHeight };
  const visual = viewport ? { offsetTop: Math.round(viewport.offsetTop), height: Math.round(viewport.height), scale: Math.round(viewport.scale * 100) / 100 } : null;
  if (!control) return { control: name, found: false, box: null, bottomBar: bar ? round(bar.getBoundingClientRect()) : null, layout, visual, hit: "unread", clear: false };
  const box = control.getBoundingClientRect();
  const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
  return {
    control: name,
    found: true,
    box: round(box),
    bottomBar: bar ? round(bar.getBoundingClientRect()) : null,
    layout,
    visual,
    hit: hit === control ? "the control itself" : describe(hit),
    clear: Boolean(hit && (hit === control || control.contains(hit))),
  };
};

/** Reads the control's clearance in the page. */
export async function controlClearance(page: Page, name: string): Promise<ControlClearance> {
  return page.evaluate(readControlClearance, { name });
}

/** Null when a tap at the control's centre reaches it; otherwise the sentence a failing step reports. */
export function clearanceVerdict(reading: ControlClearance): string | null {
  if (reading.control === null) return "the button name did not reach the page (the device bridge dropped the argument)";
  if (!reading.found) return `no visible "${reading.control}" button`;
  if (reading.clear) return null;
  return `"${reading.control}" is covered at its centre by ${reading.hit}`;
}

/** The reading as named measurements, so a run that fails still shows every number behind the verdict. */
export function clearanceMeasurements(prefix: string, reading: ControlClearance): Measurement[] {
  const box = (value: ClearanceBox | null) => (value ? `${value.x},${value.y} ${value.width}x${value.height}` : "none");
  return [
    { name: `${prefix}.box`, value: box(reading.box) },
    { name: `${prefix}.bottom_bar`, value: box(reading.bottomBar) },
    { name: `${prefix}.layout_viewport`, value: `${reading.layout.width}x${reading.layout.height}` },
    { name: `${prefix}.visual_viewport`, value: reading.visual ? `top=${reading.visual.offsetTop} height=${reading.visual.height} scale=${reading.visual.scale}` : "unsupported" },
    { name: `${prefix}.centre_hit`, value: reading.hit },
    { name: `${prefix}.clear`, value: reading.found ? (reading.clear ? "yes" : "no") : "not found" },
  ];
}

/**
 * Closes the on-screen keyboard the honest way, by blurring the focused field, and waits for the visual viewport to
 * stop changing: three equal readings in a row, 150 ms apart, within `timeout`. Returns the heights before and after
 * so the run records what the keyboard did. A browser without `visualViewport` reports null heights and settles at once.
 */
export async function closeKeyboard(page: Page, timeout = 5_000): Promise<{ before: number | null; after: number | null; settled: boolean }> {
  const height = () => page.evaluate(() => (window.visualViewport ? Math.round(window.visualViewport.height) : null));
  const before = await height();
  await page.evaluate(() => {
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && focused !== document.body) focused.blur();
  });
  if (before === null) return { before, after: null, settled: true };
  const deadline = Date.now() + timeout;
  let last = await height();
  let same = 0;
  while (Date.now() < deadline) {
    await page.waitForTimeout(150);
    const now = await height();
    same = now === last ? same + 1 : 0;
    last = now;
    if (same >= 2) return { before, after: now, settled: true };
  }
  return { before, after: last, settled: false };
}

/**
 * QA-device-hit-checks (#5484): every button whose text mentions "referred", as the DOM holds it, with anything that
 * would keep it out of the accessibility tree, plus any open dialog. Runs in the page with no argument (the iPhone
 * bridge drops a bare one).
 */
export function readReferredButtons(): string {
  const buttons = [...document.querySelectorAll("button, [role=button]")].filter(element => /referred/i.test(element.textContent ?? ""));
  const found = buttons.map(element => {
    const style = getComputedStyle(element);
    const box = element.getBoundingClientRect();
    const hidden = element.closest("[aria-hidden=true]") ? " aria-hidden ancestor" : element.closest("[inert]") ? " inert ancestor" : "";
    const disabled = element.getAttribute("aria-disabled") === "true" || (element as HTMLButtonElement).disabled ? " disabled" : "";
    const text = (element.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 40);
    return `"${text}" ${style.display}/${style.visibility} ${Math.round(box.width)}x${Math.round(box.height)} at y=${Math.round(box.top)}${hidden}${disabled}`;
  });
  const dialogs = [...document.querySelectorAll("[role=dialog], [role=alertdialog]")].map(dialog => {
    const labelledBy = dialog.getAttribute("aria-labelledby");
    return (dialog.getAttribute("aria-label") || (labelledBy ? document.getElementById(labelledBy)?.textContent : "") || "unnamed").trim();
  });
  return `${found.length ? found.join("; ") : "none in the DOM"}${dialogs.length ? ` | open dialogs: ${dialogs.join(", ")}` : ""}`;
}

/**
 * QA-device-hit-checks (#5484): what an accepted conversation's next step held when "Mark as referred" could not be
 * found, read two ways. On the Galaxy S23 the page read "Accepted" while getByRole found no such button for 45 s, and
 * Chromium at 390 px finds it even with the install sheet open; the full-page capture on the phone repeats the top of
 * the page, so the row below the fold was never seen. The role engine's tree of the block is what getByRole searched;
 * the DOM reading says whether the button exists and what hides it.
 */
export async function nextStepReading(page: Page): Promise<string> {
  const tree = await page.getByRole("region", { name: "Your next step", exact: true }).first().ariaSnapshot({ timeout: 5_000 })
    .then(text => text.replace(/\s+/g, " ").trim().slice(0, 700), (error: Error) => `unreadable (${error.message.split("\n")[0].slice(0, 80)})`);
  const dom = await page.evaluate(readReferredButtons).catch((error: Error) => `unreadable (${error.message.split("\n")[0].slice(0, 80)})`);
  return `next-step tree: ${tree} | referred buttons: ${dom}`;
}

/**
 * QA-device-failure-capture (owner, 28 Dec 2026): the requests that failed while a step ran, recorded by the browser.
 *
 * The ios-small send-ask break (session 38e645a8, run 52186703604) left a screenshot, an ARIA dump, and page
 * measurements taken on `/explore` before the composer even opened - and no network record at all. The artifact could
 * show two of the app's reads in their error branch and a `POST /api/company-referrals` that never answered, and could
 * not name a single request. The page's own words are not evidence of what failed; these listeners are. Attached for
 * the length of one step, they keep every response with status >= 400 and every request that never got one.
 *
 * Two readings that cost three people a night on that same artifact, kept here because they are the ones a screenshot
 * invites: a full-page capture lies about fixed elements (a `position: fixed` card is drawn where the viewport was, not
 * where the page ends, so a consent bar and a focused skip link both looked like product bugs), and when the question
 * is "what is at this point", the answer is `controlClearance`'s centre_hit - `document.elementFromPoint` - never the
 * pixels.
 */
export function recordFailures(page: Page): { read: () => Measurement[]; stop: () => void } {
  const seen: { at: number; method: string; path: string; result: string }[] = [];
  const started = Date.now();
  const note = (method: string, url: string, result: string) => {
    let path = url;
    try { const parsed = new URL(url); path = `${parsed.host}${parsed.pathname}`; } catch { /* keep the raw string */ }
    seen.push({ at: Date.now() - started, method, path: path.slice(0, 80), result });
  };
  const onResponse = (response: import("playwright/test").Response) => {
    if (response.status() < 400) return;
    note(response.request().method(), response.url(), `HTTP ${response.status()}`);
  };
  const onFailed = (request: import("playwright/test").Request) =>
    note(request.method(), request.url(), request.failure()?.errorText ?? "no response");
  page.on("response", onResponse);
  page.on("requestfailed", onFailed);
  return {
    stop: () => { page.off("response", onResponse); page.off("requestfailed", onFailed); },
    read: () => {
      if (seen.length === 0) return [{ name: "failures", value: "none" }];
      const listed = seen.slice(0, 20).map((entry, index) => ({
        name: `failure.${index + 1}`,
        value: `${entry.at}ms ${entry.method} ${entry.path} ${entry.result}`,
      }));
      return [...listed, { name: "failures", value: seen.length > 20 ? `${seen.length} (first 20 shown)` : String(seen.length) }];
    },
  };
}
