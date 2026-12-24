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
