import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Static response headers the Pages target publishes from client/public/_headers (copied into
 * dist/public and read by `wrangler pages deploy` at the published root). Unversioned worker
 * scripts must revalidate on every visit; content-hashed /assets/* files can be immutable.
 */
type HeaderBlock = { path: string; headers: Map<string, string>; removed: Set<string> };

function parseHeaderBlocks(source: string): HeaderBlock[] {
  const blocks: HeaderBlock[] = [];
  let current: HeaderBlock | null = null;
  for (const raw of source.split(/\r?\n/)) {
    const line = raw.trimEnd();
    if (!line.trim() || line.trimStart().startsWith("#")) continue;
    if (!/^[ \t]/.test(line)) {
      current = { path: line.trim(), headers: new Map(), removed: new Set() };
      blocks.push(current);
      continue;
    }
    if (!current) continue;
    const text = line.trim();
    if (text.startsWith("!")) {
      current.removed.add(text.slice(1).trim().toLowerCase());
      continue;
    }
    const colon = text.indexOf(":");
    if (colon === -1) continue;
    current.headers.set(text.slice(0, colon).trim().toLowerCase(), text.slice(colon + 1).trim());
  }
  return blocks;
}

const source = readFileSync(path.resolve(import.meta.dirname, "../client/public/_headers"), "utf8");
const blocks = parseHeaderBlocks(source);
const blockFor = (route: string) => blocks.find((block) => block.path === route);
const headerFor = (route: string, name: string) => blockFor(route)?.headers.get(name.toLowerCase());

describe("Pages static cache headers", () => {
  it("makes the unversioned service worker scripts revalidate on every visit", () => {
    for (const route of ["/sw.js", "/sw-prefetch.js"]) {
      expect(headerFor(route, "Cache-Control"), route).toBe("public, max-age=0, must-revalidate");
    }
  });

  it("caches content-hashed assets for a year as immutable", () => {
    expect(headerFor("/assets/*", "Cache-Control")).toBe("public, max-age=31536000, immutable");
  });

  it("keeps both existing .well-known rules", () => {
    expect(headerFor("/.well-known/*", "Content-Type")).toBe("application/json");
    expect(headerFor("/.well-known/*", "Access-Control-Allow-Origin")).toBe("*");
    expect(headerFor("/.well-known/*", "Cache-Control")).toBe("public, max-age=300");
    expect(blockFor("/.well-known/security.txt")?.removed.has("content-type")).toBe(true);
    expect(headerFor("/.well-known/security.txt", "Content-Type")).toBe("text/plain; charset=utf-8");
  });

  it("leaves wildcard, HTML and /jobs/* routes on the Pages default", () => {
    for (const block of blocks) {
      expect(["/", "/*", "/jobs/*"]).not.toContain(block.path);
      expect(block.path.startsWith("/jobs/")).toBe(false);
      expect(block.path.toLowerCase().endsWith(".html")).toBe(false);
    }
  });
});
