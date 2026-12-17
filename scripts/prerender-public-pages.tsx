/**
 * Build step: write static HTML for the public pages and the landing page so
 * crawlers that don't run JavaScript (search engines, AI answer engines,
 * payment-provider website reviews) see the real text instead of an empty
 * shell. The SPA still mounts over it.
 *
 * Output: dist/public/<route>.html plus a rewritten index.html (Cloudflare
 * Pages serves those before the SPA fallback). Policy pages render from their
 * React components; public screens that need a session or live API data render
 * from @shared/landingContent instead, so the no-JavaScript text cannot drift
 * from the copy the product renders.
 *
 * Titles, descriptions, canonical URLs and sitemap metadata all come from
 * @shared/publicRoutes, so a route cannot be emitted with a missing or stale
 * description. This file owns page *content*; @scripts/prerenderSeo owns the
 * head and body rewriting.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Router } from "wouter";
import { ASK_COST_SENTENCE, CREDIT_RULE, FREE_ASKS_CHIP, PREMIUM_EXTRAS_LABEL, PREMIUM_EXTRAS_REASON, PREMIUM_NEXT_HREF, PREMIUM_NEXT_LABEL, REFERRER_MONEY_SENTENCE } from "../shared/moneyCopy";
import { CREDIT_PACKS_ON_SALE, FREE_PLAN } from "../shared/planCatalog";
import { HOME_FAQ, LandingFaq } from "../client/src/pages/goal/home/LandingFaq";
import { LandingContentProvider } from "../client/src/lib/landingLocale";
import { landingContentFor } from "../shared/landingLocales";
import type { LandingLocaleCode } from "../shared/landingContent";
import { LANDING_ES } from "../shared/landingContentEs";
import { LANDING_PT_BR } from "../shared/landingContentPtBr";
import { LANDING_COMPANIES, MOBILE_LANDING_V2 } from "../shared/landingContent";
import { publicRoute } from "../shared/publicRoutes";
import { hreflangFor } from "../shared/hreflang";
import { GUIDES } from "../client/src/content/guides";
import { HI_GUIDES } from "../client/src/content/guidesHi";
import { ES_GUIDES } from "../client/src/content/guidesEs";
import { PT_BR_GUIDES } from "../client/src/content/guidesPtBr";
import { GlobalLandingTrust } from "../client/src/pages/goal/home/GlobalLandingTrust";
import { LandingHeader, LandingHero } from "../client/src/pages/goal/home/GlobalLandingHero";
import { LAUNCH_COMPANY_SEED } from "../shared/companyDirectorySeed";
import { breadcrumbsHtml, escapeHtml, faqJsonLd, homeLinks, renderPublicPage } from "./prerenderSeo";
import GoalMobileLanding from "../client/src/pages/goal/home/GoalMobileLanding";
import { SIGNED_IN_HINT_KEY } from "../client/src/lib/signedInHint";
import { companyPagePreloads } from "./companyPagePreloads";
import { pagePreloadFiles, parseViteManifest, ROUTE_PAGE_LEVELS, ROUTE_PAGE_MODULES, routePreloadFiles, ROUTE_SHELL_MODULES, shellAssetFiles, VITE_MANIFEST_PATH, withoutLandingFontPreloads, withPagePreloads } from "./routePreload";

/** Route is declared here; its title and description come from @shared/publicRoutes. */
export type PublicPage = {
  route: string;
  load: () => Promise<{ default: React.ComponentType }>;
  /**
   * Extra schema.org blocks for the prerendered HTML. A component can only add
   * them from a useEffect, which `renderToStaticMarkup` never runs, so anything
   * a crawler is meant to read has to be listed here as well.
   */
  extraJsonLd?: () => readonly Record<string, unknown>[];
};

// Page modules use the classic JSX runtime (global React) under tsx, so they
// load lazily after React is on globalThis.
export const PUBLIC_PAGES: PublicPage[] = [
  { route: "/terms", load: () => import("../client/src/pages/Terms") },
  { route: "/privacy", load: () => import("../client/src/pages/TrustPrivacy") },
  { route: "/refunds", load: () => import("../client/src/pages/RefundPolicy") },
  { route: "/cancellations", load: () => import("../client/src/pages/CancellationPolicy") },
  { route: "/shipping", load: () => import("../client/src/pages/ShippingPolicy") },
  { route: "/about", load: () => import("../client/src/pages/About") },
  { route: "/contact", load: () => import("../client/src/pages/Contact") },
  { route: "/pricing", load: () => import("../client/src/pages/Pricing") },
  { route: "/support", load: () => import("../client/src/pages/Support") },
  { route: "/status", load: () => import("../client/src/pages/Status") },
  // REFER-door (D-508 (2), D-511): the referrer's door, before any work email. Its
  // policy question, all three answers' guidance and the five employer-rules points
  // are in this HTML, so people and agents read them without the bundle (D-443).
  { route: "/refer", load: () => import("../client/src/pages/ReferDoor") },
  // MOBILE-landing-choice (D-414 rule 5): prerendered only while MOBILE_LANDING_V2 is on.
  ...(MOBILE_LANDING_V2 ? [{ route: "/how-it-works", load: () => import("../client/src/pages/goal/how-it-works/GoalHowItWorks") }] : []),
  // One component behind every guide; it reads its own path from the router.
  // Derived from the content module so a guide cannot exist without a page.
  ...[...GUIDES, ...HI_GUIDES, ...ES_GUIDES, ...PT_BR_GUIDES].map(guide => ({
    route: guide.route,
    load: () => import("../client/src/pages/GuidePage"),
    extraJsonLd: () => [faqJsonLd(guide.faq)],
  })),
];

/**
 * The landing snapshot's inline mirror: copies what was typed into the snapshot's bar (and its focus), the tab
 * picked there (LANDING-link-first: "link" or "search") and the scroll position into globals the mounted
 * GoalLandingV9 reads. A fixed string with nothing interpolated, kept
 * out of the hero markup template so no escaped copy is ever built into the same literal as script code
 * (CodeQL js/bad-code-sanitization, PR #2047); the generated HTML is unchanged.
 */
export const LANDING_HERO_MIRROR_SCRIPT = `<script>(function(){var i=document.querySelector('[data-skipwait-snapshot="landing"] [data-sw-bar-input]');if(!i)return;var sync=function(){window.__swLandingQuery=i.value;};i.addEventListener("input",sync);i.addEventListener("focus",function(){window.__swLandingFocus=true;});i.addEventListener("blur",function(){if(document.activeElement&&document.activeElement!==document.body)window.__swLandingFocus=false;});sync();var t=document.querySelectorAll('[data-skipwait-snapshot="landing"] [data-sw-bar-tab]');for(var k=0;k<t.length;k++){t[k].addEventListener("click",function(){window.__swLandingMode=this.getAttribute("data-sw-bar-tab");});}var sc=function(){window.__swLandingScrollY=window.scrollY||window.pageYOffset||0;};window.addEventListener("scroll",sc,{passive:true});sc();})();</script>`;

/**
 * The landing page as plain HTML for crawlers that never run JavaScript. Every
 * string comes from @shared/landingContent, which the React landing page also
 * renders, so this snapshot cannot promise something the product does not show.
 *
 * The snapshot mirrors the released goal landing (GoalLandingV9) section by
 * section - same DOM shape and the same goal utility classes: on a slow or
 * blocked bundle the reveal failsafe paints this markup, and an unstyled text
 * wall swapping into the styled page is the D-048-fix-landing-load-flash bug.
 * The compiled goal stylesheet loads in the shell's <head>, so these classes
 * resolve before the bundle runs. The hero bar is a real GET form to the
 * request form (/ask?jobUrl=), so a pasted job link also works with JavaScript disabled.
 */
export function landingSnapshot(policyLinks: ReadonlyArray<{ route: string; title: string }>, mobileLandingEnabled = MOBILE_LANDING_V2, locale: LandingLocaleCode = "en"): string {
  // I18N-es-pt-landing: the locale twin renders through the same shared components under the
  // locale provider, so the /es snapshot cannot drift from the mounted /es page.
  const content = landingContentFor(locale);
  // Header, hero and story band render through the same shared components as the mounted landing
  // (GoalLandingV9), so the snapshot cannot drift from the live page. The motion control renders
  // nothing statically (it stays hidden until the bundle can honour it), and the globe art is not
  // in the initial HTML: it idle-fetches after mount, so the snapshot never carries art bytes.
  const ssrPath = locale === "en" ? "/" : locale === "es" ? "/es" : "/pt-br";
  const header = renderToStaticMarkup(<Router ssrPath={ssrPath}><LandingContentProvider value={content}><LandingHeader /></LandingContentProvider></Router>);
  const hero = renderToStaticMarkup(<Router ssrPath={ssrPath}><LandingContentProvider value={content}><LandingHero /></LandingContentProvider></Router>);
  const story = renderToStaticMarkup(<LandingContentProvider value={content}><GlobalLandingTrust /></LandingContentProvider>);
  const faqSection = renderToStaticMarkup(<LandingContentProvider value={content}><LandingFaq /></LandingContentProvider>);
  const footerCols = content.footerCols.map(col =>
    `<nav aria-label="${escapeHtml(col.title)}"><h3 class="font-g-mono text-[11px] uppercase tracking-[0.14em] opacity-60">${escapeHtml(col.title)}</h3><ul class="mt-4 space-y-2.5">${col.links.map(([href, label]) => `<li><a href="${href}" class="text-g-small opacity-70 hover:opacity-100">${escapeHtml(label)}</a></li>`).join("")}</ul></nav>`
  ).join("");
  const footer = `<footer class="bg-g-ink text-g-ink-inverse"><div class="mx-auto grid max-w-[1120px] gap-10 px-5 py-12 gdesk:grid-cols-[1.4fr_1fr_1fr_1fr_1fr] gdesk:px-8 gdesk:py-16"><div><img src="/brand/lockup-dark.svg" alt="SkipWait.me" class="h-[22px] w-auto" /><p class="mt-4 max-w-[260px] text-g-small leading-[1.6] opacity-70">${escapeHtml(content.footerBlurb)}</p></div>${footerCols}</div><div class="border-t border-g-ink-3/30" data-testid="footer-featured-on"><div class="mx-auto flex max-w-[1120px] flex-wrap items-center gap-x-6 gap-y-4 px-5 py-6 gdesk:px-8"><span class="font-g-mono text-[11px] uppercase tracking-[0.14em] opacity-60">${escapeHtml(content.global.featuredOnLabel)}</span><a href="https://startupbase.io/products/skipwait-me?utm_source=startupbase&amp;utm_medium=badge&amp;utm_campaign=launch-badge-light" target="_blank" rel="noopener noreferrer"><img src="/brand/featured/startupbase-launched.svg" alt="Launched on StartupBase" height="55" style="height:55px;width:auto" /></a><a href="https://startupfa.me/s/skipwaitme?utm_source=skipwait.me" target="_blank" rel="noreferrer noopener"><img alt="SkipWait.me - Featured on Startup Fame" width="171" height="54" src="/brand/featured/startupfame-featured.svg" /></a></div></div><div class="border-t border-g-ink-3/30"><div class="mx-auto flex max-w-[1120px] items-center justify-between px-5 py-5 text-[13px] opacity-60 gdesk:px-8"><span>skipwait.me</span><span>${escapeHtml(content.global.madeWithCare)}</span></div></div></footer>`;
  // Crawler-only link graph: routes the goal landing does not render visually
  // (the explore directory, the company pages, the guides, the employer pitch,
  // the policy index). Screen-reader-only so the first paint matches the live
  // page; the links stay readable to crawlers and assistive tech. Explore
  // summaries stay out (stale money wording pending the D-132 audit); guide
  // summaries are clean.
  const exploreLinks = content.explore.map(item => `<li><a href="${item.href}">${escapeHtml(item.label)}</a></li>`).join("");
  const companyLinks = LANDING_COMPANIES.map(company => `<li><a href="/explore/${company.slug}">${escapeHtml(company.name)}</a></li>`).join("");
  const guides = content.guides.map(item => `<li><a href="${item.href}">${escapeHtml(item.label)}</a> — ${escapeHtml(item.summary)}</li>`).join("");
  // The hreflang twins as real links, so a locale landing is part of the link
  // graph, not only of the <head> (the orphan floor counts these).
  const twinLinks = (hreflangFor(ssrPath) ?? [])
    .filter(item => item.hreflang !== "x-default" && item.path !== ssrPath)
    .map(item => `<li><a href="${item.path}" hreflang="${item.hreflang}" lang="${item.hreflang}">${item.hreflang === "en" ? "English" : item.hreflang === "es" ? "Español" : item.hreflang === "pt-BR" ? "Português (Brasil)" : "हिन्दी"}</a></li>`)
    .join("");
  const crawlerLinks = `<nav aria-label="More of skipwait.me" class="sr-only"><h2>Explore skipwait.me</h2><ul>${exploreLinks}</ul><h2>Companies</h2><ul>${companyLinks}</ul><h2>Guides</h2><ul>${guides}</ul><h2>Languages</h2><ul>${twinLinks}</ul><p><a href="${content.employerLink.href}">${escapeHtml(content.employerLink.label)}</a> — ${escapeHtml(content.employerLink.summary)}</p></nav><div class="sr-only">${homeLinks(policyLinks)}</div>`;
  const desktop = `<div data-skipwait-snapshot="landing" class="sw-landing min-h-screen bg-white font-g-sans text-g-ink">${header}<main id="landing-top">${hero}${story}</main>${faqSection}${footer}${crawlerLinks}${LANDING_HERO_MIRROR_SCRIPT}</div>`;
  if (!mobileLandingEnabled) return `${desktop}${landingEarlyRevealScript()}`;
  // The snapshot holds the desktop and the phone landing at once; only the desktop headline stays an h1, so the page has one.
  // The phone half drops its copy of the wordmark symbol defs: the desktop half's identical sprite is first in the
  // document, and <use> references resolve to it (the standard hidden-sprite pattern, unaffected by display:none).
  const mobile = renderToStaticMarkup(<Router ssrPath={ssrPath}><LandingContentProvider value={content}><GoalMobileLanding /></LandingContentProvider></Router>)
    .replace(/<h1(\s[^>]*)?>([\s\S]*?)<\/h1>/, "<p$1>$2</p>")
    .replace(/<svg class="sw-symbols"[^>]*>[\s\S]*?<\/svg>/, "");
  const mobileBoot = `<script>(function(){var i=document.querySelector('[data-skipwait-snapshot="landing-mobile"] [data-sw-bar-input]');if(!i)return;i.addEventListener("input",function(){window.__swLandingQuery=i.value;});i.addEventListener("focus",function(){window.__swLandingFocus=true;});i.addEventListener("blur",function(){if(document.activeElement&&document.activeElement!==document.body)window.__swLandingFocus=false;});var t=document.querySelectorAll('[data-skipwait-snapshot="landing-mobile"] [data-sw-bar-tab]');for(var k=0;k<t.length;k++){t[k].addEventListener("click",function(){window.__swLandingMode=this.getAttribute("data-sw-bar-tab");});}})();</script>`;
  const assembled = `<div><div class="hidden gdesk:block" data-testid="landing-desktop-snapshot">${desktop}</div><div class="gdesk:hidden" data-skipwait-snapshot="landing-mobile">${mobile}</div>${mobileBoot}${landingEarlyRevealScript()}</div>`;
  return assembled;
}

// Characters that could end an inline <script> element ("</script", "<!--") or a JavaScript string (U+2028,
// U+2029) are written as \u escapes, which JSON and JavaScript both read back as the same character.
const INLINE_SCRIPT_UNSAFE: Readonly<Record<string, string>> = {
  "<": "\\u003c",
  ">": "\\u003e",
  "/": "\\u002f",
  "\u2028": "\\u2028",
  "\u2029": "\\u2029",
};

/** A JavaScript string literal for `value` that is safe to place inside an inline <script> element. */
export function inlineScriptString(value: string): string {
  return JSON.stringify(value).replace(/[<>/\u2028\u2029]/g, char => INLINE_SCRIPT_UNSAFE[char] ?? char);
}

/**
 * BUG-1989: the landing snapshot is a working page (real links, a real GET search form, the goal styles from
 * the shell's <head>), yet index.html kept it hidden until the app bundle had downloaded, parsed and
 * committed: about 4 s on a slow phone. On the landing's own URL, on a device with no signed-in mark
 * (lib/signedInHint), this reveals it as soon as the brand font is ready (1.8 s cap, as main.tsx) and tells
 * the mounted Home to keep showing the landing while sign-in state loads. A signed-in device, blocked
 * storage or any other route served this HTML keeps the old order, so a signed-in person never sees the
 * landing first (D-414 rule 2) and no other page flashes it (BOOT-no-wrong-snapshot).
 */
export function landingEarlyRevealScript(hintKey: string = SIGNED_IN_HINT_KEY): string {
  return `<script>(function(){try{if(!window.__swReveal||!window.__swSnapshotIsThisPage||!window.__swSnapshotIsThisPage())return;if(localStorage.getItem(${inlineScriptString(hintKey)})==="1")return;}catch(e){return;}window.__swLandingEarly=true;var done=false;var show=function(){if(done)return;done=true;var raf=window.requestAnimationFrame||function(f){setTimeout(f,0);};raf(function(){window.__swReveal();});};var fonts=document.fonts;if(!fonts||typeof fonts.load!=="function"){show();return;}Promise.all(["400","500","600","700"].map(function(w){return fonts.load(w+' 1em "Instrument Sans"',"Abc 123 skipwait.me").catch(function(){});})).then(show,show);setTimeout(show,1800);})();</script>`;
}

export type PublicSnapshot = { route: string; title: string; description: string; markup: string };

/**
 * Public screens whose React component needs a live session or API data, so
 * they are written here as plain text instead of being server-rendered.
 *
 * Nothing in a snapshot may list a live role, a count, or a person: real
 * listings reach crawlers through /sitemap.xml and the rendered page. These
 * pages have no React component to carry a breadcrumb trail, so the build
 * prepends one.
 *
 * The outbound links below are load-bearing, not decoration: they are what stops
 * a screen from being reachable only from the home page. The link graph in
 * `prerenderOutput.test.ts` fails the build if any public route drops below
 * three unique inbound sources.
 */
export function publicSnapshots(): PublicSnapshot[] {
  return [
    {
      route: "/jobs",
      markup: `<main data-skipwait-snapshot="jobs"><h1>Browse roles worth a referral.</h1><p>Search published roles, save the ones you like, and request a private referral from a verified employee at the company. Referrers stay anonymous.</p><p><a href="/jobs">Open the role search</a> · <a href="/start">Request a referral for a role link you already have</a> · <a href="/wall">See openings employees published themselves</a> · <a href="/explore">Explore companies</a></p></main>`,
    },
    {
      // Kit /explore copy and the company directory's deterministic launch
      // seed (names and approved descriptors only, the rows migration 0076
      // inserts): no count, no availability, no role, no person, no address.
      // The live page then renders the server directory.
      route: "/explore",
      markup: `<main data-skipwait-snapshot="explore"><h1>Where would you love to work next?</h1><p>Start with a company. We’ll help you make a thoughtful ask.</p><ul>${LAUNCH_COMPANY_SEED.map(company => `<li><a href="/explore/${company.slug}">${escapeHtml(company.name)}</a> — ${escapeHtml(company.blurb)}</li>`).join("")}</ul><h2>Work at one of these companies?</h2><p>Open another door. You control every request you accept. <a href="/referrer">I can refer</a></p><p><a href="/jobs">Browse roles worth a referral</a> · <a href="/start">Request a referral for a role link you already have</a></p></main>`,
    },
    {
      route: "/wall",
      markup: `<main data-skipwait-snapshot="wall"><h1>Internal openings shared by verified employees.</h1><p>Employees who verified a company email can publish a hiring signal for their own company: hiring now, or a walk-in event. Each opening shows the company domain, the role, and any shared details — never an employee name, a candidate name, or a resume.</p><p><a href="/wall">Open the Opportunity Wall</a> · <a href="/referrer">Verify a work email to publish one</a> · <a href="/jobs">Browse roles posted through a normal job board</a> · <a href="/explore">Explore companies</a></p></main>`,
    },
    {
      // FIRSTVISIT-pricing-consistency: the same words as the page, from shared/moneyCopy.ts
      // (what is on sale comes from shared/planFamily.ts, not a separate snapshot copy).
      route: "/premium",
      markup: `<main data-skipwait-snapshot="premium"><h1>Get more referral requests.</h1><p>${PREMIUM_EXTRAS_LABEL} ${PREMIUM_EXTRAS_REASON}</p><h2>Your next step</h2><p><a href="${PREMIUM_NEXT_HREF}">${PREMIUM_NEXT_LABEL}</a></p><p>${REFERRER_MONEY_SENTENCE}</p><p><a href="/support">Contact Support</a> · <a href="/refunds">Refund policy</a> · <a href="/terms">Terms</a></p></main>`,
    },
    {
      route: "/plans",
      markup: CREDIT_PACKS_ON_SALE
        ? `<main data-skipwait-snapshot="plans"><h1>Plans and credits.</h1><p>${FREE_PLAN.creditsPerMonth} referral requests are free every month, and up to ${FREE_PLAN.openRequests} can be open at once. More credits are sold on the credits page, and a credit you buy never expires. ${CREDIT_RULE} ${REFERRER_MONEY_SENTENCE}</p><p><a href="/plans">Open plans</a> · <a href="/premium">Buy credits</a> · <a href="/pricing">See all prices</a> · <a href="/refunds">Refunds &amp; cancellation</a></p></main>`
        : `<main data-skipwait-snapshot="plans"><h1>Plans and prices.</h1><p>${FREE_PLAN.creditsPerMonth} referral requests are free every month, and up to ${FREE_PLAN.openRequests} can be open at once. Compare plans and pricing for job referrals. ${REFERRER_MONEY_SENTENCE}</p><p><a href="/plans">Open plans</a> · <a href="/pricing">See all prices</a> · <a href="/refunds">Refunds &amp; cancellation</a></p></main>`,
    },
    {
      route: "/referrer",
      markup: `<main data-skipwait-snapshot="referrer"><h1>Verify a work email to review private referrals.</h1><p>Employees verify a company email with a one-time code, then see private referral requests for their own company only. Review the role, the resume, and the candidate’s note together, and choose whether to help. Reviewing and accepting never cost you anything, and your identity stays hidden from the Job Seeker unless you accept.</p><p><a href="/referrer">Verify a work email</a> · <a href="/wall">See openings shared by verified employees</a> · <a href="/explore">See the companies you can refer into</a> · <a href="/support">Support</a></p></main>`,
    },
    {
      route: "/employer",
      markup: CREDIT_PACKS_ON_SALE
        ? `<main data-skipwait-snapshot="employer"><h1>Hire without the noise.</h1><p>Employer accounts feature open roles as a clearly labeled listing, unlock anonymized opt-in talent with credits, and manage a self-serve promotion budget. Employers never buy referrals: seekers get ${FREE_ASKS_CHIP} and use credits for more, and referrers are never paid.</p><p><a href="/employer">Open the employer workspace</a> · <a href="/jobs">See the seeker side of the product</a> · <a href="/pricing">See prices</a> · <a href="/contact">Contact us</a></p></main>`
        : `<main data-skipwait-snapshot="employer"><h1>Hire without the noise.</h1><p>Employer accounts feature open roles as a clearly labeled listing, unlock anonymized opt-in talent with credits, and manage a self-serve promotion budget. Employers never buy referrals: seekers get 3 free referrals every month, and referrers are never paid.</p><p><a href="/employer">Open the employer workspace</a> · <a href="/jobs">See the seeker side of the product</a> · <a href="/pricing">See prices</a> · <a href="/contact">Contact us</a></p></main>`,
    },
  ].map(snapshot => {
    const route = publicRoute(snapshot.route);
    if (!route) throw new Error(`prerender: ${snapshot.route} is not declared in @shared/publicRoutes`);
    const proofLink = MOBILE_LANDING_V2 && ["/jobs", "/explore"].includes(snapshot.route)
      ? '<nav aria-label="Referral guide"><a href="/how-it-works">How it works</a></nav>' : "";
    return { ...snapshot, markup: snapshot.markup + proofLink, title: route.title, description: route.description };
  });
}

/** Public route -> the file Cloudflare Pages serves it from. `/` is index.html. */
function outputFileFor(dist: string, routePath: string): string {
  // Not `routePath.slice(1)`: for "/" that is "", which silently wrote a stray
  // dist/public/.html and left index.html as the empty shell.
  return routePath === "/" ? path.join(dist, "index.html") : path.join(dist, `${routePath.slice(1)}.html`);
}

export async function main(dist = path.resolve(import.meta.dirname, "../dist/public")) {
  (globalThis as { React?: typeof React }).React = React;
  const template = readFileSync(path.join(dist, "index.html"), "utf8");
  if (!/<div id="root">\s*<\/div>/.test(template)) throw new Error("prerender: #root placeholder not found in index.html");
  // D-443 / Refs #2088: the company function fills this shell with live public facts. Its static route
  // graph starts downloading with the HTML; the landing and other pages keep the original template.
  // Refs #2087, #2326: Explore gets its own static graph in explore.html only. Validate both graphs before
  // writing any output; manifest-free fixtures retain their plain-shell contract.
  const manifestFile = path.join(dist, VITE_MANIFEST_PATH);
  const manifest = existsSync(manifestFile) ? parseViteManifest(readFileSync(manifestFile, "utf8")) : null;
  // Refs #2344: the company shell does not download the landing's headline font, which company pages never use.
  const companyTemplate = withoutLandingFontPreloads(template);
  const preloads = manifest ? companyPagePreloads(manifest, companyTemplate) : "";
  const templateAssets = shellAssetFiles(template);
  const routeTemplates = new Map<string, string>();
  if (manifest) {
    for (const [routePath, pageModule] of Object.entries(ROUTE_PAGE_MODULES)) {
      routeTemplates.set(routePath, withPagePreloads(template, pagePreloadFiles(manifest, pageModule, templateAssets)));
    }
    for (const [routePath, modules] of Object.entries(ROUTE_PAGE_LEVELS)) {
      // Refs #2880: the /jobs snapshot never renders the landing's SW Instrument Sans headline, so its
      // two headline-font preloads only compete with the page graph on a slow phone.
      routeTemplates.set(routePath, withPagePreloads(companyTemplate, routePreloadFiles(manifest, modules, templateAssets)));
    }
  }
  // Refs #2178, #2664: each shell route gets its own bare shell (no landing snapshot) that starts its lazy page levels
  // with the HTML. Built before any write, so a broken graph leaves dist untouched.
  const routeShells = Object.entries(ROUTE_SHELL_MODULES).map(([routePath, modules]) => ({
    file: outputFileFor(dist, routePath),
    html: manifest ? withPagePreloads(template, routePreloadFiles(manifest, modules, templateAssets)) : template,
  }));
  writeFileSync(path.join(dist, "app-shell.html"), companyTemplate.replace("</head>", () => `${preloads}</head>`));
  for (const shell of routeShells) writeFileSync(shell.file, shell.html);

  // Cloudflare Pages serves /terms from terms.html. A terms/index.html would
  // 308 to /terms/ instead, which is a redirect hop on every policy link.
  const write = (routePath: string, html: string, size: number) => {
    const file = outputFileFor(dist, routePath);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, html);
    console.log(`prerendered ${routePath} (${size} chars)`);
  };
  const require = (routePath: string) => {
    const route = publicRoute(routePath);
    if (!route) throw new Error(`prerender: ${routePath} is not declared in @shared/publicRoutes`);
    return route;
  };

  for (const page of PUBLIC_PAGES) {
    const { route: routePath, load, extraJsonLd } = page;
    const route = require(routePath);
    const { default: Component } = await load();
    // These components render their own breadcrumb trail (see PolicyPageShell).
    const markup = renderToStaticMarkup(<Router ssrPath={routePath}><Component /></Router>);
    write(routePath, renderPublicPage(template, route, markup, { extraJsonLd: extraJsonLd?.(), prependBody: routePath === "/how-it-works" ? breadcrumbsHtml(route) : undefined }), markup.length);
  }

  for (const snapshot of publicSnapshots()) {
    const route = require(snapshot.route);
    const snapshotTemplate = routeTemplates.get(snapshot.route) ?? template;
    write(snapshot.route, renderPublicPage(snapshotTemplate, route, snapshot.markup, { prependBody: breadcrumbsHtml(route) }), snapshot.markup.length);
  }

  const policyLinks = PUBLIC_PAGES.map(page => ({ route: page.route, title: require(page.route).title }));
  const home = require("/");
  const landing = landingSnapshot(policyLinks);
  // The landing prints HOME_FAQ (desktop and phone), so the FAQPage markup below describes visible text only.
  write("/", renderPublicPage(template, home, landing, { extraJsonLd: [faqJsonLd(HOME_FAQ)] }), landing.length);

  // I18N-es-pt-landing (wave B): the Spanish landing twin. FAQPage markup mirrors the visible home FAQ.
  const homeEs = require("/es");
  const landingEs = landingSnapshot(policyLinks, MOBILE_LANDING_V2, "es");
  write("/es", renderPublicPage(template, homeEs, landingEs, { extraJsonLd: [faqJsonLd(LANDING_ES.homeFaq)] }), landingEs.length);

  // I18N-es-pt-landing (wave C): the Brazilian Portuguese landing twin.
  const homePtBr = require("/pt-br");
  const landingPtBr = landingSnapshot(policyLinks, MOBILE_LANDING_V2, "pt-BR");
  write("/pt-br", renderPublicPage(template, homePtBr, landingPtBr, { extraJsonLd: [faqJsonLd(LANDING_PT_BR.homeFaq)] }), landingPtBr.length);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) main().catch(error => { console.error(error); process.exit(1); });
