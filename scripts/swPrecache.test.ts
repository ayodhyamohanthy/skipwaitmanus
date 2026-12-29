// @vitest-environment node
// BUG-4520: the offline cold start loads the cached /offline page, whose Offline route
// lazily imports GoalOffline (a dynamic import). The service-worker precache must follow
// that dynamic import and the chunks GoalOffline imports, while not following the entry
// JS's dynamic imports for every other route.
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { collectSwPrecacheAssets } from "./swPrecache";

const roots: string[] = [];
function fixture(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), "skipwait-sw-precache-"));
  roots.push(root);
  mkdirSync(path.join(root, "assets"), { recursive: true });
  for (const [name, content] of Object.entries(files)) writeFileSync(path.join(root, name), content);
  return root;
}
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

describe("service-worker precache (BUG-4520)", () => {
  it("follows the Offline route's dynamic GoalOffline import and its static chunks, but not the entry's other route imports", () => {
    const root = fixture({
      "index.html": '<script type="module" src="/assets/index-Entry.js"></script><link rel="stylesheet" href="/assets/index-Entry.css">',
      "assets/index-Entry.js": 'import{a}from"./shared-Shared.js";const r=()=>import("./Other-Route.js");',
      "assets/shared-Shared.js": "export const a=1;",
      "assets/Other-Route.js": "export default 1;",
      "assets/Offline-Offline.js": 'import{a}from"./index-Entry.js";const G=()=>import("./GoalOffline-Goal.js");',
      "assets/GoalOffline-Goal.js": 'import{a}from"./shared-Shared.js";import{b}from"./pageTitle-Title.js";import{c}from"./refresh-cw-Icon.js";',
      "assets/pageTitle-Title.js": "export const b=1;",
      "assets/refresh-cw-Icon.js": "export const c=1;",
    });
    const urls = collectSwPrecacheAssets(root);
    expect(urls).toEqual(expect.arrayContaining([
      "/assets/index-Entry.js",
      "/assets/index-Entry.css",
      "/assets/shared-Shared.js",
      "/assets/Offline-Offline.js",
      "/assets/GoalOffline-Goal.js",
      "/assets/pageTitle-Title.js",
      "/assets/refresh-cw-Icon.js",
    ]));
    expect(urls).not.toContain("/assets/Other-Route.js");
  });

  it("keeps the entry assets when there is no Offline chunk or assets directory", () => {
    const root = fixture({ "index.html": '<script type="module" src="/assets/index-Entry.js"></script>' });
    expect(collectSwPrecacheAssets(root)).toEqual(["/assets/index-Entry.js"]);
    const empty = mkdtempSync(path.join(tmpdir(), "skipwait-sw-precache-empty-"));
    roots.push(empty);
    expect(collectSwPrecacheAssets(empty)).toEqual([]);
  });
});
