/**
 * PERF-hero-static-island: the hero island is a container in index.html, outside #root, filled by the
 * prerender with the landing's header and hero. It paints before React and React never re-renders it, so
 * the element that painted first stays the largest contentful paint instead of being replaced by a
 * rebuilt one. index.html removes the island for a signed-in device and on every route that is not the
 * island's own canonical page, so its presence at render time is the whole test.
 */
export const HERO_ISLAND_ID = "sw-hero-island";

export function heroIslandPresent(): boolean {
  if (typeof document === "undefined") return false;
  const island = document.getElementById(HERO_ISLAND_ID);
  return Boolean(island && island.firstElementChild);
}

/** The path this island belongs to, from the attribute the prerender writes. Null when there is no island. */
export function heroIslandCanonicalPath(): string | null {
  if (typeof document === "undefined") return null;
  const island = document.getElementById(HERO_ISLAND_ID);
  return island?.getAttribute("data-sw-island-canonical") ?? null;
}

/**
 * Keep the island to its own route across client-side navigation.
 *
 * index.html removes the island while the parser runs, which covers a cold load of any other route and
 * nothing else: land on `/`, tap into the app, and the island - the website header and hero - stayed in
 * the document over an app screen (WEBAPP app-shell contract: an app screen is not a website). This is
 * called on every route change and removes the island when the path is not its canonical one.
 *
 * It can only ever remove, and only off the canonical path, so it is idempotent and it cannot take the
 * island away from the landing page: on the landing the path matches and it does nothing, however many
 * times it runs. If the person comes back to the landing by client-side navigation the island is gone
 * and `heroIslandPresent()` is false, so the landing renders its own header and hero - the same page it
 * served before the island existed, with no duplicate heading and nothing hidden in the DOM.
 */
export function standDownHeroIslandOffRoute(pathname: string): boolean {
  if (typeof document === "undefined") return false;
  const island = document.getElementById(HERO_ISLAND_ID);
  if (!island) return false;
  const trim = (path: string): string => (path.length > 1 ? path.replace(/\/+$/, "") : path);
  const canonical = trim(island.getAttribute("data-sw-island-canonical") || "/");
  if (trim(pathname || "/") === canonical) return false;
  island.parentNode?.removeChild(island);
  return true;
}
