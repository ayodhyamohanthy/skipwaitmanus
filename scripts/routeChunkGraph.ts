// PERF-route-chunk-graph (29 Dec 2026): the route preload declarations are tested as declarations
// (scripts/routePreload.test.ts), never as the graph the build produces. A shared module gaining one import can
// therefore pull a whole page's copy deck into every route and no test fails: on 28 Dec, fixing the Spanish
// consent banner by importing landingLocaleForPath from @shared/landingLocales pulled landingContent.ts plus the
// es and pt-br decks into every route, which is the thing client/src/lib/landingLocaleCode.ts exists to prevent.
//
// This walks the built manifest instead. For every route the build declares, it collects the chunks that route
// loads (the entry's static graph plus each of its page levels' graphs) and asserts none of them carries a
// landing copy deck, recognised by a line that only that deck contains.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  ROUTE_PAGE_LEVELS,
  ROUTE_PAGE_MODULES,
  ROUTE_SHELL_MODULES,
  TOKEN_ROUTE_SHELLS,
  routePreloadFiles,
  type ViteManifest,
} from "./routePreload";

export type DeclaredRoute = { readonly route: string; readonly modules: readonly string[] };

/** Every route the build gives its own preload graph: the public snapshots, the app shells and the token shells. */
export function declaredRoutes(): DeclaredRoute[] {
  const routes = new Map<string, readonly string[]>();
  for (const [route, module] of Object.entries(ROUTE_PAGE_MODULES)) routes.set(route, [module]);
  for (const [route, modules] of Object.entries(ROUTE_PAGE_LEVELS)) routes.set(route, modules);
  for (const [route, modules] of Object.entries(ROUTE_SHELL_MODULES)) routes.set(route, modules);
  for (const [token, spec] of Object.entries(TOKEN_ROUTE_SHELLS)) routes.set(`token:${token}`, spec.modules);
  return Array.from(routes, ([route, modules]) => ({ route, modules }));
}

/**
 * The JavaScript a route loads before it is interactive: the entry's static import graph (every route pays for
 * it) plus the static graph of each of the route's page levels. Dynamic imports are left out: a chunk a route
 * only fetches when the visitor acts is not part of what the route costs to arrive.
 */
export function routeGraphFiles(manifest: ViteManifest, modules: readonly string[]): string[] {
  const files = new Set<string>();
  const seen = new Set<string>();
  const walk = (key: string): void => {
    if (seen.has(key) || !Object.hasOwn(manifest, key)) return;
    seen.add(key);
    const chunk = manifest[key]!;
    files.add(chunk.file);
    for (const imported of chunk.imports ?? []) walk(imported);
  };
  walk("index.html");
  for (const file of routePreloadFiles(manifest, modules, new Set(), { allowInlinedPage: true }).modules) files.add(file);
  return Array.from(files);
}

/**
 * One line per landing copy deck that appears nowhere else in the app. The deck is large enough that a leak
 * carries these strings into whichever chunk absorbed it, however the build decided to name that chunk.
 */
export const LANDING_DECK_MARKERS: ReadonlyArray<{ readonly deck: string; readonly marker: string }> = [
  { deck: "shared/landingContent.ts", marker: "A real introduction. Not another application into the unknown." },
  { deck: "shared/landingContentEs.ts", marker: "Una presentación real. No otra solicitud al vacío." },
  { deck: "shared/landingContentPtBr.ts", marker: "Uma apresentação real. Não mais uma candidatura no vazio." },
];

/** Reads each of a route's chunks once and reports every deck whose copy is in one of them. */
export function deckCopyIn(distDir: string, files: readonly string[], markers = LANDING_DECK_MARKERS): Array<{ deck: string; file: string }> {
  const found: Array<{ deck: string; file: string }> = [];
  for (const file of files) {
    let text: string;
    try {
      text = readFileSync(join(distDir, file), "utf8");
    } catch {
      throw new Error(`routeChunkGraph: the manifest names ${file}, which the build did not write`);
    }
    for (const { deck, marker } of markers) if (text.includes(marker)) found.push({ deck, file });
  }
  return found;
}
