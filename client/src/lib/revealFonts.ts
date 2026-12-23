/**
 * Refs #2344: the brand font the boot reveal waits for. client/src/main.tsx keeps the app hidden until these
 * weights load (index.html's timers are the failsafe), and starts them as soon as the bundle runs.
 */
export const REVEAL_FONT_FAMILY = "Instrument Sans";
export const REVEAL_FONT_WEIGHTS = Object.freeze(["400", "500", "600", "700"] as const);
/** ASCII only, so the browser loads the latin subset the pages use first. */
export const REVEAL_FONT_SAMPLE = "Abc 123 skipwait.me";

type FontLoader = { load: (font: string, text?: string) => Promise<unknown> };

/**
 * Ask for every reveal weight at once and settle when all have loaded or failed. A failed or refused weight never
 * blocks the reveal; null means the browser cannot load fonts on request, so the caller reveals without waiting.
 */
export function loadRevealFonts(fonts: FontLoader | null | undefined): Promise<unknown[]> | null {
  if (!fonts || typeof fonts.load !== "function") return null;
  return Promise.all(REVEAL_FONT_WEIGHTS.map(weight => {
    try {
      return fonts.load(`${weight} 1em "${REVEAL_FONT_FAMILY}"`, REVEAL_FONT_SAMPLE).catch(() => []);
    } catch {
      return Promise.resolve([]);
    }
  }));
}
