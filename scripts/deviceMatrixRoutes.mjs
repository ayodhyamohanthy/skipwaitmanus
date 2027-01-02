// DEVICE-MATRIX (owner direction, 1 Jan 2027: "Every page should be tested in every device").
//
// The page list is enumerated, never hand-picked: the app's own router supplies every route it can render, and the
// site's own sitemap supplies every public page it advertises. A new page is in the matrix the day it ships, and a
// deleted one drops out, because neither list is maintained by hand.
//
// A parameterised route is expanded with a representative from ROUTE_REPRESENTATIVES so `/explore/:slug` is a real page
// rather than a template. Token-shaped parameters get a well-formed unknown sentinel: a real invite or share token is a
// one-time secret, and a screenshot run must never mint one.
import { readFileSync, writeFileSync } from "node:fs";
import { GROUP_PLAN_PAGES_ENABLED, isGroupPlanPagePath } from "../shared/groupPlanPages.ts";

export const ORIGIN = "https://skipwait.me";

/** One representative per parameter name. Token shapes deliberately resolve to an unknown-but-well-formed value. */
export const ROUTE_REPRESENTATIVES = Object.freeze({
  slug: "stripe",
  companySlug: "stripe",
  domain: "stripe.com",
  jobPath: "959887-product-manager",
  handle: "demo",
  driveSlug: "matrix",
  requestId: "1",
  id: "1",
  kind: "matrix",
  linkCode: "matrix-unknown-link",
  vanityAlias: "matrix",
  token: "matrix-unknown-token",
  linkToken: "matrix-unknown-token",
  code: "matrix-unknown-code",
});

/** The unknown sentinel a token-shaped parameter resolves to, so a reading is never taken on a real secret. */
export const UNKNOWN_TOKEN = "matrix-unknown-token";

/**
 * Every route path the app's router declares, in source order, de-duplicated. `*` is dropped: a catch-all is not a page,
 * it is what the router does when nothing matched.
 */
export function routerRoutePaths(appSource) {
  const paths = [];
  const seen = new Set();
  const pattern = /<Route\s+path="([^"]+)"/g;
  for (const match of String(appSource).matchAll(pattern)) {
    const route = match[1].trim();
    if (!route || route === "*" || seen.has(route)) continue;
    seen.add(route);
    paths.push(route);
  }
  return paths;
}

/** Replace `:param` segments with the representative for that parameter, leaving static segments untouched. */
export function expandRoutePath(route, representatives = ROUTE_REPRESENTATIVES) {
  return String(route)
    .split("/")
    .map(segment => {
      if (!segment.startsWith(":")) return segment;
      const name = segment.slice(1);
      const value = representatives[name];
      if (!value) throw new Error(`device matrix: no representative for parameter ":${name}" in route "${route}"`);
      return value;
    })
    .join("/");
}

/** Sitemap URLs as site-relative paths: absolute URLs to this origin become paths, anything else is kept as a path. */
export function sitemapPaths(urls, origin = ORIGIN) {
  const out = [];
  const seen = new Set();
  for (const raw of urls) {
    const value = String(raw).trim();
    if (!value) continue;
    let pathname = value;
    try {
      const url = new URL(value, origin);
      if (url.origin !== new URL(origin).origin) continue;
      pathname = url.pathname;
    } catch {
      continue;
    }
    if (!pathname.startsWith("/")) pathname = `/${pathname}`;
    if (pathname.length > 1 && pathname.endsWith("/")) pathname = pathname.slice(0, -1);
    if (seen.has(pathname)) continue;
    seen.add(pathname);
    out.push(pathname);
  }
  return out;
}

/** `3/7` -> { index: 3, count: 7 }. A shard lets a large page set be covered across runs without a longer session. */
export function parseShard(text) {
  const value = String(text ?? "").trim();
  if (!value || value === "1/1") return { index: 1, count: 1 };
  const match = /^(\d+)\/(\d+)$/.exec(value);
  if (!match) throw new Error(`device matrix: shard "${value}" is not of the form i/n`);
  const index = Number(match[1]);
  const count = Number(match[2]);
  if (!Number.isInteger(index) || !Number.isInteger(count) || count < 1 || index < 1 || index > count) {
    throw new Error(`device matrix: shard "${value}" is out of range`);
  }
  return { index, count };
}

/**
 * Every route with a path to request: static paths as they are, parameterised ones expanded. A page the product
 * refuses at the edge because its page switch is off is not a page the matrix should ask for; the switch is read
 * from the same shared source the edge reads, so the day it turns on the route returns with no second edit.
 */
export function routerRoutes(appSource, { groupPlanPagesEnabled = GROUP_PLAN_PAGES_ENABLED } = {}) {
  return routerRoutePaths(appSource)
    .map(route => ({ route, path: expandRoutePath(route) }))
    .filter(entry => groupPlanPagesEnabled || !isGroupPlanPagePath(entry.path));
}

/**
 * MATRIX-FOCUS (2 Jan 2027, owner): the per-commit run cannot walk the whole list on every device. On 2 Jan 2027 the
 * iPhone/iPad half alone took 56m04s over 142 routes (run 53320122917, step 11, 15:51:32Z-16:47:36Z) while deploys land
 * every twenty to seventy minutes, so a full sweep finishes after the build it was testing has been replaced. The
 * per-commit run walks this set instead - one route per surface where a device regression would be visible - and the
 * full list runs on the nightly schedule.
 *
 * Every path here is looked up in the router's own list rather than requested blindly, so a route that is deleted or
 * switched off drops out of the focus set instead of being asked for as a 404. The account menu is an overlay rather
 * than a route, so it is covered by the two pages it is opened on and lands on: / and /settings.
 */
export const FOCUS_ROUTE_PATHS = Object.freeze([
  "/", // the landing page: the first paint on every device
  "/sign-in", // the sign-in form
  "/start", // the seeker start flow
  "/explore", // search with results
  "/explore/stripe", // the same surface scoped to a company, which renders a different header
  "/companies/stripe.com", // a company page: the densest layout in the product
  "/jobs", // jobs with results, the list the product exists for
  "/jobs/959887-product-manager", // a job detail, where a seeker acts
  "/ask", // the ask sheet, the one modal flow rather than a page
  "/p/demo", // a public profile, the page a referrer shares
  "/referrer-home", // the referrer home, the other half of the product
  "/settings", // where the account menu's items land
]);

/**
 * The matrix list for one run. `scope` picks the source: `routes` is the router (the full sweep), `pages` is the
 * sitemap (the long tail, run in shards), `all` is both de-duplicated by path, `focus` is the per-commit subset above.
 */
export function buildMatrixRoutes({ appSource, sitemapUrls = [], origin = ORIGIN, scope = "routes", shard = "1/1", groupPlanPagesEnabled = GROUP_PLAN_PAGES_ENABLED }) {
  const wanted = String(scope);
  if (!["routes", "pages", "all", "focus"].includes(wanted)) throw new Error(`device matrix: unknown scope "${scope}"`);
  const entries = [];
  const seen = new Set();
  const push = (path, route, source) => {
    if (seen.has(path)) return;
    seen.add(path);
    entries.push({ route, path, source });
  };
  if (wanted === "routes" || wanted === "all" || wanted === "focus") {
    for (const entry of routerRoutes(appSource, { groupPlanPagesEnabled })) push(entry.path, entry.route, "router");
  }
  if (wanted === "focus") {
    // Keep the declared order, and keep only what the router still serves.
    const byPath = new Map(entries.map(entry => [entry.path, entry]));
    entries.length = 0;
    seen.clear();
    for (const path of FOCUS_ROUTE_PATHS) {
      const entry = byPath.get(path);
      if (entry) push(entry.path, entry.route, "router");
    }
  }
  if (wanted === "pages" || wanted === "all") {
    for (const path of sitemapPaths(sitemapUrls, origin)) push(path, path, "sitemap");
  }
  const { index, count } = parseShard(shard);
  const sharded = count === 1 ? entries : entries.filter((_, position) => position % count === index - 1);
  // `expected` is the whole set this scope should cover and `count` is this shard's slice. A run that enumerates fewer
  // pages than the sources hold is the same defect as a shard that silently skipped its steps, so both numbers travel
  // with the list and the workflow compares them.
  return {
    scope: wanted,
    shard: `${index}/${count}`,
    expected: entries.length,
    total: entries.length,
    count: sharded.length,
    sources: {
      router: entries.filter(entry => entry.source === "router").length,
      sitemap: entries.filter(entry => entry.source === "sitemap").length,
      sitemapUrls: sitemapPaths(sitemapUrls, origin).length,
      sitemapLines: sitemapUrls.length,
      // How many focus paths were declared, so a route that dropped out of the router is visible next to the count.
      ...(wanted === "focus" ? { focusDeclared: FOCUS_ROUTE_PATHS.length } : {}),
    },
    routes: sharded,
  };
}

function main(argv) {
  const args = new Map();
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (!key.startsWith("--")) continue;
    const value = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[(i += 1)] : "true";
    args.set(key.slice(2), value);
  }
  const appPath = args.get("app") ?? "client/src/App.tsx";
  const origin = args.get("origin") ?? ORIGIN;
  const scope = args.get("scope") ?? "routes";
  const shard = args.get("shard") ?? "1/1";
  const sitemapFile = args.get("sitemap");
  const out = args.get("out");
  const sitemapUrls = sitemapFile ? readFileSync(sitemapFile, "utf8").split("\n").map(line => line.trim()).filter(Boolean) : [];
  const built = buildMatrixRoutes({ appSource: readFileSync(appPath, "utf8"), sitemapUrls, origin, scope, shard });
  console.log(`device matrix: scope=${built.scope} shard=${built.shard} expected=${built.expected} this run=${built.count}`);
  console.log(`device matrix: sources router=${built.sources.router} sitemap=${built.sources.sitemap} (sitemap lines=${built.sources.sitemapLines}, accepted=${built.sources.sitemapUrls})`);
  for (const entry of built.routes) console.log(`  ${entry.path}  (${entry.source})`);
  if (out) {
    const payload = { origin, scope: built.scope, shard: built.shard, expected: built.expected, total: built.total, count: built.count, sources: built.sources, routes: built.routes };
    writeFileSync(out, `${JSON.stringify(payload, null, 2)}\n`);
    console.log(`device matrix: wrote ${built.count} route(s) to ${out}`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(`::error::device matrix: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
