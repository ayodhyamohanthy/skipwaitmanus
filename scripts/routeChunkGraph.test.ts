// PERF-route-chunk-graph: the guard runs against the manifest the build actually wrote, never a fixture. A
// fixture only asserts what the fixture says, and the regression this guards against is a change in the graph
// the bundler produced. CI's unit shards run without a build, so this file is run in the production-build job
// after `pnpm build` (.github/workflows/ci.yml); everywhere else it reports itself skipped, and the title says
// why, so a green run is never mistaken for the guard having run. No skipped-test placeholder is declared for
// the no-build case: a changed test file may not add a skipped test (scripts/testIntegrityCore.mjs rule 3), and
// the conditional describe already reports these three as skipped.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parseViteManifest, VITE_MANIFEST_PATH } from "./routePreload";
import { LANDING_DECK_MARKERS, deckCopyIn, declaredRoutes, routeGraphFiles } from "./routeChunkGraph";

const DIST = resolve("dist/public");
const MANIFEST = join(DIST, VITE_MANIFEST_PATH);
const built = existsSync(MANIFEST);
const routes = declaredRoutes();

describe.skipIf(!built)(built
  ? "the built route graph carries no landing copy deck"
  : `the built route graph carries no landing copy deck (skipped: no build at ${MANIFEST}; run pnpm build first, as CI's production-build job does)`, () => {
  const manifest = built ? parseViteManifest(readFileSync(MANIFEST, "utf8")) : null;

  it("reads a manifest the build wrote, with the routes this test walks", () => {
    expect(manifest).not.toBeNull();
    expect(routes.length).toBeGreaterThan(5);
    for (const { route, modules } of routes) expect(modules.length, route).toBeGreaterThan(0);
  });

  it("every deck marker is still in the build, so the guard cannot quietly disarm", () => {
    // A deck whose copy was reworded leaves its marker in no chunk at all. That is not a pass: the guard would
    // then be looking for a string the app no longer contains, and would never fail again.
    const assets = readdirSync(join(DIST, "assets")).filter(name => name.endsWith(".js"));
    const all = assets.map(name => readFileSync(join(DIST, "assets", name), "utf8"));
    for (const { deck, marker } of LANDING_DECK_MARKERS) {
      expect(all.some(text => text.includes(marker)), `${deck}: no built chunk contains its marker, update LANDING_DECK_MARKERS`).toBe(true);
    }
  });

  it("no declared route reaches a landing copy deck", () => {
    const leaks: string[] = [];
    for (const { route, modules } of routes) {
      const files = routeGraphFiles(manifest!, modules);
      for (const hit of deckCopyIn(DIST, files)) leaks.push(`${route} loads ${hit.file}, which carries ${hit.deck}`);
    }
    expect(leaks, leaks.join("\n")).toEqual([]);
  });
});
