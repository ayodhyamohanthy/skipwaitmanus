import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { entrySnapshots, landingIsland, landingSnapshot, PUBLIC_PAGES, publicSnapshots } from "./prerender-public-pages";
import { breadcrumbsHtml, homeLinks, renderPublicPage } from "./prerenderSeo";
import { GLOBAL_LANDING, GOAL_LANDING_FAIR_EMPLOYER_PROCESS, GOAL_LANDING_FAIR_NO_SALE, GOAL_LANDING_H1, LANDING_EXPLORE, LANDING_SUMMARY } from "../shared/landingContent";
import { breadcrumbsFor, canonicalUrl, PUBLIC_ROUTES, publicRoute } from "../shared/publicRoutes";
import { LAUNCH_COMPANY_SEED } from "../shared/companyDirectorySeed";
import { HELP_ANSWERS } from "../client/src/pages/goal/support/supportContent";
import { FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD } from "../shared/planFamily";
import { FREE_PLAN } from "../shared/planCatalog";
import { escapeHtml } from "./prerenderSeo";

const template =
  '<html><head><title>skipwait.me — Job Referrals</title><meta name="description" content="previous copy" /><link rel="canonical" href="https://skipwait.me/" /><meta property="og:title" content="previous og title" /><meta property="og:description" content="previous og copy" /><meta property="og:url" content="https://skipwait.me/" /><meta name="twitter:title" content="previous twitter title" /><meta name="twitter:description" content="previous twitter copy" /></head><body><div id="root"></div></body></html>';

const policyLinks = PUBLIC_PAGES.map(page => ({ route: page.route, title: publicRoute(page.route)!.title }));
const route = (path: string) => publicRoute(path)!;

describe("static public pages for crawlers (Razorpay website review)", () => {
  it("covers every page Razorpay asks for", () => {
    expect(PUBLIC_PAGES.map(page => page.route)).toEqual(expect.arrayContaining(["/terms", "/privacy", "/refunds", "/cancellations", "/shipping", "/about", "/contact", "/pricing"]));
  });

  it("gives the home page plain links to every policy page", () => {
    for (const link of policyLinks) expect(homeLinks(policyLinks)).toContain(`href="${link.route}"`);
  });
});

describe("every public page carries its own title, description and canonical", () => {
  const html = renderPublicPage(template, route("/terms"), "<main>terms text</main>");

  it("uses a route's seoTitle verbatim instead of the suffixed title", () => {
    const page = renderPublicPage(template, route("/what-is-skipwait"), "<main>what is</main>");
    expect(page).toContain("<title>What is skipwait.me? A verified job referral website</title>");
    expect(page).not.toContain("What is skipwait.me — skipwait.me");
  });

  it("replaces the shared shell head instead of inheriting it", () => {
    expect(html).toContain("<title>Terms of Service — skipwait.me</title>");
    expect(html).toContain(`<meta name="description" content="${route("/terms").description}" />`);
    expect(html).toContain('<link rel="canonical" href="https://skipwait.me/terms" />');
    expect(html).not.toContain("previous copy");
    expect(html).not.toContain("previous og title");
  });

  it("gives each page a distinct og:url so shares do not all collapse to the home page", () => {
    expect(html).toContain('<meta property="og:url" content="https://skipwait.me/terms" />');
    expect(html).toContain('<meta property="og:title" content="Terms of Service — skipwait.me" />');
    expect(html).toContain(`<meta name="twitter:description" content="${route("/terms").description}" />`);
  });

  it("keeps a rendered price from being read as a substitution pattern", () => {
    const priced = renderPublicPage(template, route("/premium"), "<main>$7/month and $1 each</main>");
    expect(priced).toContain("<main>$7/month and $1 each</main>");
  });

  it("describes every indexable route in its own words", () => {
    const descriptions = new Set(PUBLIC_ROUTES.map(entry => entry.description));
    expect(descriptions.size).toBe(PUBLIC_ROUTES.length);
    for (const entry of PUBLIC_ROUTES) {
      expect(entry.description.length, `${entry.route} description is too long for a search result`).toBeLessThanOrEqual(160);
      expect(entry.title.trim().length).toBeGreaterThan(0);
    }
  });

  it("uses the home page canonical only for the home page", () => {
    for (const entry of PUBLIC_ROUTES) {
      const built = renderPublicPage(template, entry, "<main>x</main>");
      expect(built).toContain(`<link rel="canonical" href="${canonicalUrl(entry.route)}" />`);
    }
  });
});

describe("structured data reaches crawlers that never run JavaScript", () => {
  it("marks up the page and its breadcrumb trail", () => {
    const html = renderPublicPage(template, route("/about"), "<main>about</main>");
    expect(html).toContain('"@type":"WebPage"');
    expect(html).toContain('"@type":"BreadcrumbList"');
    expect(html).toContain('"name":"About us"');
    expect(html).toMatch(/<script type="application\/ld\+json" data-skipwait-jsonld="prerender">.*<\/script><\/head>/);
  });

  it("tags the block so applySeo can replace it instead of duplicating it", () => {
    // @client/src/lib/seo.ts removes every script carrying this marker when the
    // route changes. An untagged block survives hydration, and the head ends up
    // holding two BreadcrumbList blocks for the same page.
    const html = renderPublicPage(template, route("/about"), "<main>about</main>");
    const marked = html.match(/<script type="application\/ld\+json" data-skipwait-jsonld="[^"]+">/g) ?? [];
    const all = html.match(/<script type="application\/ld\+json"/g) ?? [];
    expect(all.length).toBe(marked.length);
  });

  it("leaves the home page without a pointless one-item breadcrumb", () => {
    const html = renderPublicPage(template, route("/"), landingSnapshot(policyLinks));
    expect(html).not.toContain('"@type":"BreadcrumbList"');
  });

  it("prints no FAQ on the goal landing and marks none up (D-048-fix-landing-load-flash)", () => {
    const body = landingSnapshot(policyLinks);
    expect(body).not.toContain("<dt>");
    const html = renderPublicPage(template, route("/"), body);
    expect(html).not.toContain('"@type":"FAQPage"');
  });
});

describe("breadcrumbs point at real pages", () => {
  it("renders Home then the page, with the current page marked", () => {
    const html = breadcrumbsHtml(route("/terms"));
    expect(html).toContain('aria-label="Breadcrumb"');
    expect(html).toContain('<li><a href="/">Home</a></li>');
    expect(html).toContain('<li aria-current="page">Terms of Service</li>');
  });

  it("renders nothing for the home page", () => {
    expect(breadcrumbsHtml(route("/"))).toBe("");
    expect(breadcrumbsFor(route("/"))).toEqual([]);
  });

  it("only ever links to paths the site actually serves", () => {
    for (const entry of PUBLIC_ROUTES) {
      for (const crumb of breadcrumbsFor(entry)) {
        expect(PUBLIC_ROUTES.map(item => item.route), `${crumb.path} is not a public route`).toContain(crumb.path);
      }
    }
  });
});

describe("crawlable landing and public snapshots", () => {
  it("writes the goal landing's headline, hero, role entry points, and every explore link", () => {
    // PERF-hero-static-island: the header and the hero moved into the island, outside #root. The cold page is
    // island plus snapshot, which is what a crawler reads - so the assertions stay on the same user-visible
    // content, read from where it now lives, rather than on the island merely existing.
    const html = `${landingIsland()}${landingSnapshot(policyLinks)}`;
    // The concept h1: two light lines plus the visually hidden continuation, then the wordmark slot.
    expect(html).toContain(`${GLOBAL_LANDING.h1Sr}</span></h1>`);
    expect(html).toContain(`>${GLOBAL_LANDING.h1Lines[0]} </span>`);
    // PERF-hero-static-island: the island's hero is responsive, so the cold page carries ONE headline, ONE wordmark
    // slot and ONE search field, visible at every width - the phone half no longer repeats the hero. The content is
    // the same as before; what changed is that it is not duplicated per half.
    expect(html.match(/data-testid="hero-logo-slot"/g)).toHaveLength(1);
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html.split(`placeholder="${GLOBAL_LANDING.barPlaceholder}"`)).toHaveLength(2);
    expect(html).not.toContain("data-sw-bar-tab");
    expect(html).toContain(GLOBAL_LANDING.seekerSubmit);
    expect(html).toContain(GLOBAL_LANDING.rules[0].line);
    // The company pages stay linked for crawlers (the visible logo grid is gone with the concept rebuild).
    expect(html).toContain('href="/explore/stripe"');
    expect(html).toContain('href="/explore/infosys"');
    expect(html).toContain('href="/explore"');
    // REFER-door (D-511, D-973): both referral actions and the footer link go to the door, which keeps the sign-in unchanged.
    expect(html).toContain('href="/refer"');
    expect(html).not.toContain('href="/referrer"');
    for (const link of ["/jobs", "/wall", "/premium", "/pricing", "/plans", "/about", "/contact", "/support"]) expect(html).toContain(`href="${link}"`);
    expect(html).toContain(homeLinks(policyLinks));
  });

  it("keeps the landing title, description, and canonical honest in the shell it rewrites", () => {
    const html = renderPublicPage(template, route("/"), landingSnapshot(policyLinks));
    expect(html).toContain(`<title>${route("/").title} — skipwait.me</title>`);
    expect(html).toContain(`<meta name="description" content="${LANDING_SUMMARY}" />`);
    expect(html).toContain('<meta property="og:description" content="' + LANDING_SUMMARY + '" />');
    expect(html).toContain('<meta property="og:url" content="https://skipwait.me/" />');
    expect(html).not.toContain("previous copy");
    expect(html).not.toContain("previous og title");
  });

  it("prepares one snapshot per public screen that needs a session or API data", () => {
    const snapshots = publicSnapshots();
    expect(snapshots.map(snapshot => snapshot.route)).toEqual(["/jobs", "/explore", "/wall", "/premium", "/plans", "/referrer", "/employer", "/help", "/guidelines", "/safety", "/report", "/suggest-company", "/for-companies", "/developers", "/app-states", "/emails"]);
    for (const snapshot of snapshots) {
      expect(snapshot.markup).toContain("<h1>");
      expect(snapshot.title).toBe(publicRoute(snapshot.route)!.title);
      expect(snapshot.description).toBe(publicRoute(snapshot.route)!.description);
      expect(snapshot.description.length).toBeLessThanOrEqual(160);
    }
  });

  it("sends every employee-verify CTA in the public snapshots through the referrer's door (D-973)", () => {
    const all = [...publicSnapshots(), ...entrySnapshots()];
    for (const route of ["/explore", "/wall", "/referrer", "/sign-in", "/verify", "/referrer-setup", "/referrer-home", "/queue", "/referrer/find-candidates", "/referrer/wall-link", "/suggest-company", "/circles"]) {
      const snapshot = all.find(item => item.route === route)!;
      expect(snapshot.markup, route).not.toContain('href="/referrer"');
      expect(snapshot.markup, route).not.toContain('href="/verify"');
      expect(snapshot.markup, route).toContain('href="/refer"');
    }
    // The wall's post-opportunity link stays: that page now goes through the door itself.
    const wall = all.find(item => item.route === "/wall")!;
    expect(wall.markup).toContain('href="/post-opportunity"');
  });

  // AGENT-copy-auto-send-snapshot (D-711, D-153): the no-JS /developers snapshot matches the live page:
  // approval by default with opt-in auto-send inside a grant's limits, and the full grant REST surface.
  it("keeps the /developers snapshot truthful about auto-send and the grant REST surface", () => {
    const developers = publicSnapshots().find(snapshot => snapshot.route === "/developers")!;
    expect(developers.markup).toContain("draft, send, withdraw, record progress, confirm the referral email, manage job alerts and answer your interested-in-you inbox");
    expect(developers.markup).toMatch(/auto-send/i);
    expect(developers.markup).toMatch(/within (a|that|its) grant's limits/i);
    expect(developers.markup).not.toContain("You approve every send.");
    expect(developers.markup).not.toContain("Every ask it drafts waits for your approval.");
    expect(developers.markup).not.toContain("You approve every ask before it is sent");
    expect(developers.markup).not.toContain("each referral is sent only after you approve it");
    expect(developers.markup).not.toContain("drafts referral requests and tracks replies");
  });

  // COPY-credit-words-pages (D-173, D-180, D-787): the /employer no-JS snapshot uses referral words,
  // never "credit(s)", and keeps its links and the "Employers never buy referrals" truth.
  it("keeps the /employer snapshot in referral words, never credits", () => {
    const employer = publicSnapshots().find(snapshot => snapshot.route === "/employer")!;
    expect(employer.markup).not.toMatch(/\bcredits?\b/i);
    expect(employer.markup).toContain("Employers never buy referrals");
    expect(employer.markup).toContain("unlock anonymized opt-in talent, and manage a self-serve promotion budget");
    for (const link of ["/employer", "/jobs", "/pricing", "/contact"]) expect(employer.markup).toContain(`href="${link}"`);
  });

  // HELP-plan-carryover-truth (D-443): an agent reading /help without JavaScript reads every answer,
  // not only the first. The first stays open and unchanged (the page's largest paint); the rest sit
  // in closed <details>, as the page's own accordion shows them, so the first paint does not grow.
  it("carries every /help question and answer in plain HTML, the first open and the rest closed", () => {
    const help = publicSnapshots().find(snapshot => snapshot.route === "/help")!;
    expect(help.markup).toContain(`<h2>${escapeHtml(HELP_ANSWERS[0]!.question)}</h2><p>${escapeHtml(HELP_ANSWERS[0]!.answer)}</p>`);
    for (const { question, answer } of HELP_ANSWERS.slice(1)) {
      expect(help.markup).toContain(`<details><summary>${escapeHtml(question)}</summary><p>${escapeHtml(answer)}</p></details>`);
    }
    expect(help.markup).not.toMatch(/credit/i);
  });

  // EXPLORE-snapshot-copy (D-1280): the first paint of /explore and /explore?q=... is the
  // current goal UI copy ("Get referred."), not the old Kit heading, and its tab title is
  // the one the live page sets ("Find a referral"), so neither changes on hydration.
  it("describes /explore with the current goal copy, keeps every company page linked, and drops the old Kit copy", () => {
    const explore = publicSnapshots().find(snapshot => snapshot.route === "/explore")!;
    const entry = route("/explore");
    expect(entry.title).toBe("Find a referral");
    expect(explore.title).toBe("Find a referral");
    expect(explore.description).toBe(entry.description);
    expect(explore.description).not.toContain("Wipro, Neutrinos, TCS, and Merkle");
    expect(explore.markup).toContain("<h1>Get referred.</h1>");
    expect(explore.markup).toContain("Ask a verified employee. Your name and resume stay private until they accept.");
    expect(explore.markup).toContain("Search a job title, a company or paste a job link.");
    expect(explore.markup).toContain('placeholder="Job title, company or job link"');
    expect(explore.markup).not.toContain("Where would you love to work next?");
    expect(explore.markup).not.toContain("Start with a company.");
    expect(explore.markup).not.toContain("Explore companies");
    for (const company of LAUNCH_COMPANY_SEED) expect(explore.markup).toContain(`href="/explore/${company.slug}"`);
    expect(explore.markup).toContain('href="/refer"');
    expect(landingSnapshot(policyLinks)).toContain('href="/explore"');
    const html = renderPublicPage(template, entry, explore.markup);
    expect(html).toContain("<title>Find a referral — skipwait.me</title>");
    expect(html).toContain(`<meta name="description" content="${entry.description}" />`);
  });

  // WALL-front (D-568 (3)(d), D-569): the wall snapshot is the curl-readable Referrals offered page.
  it("serves /wall with its Referrals offered facts, links, public JSON endpoints and matching JSON-LD", () => {
    const wall = publicSnapshots().find(snapshot => snapshot.route === "/wall")!;
    expect(wall.title).toBe("Referrals offered by verified employees");
    expect(wall.markup).toContain("<h1>Referrals offered by verified employees.</h1>");
    expect(wall.markup).toContain("never an employee name, a candidate name or a resume");
    expect(wall.markup).toContain("GET /api/opportunities");
    expect(wall.markup).toContain("GET /api/drives");
    for (const link of ["/wall", "/jobs", "/explore", "/post-opportunity", "/refer"]) expect(wall.markup).toContain(`href="${link}"`);
    const html = renderPublicPage(template, route("/wall"), wall.markup);
    expect(html).toContain('"@type":"WebPage"');
    expect(html).toContain('"name":"Referrals offered by verified employees"');
    expect(html).toContain(`"description":"${route("/wall").description}"`);
    expect(html).toContain('"@type":"BreadcrumbList"');
  });

  it("advertises no employee availability in the landing snapshot or any public route description (D-176)", () => {
    // D-176: availability is backend routing, never a visible status. A public
    // route description is read without the page, so it must not promise that
    // anyone at a company is open to referrals.
    const availability = /open to referral requests?|available referrers?|availability(?! varies)|people at these companies|open doors? at launch/i;
    for (const publicRoute of PUBLIC_ROUTES) expect(publicRoute.description, publicRoute.route).not.toMatch(availability);
    // The h1 is in the island now, so the D-176 check covers the whole cold page: neither half may advertise
    // employee availability.
    const snapshot = `${landingIsland()}${landingSnapshot(policyLinks)}`;
    expect(snapshot).toContain(`${GLOBAL_LANDING.h1Sr}</span></h1>`);
    expect(snapshot).not.toMatch(availability);
    const home = readFileSync(join(__dirname, "..", "client/src/pages/Home.tsx"), "utf8");
    expect(home).not.toMatch(/available referrers/i);
  });

  it("never publishes a person, an address, or a fabricated claim in a snapshot", () => {
    const serialized = JSON.stringify(publicSnapshots());
    expect(serialized).not.toMatch(/[\w.+-]+@[\w-]+\.[\w.]+/);
    expect(serialized).not.toMatch(/\bRef-\d+/i);
    expect(serialized).not.toMatch(/Sarah was just|fast-tracked|hiring guarantee|just got hired/i);
  });
});

// D-067: the monthly Pro and Max plans are removed completely, and /plans now
// shows Free and credits (the D-046 passes are 30/90-day, not monthly plans).
describe("D-067: no crawlable copy names a removed plan", () => {
  const RETIRED_NAME = /\bPro\b|\bMax\b|₹599|₹1,299|\$7\b|\$15\b/;
  const MONTHLY_PLANS = /\bmonthly (?:referral )?plans?\b/i;

  it("the landing snapshot, every public snapshot, route title and description, and the landing links", () => {
    const copy = [
      landingSnapshot(policyLinks),
      ...publicSnapshots().flatMap(snapshot => [snapshot.markup, snapshot.title, snapshot.description]),
      ...PUBLIC_ROUTES.flatMap(entry => [entry.title, entry.description]),
      ...LANDING_EXPLORE.flatMap(link => [link.label, link.summary]),
    ];
    for (const line of copy) {
      expect(line).not.toMatch(RETIRED_NAME);
      expect(line).not.toMatch(MONTHLY_PLANS);
    }
  });

  it("titles /plans as the page does, and the /cancellations description keeps the page's paid-plan section", () => {
    expect(route("/plans").title).toBe("Plans and pricing");
    expect(LANDING_EXPLORE.find(link => link.href === "/plans")?.label).toBe("Plans and pricing");
    expect(route("/cancellations").description).toBe("How to cancel a referral request, a paid plan, or a credit purchase, and when any money comes back.");
  });
});

// D-588 / D-173 / D-180 / D-153: the buyer-facing unit is a referral request,
// so the public footer links and the /plans title never say "credit"/"credits".
describe("public footer and /plans title say referral, never credit (D-588)", () => {
  const BUYER_CREDIT = /\bcredits?\b/i;
  const buyerFacing = () => [
    route("/plans").title,
    ...LANDING_EXPLORE.filter(link => ["/premium", "/pricing", "/plans"].includes(link.href))
      .flatMap(link => [link.label, link.summary]),
  ];

  it("keeps every href and the footer order while the labels change", () => {
    expect(LANDING_EXPLORE.map(link => link.href)).toEqual([
      "/explore", "/jobs", "/wall", "/refer", "/premium", "/pricing", "/plans", "/about", "/contact", "/support",
    ]);
  });

  it("states the footer's paused-pack and pricing lines in referral words", () => {
    const premium = LANDING_EXPLORE.find(link => link.href === "/premium");
    expect(premium?.summary).toBe("Extra referral requests are paused while we update our plans.");
    const pricing = LANDING_EXPLORE.find(link => link.href === "/pricing");
    expect(pricing?.summary).toBe("The free monthly allowance, extra referral requests, and what a referral request costs.");
  });

  it("never says credit or credits in the /premium, /pricing and /plans labels, their summaries or the /plans title", () => {
    for (const line of buyerFacing()) expect(line).not.toMatch(BUYER_CREDIT);
  });
});

// PLANS-snapshot-verified-card (D-90000, D-219 (3), D-079, D-443, D-153): the /plans snapshot is
// the HTML a no-JS reader, a crawler or an LLM reads, so it states the verified-card free-allowance
// condition and no carry-forward like every other money surface.
describe("the /plans snapshot states the verified-card free-allowance condition (D-90000)", () => {
  const plans = () => publicSnapshots().find(snapshot => snapshot.route === "/plans")!;

  it("names the verified card, no carry-forward and the open-request cap while the card check is on", () => {
    expect(FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD).toBe(true);
    const markup = plans().markup;
    expect(markup).toContain("with a verified card");
    expect(markup).not.toMatch(/no card needed/i);
    expect(markup).toContain("no carry-forward");
    expect(markup).toContain(`up to ${FREE_PLAN.openRequests} can be open at once`);
  });

  it("keeps the /plans snapshot in referral words, never credits (D-588)", () => {
    expect(plans().markup).not.toMatch(/\bcredits?\b/i);
  });
});

// MONEY-free-card-claims (D-150000, D-219 (3), D-079): the production /employer snapshot states the free
// allowance too, so it carries the same verified-card condition while the card check is on.
describe("the /employer snapshot states the verified-card free-allowance condition (D-150000)", () => {
  it("carries the condition while the card check is on", () => {
    const employer = publicSnapshots().find(snapshot => snapshot.route === "/employer")!;
    expect(FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD).toBe(true);
    expect(employer.markup).toContain("with a verified card");
    expect(employer.markup).not.toMatch(/no card needed/i);
  });
});

// D-048-F-static-frame: the prerender path never fetches, with every goal
// surface id forced on (VITE_GOAL_SURFACES=all), and each page still renders
// its own text. A page that starts fetching during prerender fails here
// before it can ship in the flags-on CI build.
describe("goal static frame: prerender fetches nothing with every surface on", () => {
  it("every PUBLIC_PAGES module and public snapshot renders fetch-free", async () => {
    vi.stubEnv("VITE_GOAL_SURFACES", "all");
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const { renderToStaticMarkup } = await import("react-dom/server");
    const { Router } = await import("wouter");
    const React = await import("react");
    for (const page of PUBLIC_PAGES) {
      const { default: Component } = await page.load();
      const markup = renderToStaticMarkup(React.createElement(Router, { ssrPath: page.route }, React.createElement(Component)));
      expect(markup.length, `${page.route} rendered empty`).toBeGreaterThan(200);
    }
    for (const snapshot of publicSnapshots()) {
      expect(snapshot.markup).toContain("<h1>");
    }
    expect(fetchSpy).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });
});

describe("home snapshot trust and matching copy (D-323)", () => {
  it("contains the new fair rules and none of the retired phrases", () => {
    const html = landingSnapshot(policyLinks);
    // The fair rules as five marks (D-508 (4)), each with its line in the HTML; the detailed rules moved to /how-it-works with the proof sections.
    // React writes an apostrophe as &#x27; in the static HTML ("Referrers aren't paid").
    for (const rule of GLOBAL_LANDING.rules) expect(html).toContain(rule.label.replace(/'/g, "&#x27;"));
    expect(html).toContain("A request is not a guaranteed referral.");
    // The detailed rules moved to /how-it-works with the proof sections.
    const howItWorks = readFileSync(join(__dirname, "../client/src/pages/goal/how-it-works/LandingProofSections.tsx"), "utf8");
    expect(GOAL_LANDING_FAIR_NO_SALE).toContain("Nobody can buy a referral.");
    expect(GOAL_LANDING_FAIR_EMPLOYER_PROCESS).toContain("The employer's process, every time.");
    expect(howItWorks).toContain("FAIR");
    for (const retired of ["your ask", "Review asks", "One referral on skipwait.me", "Your odds"]) {
      expect(html).not.toContain(retired);
    }
  });
});

// COPY-ask-words-request-path (D-180, D-173, D-1750): seeker-request surfaces say referral request, never the noun ask.
describe("COPY-ask-words-request-path: the request path says referral request, never the noun ask", () => {
  it("the /skippy and /request snapshots and the /request description use referral words", () => {
    const snapshots = entrySnapshots();
    const skippy = snapshots.find(page => page.route === "/skippy");
    const request = snapshots.find(page => page.route === "/request");
    expect(skippy?.markup).toContain("<h1>Get your referral request ready.</h1>");
    expect(skippy?.markup).not.toContain("Get your ask ready.");
    expect(request?.markup).toContain("Start a referral request with the job link you shared.");
    expect(request?.markup).toContain('<a href="/ask">');
    expect(request?.markup).not.toContain("Open the ask form");
    const requestRoute = route("/request");
    expect(requestRoute.description).toBe("Start a referral request with the job link you shared. We keep only the hand-off fields and take you to the request form.");
    expect(requestRoute.description.length).toBeLessThanOrEqual(160);
  });
});

// COPY-onboarding-ask-words (D-180, D-5400): the no-JS /onboarding snapshot uses the public noun "referral request".
describe("COPY-onboarding-ask-words: the /onboarding snapshot calls the referral request a referral request", () => {
  it("carries the referral-request wording and none of the old ask phrases", () => {
    const onboarding = entrySnapshots().find(page => page.route === "/onboarding");
    expect(onboarding?.markup).toContain("after they accept your referral request");
    expect(onboarding?.markup).not.toContain("accept your ask");
  });
});

// I18N-chrome-locale: the header is chrome, not page copy, so "Sign in" was the one string a Spanish
// or Portuguese visitor still met in English in the first screen they saw. The label now comes from the
// landing content like the nav links beside it, which also fixes the prerendered island and snapshot.
describe("locale landings translate their header chrome", () => {
  // The header renders in the island (see landingIsland), not in the #root snapshot, so the island is
  // where the served HTML carries this label.
  it("gives the Spanish island the Spanish sign-in label", () => {
    expect(landingIsland("es")).toContain("Iniciar sesión");
    expect(landingIsland("es")).not.toContain(">Sign in<");
  });

  it("gives the Portuguese island the Portuguese sign-in label", () => {
    expect(landingIsland("pt-BR")).toContain("Entrar");
    expect(landingIsland("pt-BR")).not.toContain(">Sign in<");
  });

  it("leaves the English landing on the English label", () => {
    expect(landingIsland("en")).toContain(">Sign in<");
  });
});

// I18N-skip-link-served: the skip link is the first Tab stop on every page and it is written in the SPA
// template, so every route shipped the English words inside a Spanish or Portuguese document - and with no
// lang of its own, a screen reader read them with Spanish phonetics. renderPublicPage rewrites it per route.
describe("the served skip link speaks the document's language", () => {
  // The real artefact, not a stand-in: this reads the SPA template the build actually rewrites. A
  // hand-written anchor here would pass while client/index.html drifted, which is the one failure
  // this test exists to catch.
  const templateHtml = readFileSync(join(__dirname, "../client/index.html"), "utf8");

  it("finds the anchor in the real template, so the assertions below are about the shipped markup", () => {
    expect(templateHtml).toMatch(/<a[^>]*id="sw-skip-link"[^>]*>Skip to main content<\/a>/);
  });

  it("writes the Spanish label into the /es document", () => {
    const html = renderPublicPage(templateHtml, route("/es"), "<main>hola</main>");
    expect(html).toContain("Saltar al contenido principal");
    expect(html).not.toContain("Skip to main content");
    // Translated, so the anchor needs no own-language declaration.
    expect(html).not.toMatch(/<a[^>]*id="sw-skip-link"[^>]*\blang=/);
  });

  it("writes the Portuguese label into the /pt-br document", () => {
    const html = renderPublicPage(templateHtml, route("/pt-br"), "<main>olá</main>");
    expect(html).toContain("Pular para o conteúdo principal");
    expect(html).not.toContain("Skip to main content");
  });

  it("leaves the English label on the English page", () => {
    const html = renderPublicPage(templateHtml, route("/"), "<main>hi</main>");
    expect(html).toContain("Skip to main content");
  });
});

// I18N-crawler-nav-own-language: the screen-reader-only site nav is English in every locale because it
// links to English pages. It must say so on itself rather than inherit lang="es" or lang="pt-BR".
describe("the crawler-only site nav declares its own language", () => {
  it("carries lang=en on the localised snapshots", () => {
    for (const locale of ["es", "pt-BR"] as const) {
      const snapshot = landingSnapshot(policyLinks, undefined, locale);
      expect(snapshot).toContain('aria-label="More of skipwait.me" class="sr-only" lang="en"');
      expect(snapshot).toContain('<div class="sr-only" lang="en">');
    }
  });
});
