import { describe, expect, it } from "vitest";
import { offlinePrecacheAssets } from "./swPrecache";

const html = `<!doctype html><html><head>
<link rel="stylesheet" href="/assets/index-AAA.css">
<script type="module" crossorigin src="/assets/index-AAA.js"></script>
</head><body><div id="root"></div></body></html>`;

const manifest = {
  "index.html": {
    file: "assets/index-AAA.js", name: "index", src: "index.html", isEntry: true,
    dynamicImports: ["src/pages/Offline.tsx", "src/pages/Explore.tsx", "src/pages/Ask.tsx"],
    css: ["assets/index-AAA.css"],
  },
  "src/pages/Offline.tsx": {
    file: "assets/Offline-AAA.js", name: "Offline", src: "src/pages/Offline.tsx", isDynamicEntry: true,
    imports: ["index.html"], dynamicImports: ["src/pages/goal/system/GoalOffline.tsx"],
  },
  "src/pages/goal/system/GoalOffline.tsx": {
    file: "assets/GoalOffline-AAA.js", name: "GoalOffline", src: "src/pages/goal/system/GoalOffline.tsx", isDynamicEntry: true,
    imports: ["index.html", "_GoalNextStep-AAA.js", "_pageTitle-AAA.js"],
    css: ["assets/GoalOffline-AAA.css"],
  },
  "_GoalNextStep-AAA.js": { file: "assets/GoalNextStep-AAA.js", name: "GoalNextStep", imports: ["index.html", "_leaf-AAA.js"] },
  "_pageTitle-AAA.js": { file: "assets/pageTitle-AAA.js", name: "pageTitle", imports: ["index.html"] },
  "_leaf-AAA.js": { file: "assets/leaf-AAA.js", name: "leaf", imports: ["index.html"] },
  "src/pages/Explore.tsx": { file: "assets/Explore-AAA.js", name: "Explore", src: "src/pages/Explore.tsx", isDynamicEntry: true },
};

describe("service-worker offline precache list (#2881)", () => {
  it("includes the entry assets and the offline route's full lazy chunk closure", () => {
    const urls = offlinePrecacheAssets({ html, manifest });
    expect(urls).toEqual([
      "/assets/index-AAA.css",
      "/assets/index-AAA.js",
      "/assets/Offline-AAA.js",
      "/assets/GoalOffline-AAA.js",
      "/assets/GoalOffline-AAA.css",
      "/assets/GoalNextStep-AAA.js",
      "/assets/pageTitle-AAA.js",
      "/assets/leaf-AAA.js",
    ]);
  });

  it("does not pull in the rest of the app routes the main entry dynamically imports", () => {
    const urls = offlinePrecacheAssets({ html, manifest });
    expect(urls).not.toContain("/assets/Explore-AAA.js");
    expect(new Set(urls).size).toBe(urls.length);
  });

  it("fails loudly when the manifest lacks the offline route or one of its chunks", () => {
    expect(() => offlinePrecacheAssets({ html, manifest: { "index.html": manifest["index.html"] } }))
      .toThrow(/no src\/pages\/Offline\.tsx entry/);
    const broken = { ...manifest, "src/pages/goal/system/GoalOffline.tsx": { ...manifest["src/pages/goal/system/GoalOffline.tsx"], imports: ["index.html", "_missing-AAA.js"] } };
    expect(() => offlinePrecacheAssets({ html, manifest: broken }))
      .toThrow(/missing _missing-AAA\.js/);
    expect(() => offlinePrecacheAssets({ html, manifest: [] })).toThrow(/must be an object/);
  });
});
