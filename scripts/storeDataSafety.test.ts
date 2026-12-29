// @vitest-environment node
// STORE-sdk-inventory (D-50001): STORE-COMPLIANCE §4 requires an SDK inventory built from the
// enforced CSP host list and the client script loaders, and answers to the store deletion and
// encryption questions. These assertions pin both: every host the browser can reach and every
// configuring VITE_* key is named in docs/STORE-DATA-SAFETY.md, the two declaration answers are
// present, and a host that is not in the parsed set is not in the inventory (so the check is live).
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const INVENTORY_PATH = "docs/STORE-DATA-SAFETY.md";
const COMPLIANCE_PATH = "docs/STORE-COMPLIANCE.md";
const MIDDLEWARE_PATH = "functions/_middleware.ts";
const LOADER_PATHS = [
  "client/src/main.tsx",
  "client/src/components/auth/DeviceAutoPrompt.tsx",
  "client/src/lib/mixpanel.ts",
  "client/src/pages/goal/employer-billing/employerBillingData.ts",
] as const;
const CONFIGURING_VARIABLES = [
  "VITE_MIXPANEL_TOKEN",
  "VITE_CLARITY_PROJECT_ID",
  "VITE_ANALYTICS_ENDPOINT",
  "VITE_ANALYTICS_WEBSITE_ID",
  "VITE_GOOGLE_ONE_TAP_CLIENT_ID",
  "VITE_SENTRY_DSN",
  "VITE_WORKOS_CLIENT_ID",
  "VITE_WEB_PUSH_ENABLED",
] as const;

const readText = (relativePath: string): string => readFileSync(path.join(ROOT, relativePath), "utf8");
const unique = (values: string[]): string[] => Array.from(new Set(values));

/** Normalise a CSP source or script URL to the host the inventory must name (`*.clarity.ms` → `clarity.ms`). */
function normaliseHost(source: string): string {
  const withScheme = source.includes("://") ? source : `https://${source}`;
  const host = new URL(withScheme).hostname.toLowerCase();
  return host.startsWith("*.") ? host.slice(2) : host;
}

function extractUrlSources(text: string): string[] {
  return Array.from(text.matchAll(/https:\/\/[^\s"'`]+/g), match => match[0]);
}

/** Every host literal in CSP_POLICY, including the *_HOSTS constants the directives interpolate. */
function parseCspHosts(source: string): string[] {
  const start = source.indexOf("const CSP_POLICY = [");
  const end = start < 0 ? -1 : source.indexOf('].join("; ")', start);
  if (start < 0 || end < 0) throw new Error("CSP_POLICY is missing from functions/_middleware.ts");
  const block = source.slice(start, end);
  const constants = new Map<string, string>();
  for (const match of source.matchAll(/const ([A-Z][A-Z0-9_]*HOSTS) = "([^"]+)";/g)) {
    constants.set(match[1], match[2]);
  }
  const expanded = block.replace(/\$\{([A-Z][A-Z0-9_]*HOSTS)\}/g, (_match, name: string) => {
    const value = constants.get(name);
    if (!value) throw new Error(`CSP_POLICY interpolates ${name} but the constant is not declared`);
    return value;
  });
  return unique(extractUrlSources(expanded).map(normaliseHost));
}

/** Every external script src the client loaders set, whether through a `*_SRC` constant or inline. */
function parseLoaderScriptHosts(sources: string[]): string[] {
  const hosts: string[] = [];
  for (const source of sources) {
    const scriptConstants = new Map<string, string>();
    for (const match of source.matchAll(/(?:export\s+)?const\s+([A-Z0-9_]+_SRC)\s*=\s*"(https:\/\/[^"]+)"/g)) {
      scriptConstants.set(match[1], match[2]);
    }
    for (const match of source.matchAll(/script\.src\s*=\s*"(https:\/\/[^"]+)"/g)) hosts.push(match[1]);
    for (const match of source.matchAll(/script\.src\s*=\s*([A-Z0-9_]+_SRC)\b/g)) {
      const value = scriptConstants.get(match[1]);
      if (!value) throw new Error(`script.src uses ${match[1]} but no such constant is declared`);
      hosts.push(value);
    }
  }
  return unique(hosts.map(normaliseHost));
}

/** Hosts from the parsed set that the inventory does not name. */
function hostsMissingFrom(inventory: string, hosts: string[]): string[] {
  const haystack = inventory.toLowerCase();
  return hosts.filter(host => !haystack.includes(host.toLowerCase()));
}

const inventoryText = (): string => {
  expect(existsSync(path.join(ROOT, INVENTORY_PATH)), `${INVENTORY_PATH} does not exist yet`).toBe(true);
  return readText(INVENTORY_PATH);
};

describe("store data safety inventory", () => {
  it("parses the CSP host literals and the client loader script hosts", () => {
    const cspHosts = parseCspHosts(readText(MIDDLEWARE_PATH));
    const loaderHosts = parseLoaderScriptHosts(LOADER_PATHS.map(readText));
    expect(cspHosts).toEqual(expect.arrayContaining([
      "cdn.usefathom.com",
      "static.cloudflareinsights.com",
      "cloudflareinsights.com",
      "accounts.google.com",
      "clarity.ms",
      "c.bing.com",
      "cdn.mxpnl.com",
      "api-js.mixpanel.com",
      "api.mixpanel.com",
      "api.workos.com",
      "chargebee.com",
      "api.razorpay.com",
      "razorpay.com",
      "o4511355895676928.ingest.de.sentry.io",
    ]));
    expect(loaderHosts).toEqual(expect.arrayContaining([
      "static.cloudflareinsights.com",
      "accounts.google.com",
      "cdn.mxpnl.com",
      "checkout.razorpay.com",
    ]));
  });

  it("names every host the CSP allows and every external script the loaders set", () => {
    const inventory = inventoryText();
    const parsed = unique([
      ...parseCspHosts(readText(MIDDLEWARE_PATH)),
      ...parseLoaderScriptHosts(LOADER_PATHS.map(readText)),
    ]);
    expect(hostsMissingFrom(inventory, parsed)).toEqual([]);
  });

  it("proves the coverage check is live: a host not in the parsed set is not in the inventory", () => {
    const inventory = inventoryText();
    const synthetic = "telemetry.example.test";
    const parsed = [
      ...parseCspHosts(readText(MIDDLEWARE_PATH)),
      ...parseLoaderScriptHosts(LOADER_PATHS.map(readText)),
    ];
    expect(hostsMissingFrom(inventory, [synthetic])).toEqual([synthetic]);
    expect(hostsMissingFrom(inventory, [...parsed, synthetic])).toEqual([synthetic]);
  });

  it("names every configuring VITE_* variable", () => {
    const inventory = inventoryText();
    for (const variable of CONFIGURING_VARIABLES) expect(inventory).toContain(variable);
  });

  it("answers the deletion and encryption questions", () => {
    const inventory = inventoryText();
    expect(inventory).toMatch(/^##+\s+Deletion\b/m);
    expect(inventory).toMatch(/^##+\s+Encryption\b/m);
    expect(inventory).toContain("PRIVACY-self-serve-account-deletion");
    expect(inventory.toLowerCase()).toContain("in transit");
    expect(inventory.toLowerCase()).toContain("at rest");
  });

  it("points STORE-COMPLIANCE §4 at the inventory", () => {
    const compliance = readText(COMPLIANCE_PATH);
    const section = compliance.slice(compliance.indexOf("## 4. Data declaration completeness"));
    const next = section.indexOf("\n## 5.", 1);
    const body = next > 0 ? section.slice(0, next) : section;
    expect(body).toContain(INVENTORY_PATH);
    expect(body).toMatch(/\*\*Status[^*]*\*\*|\*\*Status:\*\*/);
  });
});
