// @vitest-environment node
// BUG-2087: /explore's HTML asks for the page's own code while the main bundle downloads.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { modulePreloadLinks, pagePreloadFiles, parseViteManifest, ROUTE_PAGE_MODULES, shellAssetFiles, withModulePreloads, type ViteManifest } from "./routePreload";
import { publicRoute } from "../shared/publicRoutes";

const manifest: ViteManifest = {
  "index.html": { file: "assets/index-main.js", src: "index.html", isEntry: true, imports: ["_vendor-shared.js"], dynamicImports: ["src/pages/Explore.tsx"], css: ["assets/index-main.css"] },
  "_vendor-shared.js": { file: "assets/vendor-shared.js" },
  "src/pages/Explore.tsx": { file: "assets/Explore-a.js", src: "src/pages/Explore.tsx", isDynamicEntry: true, imports: ["index.html", "_GoalField.js", "_useAskComposer.js"], dynamicImports: ["src/pages/Later.tsx"] },
  "_GoalField.js": { file: "assets/GoalField-b.js", imports: ["index.html", "_check.js"] },
  "_useAskComposer.js": { file: "assets/useAskComposer-c.js", imports: ["_GoalField.js", "_check.js", "_vendor-shared.js"] },
  "_check.js": { file: "assets/check-d.js" },
  "src/pages/Later.tsx": { file: "assets/Later-e.js", isDynamicEntry: true },
  "../node_modules/@fontsource/instrument-sans/files/instrument-sans-latin-400-normal.woff2": { file: "assets/instrument-sans-latin-400-normal-f.woff2" },
};

describe("pagePreloadFiles", () => {
  it("lists the page chunk first, then every chunk it imports, each once", () => {
    expect(pagePreloadFiles(manifest, "src/pages/Explore.tsx")).toEqual(["assets/Explore-a.js", "assets/GoalField-b.js", "assets/check-d.js", "assets/useAskComposer-c.js", "assets/vendor-shared.js"]);
  });

  it("leaves out the entry chunk and anything the shell already loads", () => {
    const files = pagePreloadFiles(manifest, "src/pages/Explore.tsx", new Set(["assets/vendor-shared.js"]));
    expect(files).not.toContain("assets/index-main.js");
    expect(files).not.toContain("assets/vendor-shared.js");
  });

  it("never preloads code the page only loads later, on demand", () => {
    expect(pagePreloadFiles(manifest, "src/pages/Explore.tsx")).not.toContain("assets/Later-e.js");
  });

  it("fails loudly for a page the manifest does not know or that is not a lazy chunk", () => {
    expect(() => pagePreloadFiles(manifest, "src/pages/Missing.tsx")).toThrow("not in the Vite manifest");
    expect(() => pagePreloadFiles(manifest, "_check.js")).toThrow("not a lazy page chunk");
    expect(() => pagePreloadFiles({ ...manifest, "src/pages/Explore.tsx": { ...manifest["src/pages/Explore.tsx"], imports: ["_gone.js"] } }, "src/pages/Explore.tsx")).toThrow("_gone.js");
  });
});

describe("parseViteManifest", () => {
  it("accepts the bundler's record and refuses anything else", () => {
    expect(parseViteManifest(JSON.stringify(manifest))["_check.js"].file).toBe("assets/check-d.js");
    // The real manifest also records fonts and images: they are accepted, and never preloaded as modules.
    expect(Object.keys(parseViteManifest(JSON.stringify(manifest)))).toHaveLength(Object.keys(manifest).length);
    expect(() => parseViteManifest(JSON.stringify({ x: { file: "assets/../outside.js" } }))).toThrow("does not match its schema");
    expect(() => parseViteManifest("{")).toThrow("not valid JSON");
    expect(() => parseViteManifest(JSON.stringify({ x: { file: "../outside.js" } }))).toThrow("does not match its schema");
    expect(() => parseViteManifest(JSON.stringify({ x: { imports: [] } }))).toThrow("does not match its schema");
  });
});

describe("the preload links in a page's head", () => {
  const shell = '<html><head><script type="module" crossorigin src="/assets/index-main.js"></script><link rel="modulepreload" crossorigin href="/assets/vendor-shared.js"><link rel="stylesheet" crossorigin href="/assets/index-main.css"></head><body></body></html>';

  it("reads the files the shell already loads", () => {
    expect([...shellAssetFiles(shell)].sort()).toEqual(["assets/index-main.css", "assets/index-main.js", "assets/vendor-shared.js"]);
  });

  it("adds one modulepreload per file after the main bundle and the stylesheet", () => {
    const html = withModulePreloads(shell, ["assets/Explore-a.js", "assets/check-d.js"]);
    expect(html).toContain('<link rel="stylesheet" crossorigin href="/assets/index-main.css"><link rel="modulepreload" crossorigin href="/assets/Explore-a.js"><link rel="modulepreload" crossorigin href="/assets/check-d.js"></head>');
    expect(html.indexOf("index-main.js")).toBeLessThan(html.indexOf("Explore-a.js"));
  });

  it("changes nothing when there is nothing to preload, and refuses a page with no head", () => {
    expect(withModulePreloads(shell, [])).toBe(shell);
    expect(() => withModulePreloads("<body></body>", ["assets/x.js"])).toThrow("no </head>");
    expect(modulePreloadLinks([])).toBe("");
  });
});

describe("ROUTE_PAGE_MODULES", () => {
  const app = readFileSync(path.resolve(import.meta.dirname, "../client/src/App.tsx"), "utf8");

  it("names only declared public routes, each with the page App.tsx lazily loads for it", () => {
    for (const [route, module] of Object.entries(ROUTE_PAGE_MODULES)) {
      expect(publicRoute(route), route).toBeTruthy();
      const page = path.basename(module, ".tsx");
      expect(app).toMatch(new RegExp(`const ${page} = lazy\\(\\(\\) => import\\("\\./pages/${page}"\\)\\)`));
      expect(app).toMatch(new RegExp(`<Route path="${route}" component=\\{${page}\\} />`));
    }
  });
});
