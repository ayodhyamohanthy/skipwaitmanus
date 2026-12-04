import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { build } from "vite";
import { collectOfflinePrecache } from "./offlinePrecache";

const temporaryRoots: string[] = [];
afterEach(async () => { await Promise.all(temporaryRoots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });

describe("offline build dependency closure", () => {
  it("precaches nested lazy modules, static dependencies, CSS and local assets without unrelated routes", async () => {
    const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "skipwait-offline-build-")));
    temporaryRoots.push(root);
    const files = {
      "index.html": '<div id="root"></div><script type="module" src="/main.js"></script>',
      "main.js": 'window.offline = () => import("./Offline.js"); window.other = () => import("./Other.js"); export const shell = "app shell";',
      "Offline.js": 'export const open = () => import("./GoalOffline.js");',
      "GoalOffline.js": 'import { shell } from "./main.js"; import "./offline.css"; import icon from "./offline.svg"; import { retry } from "./retry.js"; export const screen = shell + icon + retry;',
      "retry.js": 'export const retry = () => "retry";',
      "offline.css": "main { color: black; }",
      "offline.svg": '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 0h10v10z"/></svg>',
      "Other.js": 'export const unrelated = "private account route";',
    };
    await Promise.all(Object.entries(files).map(([name, content]) => writeFile(path.join(root, name), content)));
    let precache: string[] = [];
    const built = await build({
      configFile: false, envDir: false, root, logLevel: "silent",
      build: { write: false, assetsInlineLimit: 0, minify: true },
      plugins: [{
        name: "verify-offline-precache",
        generateBundle: { order: "post", handler(_options, bundle) {
          const html = bundle["index.html"];
          if (!html || html.type !== "asset" || typeof html.source !== "string") throw Error("Fixture HTML missing");
          precache = collectOfflinePrecache(bundle, html.source);
        } },
      }],
    });
    if (Array.isArray(built) || !("output" in built)) throw Error("Expected one browser bundle");
    const chunks = built.output.filter(output => output.type === "chunk");
    const route = chunks.find(chunk => chunk.name === "Offline");
    const screen = chunks.find(chunk => chunk.name === "GoalOffline");
    const entry = chunks.find(chunk => chunk.isEntry);
    const unrelated = chunks.find(chunk => chunk.name === "Other");
    expect(route?.dynamicImports).toContain(screen?.fileName);
    expect(screen?.imports).toContain(entry?.fileName);
    for (const chunk of [route, screen, entry]) expect(precache).toContain(`/${chunk?.fileName}`);
    for (const asset of built.output.filter(output => /\.(css|svg)$/.test(output.fileName))) expect(precache).toContain(`/${asset.fileName}`);
    expect(precache).not.toContain(`/${unrelated?.fileName}`);
    expect(new Set(precache).size).toBe(precache.length);
    expect(precache.every(url => url.startsWith("/assets/"))).toBe(true);
  });

  it("fails the build if the offline route is missing instead of emitting an incomplete cache", () => {
    expect(() => collectOfflinePrecache({}, "")).toThrow(/offline/i);
  });

  it("wires the dependency collector into the production service-worker build", async () => {
    const config = await readFile(new URL("../vite.config.ts", import.meta.url), "utf8");
    expect(config).toContain('from "./scripts/offlinePrecache"');
    expect(config).toContain("collectOfflinePrecache(bundle,");
  });
});
