import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { allowlistFromWrangler, inScope } from "./gateRouteGuard.mjs";

// GATE-route-guard (31 Dec 2026): the guard exists because the gate runs journeys against the container while
// production serves documents from Pages. These tests pin the two things that make it trustworthy: the allowlist is
// derived from the routing rather than typed by hand, and a path outside it is out of scope whatever it looks like.

const wrangler = readFileSync("wrangler.jsonc", "utf8");

describe("the gate's route guard", () => {
  it("derives the allowlist from wrangler.jsonc, so it cannot drift from the routing", () => {
    const allow = allowlistFromWrangler(wrangler);
    expect(allow).toContain("/api/");
    expect(allow).toContain("/companies/");
    expect(allow).toContain("/explore/");
    expect(allow).toContain("/sitemap.xml");
  });

  it("ignores another zone's routes", () => {
    const allow = allowlistFromWrangler(wrangler, "example.com");
    expect(allow).toEqual([]);
  });

  it("keeps the Worker's document and API routes in scope", () => {
    const allow = allowlistFromWrangler(wrangler);
    for (const path of ["/api/health", "/api/companies/acme/jobs", "/companies/acme", "/explore", "/explore/wipro", "/sitemap-jobs.xml"]) {
      expect(inScope(path, allow), path).toBe(true);
    }
  });

  it("treats a Pages document route as out of scope, which is the whole point", () => {
    const allow = allowlistFromWrangler(wrangler);
    // /jobs/* is a Pages Function (functions/jobs/[id].ts), and / is the Pages front door: neither is served by the
    // container in production, so a journey on either measures a document no user receives from it.
    for (const path of ["/", "/jobs/abc-123", "/requests", "/inbox", "/referrer-home"]) {
      expect(inScope(path, allow), path).toBe(false);
    }
  });

  it("does not let a prefix match something that merely starts with its letters", () => {
    const allow = ["/api/"];
    expect(inScope("/api", allow)).toBe(true);
    expect(inScope("/apix", allow)).toBe(false);
    expect(inScope("/api/../jobs/1", allow)).toBe(true); // the guard reads pathname; the container normalises it
  });
});
