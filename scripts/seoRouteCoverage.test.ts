import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { isKnownRoute, KNOWN_ROUTE_PATTERNS, onRequest } from "../functions/_middleware";
import { STATIC_ROUTES } from "../functions/sitemap.xml";
import { ENTRY_ROUTES, PUBLIC_ROUTES } from "../shared/publicRoutes";
import { PUBLIC_PAGES, publicSnapshots } from "./prerender-public-pages";
import * as companySeoContract from "../shared/companySeo";
import * as groupPlanPagesContract from "../shared/groupPlanPages";

/**
 * The route tables are the contract that keeps skipwait.me from advertising an
 * unbounded set of duplicate URLs. Three lists have to agree:
 *
 * - `client/src/App.tsx` — the screens the single-page app can actually render.
 * - `functions/_middleware.ts` — which of those paths report 200 instead of 404.
 * - `shared/publicRoutes.ts` / `functions/sitemap.xml.ts` — which of them we ask
 *   a crawler to index.
 *
 * A route added to one list and not the others is a bug in whichever direction
 * it points: a screen that 404s for a visitor, or a sitemap URL with no page
 * behind it. Both fail here.
 */
const appSource = readFileSync(new URL("../client/src/App.tsx", import.meta.url), "utf8");
const appRoutes = [...appSource.matchAll(/<Route\s+path="([^"]+)"/g)].map(match => match[1]!);

describe("route tables agree with the screens the app renders", () => {
  it("finds every routed screen in App.tsx", () => {
    expect(appRoutes.length).toBeGreaterThan(30);
    expect(appRoutes).toContain("/");
  });

  it("serves 200 for every screen the router declares", () => {
    for (const route of appRoutes) {
      expect(KNOWN_ROUTE_PATTERNS, `${route} is routed in App.tsx but missing from functions/_middleware.ts`).toContain(route);
    }
  });

  it("does not claim screens the router does not declare", () => {
    for (const pattern of KNOWN_ROUTE_PATTERNS) {
      expect(appRoutes, `${pattern} is served by the middleware but not routed in App.tsx`).toContain(pattern);
    }
  });

  it("serves the token request-share landing without listing it for indexing", () => {
    expect(appRoutes).toContain("/request-share/:token");
    expect(KNOWN_ROUTE_PATTERNS).toContain("/request-share/:token");
    expect(isKnownRoute(`/request-share/${"A".repeat(43)}`)).toBe(true);
    expect(JSON.stringify(PUBLIC_ROUTES)).not.toContain("request-share");
    expect(JSON.stringify(STATIC_ROUTES)).not.toContain("request-share");
  });
});

describe("isKnownRoute answers the way the status rule needs", () => {
  it("accepts real screens, including parameterised ones", () => {
    for (const path of ["/", "/jobs", "/wall", "/start", "/settings", "/share-card/tok_123", "/fast/abc", "/admin/users", "/conversation/42", "/circles", "/circles/join/abc"]) {
      expect(isKnownRoute(path), `${path} should be a real route`).toBe(true);
    }
  });

  it("rejects the near-miss URLs that used to answer 200", () => {
    for (const path of ["/home", "/Wall", "/ABOUT", "/this-page-does-not-exist", "/sitemap.xml.gz", "/favicon.ico2", "/job", "//", "/start/extra"]) {
      expect(isKnownRoute(path), `${path} should not be indexable`).toBe(false);
    }
  });

  it("passes a trailing slash through so Pages can still 308 it to the canonical path", () => {
    // Load-bearing: this middleware runs *before* Cloudflare Pages normalises
    // `/about/` to `/about`. Reporting 404 here would replace the existing
    // single-hop 308 with a dead end and add a redirect hop to every such link.
    for (const path of ["/jobs/", "/about/", "/wall/"]) {
      expect(isKnownRoute(path), `${path} must reach Pages so its 308 to the canonical path still happens`).toBe(true);
    }
  });

  it("rejects paths that merely start with a real route name", () => {
    expect(isKnownRoute("/jobss")).toBe(false);
    expect(isKnownRoute("/start-over")).toBe(false);
    expect(isKnownRoute("/administrator")).toBe(false);
  });
});

function companyPageContext(pathname: string): Parameters<typeof onRequest>[0] {
  return {
    request: new Request(`https://skipwait.me${pathname}`),
    env: {}, params: {}, data: {}, functionPath: pathname,
    waitUntil: () => {}, passThroughOnException: () => {},
    next: async () => new Response("<!doctype html><title>App shell</title>", { headers: { "Content-Type": "text/html" } }),
  };
}

describe("the worldwide company door launches only with its feature", () => {
  it("keeps the rollback worldwide door a real noindex 404", async () => {
    vi.resetModules();
    vi.doMock("../shared/companySeo", () => ({ ...companySeoContract, COMPANY_SEO_ENABLED: false }));
    try {
      const off = await import("../functions/_middleware");
      expect(off.isKnownRoute("/companies/acme.com")).toBe(false);
      const response = await off.onRequest(companyPageContext("/companies/acme.com"));
      expect(response.status).toBe(404);
      expect(response.headers.get("X-Robots-Tag")).toBe("noindex, follow");
    } finally {
      vi.doUnmock("../shared/companySeo");
      vi.resetModules();
    }
  });

  it("accepts only valid worldwide domains when enabled, preserving ordinary routes", async () => {
    vi.resetModules();
    vi.doMock("../shared/companySeo", () => ({ ...companySeoContract, COMPANY_SEO_ENABLED: true }));
    try {
      // Reload the boundary with the released worldwide door switch on.
      const enabled = await import("../functions/_middleware");
      for (const pathname of ["/companies/acme.com", "/companies/acme.com/"]) {
        expect(enabled.isKnownRoute(pathname)).toBe(true);
        expect((await enabled.onRequest(companyPageContext(pathname))).status).toBe(200);
      }
      for (const pathname of ["/companies/", "/companies/gmail.com", "/companies/127.0.0.1", "/companies/acme.com/extra"]) {
        expect(enabled.isKnownRoute(pathname)).toBe(false);
        const response = await enabled.onRequest(companyPageContext(pathname));
        expect(response.status).toBe(404);
        expect(response.headers.get("X-Robots-Tag")).toBe("noindex, follow");
      }
      for (const pathname of ["/", "/explore/acme", "/jobs", "/sign-in", "/admin/users/7/support"]) expect(enabled.isKnownRoute(pathname)).toBe(true);
      expect(enabled.KNOWN_ROUTE_PATTERNS).toContain("/companies/:domain");
      expect(appRoutes).toContain("/companies/:domain");
    } finally {
      vi.doUnmock("../shared/companySeo");
      vi.resetModules();
    }
  });
});

describe("the Group Plan pages answer only with their switch (GROUP-buyer-ui, D-826)", () => {
  const groupPaths = ["/groups", "/groups/", "/groups/claim", "/groups/claim/a1b2c3", "/groups/permissions"];

  it("answers every /groups page as an unknown path (404) while Group Plan is off", async () => {
    vi.resetModules();
    vi.doMock("../shared/groupPlanPages", () => ({ ...groupPlanPagesContract, GROUP_PLAN_PAGES_ENABLED: false }));
    try {
      const off = await import("../functions/_middleware");
      for (const pathname of groupPaths) {
        expect(off.isKnownRoute(pathname), pathname).toBe(false);
        const response = await off.onRequest(companyPageContext(pathname));
        expect(response.status, pathname).toBe(404);
      }
      for (const pathname of ["/", "/jobs", "/explore/acme", "/requests"]) expect(off.isKnownRoute(pathname), pathname).toBe(true);
      const offRoutes = await import("../shared/publicRoutes");
      const listed = [...offRoutes.PUBLIC_ROUTES, ...offRoutes.ENTRY_ROUTES].map(route => route.route);
      for (const route of groupPlanPagesContract.GROUP_PLAN_PAGE_ROUTES) expect(listed, route).not.toContain(route);
    } finally {
      vi.doUnmock("../shared/groupPlanPages");
      vi.resetModules();
    }
  });

  it("serves the /groups pages once the release turns Group Plan on (entry pages keep their noindex meta)", async () => {
    vi.resetModules();
    vi.doMock("../shared/groupPlanPages", () => ({ ...groupPlanPagesContract, GROUP_PLAN_PAGES_ENABLED: true }));
    try {
      const on = await import("../functions/_middleware");
      for (const pathname of groupPaths) {
        expect(on.isKnownRoute(pathname), pathname).toBe(true);
        const response = await on.onRequest(companyPageContext(pathname));
        expect(response.status, pathname).toBe(200);
      }
      expect(on.isKnownRoute("/groups/quote/1")).toBe(false);
      const onRoutes = await import("../shared/publicRoutes");
      const entries = onRoutes.ENTRY_ROUTES.map(route => route.route);
      for (const route of groupPlanPagesContract.GROUP_PLAN_PAGE_ROUTES) expect(entries, route).toContain(route);
    } finally {
      vi.doUnmock("../shared/groupPlanPages");
      vi.resetModules();
    }
  });
});

describe("the indexable surface stays inside the screens that exist", () => {
  it("only advertises paths the app can render", () => {
    for (const { route } of PUBLIC_ROUTES) {
      expect(isKnownRoute(route), `${route} is advertised for indexing but is not a real screen`).toBe(true);
    }
  });

  it("only declares entry routes the app can render (QUALITY-signed-in-routes-identity)", () => {
    for (const { route } of ENTRY_ROUTES) {
      expect(isKnownRoute(route), `${route} is an entry route but is not a real screen`).toBe(true);
    }
  });

  it("keeps the sitemap and the route registry identical", () => {
    // Order is not part of the contract — a crawler reads the sitemap as a set.
    // The per-path metadata is, because changefreq and priority are the signals
    // we are deliberately making a claim about.
    expect([...STATIC_ROUTES].map(entry => entry.path).sort()).toEqual(PUBLIC_ROUTES.map(route => route.route).sort());
    for (const entry of STATIC_ROUTES) {
      const declared = PUBLIC_ROUTES.find(route => route.route === entry.path);
      expect(declared, `${entry.path} is in the sitemap but not in shared/publicRoutes.ts`).toBeDefined();
      expect(entry.changefreq).toBe(declared!.changefreq);
      expect(entry.priority).toBe(declared!.priority);
    }
  });

  it("still gives every sitemap URL a prerendered page for crawlers", () => {
    // "/es" and "/pt-br" are prerendered by the landing snapshot step, like "/" (I18N-es-pt-landing waves B + C).
    const prerendered = new Set(["/", "/es", "/pt-br", ...PUBLIC_PAGES.map(page => page.route), ...publicSnapshots().map(page => page.route)]);
    for (const entry of STATIC_ROUTES) {
      expect(prerendered.has(entry.path), `${entry.path} is in the sitemap but has no prerendered HTML`).toBe(true);
    }
    expect(prerendered.size).toBe(PUBLIC_ROUTES.length);
  });
});

describe("a change to the crawlable output still reaches production", () => {
  // The Sep 24 stall started because a deploy failed silently, and the reason a
  // copy-only edit can never ship is a path filter missing a build input. Both
  // are cheap to assert here and expensive to discover in a Search Console report.
  it("keeps every deploy workflow watching the files its build reads", () => {
    const script = path.resolve(import.meta.dirname, "check-deploy-triggers.mjs");
    expect(() => execFileSync(process.execPath, [script], { stdio: "pipe" })).not.toThrow();
  });
});
describe("job page route and legacy query redirect (D-545)", () => {
  it("treats /jobs/<id>-<slug> as a known route and rejects extra segments", () => {
    expect(isKnownRoute("/jobs/91-senior-software-engineer")).toBe(true);
    expect(isKnownRoute("/jobs/91-senior-software-engineer/extra")).toBe(false);
  });

  it("301s /jobs?job=<id> to the role's own path through the API binding and keeps other query parameters", async () => {
    const binding = vi.fn(async () => new Response(JSON.stringify({ job: { id: 91, title: "Senior Software Engineer" } }), { status: 200 }));
    const next = vi.fn(async () => new Response("<!doctype html>", { headers: { "Content-Type": "text/html" } }));
    const response = await onRequest({
      request: new Request("https://skipwait.me/jobs?job=91&q=eng"), env: { API: { fetch: binding } }, params: {}, data: {},
      functionPath: "/jobs", waitUntil: () => {}, passThroughOnException: () => {}, next,
    } as never);
    expect(response.status).toBe(301);
    expect(response.headers.get("location")).toBe("/jobs/91-senior-software-engineer?q=eng");
    expect(binding.mock.calls.map(call => String(call[0]))).toEqual(["https://skipwait.me/api/jobs/91"]);
    expect(next).not.toHaveBeenCalled();
  });

  it("leaves the request to the page when the role is unknown or the read fails, and ignores malformed or repeated ids", async () => {
    const next = vi.fn(async () => new Response("<!doctype html>", { headers: { "Content-Type": "text/html" } }));
    const contextFor = (url: string, binding: ReturnType<typeof vi.fn>) => ({
      request: new Request(url), env: { API: { fetch: binding } }, params: {}, data: {}, functionPath: "/jobs",
      waitUntil: () => {}, passThroughOnException: () => {}, next,
    });
    const missing = vi.fn(async () => new Response("{}", { status: 404 }));
    const response = await onRequest(contextFor("https://skipwait.me/jobs?job=91", missing) as never);
    expect(next).toHaveBeenCalledTimes(1);
    expect(response.status).toBe(200);
    next.mockClear();
    const down = vi.fn(async () => { throw new Error("down"); });
    await onRequest(contextFor("https://skipwait.me/jobs?job=91", down) as never);
    expect(next).toHaveBeenCalledTimes(1);
    next.mockClear();
    const malformed = vi.fn();
    await onRequest(contextFor("https://skipwait.me/jobs?job=abc", malformed) as never);
    expect(malformed).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledTimes(1);
    next.mockClear();
    await onRequest(contextFor("https://skipwait.me/jobs?job=91&job=92", malformed) as never);
    expect(malformed).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledTimes(1);
  });
});
