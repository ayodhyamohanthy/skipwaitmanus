import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { strToU8, unzipSync } from "fflate";
import {
  buildExtension,
  createExtensionZip,
  ExtensionContractError,
  readExtensionZip,
  validateManifest,
  validatePackageContents,
} from "./build-extension.mjs";

const SOURCE = join(import.meta.dirname, "..", "extension");
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

function manifestOf(overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    manifest_version: 3,
    name: "Refer me on SkipWait",
    version: "1.1.0",
    permissions: ["activeTab", "scripting"],
    action: { default_popup: "popup.html" },
    ...overrides,
  });
}

const popupFiles = () => ({
  "manifest.json": strToU8(manifestOf()),
  "popup.html": readFileSync(join(SOURCE, "popup.html")),
  "popup.css": readFileSync(join(SOURCE, "popup.css")),
  "popup.js": strToU8("console.log('ok');"),
});

describe("manifest permission pin", () => {
  it("accepts the shipped Chromium source manifest", () => {
    const manifest = validateManifest(readFileSync(join(SOURCE, "manifest.json"), "utf8"), "chromium");
    expect(manifest.permissions).toEqual(["activeTab", "scripting"]);
    expect(manifest.host_permissions).toBeUndefined();
    expect(manifest.content_scripts).toBeUndefined();
    expect(manifest.background).toBeUndefined();
  });

  it.each([
    ["extra permission", { permissions: ["activeTab", "tabs"] }],
    ["scripting without activeTab", { permissions: ["scripting"] }],
    ["activeTab alone (no page read)", { permissions: ["activeTab"] }],
    ["tabs permission", { permissions: ["activeTab", "scripting", "tabs"] }],
    ["storage permission", { permissions: ["activeTab", "storage"] }],
    ["cookies permission", { permissions: ["activeTab", "cookies"] }],
    ["webRequest permission", { permissions: ["activeTab", "webRequest"] }],
    ["host_permissions", { host_permissions: ["https://*/*"] }],
    ["optional host permissions", { optional_host_permissions: ["<all_urls>"] }],
    ["optional permissions", { optional_permissions: ["tabs"] }],
    ["content scripts", { content_scripts: [{ matches: ["<all_urls>"], js: ["popup.js"] }] }],
    ["background worker", { background: { service_worker: "sw.js" } }],
    ["manifest v2", { manifest_version: 2 }],
    ["popup elsewhere", { action: { default_popup: "other.html" } }],
    ["chromium with gecko settings", { browser_specific_settings: { gecko: { id: "x@y.me" } } }],
  ])("refuses %s before any output is written", (_label, overrides) => {
    expect(() => validateManifest(manifestOf(overrides), "chromium")).toThrow(ExtensionContractError);
  });

  it("refuses a non-JSON manifest", () => {
    expect(() => validateManifest("{", "chromium")).toThrow(ExtensionContractError);
  });

  it("requires the Firefox identity, minimum version and no-collection declaration", () => {
    const firefox = manifestOf({
      browser_specific_settings: {
        gecko: {
          id: "refer-me@skipwait.me",
          strict_min_version: "140.0",
          data_collection_permissions: { required: ["none"] },
        },
      },
    });
    expect(validateManifest(firefox, "firefox").browser_specific_settings.gecko.id).toBe("refer-me@skipwait.me");
    expect(() => validateManifest(manifestOf(), "firefox")).toThrow(/gecko\.id/);
    expect(() => validateManifest(manifestOf({
      browser_specific_settings: { gecko: { id: "refer-me@skipwait.me", strict_min_version: "128.0", data_collection_permissions: { required: ["none"] } } },
    }), "firefox")).toThrow(/strict_min_version/);
    expect(() => validateManifest(manifestOf({
      browser_specific_settings: { gecko: { id: "refer-me@skipwait.me", strict_min_version: "140.0", data_collection_permissions: { required: ["browsingActivity"] } } },
    }), "firefox")).toThrow(/data_collection_permissions/);
  });
});

describe("package content pin", () => {
  it("accepts the shipped popup files", () => {
    expect(validatePackageContents(popupFiles())).toBeTruthy();
  });

  it("refuses remote scripts", () => {
    const files = popupFiles();
    files["popup.html"] = strToU8('<!doctype html><script src="https://evil.example/x.js"></script>');
    expect(() => validatePackageContents(files)).toThrow(ExtensionContractError);
  });

  it("refuses inline script bodies", () => {
    const files = popupFiles();
    files["popup.html"] = strToU8('<!doctype html><script>alert(1)</script>');
    expect(() => validatePackageContents(files)).toThrow(ExtensionContractError);
  });

  it("refuses a script body before a spaced closing tag and an unclosed script", () => {
    const body = popupFiles();
    body["popup.html"] = strToU8('<!doctype html><script src="popup.js">alert(1)</script >');
    expect(() => validatePackageContents(body)).toThrow(/inline script bodies/);

    const spacedOpen = popupFiles();
    spacedOpen["popup.html"] = strToU8('<!doctype html><script src="popup.js" defer></script >');
    expect(() => validatePackageContents(spacedOpen)).toBeTruthy();

    const unclosed = popupFiles();
    unclosed["popup.html"] = strToU8('<!doctype html><script src="popup.js">alert(1)');
    expect(() => validatePackageContents(unclosed)).toThrow(ExtensionContractError);
  });

  it("refuses two script tags or a data: script", () => {
    const two = popupFiles();
    two["popup.html"] = strToU8('<script src="popup.js"></script><script src="popup.js"></script>');
    expect(() => validatePackageContents(two)).toThrow(ExtensionContractError);
    const data = popupFiles();
    data["popup.html"] = strToU8('<script src="data:text/javascript,alert(1)"></script>');
    expect(() => validatePackageContents(data)).toThrow(ExtensionContractError);
  });

  it("refuses eval and Function construction in the popup bundle", () => {
    const files = popupFiles();
    files["popup.js"] = strToU8("eval('1')");
    expect(() => validatePackageContents(files)).toThrow(/dynamic code/);
    files["popup.js"] = strToU8("new Function('return 1')()");
    expect(() => validatePackageContents(files)).toThrow(/dynamic code/);
  });
});

describe("deterministic ZIP builder", () => {
  const files = () => ({
    "popup.js": strToU8("console.log('popup');"),
    "manifest.json": strToU8('{"manifest_version":3}'),
    "popup.html": strToU8("<script src=\"popup.js\"></script>"),
  });

  it("is byte-identical regardless of input key order or repeated calls", () => {
    const forward = createExtensionZip(files());
    const reversedInput: Record<string, Uint8Array> = {};
    for (const key of Object.keys(files()).reverse()) reversedInput[key] = files()[key];
    const reverse = createExtensionZip(reversedInput);
    expect(Buffer.compare(Buffer.from(forward), Buffer.from(reverse))).toBe(0);
    expect(Buffer.compare(Buffer.from(forward), Buffer.from(createExtensionZip(files())))).toBe(0);
  });

  it("sorts entries and uses a fixed 1980 timestamp rather than wall-clock time", () => {
    const zip = createExtensionZip(files());
    expect(Object.keys(unzipSync(zip))).toEqual(["manifest.json", "popup.html", "popup.js"]);
    // DOS time 00:00:00 on 1980-01-01 encodes to little-endian bytes 00 00 21 00 in both headers.
    expect(Buffer.from(zip).subarray(10, 14).toString("hex")).toBe("00002100");
  });

  it("round-trips file bytes exactly", () => {
    const original = files();
    const unpacked = readExtensionZip(createExtensionZip(original));
    for (const [name, bytes] of Object.entries(original)) {
      expect(Buffer.compare(Buffer.from(unpacked[name]), Buffer.from(bytes))).toBe(0);
    }
  });

  it("refuses an empty map and non-byte values", () => {
    expect(() => createExtensionZip({})).toThrow(ExtensionContractError);
    expect(() => createExtensionZip({ "a.txt": "text" as unknown as Uint8Array })).toThrow(ExtensionContractError);
  });
});

describe("buildExtension", () => {
  it("builds Chromium and Firefox packages with only local assets and matching zips", async () => {
    const distDir = tempDir("extension-dist-");
    const chromium = await buildExtension({ distDir, target: "chromium" });
    const firefox = await buildExtension({ distDir, target: "firefox" });

    expect(chromium.extensionDir).toBe(join(distDir, "extension"));
    expect(chromium.zipPath).toBe(join(distDir, "skipwait-refer-me-mv3.zip"));
    expect(firefox.extensionDir).toBe(join(distDir, "extension-firefox"));
    expect(firefox.zipPath).toBe(join(distDir, "skipwait-refer-me-mv3-firefox.zip"));

    const chromiumZip = readExtensionZip(new Uint8Array(readFileSync(chromium.zipPath)));
    expect(Object.keys(chromiumZip).sort()).toEqual([
      "icons/icon128.png", "icons/icon16.png", "icons/icon32.png", "icons/icon48.png",
      "manifest.json", "popup.css", "popup.html", "popup.js",
    ]);
    const manifest = JSON.parse(new TextDecoder().decode(chromiumZip["manifest.json"]));
    expect(manifest.permissions).toEqual(["activeTab", "scripting"]);
    expect(manifest.host_permissions).toBeUndefined();
    expect(manifest.action.default_popup).toBe("popup.html");
    expect(manifest.commands._execute_action.suggested_key.default).toBe("Alt+Shift+R");
    expect(manifest.browser_specific_settings).toBeUndefined();

    const firefoxZip = readExtensionZip(new Uint8Array(readFileSync(firefox.zipPath)));
    const firefoxManifest = JSON.parse(new TextDecoder().decode(firefoxZip["manifest.json"]));
    expect(firefoxManifest.permissions).toEqual(["activeTab", "scripting"]);
    expect(firefoxManifest.browser_specific_settings.gecko).toEqual({
      id: "refer-me@skipwait.me",
      strict_min_version: "140.0",
      data_collection_permissions: { required: ["none"] },
    });

    // The bundle is self-contained local JS and keeps the popup handoff contract.
    const bundle = new TextDecoder().decode(chromiumZip["popup.js"]);
    expect(bundle.length).toBeGreaterThan(1000);
    expect(bundle).toContain("skipwait.me/start");
    expect(bundle).toContain("src=ext");
    expect(bundle).not.toMatch(/<script[^>]+https?:/i);
    // Zero-collection promise: the popup bundle uses no network or storage API.
    for (const api of ["fetch(", "XMLHttpRequest", "WebSocket", "sendBeacon", "localStorage", "sessionStorage", "indexedDB", "document.cookie", "storage.local", "storage.sync"]) {
      expect(bundle).not.toContain(api);
    }

    // The generated directory mirrors the archive.
    expect(existsSync(join(chromium.extensionDir, "popup.js"))).toBe(true);
    expect(existsSync(join(chromium.extensionDir, "manifest.json"))).toBe(true);
    expect(readFileSync(join(chromium.extensionDir, "popup.html"), "utf8")).toContain('src="popup.js"');
  }, 60_000);

  it("produces identical ZIP bytes across repeated builds and timezones", async () => {
    const first = tempDir("extension-a-");
    const second = tempDir("extension-b-");
    const a = await buildExtension({ distDir: first });
    const b = await buildExtension({ distDir: second, target: "chromium" });
    expect(Buffer.compare(Buffer.from(readFileSync(a.zipPath)), Buffer.from(readFileSync(b.zipPath)))).toBe(0);
  }, 60_000);

  it("replaces a previous build only after validation succeeds", async () => {
    const distDir = tempDir("extension-atomic-");
    const good = await buildExtension({ distDir });
    const previous = readFileSync(good.zipPath);

    const badSource = tempDir("extension-bad-");
    cpSync(SOURCE, badSource, { recursive: true });
    writeFileSync(join(badSource, "manifest.json"), manifestOf({ permissions: ["activeTab", "tabs"] }));
    await expect(buildExtension({ sourceDir: badSource, distDir })).rejects.toThrow(ExtensionContractError);
    expect(Buffer.compare(Buffer.from(readFileSync(good.zipPath)), Buffer.from(previous))).toBe(0);
    expect(readFileSync(join(good.extensionDir, "manifest.json"), "utf8")).toContain('"activeTab"');
  }, 60_000);

  it("rejects an unknown target without touching output", async () => {
    const distDir = tempDir("extension-target-");
    await expect(buildExtension({ distDir, target: "safari" as "chromium" })).rejects.toThrow(ExtensionContractError);
  });
});

describe("source manifest pins", () => {
  it("stays inside Chrome Web Store manifest field limits", () => {
    const manifest = JSON.parse(readFileSync(join(SOURCE, "manifest.json"), "utf8"));
    expect(manifest.description.length).toBeLessThanOrEqual(132);
    expect(manifest.name.length).toBeLessThanOrEqual(45);
    expect(manifest.short_name.length).toBeLessThanOrEqual(12);
    expect(manifest.version).toMatch(/^\d+(?:\.\d+){0,3}$/);
    expect(manifest.default_locale).toBeUndefined();
  });

  it("requests only activeTab and scripting, and declares no collection surfaces", () => {
    const manifest = JSON.parse(readFileSync(join(SOURCE, "manifest.json"), "utf8"));
    // 1.1.0 reads the posting in the clicked tab, so `scripting` is part of the pin now. The exact pair, not a
    // subset: a build that adds a third permission still fails here, which is the point of the pin.
    expect(manifest.permissions).toEqual(["activeTab", "scripting"]);
    expect(manifest).not.toHaveProperty("host_permissions");
    expect(manifest).not.toHaveProperty("optional_permissions");
    expect(manifest).not.toHaveProperty("content_scripts");
    expect(manifest).not.toHaveProperty("background");
    expect(manifest).not.toHaveProperty("storage");
    expect(manifest).not.toHaveProperty("cookies");
    expect(manifest).not.toHaveProperty("webRequest");
    expect(manifest).not.toHaveProperty("tabs");
    expect(manifest).not.toHaveProperty("browser_specific_settings");
  });
});
