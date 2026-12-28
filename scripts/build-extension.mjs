#!/usr/bin/env node
/**
 * Deterministic builder for the Refer me on SkipWait Manifest V3 extension.
 *
 *   node scripts/build-extension.mjs                 # Chromium: dist/extension + dist/skipwait-refer-me-mv3.zip
 *   node scripts/build-extension.mjs --target firefox # Firefox: dist/extension-firefox + dist/skipwait-refer-me-mv3-firefox.zip
 *
 * Imports the existing `esbuild` and `fflate` packages; adds no dependency. The
 * manifest permission pin refuses any surface that would collect more than the
 * one invoked tab's URL: beyond `activeTab`, `host_permissions`, content
 * scripts, a background worker or a remote script all fail before output is
 * replaced. ZIP entry order, compression level and a fixed local-calendar
 * timestamp make every build byte-identical across machines and timezones.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { zipSync, strToU8, unzipSync } from "fflate";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const DEFAULT_SOURCE_DIR = join(ROOT, "extension");
export const DEFAULT_DIST_DIR = join(ROOT, "dist");

/** Fixed in a format ZIP stores literally: 1980-01-01 00:00:00, independent of the host timezone. */
const FIXED_ZIP_TIME = new Date(1980, 0, 1, 0, 0, 0);
const ZIP_COMPRESSION_LEVEL = 9;
const FIREFOX_ID = "refer-me@skipwait.me";

export const TARGETS = {
  chromium: { suffix: "", zipName: "skipwait-refer-me-mv3.zip", dirName: "extension" },
  firefox: { suffix: "-firefox", zipName: "skipwait-refer-me-mv3-firefox.zip", dirName: "extension-firefox" },
};

/** Extension assets copied verbatim into the package next to the compiled popup bundle. */
const STATIC_ASSETS = ["manifest.json", "popup.html", "popup.css"];

export class ExtensionContractError extends Error {}

/**
 * Refuses a manifest that asks for more than the one invoked tab's URL.
 * Throws before any generated output is replaced.
 */
export function validateManifest(rawManifest, target) {
  let manifest;
  try {
    manifest = JSON.parse(rawManifest);
  } catch {
    throw new ExtensionContractError("manifest.json is not valid JSON");
  }
  if (manifest?.manifest_version !== 3) {
    throw new ExtensionContractError("manifest must be Manifest V3");
  }
  const permissions = manifest.permissions ?? [];
  // Least permissions, pinned: activeTab grants the clicked tab only, and scripting lets the popup read that same
  // granted tab on the click. "tabs" (every tab's URL), host_permissions, storage and a background worker stay out.
  const allowed = permissions.length === 2 && permissions[0] === "activeTab" && permissions[1] === "scripting";
  if (!Array.isArray(permissions) || !allowed) {
    throw new ExtensionContractError('permissions must be exactly ["activeTab", "scripting"]');
  }
  for (const forbidden of ["host_permissions", "optional_host_permissions", "web_accessible_resources", "content_scripts", "background", "storage"]) {
    if (manifest[forbidden] !== undefined) {
      throw new ExtensionContractError(`${forbidden} is not allowed in this extension`);
    }
  }
  if (manifest.optional_permissions !== undefined) {
    throw new ExtensionContractError("optional_permissions is not allowed in this extension");
  }
  if (manifest.externally_connectable !== undefined) {
    throw new ExtensionContractError("externally_connectable is not allowed in this extension");
  }
  if (manifest.action?.default_popup !== "popup.html") {
    throw new ExtensionContractError("action.default_popup must be popup.html");
  }
  if (target === "firefox") {
    const gecko = manifest.browser_specific_settings?.gecko;
    if (gecko?.id !== FIREFOX_ID) {
      throw new ExtensionContractError(`Firefox build needs browser_specific_settings.gecko.id ${FIREFOX_ID}`);
    }
    if (gecko.strict_min_version !== "140.0") {
      throw new ExtensionContractError("Firefox build needs strict_min_version 140.0");
    }
    const required = gecko.data_collection_permissions?.required;
    if (!Array.isArray(required) || required.length !== 1 || required[0] !== "none") {
      throw new ExtensionContractError('Firefox build needs data_collection_permissions.required: ["none"]');
    }
  } else if (manifest.browser_specific_settings !== undefined) {
    throw new ExtensionContractError("Chromium build must not declare browser_specific_settings");
  }
  return manifest;
}

/** Same permission pin, judged from the emitted popup bundle and HTML. */
export function validatePackageContents(files) {
  const required = ["manifest.json", "popup.html", "popup.css", "popup.js"];
  for (const name of required) {
    if (!files[name]) throw new ExtensionContractError(`package is missing ${name}`);
  }
  const manifest = JSON.parse(new TextDecoder().decode(files["manifest.json"]));
  const referenced = [
    manifest.action?.default_popup,
    ...Object.values(manifest.icons ?? {}),
    ...Object.values(manifest.action?.default_icon ?? {}),
  ];
  for (const name of referenced) {
    if (typeof name !== "string" || !name || /** absolute or traversal */ /^[a-z]+:|\/\//i.test(name) || name.split("/").includes("..")) {
      throw new ExtensionContractError(`manifest references an unsafe asset path: ${String(name)}`);
    }
    if (!files[name]) throw new ExtensionContractError(`manifest references a missing file: ${name}`);
  }
  const html = new TextDecoder().decode(files["popup.html"]);
  const opens = [...html.matchAll(/<script\b[^>]*>/gi)];
  const closes = [...html.matchAll(/<\/script\s*>/gi)];
  if (opens.length !== 1 || closes.length !== 1) {
    throw new ExtensionContractError("popup.html must load exactly one local popup.js script");
  }
  const tag = opens[0][0];
  if (!/\bsrc\s*=\s*["']popup\.js["']/i.test(tag)) {
    throw new ExtensionContractError("popup.html must load only the local popup.js");
  }
  if (/\b(?:https?:)?\/\//i.test(tag) || /\bsrc\s*=\s*["']\s*(?:data:|blob:)/i.test(tag)) {
    throw new ExtensionContractError("popup.html must not load remote or inline-data scripts");
  }
  const body = html.slice(opens[0].index + tag.length, closes[0].index);
  if (body.trim().length > 0) {
    throw new ExtensionContractError("popup.html must not carry inline script bodies");
  }
  if (!/href\s*=\s*["']popup\.css["']/i.test(html)) {
    throw new ExtensionContractError("popup.html must load the local popup.css");
  }
  const js = new TextDecoder().decode(files["popup.js"]);
  if (!js.trim()) throw new ExtensionContractError("popup.js is empty");
  if (/\beval\s*\(|\bnew\s+Function\s*\(|importScripts\s*\(/.test(js)) {
    throw new ExtensionContractError("popup.js must not use dynamic code execution under MV3 CSP");
  }
  return files;
}

/**
 * Builds one deterministic ZIP from a filename-to-bytes map.
 * Entry order is sorted so object key insertion order never changes bytes;
 * directory entries are omitted (every archive member is a regular file).
 */
export function createExtensionZip(files) {
  const names = Object.keys(files).sort();
  if (names.length === 0) {
    throw new ExtensionContractError("cannot build an empty extension archive");
  }
  const zippable = {};
  for (const name of names) {
    const bytes = files[name];
    if (!(bytes instanceof Uint8Array)) {
      throw new ExtensionContractError(`archive entry ${name} must be a Uint8Array`);
    }
    zippable[name] = [bytes, { mtime: FIXED_ZIP_TIME, level: ZIP_COMPRESSION_LEVEL, os: 0 }];
  }
  return zipSync(zippable, { mtime: FIXED_ZIP_TIME, level: ZIP_COMPRESSION_LEVEL, os: 0 });
}

function staticAssetNames(sourceDir) {
  const names = [...STATIC_ASSETS];
  for (const icon of ["icon16.png", "icon32.png", "icon48.png", "icon128.png"]) {
    names.push(`icons/${icon}`);
  }
  return names.filter(name => existsSync(join(sourceDir, name)));
}

async function bundlePopup(sourceDir) {
  const entry = join(sourceDir, "popupEntry.ts");
  if (!existsSync(entry)) {
    throw new ExtensionContractError(`missing popup entry: ${relative(ROOT, entry)}`);
  }
  const result = await build({
    entryPoints: [entry],
    bundle: true,
    platform: "browser",
    format: "iife",
    target: ["chrome120", "firefox140"],
    minify: true,
    legalComments: "none",
    charset: "utf8",
    write: false,
    outfile: "popup.js",
    logLevel: "silent",
  });
  const output = result.outputFiles?.find(file => file.path.endsWith("popup.js")) ?? result.outputFiles?.[0];
  if (!output) throw new ExtensionContractError("esbuild produced no popup.js output");
  return new Uint8Array(output.contents);
}

/**
 * Compiles and validates the package, then replaces the generated directory
 * and ZIP. Nothing is written until every validation has passed.
 */
export async function buildExtension({ sourceDir = DEFAULT_SOURCE_DIR, distDir = DEFAULT_DIST_DIR, target = "chromium" } = {}) {
  const spec = TARGETS[target];
  if (!spec) throw new ExtensionContractError(`unknown target: ${target}`);

  const manifestPath = join(sourceDir, "manifest.json");
  if (!existsSync(manifestPath)) {
    throw new ExtensionContractError(`missing manifest: ${relative(ROOT, manifestPath)}`);
  }
  const rawManifest = readFileSync(manifestPath, "utf8");
  let sourceManifest;
  try {
    sourceManifest = JSON.parse(rawManifest);
  } catch {
    throw new ExtensionContractError("manifest.json is not valid JSON");
  }
  const composed = target === "firefox" ? withFirefoxSettings(sourceManifest) : sourceManifest;
  const manifest = validateManifest(JSON.stringify(composed), target);

  const files = {};
  for (const name of staticAssetNames(sourceDir)) {
    files[name] = new Uint8Array(readFileSync(join(sourceDir, name)));
  }
  files["manifest.json"] = strToU8(`${JSON.stringify(manifest, null, 2)}\n`);
  files["popup.js"] = await bundlePopup(sourceDir);
  validatePackageContents(files);

  const zip = createExtensionZip(files);

  const extensionDir = join(distDir, spec.dirName);
  const zipPath = join(distDir, spec.zipName);
  const stagingDir = `${extensionDir}.staging-${process.pid}`;
  rmSync(stagingDir, { recursive: true, force: true });
  mkdirSync(stagingDir, { recursive: true });
  mkdirSync(distDir, { recursive: true });
  for (const [name, bytes] of Object.entries(files)) {
    const outputPath = join(stagingDir, name);
    mkdirSync(dirname(outputPath), { recursive: true });
    writeFileSync(outputPath, bytes);
  }
  rmSync(extensionDir, { recursive: true, force: true });
  renameSync(stagingDir, extensionDir);
  writeFileSync(zipPath, zip);

  return { extensionDir, zipPath };
}

function withFirefoxSettings(manifest) {
  return {
    ...manifest,
    browser_specific_settings: {
      gecko: {
        id: FIREFOX_ID,
        strict_min_version: "140.0",
        data_collection_permissions: { required: ["none"] },
      },
    },
  };
}

/** Reads a built ZIP back as a filename-to-bytes map, for tests and store checks. */
export function readExtensionZip(zip) {
  return unzipSync(zip);
}

async function main(argv) {
  const targetFlag = argv.indexOf("--target");
  const target = targetFlag >= 0 ? argv[targetFlag + 1] : "chromium";
  if (!target || !TARGETS[target]) {
    throw new ExtensionContractError(`usage: node scripts/build-extension.mjs [--target chromium|firefox]`);
  }
  const { extensionDir, zipPath } = await buildExtension({ target });
  console.log(`Built ${relative(ROOT, extensionDir)} and ${relative(ROOT, zipPath)}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error instanceof ExtensionContractError ? error.message : error);
    process.exit(1);
  });
}
