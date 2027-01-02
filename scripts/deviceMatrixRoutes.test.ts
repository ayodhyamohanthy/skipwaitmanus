// DEVICE-MATRIX: the enumeration rules, pinned. The matrix is only "every page" if the list is built from the sources
// rather than from memory, so what these pin is: the router is read (not a list), a parameterised route resolves to a
// real page, a token-shaped parameter never resolves to a secret, and a shard partitions the set exactly once.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { GROUP_PLAN_PAGES_ENABLED, isGroupPlanPagePath } from "../shared/groupPlanPages.ts";
import {
  ROUTE_REPRESENTATIVES,
  UNKNOWN_TOKEN,
  buildMatrixRoutes,
  expandRoutePath,
  parseShard,
  routerRoutePaths,
  sitemapPaths,
} from "./deviceMatrixRoutes.mjs";

const APP = readFileSync(new URL("../client/src/App.tsx", import.meta.url), "utf8");

describe("router enumeration", () => {
  it("reads every route the router declares, once each, and never the catch-all", () => {
    const routes = routerRoutePaths(APP);
    expect(routes.length).toBeGreaterThan(100);
    expect(new Set(routes).size).toBe(routes.length);
    expect(routes).not.toContain("*");
    expect(routes).toContain("/explore/:slug");
    expect(routes).toContain("/");
  });

  it("expands every parameter, so no route is requested as a template", () => {
    const expanded = routerRoutePaths(APP).map(route => expandRoutePath(route));
    expect(expanded.some(route => route.includes(":"))).toBe(false);
    expect(expandRoutePath("/explore/:slug")).toBe("/explore/stripe");
    expect(expandRoutePath("/refer/:companySlug/:vanityAlias")).toBe("/refer/stripe/matrix");
  });

  it("resolves a token-shaped parameter to the unknown sentinel, never to something minted", () => {
    expect(expandRoutePath("/r/:token")).toBe(`/r/${UNKNOWN_TOKEN}`);
    expect(expandRoutePath("/email-review/:linkToken")).toBe(`/email-review/${UNKNOWN_TOKEN}`);
    expect(Object.values(ROUTE_REPRESENTATIVES)).not.toContain("");
  });

  it("fails loudly on a parameter it has no representative for, rather than requesting the template", () => {
    expect(() => expandRoutePath("/x/:brandNewParam")).toThrow(/brandNewParam/);
  });
});

describe("sitemap enumeration", () => {
  it("keeps same-origin paths, de-duplicates them, and drops other origins", () => {
    const paths = sitemapPaths([
      "https://skipwait.me/jobs",
      "https://skipwait.me/jobs/",
      "https://skipwait.me/jobs",
      "https://elsewhere.example/jobs",
      "/pricing",
    ]);
    expect(paths).toEqual(["/jobs", "/pricing"]);
  });
});

describe("shards", () => {
  it("accepts the default and a real shard, and refuses nonsense", () => {
    expect(parseShard("")).toEqual({ index: 1, count: 1 });
    expect(parseShard("1/1")).toEqual({ index: 1, count: 1 });
    expect(parseShard("2/6")).toEqual({ index: 2, count: 6 });
    expect(() => parseShard("0/6")).toThrow();
    expect(() => parseShard("7/6")).toThrow();
    expect(() => parseShard("abc")).toThrow();
  });

  it("partitions the list exactly once across every shard", () => {
    const all = buildMatrixRoutes({ appSource: APP, scope: "routes" });
    const seen: string[] = [];
    for (let index = 1; index <= 4; index += 1) {
      const part = buildMatrixRoutes({ appSource: APP, scope: "routes", shard: `${index}/4` });
      seen.push(...part.routes.map(route => route.path));
    }
    expect(seen.length).toBe(all.total);
    expect(new Set(seen).size).toBe(all.total);
  });
});

describe("page switches", () => {
  it("enumerates only the pages the product serves while the Group Plan switch is off", () => {
    expect(GROUP_PLAN_PAGES_ENABLED).toBe(false);
    const built = buildMatrixRoutes({ appSource: APP, scope: "routes" });
    expect(built.expected).toBe(142);
    expect(built.routes.some(entry => isGroupPlanPagePath(entry.path))).toBe(false);
    expect(built.routes.some(entry => entry.path.startsWith("/groups"))).toBe(false);
  });

  it("restores the four Group Plan routes automatically when the switch is on", () => {
    const built = buildMatrixRoutes({ appSource: APP, scope: "routes", groupPlanPagesEnabled: true });
    const paths = built.routes.map(entry => entry.path);
    for (const path of ["/groups", "/groups/claim", "/groups/claim/matrix-unknown-token", "/groups/permissions"]) {
      expect(paths).toContain(path);
    }
  });

  it("keeps expected404 empty so dark routes are never hidden as expected 404s", () => {
    const expectations = JSON.parse(readFileSync(new URL("../e2e/devices/matrixExpectations.json", import.meta.url), "utf8"));
    expect(expectations.expected404).toEqual([]);
  });
});

describe("the list itself", () => {
  it("covers the router and the sitemap without listing the same page twice", () => {
    const built = buildMatrixRoutes({
      appSource: APP,
      scope: "all",
      sitemapUrls: ["https://skipwait.me/", "https://skipwait.me/a-page-only-the-sitemap-knows"],
    });
    expect(built.total).toBe(built.count);
    expect(built.expected).toBe(built.total);
    expect(built.sources.router).toBeGreaterThan(100);
    expect(built.sources.sitemap).toBe(1);
    expect(new Set(built.routes.map(route => route.path)).size).toBe(built.total);
    // A page in both sources is one page: the router's entry wins because it names the route that renders it.
    const root = built.routes.find(route => route.path === "/");
    expect(root?.source).toBe("router");
    const sitemapOnly = built.routes.find(route => route.path === "/a-page-only-the-sitemap-knows");
    expect(sitemapOnly?.source).toBe("sitemap");
  });

  it("refuses a scope it does not know, rather than quietly running nothing", () => {
    expect(() => buildMatrixRoutes({ appSource: APP, scope: "everything" })).toThrow(/unknown scope/);
  });
});
