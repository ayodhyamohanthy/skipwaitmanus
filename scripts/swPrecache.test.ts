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

  it("follows minified and spaced side-effect imports through the offline graph once, even with a cycle (BUG-4773)", () => {
    const root = fixture({
      "assets/Offline-Route.js": 'const G=()=>import("./GoalOffline-Page.js");',
      "assets/GoalOffline-Page.js": 'import"./GoalIconButton-Icon.js";import"./GoalAppShell-Shell.js";',
      "assets/GoalIconButton-Icon.js": "import   './Shared-Leaf.js';",
      "assets/GoalAppShell-Shell.js": 'import"./Shared-Leaf.js";const hint=\'import"./Other-Route.js"\';',
      "assets/Shared-Leaf.js": 'import "./GoalIconButton-Icon.js";const load=()=>import("./OfflineHelp-Help.js");',
      "assets/OfflineHelp-Help.js": "export default 1;",
      "assets/Other-Route.js": "export default 2;",
    });
    expect(collectSwPrecacheAssets(root).sort()).toEqual([
      "/assets/GoalAppShell-Shell.js",
      "/assets/GoalIconButton-Icon.js",
      "/assets/GoalOffline-Page.js",
      "/assets/Offline-Route.js",
      "/assets/OfflineHelp-Help.js",
      "/assets/Shared-Leaf.js",
    ]);
  });

  it("follows entry side-effect imports transitively without pulling in routes from shared chunks (BUG-4773)", () => {
    const root = fixture({
      "index.html": '<script type="module" src="/assets/index-Entry.js"></script>',
      "assets/index-Entry.js": 'import"./Boot-Init.js";const page=()=>import("./Other-Page.js");',
      "assets/Boot-Init.js": "import \n './Common-Shared.js';",
      "assets/Common-Shared.js": 'export const a=1;const route=()=>import("./Other-Route.js");',
      "assets/Offline-Route.js": 'import{a}from"./Common-Shared.js";const G=()=>import("./GoalOffline-Page.js");',
      "assets/GoalOffline-Page.js": "export default 1;",
      "assets/Other-Page.js": "export default 2;",
      "assets/Other-Route.js": "export default 3;",
    });
    expect(collectSwPrecacheAssets(root).sort()).toEqual([
      "/assets/Boot-Init.js",
      "/assets/Common-Shared.js",
      "/assets/GoalOffline-Page.js",
      "/assets/Offline-Route.js",
      "/assets/index-Entry.js",
    ]);
  });

  it("precaches the global lazy startup imports and only their static dependencies on first control (BUG-4773)", () => {
    const root = fixture({
      "index.html": '<script type="module" src="/assets/index-Entry.js"></script>',
      "assets/index-Entry.js": `
        const toaster=()=>preload(()=>import("./AppToaster-A_b-2.js"));
        const auth=()=>import( './DeviceAutoPrompt-B.js' );
        const chrome=[()=>import("./InstallPrompt-C.js"),()=>import("./InstallBar-D.js"),
          ()=>import("./WebPushControls-E.js"),()=>import("./InstalledAppBadge-F.js")];
        const page=()=>import("./InstallBarSettings-Page.js");
        const example='import("./AppToaster-Stale.js")'; // import("./InstallBar-Stale.js")
      `,
      "assets/AppToaster-A_b-2.js": 'import"./Common-Shared.js";',
      "assets/DeviceAutoPrompt-B.js": 'import{a}from"./Common-Shared.js";',
      "assets/InstallPrompt-C.js": "",
      "assets/InstallBar-D.js": "",
      "assets/WebPushControls-E.js": 'const settings=()=>import("./Settings-Page.js");',
      "assets/InstalledAppBadge-F.js": "",
      "assets/Common-Shared.js": 'import"./Leaf-Static.js";export const a=1;',
      "assets/Leaf-Static.js": "",
      "assets/AppToaster-Stale.js": "",
      "assets/InstallBar-Stale.js": "",
      "assets/InstallBarSettings-Page.js": "",
      "assets/Settings-Page.js": "",
    });
    expect(collectSwPrecacheAssets(root).sort()).toEqual([
      "/assets/AppToaster-A_b-2.js",
      "/assets/Common-Shared.js",
      "/assets/DeviceAutoPrompt-B.js",
      "/assets/InstallBar-D.js",
      "/assets/InstallPrompt-C.js",
      "/assets/InstalledAppBadge-F.js",
      "/assets/Leaf-Static.js",
      "/assets/WebPushControls-E.js",
      "/assets/index-Entry.js",
    ]);
  });

  it("keeps the entry assets when there is no Offline chunk or assets directory", () => {
    const root = fixture({ "index.html": '<script type="module" src="/assets/index-Entry.js"></script>' });
    expect(collectSwPrecacheAssets(root)).toEqual(["/assets/index-Entry.js"]);
    const empty = mkdtempSync(path.join(tmpdir(), "skipwait-sw-precache-empty-"));
    roots.push(empty);
    expect(collectSwPrecacheAssets(empty)).toEqual([]);
  });
});
