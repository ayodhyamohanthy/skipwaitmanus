// DEVICE-MATRIX: the enumeration rules, pinned. The matrix is only "every page" if the list is built from the sources
// rather than from memory, so what these pin is: the router is read (not a list), a parameterised route resolves to a
// real page, a token-shaped parameter never resolves to a secret, and a shard partitions the set exactly once.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { GROUP_PLAN_PAGES_ENABLED, isGroupPlanPagePath } from "../shared/groupPlanPages.ts";
import {
  FOCUS_ROUTE_PATHS,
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

// MATRIX-FOCUS (2 Jan 2027, owner): the per-commit run walks a reduced set on the full device set, because 142 routes
// on every iPhone and iPad is 56m04s (run 53320122917, step 11) and deploys land every twenty to seventy minutes. The
// full list keeps the nightly schedule. These pin that the reduced set is still derived from the router - a route that
// is deleted drops out instead of being requested as a 404 - and that it stays small enough to finish inside a bound a
// deploy can wait for.
describe("the per-commit focus set", () => {
  it("walks exactly the declared paths the router still serves, in the declared order", () => {
    const built = buildMatrixRoutes({ appSource: APP, scope: "focus" });
    expect(built.scope).toBe("focus");
    expect(built.routes.map(route => route.path)).toEqual([...FOCUS_ROUTE_PATHS]);
    expect(built.count).toBe(FOCUS_ROUTE_PATHS.length);
    expect(built.sources.focusDeclared).toBe(FOCUS_ROUTE_PATHS.length);
  });

  it("drops a declared path the router no longer serves rather than requesting it", () => {
    const renamed = APP.replace('<Route path="/ask"', '<Route path="/ask-renamed"');
    expect(renamed).not.toBe(APP);
    const built = buildMatrixRoutes({ appSource: renamed, scope: "focus" });
    expect(built.routes.map(route => route.path)).not.toContain("/ask");
    expect(built.count).toBe(FOCUS_ROUTE_PATHS.length - 1);
    // The declared count still travels, so a route that dropped out is visible next to the count the run produced.
    expect(built.sources.focusDeclared).toBe(FOCUS_ROUTE_PATHS.length);
  });

  it("stays small enough that a per-commit run can finish inside its bound", () => {
    const built = buildMatrixRoutes({ appSource: APP, scope: "focus" });
    expect(built.count).toBeGreaterThanOrEqual(8);
    expect(built.count).toBeLessThanOrEqual(15);
  });

  it("leaves the full sweep alone and carries no focus fields", () => {
    const full = buildMatrixRoutes({ appSource: APP, scope: "routes" });
    expect(full.count).toBeGreaterThan(100);
    expect(full.sources.focusDeclared).toBeUndefined();
  });
});

// The two-run shape (2 Jan 2027, owner): evidence on every commit, full coverage daily. What can be pinned about the
// workflow is which scope each trigger walks, the bound each gets, and that the nightly ignores an existing matrix
// result - the per-commit run must keep skipping a build it has already read.
describe("the device-matrix workflow runs the focus set per commit and the full list nightly", () => {
  const WORKFLOW = readFileSync(new URL("../.github/workflows/device-matrix.yml", import.meta.url), "utf8");

  it("walks the focus set on a deploy and the full router list on the schedule", () => {
    expect(WORKFLOW).toContain("MATRIX_SCOPE: ${{ github.event_name == 'schedule' && 'routes' || (inputs.scope || 'focus') }}");
  });

  it("bounds the per-commit run at 30 minutes and the nightly sweep at 120", () => {
    expect(WORKFLOW).toContain("timeout-minutes: ${{ github.event_name == 'schedule' && 120 || 30 }}");
  });

  it("has a nightly schedule and forces it, so a build that already has a result is still swept", () => {
    expect(WORKFLOW).toMatch(/schedule:\n\s+- cron: "30 20 \* \* \*"/);
    expect(WORKFLOW).toContain("FORCE: ${{ github.event_name == 'schedule' && '1' || (inputs.force || '0') }}");
  });

  it("offers the focus scope by hand and defaults to it", () => {
    expect(WORKFLOW).toContain("options: [focus, routes, pages, all]");
    expect(WORKFLOW).toMatch(/options: \[focus, routes, pages, all\]\n\s+default: focus/);
  });
});

// MATRIX-NIGHTLY-RECENCY (2 Jan 2027, owner): this repo gets about four scheduled deliveries a day whatever the cron
// says, so the cron means "at most once a day" only if the nightly checks when the last full sweep finished. The record
// is the workflow's own run history rather than a commit status, because a status lives on one commit and production
// moves daily.
describe("the nightly sweep is at most once a day whatever the scheduler delivers", () => {
  const WORKFLOW = readFileSync(new URL("../.github/workflows/device-matrix.yml", import.meta.url), "utf8");

  it("skips when a full sweep finished inside the last twenty hours, and says why", () => {
    expect(WORKFLOW).toContain("/actions/workflows/device-matrix.yml/runs?event=schedule&status=success");
    expect(WORKFLOW).toContain('"$age" -lt 72000');
    expect(WORKFLOW).toContain("inside the 20-hour recency guard");
  });

  it("reads the last sweep from the run history, not from a per-commit status", () => {
    const guardStart = WORKFLOW.indexOf("MATRIX-NIGHTLY-RECENCY");
    const guardEnd = WORKFLOW.indexOf('if [ "$FORCE" = "1" ]');
    expect(guardStart).toBeGreaterThan(-1);
    expect(guardEnd).toBeGreaterThan(guardStart);
    const guard = WORKFLOW.slice(guardStart, guardEnd);
    expect(guard).toContain("actions/workflows/device-matrix.yml/runs");
    expect(guard).not.toContain("commits/");
  });

  it("runs the guard before the force, so a forced nightly is still at most daily", () => {
    expect(WORKFLOW.indexOf("inside the 20-hour recency guard")).toBeLessThan(WORKFLOW.indexOf('if [ "$FORCE" = "1" ]'));
  });
});
