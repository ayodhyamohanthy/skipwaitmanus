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

/** Installs the performance observers a later read needs. Call before the first navigation. */
export async function watchPerformance(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __lcp?: number; __cls?: number };
    w.__lcp = 0;
    w.__cls = 0;
    try {
      new PerformanceObserver(list => {
        for (const entry of list.getEntries()) w.__lcp = Math.max(w.__lcp ?? 0, entry.startTime);
      }).observe({ type: "largest-contentful-paint", buffered: true });
    } catch { /* not supported on this engine */ }
    try {
      new PerformanceObserver(list => {
        for (const entry of list.getEntries() as unknown as { value: number; hadRecentInput: boolean }[]) {
          if (!entry.hadRecentInput) w.__cls = (w.__cls ?? 0) + entry.value;
        }
      }).observe({ type: "layout-shift", buffered: true });
    } catch { /* not supported on this engine */ }
  });
}

/** Real-device LCP and CLS for the page currently shown. */
export async function performance(page: Page): Promise<Measurement[]> {
  const read = await page.evaluate(() => {
    const w = window as unknown as { __lcp?: number; __cls?: number };
    return { lcp: w.__lcp ?? null, cls: w.__cls ?? null };
  }).catch(() => ({ lcp: null, cls: null }));
  return [
    { name: "lcp_ms", value: read.lcp === null ? null : Math.round(read.lcp) },
    { name: "cls", value: read.cls === null ? null : Math.round(read.cls * 1000) / 1000 },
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
    const shell = /skipwait|offline|connection/i.test(text);
    return [
      { name: "offline_status", value: response ? response.status() : "no response" },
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
