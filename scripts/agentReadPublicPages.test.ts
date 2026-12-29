// @vitest-environment node
// QUALITY-public-agent-read (D-528, D-443) and QUALITY-newer-routes-identity (D-1054):
// the public and entry URLs that served the home shell get their own plain HTML —
// title, description, canonical, h1, facts and matching JSON-LD — and /status gets
// its matching JSON-LD on its dynamic plain-HTML response. Plain HTTP fetches (no
// JavaScript) are the measure.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { main } from "./prerender-public-pages";
import { escapeHtml } from "./prerenderSeo";
import { ENTRY_ROUTES, PUBLIC_ROUTES, publicRoute, type PublicRoute } from "../shared/publicRoutes";
import { SITEMAP_STATIC_ROUTES } from "../shared/sitemap";
import { renderStatusHtml } from "../functions/status";
import { onRequest } from "../functions/_middleware";
import { HELP_ANSWERS, SAFETY_ANSWERS } from "../client/src/pages/goal/support/supportContent";
import { GROUP_PLAN_PAGE_ROUTES, GROUP_PLAN_PAGES_ENABLED } from "../shared/groupPlanPages";

const SHELL = [
  "<!doctype html><html lang=\"en\"><head>",
  "<title>shell</title>",
  '<meta name="description" content="shell" />',
  '<link rel="canonical" href="https://skipwait.me/" />',
  '<meta property="og:title" content="shell" />',
  '<meta property="og:description" content="shell" />',
  '<meta property="og:url" content="https://skipwait.me/" />',
  '<meta name="twitter:title" content="shell" />',
  '<meta name="twitter:description" content="shell" />',
  // PERF-hero-static-island: the island container is part of the shell contract, so the fixture carries it the
  // same way client/index.html does; the prerender refuses a template without it.
  "</head><body><div id=\"sw-hero-island\" data-sw-island=\"hero\" data-sw-island-canonical=\"/\"></div>",
  "<div id=\"root\"></div></body></html>",
].join("");

const INFO = ["/help", "/guidelines", "/safety", "/report", "/suggest-company", "/for-companies", "/developers", "/app-states", "/emails"];
const ENTRY = ["/sign-in", "/verify", "/reviewer-sign-in", "/forgot-password", "/reset-password", "/offline"];
// QUALITY-newer-routes-identity (D-1054): the four released routes added after QUALITY-public-agent-read.
const NEWER_ENTRY = ["/company/claim", "/circles", "/referrer/find-candidates", "/referrer/wall-link"];
// QUALITY-signed-in-routes-identity (D-1082): the remaining static signed-in routes.
const SIGNED_IN = [
  "/requests", "/billing", "/settings", "/inbox", "/skippy", "/verified-history", "/ask", "/start",
  "/landed", "/share", "/groups", "/post-opportunity", "/referrer/impact", "/messages", "/notifications",
  "/onboarding", "/profile", "/radar", "/warm-paths", "/work", "/wallet", "/request", "/thread", "/invite",
  "/admin-review", "/approve", "/assistants", "/agents", "/connect-assistant", "/developer-console",
  "/alerts", "/referral-proof", "/share-target", "/groups/claim", "/groups/permissions", "/drives/new",
  "/employer/billing", "/employer/opportunities", "/employer/talent",
  // GROUP-buyer-ui (D-826): the Group Plan pages have their own HTML only while the switch is on.
].filter(routePath => GROUP_PLAN_PAGES_ENABLED || !(GROUP_PLAN_PAGE_ROUTES as readonly string[]).includes(routePath));
const fileFor = (routePath: string): string => (routePath === "/" ? "index.html" : `${routePath.slice(1)}.html`);
const routeFor = (routePath: string): PublicRoute => publicRoute(routePath) ?? ENTRY_ROUTES.find(entry => entry.route === routePath)!;

let dist: string;
beforeAll(async () => {
  dist = mkdtempSync(path.join(tmpdir(), "skipwait-agent-read-"));
  writeFileSync(path.join(dist, "index.html"), SHELL);
  await main(dist);
}, 60_000);
afterAll(() => { if (dist) rmSync(dist, { recursive: true, force: true }); });

function jsonLd(html: string): Record<string, unknown>[] {
  return [...html.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)].flatMap(match => {
    const parsed = JSON.parse(match[1]!) as Record<string, unknown> | Record<string, unknown>[];
    return Array.isArray(parsed) ? parsed : [parsed];
  });
}

describe("the public and entry URLs that served the home shell get their own plain HTML (QUALITY-public-agent-read)", () => {
  it("declares each one with its own title and description", () => {
    expect(PUBLIC_ROUTES.map(route => route.route)).toEqual(expect.arrayContaining(INFO));
    expect(ENTRY_ROUTES.map(route => route.route)).toEqual(expect.arrayContaining(ENTRY));
    for (const routePath of [...INFO, ...ENTRY]) {
      const route = routeFor(routePath);
      expect(route, routePath).toBeDefined();
      expect(route.title.trim().length, `${routePath} title`).toBeGreaterThan(0);
      expect(route.description.length, `${routePath} description`).toBeLessThanOrEqual(160);
    }
  });

  it.each([...INFO, ...ENTRY])("serves %s with its own title, canonical, h1, facts and matching JSON-LD", routePath => {
    const route = routeFor(routePath);
    const html = readFileSync(path.join(dist, fileFor(routePath)), "utf8");
    const title = route.seoTitle ?? `${route.title} — skipwait.me`;
    expect(html).toContain(`<title>${title}</title>`);
    expect(html).not.toContain("<title>shell</title>");
    expect(html).toContain(`<link rel="canonical" href="https://skipwait.me${routePath}" />`);
    expect(html).toContain("<h1");
    expect(html).not.toContain('data-skipwait-snapshot="landing"');
    expect(html).toContain('data-skipwait-snapshot=');
    const blocks = jsonLd(html);
    expect(blocks.find(block => block["@type"] === "WebPage"), `${routePath} WebPage JSON-LD`).toMatchObject({
      "@context": "https://schema.org", "@type": "WebPage",
      "@id": `https://skipwait.me${routePath}#webpage`, url: `https://skipwait.me${routePath}`,
      name: route.title, description: route.description,
    });
    expect(blocks.some(block => block["@type"] === "BreadcrumbList"), `${routePath} breadcrumb JSON-LD`).toBe(true);
    expect(html).toContain(`<meta name="description" content="${route.description}" />`);
  });

  it("keeps the private entry pages out of the index and out of the sitemap", () => {
    for (const routePath of ENTRY) {
      const html = readFileSync(path.join(dist, fileFor(routePath)), "utf8");
      expect(html, `${routePath} must not be indexed`).toContain('<meta name="robots" content="noindex, follow" />');
    }
    for (const routePath of INFO) {
      const html = readFileSync(path.join(dist, fileFor(routePath)), "utf8");
      expect(html, `${routePath} is a public info page`).not.toContain('name="robots" content="noindex');
    }
    const sitemapPaths = SITEMAP_STATIC_ROUTES.map(entry => entry.path);
    for (const routePath of INFO) expect(sitemapPaths, `${routePath} in the sitemap`).toContain(routePath);
    for (const routePath of ENTRY) expect(sitemapPaths, `${routePath} stays out of the sitemap`).not.toContain(routePath);
  });

  it("links every new public info page from the three landing pages", () => {
    for (const routePath of INFO) {
      for (const home of ["/", "/es", "/pt-br"]) {
        const html = readFileSync(path.join(dist, fileFor(home)), "utf8");
        expect(html, `${home} links ${routePath}`).toContain(`href="${routePath}"`);
      }
    }
  });

  it("carries the largest answer the React page paints on /help and /safety, so mounting adds no later LCP", () => {
    // A local slow-4G A/B (390x844) recorded a second LCP at about 7.7 s on these two pages
    // when the mounted page painted its first answer, larger than anything in the snapshot.
    const help = readFileSync(path.join(dist, fileFor("/help")), "utf8");
    const safety = readFileSync(path.join(dist, fileFor("/safety")), "utf8");
    expect(help).toContain(`<p>${escapeHtml(HELP_ANSWERS[0]!.answer)}</p>`);
    expect(safety).toContain(`<p>${escapeHtml(SAFETY_ANSWERS[0]![1])}</p>`);
  });

  it("gives /status matching JSON-LD on its dynamic plain HTML", () => {
    const route = routeFor("/status");
    const html = renderStatusHtml({
      checkedAt: "2026-12-17T00:00:00.000Z",
      services: [{ name: "Search", state: "up", lastCheckedAt: "2026-12-17T00:00:00.000Z" }],
      incidents: [],
    }, Date.parse("2026-12-17T00:00:00Z"));
    const blocks = jsonLd(html);
    expect(blocks.find(block => block["@type"] === "WebPage"), "/status WebPage JSON-LD").toMatchObject({
      "@context": "https://schema.org", "@type": "WebPage",
      "@id": "https://skipwait.me/status#webpage", url: "https://skipwait.me/status",
      name: route.title, description: route.description,
    });
    expect(html).toContain('<link rel="canonical" href="https://skipwait.me/status" />');
    expect(html).toContain("<h1>Service status</h1>");
  });
});

describe("four released routes added later get their own plain HTML (QUALITY-newer-routes-identity)", () => {
  it.each([
    ["/company/claim", "Claim your company", "Claiming is free."],
    ["/circles", "Get referred by people you already know in your circle.", "Up to 500 members."],
    ["/referrer/find-candidates", "Find people who want a referral at your company.", "no name, photo, email, current employer or resume"],
    ["/referrer/wall-link", "Your public referrals link", "Off by default, and yours to revoke."],
  ])("serves %s with its own title, canonical, h1, facts, JSON-LD and noindex, out of the sitemap", (routePath, h1, fact) => {
    const route = routeFor(routePath);
    expect(route, `${routePath} declared in ENTRY_ROUTES`).toBeDefined();
    expect(route.description.length, `${routePath} description <= 160 chars`).toBeLessThanOrEqual(160);
    const html = readFileSync(path.join(dist, fileFor(routePath)), "utf8");
    const title = route.seoTitle ?? `${route.title} — skipwait.me`;
    expect(html).toContain(`<title>${title}</title>`);
    expect(html).not.toContain("<title>shell</title>");
    expect(html).toContain(`<link rel="canonical" href="https://skipwait.me${routePath}" />`);
    expect(html).toMatch(/<h1[^>]*>/);
    expect(html).toContain(h1);
    expect(html).toContain(fact);
    expect(html).toContain('data-skipwait-snapshot=');
    expect(html).toContain('<meta name="robots" content="noindex, follow" />');
    const blocks = jsonLd(html);
    expect(blocks.find(block => block["@type"] === "WebPage"), `${routePath} WebPage JSON-LD`).toMatchObject({
      "@context": "https://schema.org", "@type": "WebPage",
      "@id": `https://skipwait.me${routePath}#webpage`, url: `https://skipwait.me${routePath}`,
      name: route.title, description: route.description,
    });
    expect(blocks.some(block => block["@type"] === "BreadcrumbList"), `${routePath} breadcrumb JSON-LD`).toBe(true);
    expect(SITEMAP_STATIC_ROUTES.map(entry => entry.path), `${routePath} stays out of the sitemap`).not.toContain(routePath);
  });
});

// D-180 / COPY-company-claim-ask-words (D-3700): the /company/claim description and snapshot use the public
// "referral request" noun, not the internal "ask" noun.
describe("the company claim page uses referral wording in its description and snapshot (D-180)", () => {
  it("describes the claim page with referral request wording, keeps the privacy fact and the 160-char limit", () => {
    const route = routeFor("/company/claim");
    expect(route).toBeDefined();
    expect(route.description).toMatch(/referral requests? answered/i);
    expect(route.description).not.toMatch(/askers?|asks answered|answered asks|referral asks/i);
    expect(route.description.length).toBeLessThanOrEqual(160);
    expect(route.description).toMatch(/no seeker names/i);
  });

  it("writes the claim page snapshot with referral wording, no ask noun, and keeps the free-claim line", () => {
    const html = readFileSync(path.join(dist, fileFor("/company/claim")), "utf8");
    expect(html).toContain('data-skipwait-snapshot="company-claim"');
    expect(html).toContain("Claiming is free.");
    expect(html).toMatch(/referral requests?/i);
    expect(html).not.toMatch(/askers?|asks answered|answered asks|referral asks|asks and chats/i);
  });
});

describe("the referrer journey's queue, home and setup get their own plain HTML (QUALITY-referrer-routes-identity)", () => {
  it.each([
    ["/queue", "Help the right person get referred.", "Names and resumes stay hidden until you accept"],
    ["/referrer-home", "Getting referral requests in your DMs? Send them your SkipWait link.", "Referrers are never paid"],
    ["/referrer-setup", "Getting referral requests in your DMs? Send them your SkipWait link.", "Change or pause them at any time"],
  ])("serves %s with its own title, canonical, h1, facts, JSON-LD and noindex, out of the sitemap", (routePath, h1, fact) => {
    const route = routeFor(routePath);
    expect(route, `${routePath} declared in ENTRY_ROUTES`).toBeDefined();
    expect(route.description.length, `${routePath} description <= 160 chars`).toBeLessThanOrEqual(160);
    const html = readFileSync(path.join(dist, fileFor(routePath)), "utf8");
    const title = route.seoTitle ?? `${route.title} — skipwait.me`;
    expect(html).toContain(`<title>${title}</title>`);
    expect(html).not.toContain("<title>shell</title>");
    expect(html).toContain(`<link rel="canonical" href="https://skipwait.me${routePath}" />`);
    expect(html).toMatch(/<h1[^>]*>/);
    expect(html).toContain(h1);
    expect(html).toContain(fact);
    expect(html).toContain('data-skipwait-snapshot=');
    expect(html).toContain('<meta name="robots" content="noindex, follow" />');
    const blocks = jsonLd(html);
    expect(blocks.find(block => block["@type"] === "WebPage"), `${routePath} WebPage JSON-LD`).toMatchObject({
      "@context": "https://schema.org", "@type": "WebPage",
      "@id": `https://skipwait.me${routePath}#webpage`, url: `https://skipwait.me${routePath}`,
      name: route.title, description: route.description,
    });
    expect(blocks.some(block => block["@type"] === "BreadcrumbList"), `${routePath} breadcrumb JSON-LD`).toBe(true);
    expect(SITEMAP_STATIC_ROUTES.map(entry => entry.path), `${routePath} stays out of the sitemap`).not.toContain(routePath);
  });
});

describe("the Group Plan pages are not prerendered while Group Plan is off (GROUP-buyer-ui, D-826)", () => {
  it.skipIf(GROUP_PLAN_PAGES_ENABLED).each([...GROUP_PLAN_PAGE_ROUTES])("writes no %s page and declares no route for it", routePath => {
    expect(existsSync(path.join(dist, fileFor(routePath))), routePath).toBe(false);
    expect(publicRoute(routePath), routePath).toBeUndefined();
  });
});

describe("the remaining static signed-in routes get their own plain HTML (QUALITY-signed-in-routes-identity)", () => {
  it("declares each one with its own title and description", () => {
    expect(ENTRY_ROUTES.map(route => route.route)).toEqual(expect.arrayContaining(SIGNED_IN));
    for (const routePath of SIGNED_IN) {
      const route = routeFor(routePath);
      expect(route, routePath).toBeDefined();
      expect(route.title.trim().length, `${routePath} title`).toBeGreaterThan(0);
      expect(route.description.length, `${routePath} description`).toBeLessThanOrEqual(160);
    }
  });

  it.each(SIGNED_IN)("serves %s with its own title, canonical, h1, facts, JSON-LD and noindex, out of the sitemap", routePath => {
    const route = routeFor(routePath);
    const html = readFileSync(path.join(dist, fileFor(routePath)), "utf8");
    const title = route.seoTitle ?? `${route.title} — skipwait.me`;
    expect(html).toContain(`<title>${title}</title>`);
    expect(html).not.toContain("<title>shell</title>");
    expect(html).toContain(`<link rel="canonical" href="https://skipwait.me${routePath}" />`);
    expect(html).toMatch(/<h1[^>]*>/);
    expect(html).toContain('data-skipwait-snapshot=');
    expect(html).toContain('<meta name="robots" content="noindex, follow" />');
    const blocks = jsonLd(html);
    expect(blocks.find(block => block["@type"] === "WebPage"), `${routePath} WebPage JSON-LD`).toMatchObject({
      "@context": "https://schema.org", "@type": "WebPage",
      "@id": `https://skipwait.me${routePath}#webpage`, url: `https://skipwait.me${routePath}`,
      name: route.title, description: route.description,
    });
    expect(blocks.some(block => block["@type"] === "BreadcrumbList"), `${routePath} breadcrumb JSON-LD`).toBe(true);
    expect(SITEMAP_STATIC_ROUTES.map(entry => entry.path), `${routePath} stays out of the sitemap`).not.toContain(routePath);
  });
});

describe("private dynamic routes carry noindex, follow (QUALITY-signed-in-routes-identity)", () => {
  const contextFor = (pathname: string) => ({
    request: new Request(`https://skipwait.me${pathname}`),
    env: {}, params: {}, data: {}, functionPath: pathname,
    waitUntil: () => {}, passThroughOnException: () => {},
    next: async () => new Response("<!doctype html><title>App shell</title>", { headers: { "Content-Type": "text/html" } }),
  });

  it.each([
    "/conversation/42", "/thread/42", "/email-review/tok", "/company/dashboard/acme", "/circles/join/abc",
    "/groups/claim/tok", "/appeal/tok", "/history/tok", "/w/abc", "/admin", "/admin/users", "/admin/users/7/support",
  ])("sets X-Robots-Tag: noindex, follow on %s", async pathname => {
    const response = await onRequest(contextFor(pathname) as never);
    expect(response.headers.get("X-Robots-Tag")).toBe("noindex, follow");
  });

  it("keeps public dynamic pages and the stricter token headers unchanged", async () => {
    for (const pathname of ["/explore/acme", "/jobs/91-senior-software-engineer", "/p/asha"]) {
      const response = await onRequest(contextFor(pathname) as never);
      expect(response.headers.get("X-Robots-Tag"), pathname).toBeNull();
    }
    for (const pathname of ["/request-share/tok", "/proof/tok"]) {
      const response = await onRequest(contextFor(pathname) as never);
      expect(response.headers.get("X-Robots-Tag"), pathname).toBe("noindex, nofollow, noarchive");
    }
  });
});
