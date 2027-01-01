/**
 * Refs #2344: the brand font the boot reveal waits for. client/src/main.tsx keeps the app hidden until these
 * weights load (index.html's timers are the failsafe), and starts them as soon as the bundle runs.
 */
export const REVEAL_FONT_FAMILY = "Instrument Sans";
// PERF-phone-budget-2500-next: the app ships only the body (400) and display (600) weights; 500/700 map to them.
export const REVEAL_FONT_WEIGHTS = Object.freeze(["400", "600"] as const);
/** ASCII only, so the browser loads the latin subset the pages use first. */
export const REVEAL_FONT_SAMPLE = "Abc 123 skipwait.me";

type FontLoader = { load: (font: string, text?: string) => Promise<unknown> };

/**
 * Ask for every reveal weight at once and settle when all have loaded or failed. A failed or refused weight never
 * blocks the reveal; null means the browser cannot load fonts on request, so the caller reveals without waiting.
 *
 * PERF-phone-budget-2500-next: the landing's early reveal (index.html) already showed the landing snapshot once
 * its own SW Instrument Sans weights were ready. The landing renders in SW Instrument Sans, never in the app's
 * Instrument Sans weights, so loading them here would only compete with the route chunk and auth.me on a slow
 * phone; null lets the caller reveal without waiting.
 */
export function loadRevealFonts(fonts: FontLoader | null | undefined): Promise<unknown[]> | null {
  if (!fonts || typeof fonts.load !== "function") return null;
  if (typeof window !== "undefined" && (window as { __swLandingEarly?: boolean }).__swLandingEarly === true) return null;
  return Promise.all(REVEAL_FONT_WEIGHTS.map(weight => {
    try {
      return fonts.load(`${weight} 1em "${REVEAL_FONT_FAMILY}"`, REVEAL_FONT_SAMPLE).catch(() => []);
    } catch {
      return Promise.resolve([]);
    }
  }));
}
