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
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { brotliCompressSync, constants as zlibConstants, gzipSync } from "node:zlib";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Router } from "wouter";
import { ASK_COST_SENTENCE, CREDIT_RULE, FREE_ASKS_CHIP, MONEY_SENTENCE, PREMIUM_EXTRAS_LABEL, PREMIUM_EXTRAS_REASON, PREMIUM_NEXT_HREF, PREMIUM_NEXT_LABEL, REFERRER_MONEY_SENTENCE } from "../shared/moneyCopy";
import { CREDIT_PACKS_ON_SALE, FREE_PLAN } from "../shared/planCatalog";
import { FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD } from "../shared/planFamily";
import { BUSINESS } from "../client/src/lib/business";
import { HOME_FAQ, LandingFaq } from "../client/src/pages/goal/home/LandingFaq";
import { LandingContentProvider } from "../client/src/lib/landingLocale";
import { landingContentFor } from "../shared/landingLocales";
import type { LandingLocaleCode } from "../shared/landingContent";
import { LANDING_ES } from "../shared/landingContentEs";
import { LANDING_PT_BR } from "../shared/landingContentPtBr";
import { LANDING_COMPANIES, MOBILE_LANDING_V2 } from "../shared/landingContent";
import { PUBLIC_ROUTES, publicRoute } from "../shared/publicRoutes";
import { JOBS_FIRST_SCREEN_CSS, JOBS_FIRST_SCREEN_MARKUP, JOBS_LIST_STATIC_SNAPSHOT } from "../shared/jobsListPageHtml";
import { GROUP_PLAN_PAGES_ENABLED } from "../shared/groupPlanPages";
import { REFER_DOOR_ROUTE } from "../shared/referDoorContent";
import { hreflangFor } from "../shared/hreflang";
import { GUIDES, guideInlinePlainText } from "../client/src/content/guides";
import { HELP_ANSWERS, SAFETY_ANSWERS } from "../client/src/pages/goal/support/supportContent";
import { HI_GUIDES } from "../client/src/content/guidesHi";
import { ES_GUIDES } from "../client/src/content/guidesEs";
import { PT_BR_GUIDES } from "../client/src/content/guidesPtBr";
import { GlobalLandingTrust } from "../client/src/pages/goal/home/GlobalLandingTrust";
import { LandingHeader, LandingHero } from "../client/src/pages/goal/home/GlobalLandingHero";
import { LandingAfterAsk } from "../client/src/pages/goal/home/LandingAfterAsk";
import { LAUNCH_COMPANY_SEED } from "../shared/companyDirectorySeed";
import { breadcrumbsHtml, escapeHtml, faqJsonLd, homeLinks, renderPublicPage } from "./prerenderSeo";
import GoalMobileLanding from "../client/src/pages/goal/home/GoalMobileLanding";
import { SIGNED_IN_HINT_KEY } from "../client/src/lib/signedInHint";
import { companyPagePreloads } from "./companyPagePreloads";
import { withInlinedFirstScreenCss, withInlinedHeroCss } from "./criticalCss";
import { pagePreloadFiles, parseViteManifest, ROUTE_PAGE_LEVELS, ROUTE_PAGE_MODULES, routePreloadFiles, ROUTE_SHELL_MODULES, ROUTE_SHELL_SKIP_SHARED_CHUNKS, shellAssetFiles, TOKEN_ROUTE_SHELLS, VITE_MANIFEST_PATH, withBrandFontPreloads, withoutLandingFontPreloads, withPagePreloads, withRouteDataPreloads } from "./routePreload";

// AGENT-public-email-readable (D-443, D-528): Cloudflare's Email Address Obfuscation rewrites
// every address in an HTML response into __cf_email__ markup unless it sits between these
// comments. A browser without JavaScript and a plain fetch then show the address as written.
export const EMAIL_OFF_OPEN = "<!--email_off-->";
export const EMAIL_OFF_CLOSE = "<!--/email_off-->";
const EMAIL_ADDRESS = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
// One mailto anchor whole, one HTML tag, or one run of text. Anchors first so the address
// in href and the visible label share a single marker pair instead of nesting them.
const EMAIL_TOKEN = /<a\b[^>]*\bhref="mailto:[^"]*"[^>]*>[\s\S]*?<\/a>|<[^>]+>|[^<]+/gi;

/** Wrap each rendered email address in Cloudflare's email_off comments; attributes stay untouched. */
export function protectEmailAddresses(markup: string): string {
  return markup.replace(EMAIL_TOKEN, token => {
    if (token.startsWith("<")) {
      if (/^<a\b/i.test(token) && /\bhref="mailto:/i.test(token)) return `${EMAIL_OFF_OPEN}${token}${EMAIL_OFF_CLOSE}`;
      return token;
    }
    return token.replace(EMAIL_ADDRESS, address => `${EMAIL_OFF_OPEN}${address}${EMAIL_OFF_CLOSE}`);
  });
}

/** The published support point in schema.org Organization markup. */
export const SUPPORT_CONTACT_POINT = {
  "@type": "ContactPoint",
  contactType: "customer support",
  email: BUSINESS.email,
  url: "https://skipwait.me/contact",
} as const;

function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * AGENT-public-email-readable (D-443): put the support address in the Organization
 * JSON-LD the shell already carries. Cloudflare's obfuscation leaves <script> blocks
 * alone, so a JSON-LD reader finds the contact even when the body markup is rewritten.
 */
export function withOrganizationContactPoint(html: string): string {
  return html.replace(/(<script\b[^>]*type="application\/ld\+json"[^>]*>)([\s\S]*?)(<\/script>)/gi, (whole, open: string, body: string, close: string) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      return whole;
    }
    if (!isJsonObject(parsed)) return whole;
    const graph = parsed["@graph"];
    const nodes: unknown[] = Array.isArray(graph) ? graph : [parsed];
    let changed = false;
    for (const node of nodes) {
      if (!isJsonObject(node) || node["@type"] !== "Organization" || node["contactPoint"] !== undefined) continue;
      node["contactPoint"] = { ...SUPPORT_CONTACT_POINT };
      changed = true;
    }
    return changed ? `${open}${JSON.stringify(parsed)}${close}` : whole;
  });
}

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
  { route: "/account-deletion", load: () => import("../client/src/pages/AccountDeletion") },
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
    extraJsonLd: () => [faqJsonLd(guide.faq.map(entry => ({ ...entry, answer: guideInlinePlainText(entry.answer) })))],
  })),
];

/**
 * Keep early input, focus and scroll across mount. Before React loads a direct
 * posting can already go to /ask, including links beyond the search length limit.
 * Only fixed local actions are used. Keep all localized copy out of the script.
 * PERF-landing-perf: scroll is recorded from scroll events only. The script runs while the parser is inside
 * the island, where reading window.scrollY forces a layout of the half-built page before the first paint;
 * a fresh page has not scrolled yet, and a reload or Back/Forward restore arrives as a scroll event.
 */
export const LANDING_HERO_MIRROR_SCRIPT = String.raw`<script>(function(){
  document.querySelectorAll('#sw-hero-island [data-sw-bar-input], [data-skipwait-snapshot="landing"] [data-sw-bar-input], [data-skipwait-snapshot="landing-mobile"] [data-sw-bar-input]').forEach(function(i){
    var form=i.form, button=form.querySelector('[data-link-label]'), label=button.querySelector('.sw-primary-text'), search=label.textContent;
    function sync(){
      window.__swLandingQuery=i.value;
      var link=/^(?:https?:\/\/|\/\/|(?:[\w-]+\.)+[a-z]{2,}[:/?])/i.test(i.value.trim());
      var action=link?button.getAttribute('data-link-label'):search;
      form.setAttribute('action',link?'/ask':'/explore');
      i.name=link?'jobUrl':'q';
      label.textContent=action;
      button.setAttribute('aria-label',action);
      form.setAttribute('aria-label',action);
    }
    i.addEventListener('input',sync);
    i.addEventListener('focus',function(){window.__swLandingFocus=true;});
    i.addEventListener('blur',function(){if(document.activeElement&&document.activeElement!==document.body)window.__swLandingFocus=false;});
    if(i.value)sync();
  });
  window.addEventListener('scroll',function(){window.__swLandingScrollY=window.scrollY||window.pageYOffset||0;},{passive:true});
})();</script>`;

/**
 * QUALITY-public-agent-read (D-528, D-443): the nine public info pages that
 * used to serve the home shell. Each gets its own snapshot below and a real
 * link from every landing, so each has three inbound sources (/, /es, /pt-br).
 */
const INFO_SNAPSHOT_ROUTES: ReadonlyArray<string> = [
  "/help", "/guidelines", "/safety", "/report", "/suggest-company",
  "/for-companies", "/developers", "/app-states", "/emails",
];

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
 * resolve before the bundle runs. The hero defaults to a native GET to /explore,
 * which accepts both search terms and links. The mirror routes direct links to /ask while the app loads.
 */
/**
 * PERF-hero-static-island: the landing's header and hero, rendered once as static HTML into the island
 * container outside #root (client/index.html). The island is not behind `html.sw-boot #root
 * {visibility:hidden}`, so the h1 and the search field paint with the stylesheet instead of waiting for
 * React's first commit, and React never renders them again: the element that painted stays the LCP and
 * there is exactly one h1 and one search field in the document. The same shared components the mounted
 * landing used to render are used here, so the markup cannot drift, and the hero's search is a real GET
 * form, so it works with JavaScript off.
 */
export function landingIsland(locale: LandingLocaleCode = "en"): string {
  const content = landingContentFor(locale);
  const ssrPath = locale === "en" ? "/" : locale === "es" ? "/es" : "/pt-br";
  const header = renderToStaticMarkup(<Router ssrPath={ssrPath}><LandingContentProvider value={content}><LandingHeader /></LandingContentProvider></Router>);
  const hero = renderToStaticMarkup(<Router ssrPath={ssrPath}><LandingContentProvider value={content}><LandingHero island /></LandingContentProvider></Router>);
  return `<div data-sw-island-inner="hero" class="sw-landing bg-white font-g-sans text-g-ink">${header}${hero}${LANDING_HERO_MIRROR_SCRIPT}</div>`;
}

export function landingSnapshot(policyLinks: ReadonlyArray<{ route: string; title: string }>, mobileLandingEnabled = MOBILE_LANDING_V2, locale: LandingLocaleCode = "en"): string {
  // I18N-es-pt-landing: the locale twin renders through the same shared components under the
  // locale provider, so the /es snapshot cannot drift from the mounted /es page.
  const content = landingContentFor(locale);
  // Header, hero and story band render through the same shared components as the mounted landing
  // (GoalLandingV9), so the snapshot cannot drift from the live page. The motion control renders
  // nothing statically (it stays hidden until the bundle can honour it), and the globe art is not
  // in the initial HTML: it idle-fetches after mount, so the snapshot never carries art bytes.
  // LANDING-hero-referrer-presence (D-592): effects do not run in this static render, so the hero's
  // wordmark slot holds its neutral text (no company is named without a verified referrer); the
  // presence read happens after mount in the browser.
  const ssrPath = locale === "en" ? "/" : locale === "es" ? "/es" : "/pt-br";
  // PERF-hero-static-island: the header and the hero live in the island (landingIsland), not in #root.
  // What stays here is everything below them, which React still renders and may replace freely.
  const story = renderToStaticMarkup(<LandingContentProvider value={content}><GlobalLandingTrust /></LandingContentProvider>);
  const afterAsk = renderToStaticMarkup(<LandingContentProvider value={content}><LandingAfterAsk /></LandingContentProvider>);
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
  // QUALITY-public-agent-read: the info pages as real links, one set per landing.
  const infoLinks = PUBLIC_ROUTES
    .filter(route => INFO_SNAPSHOT_ROUTES.includes(route.route))
    .map(route => `<li><a href="${route.route}">${escapeHtml(route.title)}</a></li>`)
    .join("");
  // The hreflang twins as real links, so a locale landing is part of the link
  // graph, not only of the <head> (the orphan floor counts these).
  const twinLinks = (hreflangFor(ssrPath) ?? [])
    .filter(item => item.hreflang !== "x-default" && item.path !== ssrPath)
    .map(item => `<li><a href="${item.path}" hreflang="${item.hreflang}" lang="${item.hreflang}">${item.hreflang === "en" ? "English" : item.hreflang === "es" ? "Español" : item.hreflang === "pt-BR" ? "Português (Brasil)" : "हिन्दी"}</a></li>`)
    .join("");
  // I18N-crawler-nav-own-language: this block is English in every locale and stays English on purpose.
  // Its links go to English pages (policies, guides, company pages), so a Spanish label would promise a
  // Spanish page and deliver an English one - worse than announcing it honestly. What it must not do is
  // inherit the document's language: on /es and /pt-br that made a screen reader read ~45 English link
  // labels with Spanish phonetics. lang="en" on the block is the own-language rule, not a missing translation.
  const crawlerLinks = `<nav aria-label="More of skipwait.me" class="sr-only" lang="en"><h2>Explore skipwait.me</h2><ul>${exploreLinks}</ul><h2>Companies</h2><ul>${companyLinks}</ul><h2>Help and safety</h2><ul>${infoLinks}</ul><h2>Guides</h2><ul>${guides}</ul><h2>Languages</h2><ul>${twinLinks}</ul><p><a href="${content.employerLink.href}">${escapeHtml(content.employerLink.label)}</a> — ${escapeHtml(content.employerLink.summary)}</p></nav><div class="sr-only" lang="en">${homeLinks(policyLinks)}</div>`;
  const desktop = `<div data-skipwait-snapshot="landing" class="sw-landing min-h-screen bg-white font-g-sans text-g-ink"><main id="main-content" tabindex="-1"><span id="landing-top"></span>${story}${afterAsk}</main>${faqSection}${footer}${crawlerLinks}</div>`;
  if (!mobileLandingEnabled) return `${desktop}${landingEarlyRevealScript()}`;
  // The snapshot holds the desktop and the phone landing at once, and each half keeps its own h1 (A11Y-nojs-h1,
  // 23 Dec 2026): the two halves are mutually exclusive by width (the desktop one is inside `hidden gdesk:block`,
  // the phone one inside `gdesk:hidden`), so exactly one h1 is exposed at any width. Demoting the phone headline
  // to a paragraph left a phone visitor with no level-one heading at all when JavaScript did not run.
  // The phone half drops its copy of the wordmark symbol defs: the desktop half's identical sprite is first in the
  // document, and <use> references resolve to it (the standard hidden-sprite pattern, unaffected by display:none).
  // The phone half renders without its header and hero too: both come from the island, which is responsive
  // on its own, so the document carries one h1 and one search field at every width instead of one per half.
  const mobile = renderToStaticMarkup(<Router ssrPath={ssrPath}><LandingContentProvider value={content}><GoalMobileLanding heroIsland /></LandingContentProvider></Router>);
  const assembled = `<div><div class="hidden gdesk:block" data-testid="landing-desktop-snapshot">${desktop}</div><div class="gdesk:hidden" data-skipwait-snapshot="landing-mobile" data-testid="goal-mobile-landing">${mobile}</div>${landingEarlyRevealScript()}</div>`;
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
 *
 * PERF-phone-budget-2500-next: the landing renders in SW Instrument Sans (the two preloaded
 * /brand/landing/fonts files), never in the app's Instrument Sans weights, so the early reveal waits for
 * the two weights the landing actually paints with instead of four app weights it never uses.
 */
export function landingEarlyRevealScript(hintKey: string = SIGNED_IN_HINT_KEY): string {
  return `<script>(function(){try{if(!window.__swReveal||!window.__swSnapshotIsThisPage||!window.__swSnapshotIsThisPage())return;if(localStorage.getItem(${inlineScriptString(hintKey)})==="1")return;}catch(e){return;}window.__swLandingEarly=true;var done=false;var show=function(){if(done)return;done=true;var raf=window.requestAnimationFrame||function(f){setTimeout(f,0);};raf(function(){window.__swReveal();});};var fonts=document.fonts;if(!fonts||typeof fonts.load!=="function"){show();return;}Promise.all(["400","500"].map(function(w){return fonts.load(w+' 1em "SW Instrument Sans"',"Abc 123 skipwait.me").catch(function(){});})).then(show,show);setTimeout(show,1800);})();</script>`;
}

/**
 * EXPLORE-real-device-paint (D-1212 (3)(c)): the device LCP observer (e2e/devices/measure.ts) is installed with
 * `page.addInitScript`, and on the real iPhone that script can arrive after the app mounted: the boot layer is gone
 * and `__swMounted` is already true, so the reading named no element and no mount time (run 51913865581). This
 * inline script runs while the HTML is parsed, before the app bundle, and records the same two facts on the page
 * itself: when the app set `__swMounted`, and when the static shell and the prerendered snapshot left the document.
 * The observer reads them whether it arrives before or after the mount.
 */
export const BOOT_TIMING_SCRIPT = `<script data-skipwait-boot-timing="1">(function(){try{var w=window;if(typeof w.__appMountedAt!=="number")w.__appMountedAt=null;if(!w.__bootGone)w.__bootGone={shell:null,snapshot:null};var d=Object.getOwnPropertyDescriptor(w,"__swMounted");if(!d||!d.set){var mounted=w.__swMounted;Object.defineProperty(w,"__swMounted",{configurable:true,enumerable:true,get:function(){return mounted;},set:function(v){mounted=v;if(v&&w.__appMountedAt===null)w.__appMountedAt=performance.now();}});}var gone=w.__bootGone;if(typeof MutationObserver!=="undefined"&&typeof document!=="undefined"){var watcher=new MutationObserver(function(records){for(var i=0;i<records.length;i++){var nodes=records[i].removedNodes;for(var j=0;j<nodes.length;j++){var n=nodes[j];if(!n||n.nodeType!==1)continue;var now=performance.now();if(gone.shell===null&&(n.id==="sw-static-shell"||(n.querySelector&&n.querySelector("#sw-static-shell"))))gone.shell=now;if(gone.snapshot===null&&((n.hasAttribute&&n.hasAttribute("data-skipwait-snapshot"))||(n.querySelector&&n.querySelector("[data-skipwait-snapshot]"))))gone.snapshot=now;}}if((gone.shell!==null&&gone.snapshot!==null)||(typeof w.__appMountedAt==="number"&&performance.now()-w.__appMountedAt>10000))watcher.disconnect();});watcher.observe(document,{childList:true,subtree:true});}}catch(e){}})();</script>`;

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
      markup: JOBS_LIST_STATIC_SNAPSHOT,
    },
    {
      // EXPLORE-snapshot-copy (D-1280): the current goal UI copy (Explore.tsx's h1, sub,
      // next step and search placeholder) so the first paint a slow phone, a crawler or a
      // no-JS reader gets is the page the app renders, not the old Kit copy. The launch-company
      // links stay: the directory's deterministic seed (names and approved descriptors only,
      // the rows migration 0076 inserts): no count, no availability, no role, no person, no
      // address. The form is the landing's native GET to /explore, working without JavaScript.
      route: "/explore",
      markup: `<main data-skipwait-snapshot="explore"><h1>Get referred.</h1><p>Ask a verified employee. Your name and resume stay private until they accept.</p><h2>Your next step</h2><p>Search a job title, a company or paste a job link.</p><form action="/explore" method="get" role="search"><label for="snapshot-explore-search">Job title, company or job link</label><input id="snapshot-explore-search" type="search" name="q" placeholder="Job title, company or job link" /><button type="submit">Search</button></form><ul>${LAUNCH_COMPANY_SEED.map(company => `<li><a href="/explore/${company.slug}">${escapeHtml(company.name)}</a> — ${escapeHtml(company.blurb)}</li>`).join("")}</ul><p><a href="${REFER_DOOR_ROUTE}">Give a referral</a> · Work email only.</p><p><a href="/jobs">Browse roles worth a referral</a> · <a href="/start">Request a referral for a role link you already have</a></p></main>`,
    },
    {
      route: "/wall",
      markup: `<main data-skipwait-snapshot="wall"><h1>Referrals offered by verified employees.</h1><p>Employees who verified a company email offer referrals here for roles at their own company: hiring-now roles, walk-in events and 30-day referral drives. Filter by company, role or location. Each listing shows the company, the role, any rules the poster set, and whether it is employee-shared or a labelled paid placement — never an employee name, a candidate name or a resume unless the poster chose to show a first name.</p><p>Public, read-only JSON: <code>GET /api/opportunities</code> lists live posts newest first; <code>GET /api/drives</code> lists live referral drives while referral drives are on. Neither carries a person, a request, an outcome or a per-referrer count.</p><p><a href="/wall">See referrals offered</a> · <a href="/jobs">Browse roles worth a referral</a> · <a href="/explore">Explore companies</a> · <a href="/post-opportunity">Share a role you can refer for</a> · <a href="${REFER_DOOR_ROUTE}">Verify a work email to offer referrals</a></p></main>`,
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
        : `<main data-skipwait-snapshot="plans"><h1>Plans and prices.</h1><p>Your first referral request is free, no card${FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD ? `, then ${FREE_PLAN.creditsPerMonth} a month with a verified card and no carry-forward` : ""}; up to ${FREE_PLAN.openRequests} can be open at once. Compare plans and pricing for job referrals. ${REFERRER_MONEY_SENTENCE}</p><p><a href="/plans">Open plans</a> · <a href="/pricing">See all prices</a> · <a href="/refunds">Refunds &amp; cancellation</a></p></main>`,
    },
    {
      route: "/referrer",
      markup: `<main data-skipwait-snapshot="referrer"><h1>Verify a work email to review private referrals.</h1><p>Employees verify a company email with a one-time code, then see private referral requests for their own company only. Review the role, the resume, and the candidate’s note together, and choose whether to help. Reviewing and accepting never cost you anything, and your identity stays hidden from the Job Seeker unless you accept.</p><p><a href="${REFER_DOOR_ROUTE}">Verify a work email</a> · <a href="/wall">See openings shared by verified employees</a> · <a href="/explore">See the companies you can refer into</a> · <a href="/support">Support</a></p></main>`,
    },
    {
      route: "/employer",
      markup: CREDIT_PACKS_ON_SALE
        ? `<main data-skipwait-snapshot="employer"><h1>Hire without the noise.</h1><p>Employer accounts feature open roles as a clearly labeled listing, unlock anonymized opt-in talent, and manage a self-serve promotion budget. Employers never buy referrals: seekers get ${FREE_ASKS_CHIP} and can add more referral requests with a plan, and referrers are never paid.</p><p><a href="/employer">Open the employer workspace</a> · <a href="/jobs">See the seeker side of the product</a> · <a href="/pricing">See prices</a> · <a href="/contact">Contact us</a></p></main>`
        : `<main data-skipwait-snapshot="employer"><h1>Hire without the noise.</h1><p>Employer accounts feature open roles as a clearly labeled listing, unlock anonymized opt-in talent, and manage a self-serve promotion budget. Employers never buy referrals: seekers get ${FREE_ASKS_CHIP}, and referrers are never paid.</p><p><a href="/employer">Open the employer workspace</a> · <a href="/jobs">See the seeker side of the product</a> · <a href="/pricing">See prices</a> · <a href="/contact">Contact us</a></p></main>`,
    },
    {
      // QUALITY-public-agent-read (D-528, D-443): the goal /help page's own
      // h1 ("Get help.") and answers, with its support button and policy links.
      // Its first answer is the page's largest paint, so the snapshot carries it too
      // (shared text, no drift) and the page does not record a later LCP on mount.
      // HELP-plan-carryover-truth: every other answer follows in a closed <details>, as
      // the page's accordion shows it, so an agent reads them all without JavaScript.
      route: "/help",
      markup: `<main data-skipwait-snapshot="help"><h1>Get help.</h1><p>Find the answer, or contact support. Search the answers about referral requests, work-email verification, plans, payments and privacy.</p><h2>${escapeHtml(HELP_ANSWERS[0].question)}</h2><p>${escapeHtml(HELP_ANSWERS[0].answer)}</p>${HELP_ANSWERS.slice(1).map(({ question, answer }) => `<details><summary>${escapeHtml(question)}</summary><p>${escapeHtml(answer)}</p></details>`).join("")}<p>Still stuck after the answers? <a href="/support">Contact support</a>.</p><p><a href="/guidelines">Community guidelines</a> · <a href="/terms">Terms of service</a> · <a href="/privacy">Privacy policy</a> · <a href="/safety">Safety</a></p></main>`,
    },
    {
      // The goal /guidelines page renders through GoalPolicyPage, whose h1 is
      // "Know your rights."; the six sections and the short version are its text.
      route: "/guidelines",
      markup: `<main data-skipwait-snapshot="guidelines"><h1>Know your rights.</h1><p>The short version: never pay a referrer, and never ask a seeker for money. Ask for one specific role, honestly. Passing is always okay, and pressure is never okay. Report anything that feels off — it's confidential.</p><h2>01 · Referrers are never paid</h2><p>${escapeHtml(MONEY_SENTENCE)}</p><p>No money, gifts, or favours — before or after. Seekers: if anyone asks for payment, report it. Referrers: a thank-you note is the only acceptable reward.</p><h2>02 · For seekers</h2><p>Link the official job posting. Write a short, specific note. Be truthful about experience and work authorization.</p><p>Don't send identical referral requests in bulk or follow up more than once if there's no reply.</p><h2>03 · For referrers</h2><p>Refer only through your employer's official process and only people you're comfortable recommending.</p><p>Don't promise outcomes, interview slots, or ‘pushing’ a profile. Keep your verification current.</p><h2>04 · Respect</h2><p>No harassment, discrimination, sexual content, or contacting people off-platform without their agreement.</p><h2>05 · Scams and impersonation</h2><p>Fake jobs, requests for fees or ID documents, and pretending to work somewhere lead to immediate removal.</p><h2>06 · What happens if rules are broken</h2><p>Depending on severity: a warning, a temporary restriction, or a ban. Every decision is reviewed by a person and can be appealed within 14 days. The notice we send you includes a private, single-use “Appeal this decision” link; it works even while your account is restricted or suspended, and you get one answer by email.</p><p>The guidelines cover referrers never being paid, rules for seekers and referrers, respect, scams and impersonation, and what happens if rules are broken.</p><p><a href="/safety">Safety</a> · <a href="/report">Report or block</a> · <a href="/terms">Terms of service</a> · <a href="/privacy">Privacy policy</a></p></main>`,
    },
    {
      // The goal /safety page's h1 and its answers: names and resumes stay
      // private until a referrer accepts, and a report is confidential.
      route: "/safety",
      markup: `<main data-skipwait-snapshot="safety"><h1>Stay safe on SkipWait.</h1><p>Clear boundaries. No fine-print surprises. Explore freely. Share only when you're ready.</p><h2>${escapeHtml(SAFETY_ANSWERS[0][0])}</h2><p>${escapeHtml(SAFETY_ANSWERS[0][1])}</p><ul><li>Referrer names are not public. A name is revealed only to the seeker whose request that referrer has accepted.</li><li>Resumes stay private until a referrer accepts a request.</li><li>Work-email verification confirms ownership of an address on an approved company domain. It does not prove current employment or employer endorsement.</li><li>Referrers are never paid, and a referral, interview, offer or job is never guaranteed.</li><li>If someone asks you to pay, do not pay. <a href="/report">Report it</a> — it's confidential.</li></ul><p><a href="/explore">Explore companies</a> · <a href="/report">Report or block</a> · <a href="/guidelines">Community guidelines</a> · <a href="/privacy">Privacy &amp; trust</a></p></main>`,
    },
    {
      // The goal /report page's h1, six reasons and three steps, with the
      // confidential-reporting line and the reference the filed report gets.
      route: "/report",
      markup: `<main data-skipwait-snapshot="report"><h1>Report a problem.</h1><p>Reporting is confidential. The other person isn't told who reported them.</p><p>Pick the reason that fits — someone asked for or offered money, harassment or inappropriate messages, a fake job or scam, pretending to work at a company, spam or repeated requests, or something else. Details are optional, and you can mark a report as urgent if you feel unsafe. Submitting files your report and gives you a reference. With a conversation open, you can also block the person.</p><p><a href="/safety">Safety</a> · <a href="/support">Contact support</a> · <a href="/guidelines">Community guidelines</a> · <a href="/privacy">Privacy &amp; trust</a></p></main>`,
    },
    {
      // The goal /suggest-company page's h1 and form: name and website, the
      // role, review before anything appears, up to 3 suggestions a day.
      route: "/suggest-company",
      markup: `<main data-skipwait-snapshot="suggest-company"><h1>Bring a company onto skipwait.</h1><p>Real employers only. We review every suggestion before it appears.</p><p>Sign in, name the company and its website, and say whether you are looking to join or work there now. Suggestions are reviewed before any company page or role appears, and you can suggest up to 3 companies a day. Unlisted domains go to a person for review.</p><p><a href="/explore">Explore companies</a> · <a href="${REFER_DOOR_ROUTE}">Verify your work email</a> · <a href="/support">Support</a> · <a href="/sign-in">Sign in</a></p></main>`,
    },
    {
      // The goal /for-companies page's h1, benefits and fair-hiring commitments.
      route: "/for-companies",
      markup: `<main data-skipwait-snapshot="for-companies"><h1>Hire through people who know the work.</h1><p>Employees verify with their own work email and choose who to refer. You get referrals with context, and your team stays in control.</p><ul><li>Referrals from people who know the work: employees choose who to refer, so you get context, not cold applications.</li><li>Private by default: candidate names and resumes stay hidden until a verified employee accepts.</li><li>Your team stays in control: passing is private and always okay. Nobody is ranked or pressured.</li></ul><p>Employers never buy referrals or a ranking of candidates. The only paid placement is a labeled Featured listing, and employees can decline without pressure. <a href="/employer">Open the employer workspace</a> · <a href="/pricing">See pricing</a> · <a href="/contact">Contact us</a> · <a href="/jobs">Browse roles</a></p></main>`,
    },
    {
      // The goal /developers page's h1, connector, tokens and approval facts (D-711, D-153):
      // approval by default with opt-in auto-send inside a grant's limits, and the live grant REST surface.
      route: "/developers",
      markup: `<main data-skipwait-snapshot="developers"><h1>Connect your assistant or build your app.</h1><p>Use skipwait.me from ChatGPT, Claude, or your own code. Your assistant finds companies, drafts referral requests, sends them with your approval or within a grant's limits when you turn on auto-send, withdraws requests, records progress, confirms the referral email, manages job alerts and answers your interested-in-you inbox.</p><dl><dt>MCP connector</dt><dd>Add the skipwait.me MCP endpoint in ChatGPT, Claude, Cursor or any MCP client.</dd><dt>Personal tokens</dt><dd>Create one in <a href="/assistants">Connected assistants</a> for your own scripts and trackers. The MCP tools stay the same; a grant key also reaches the REST surface (draft, send, withdraw, record progress, confirm the referral email, manage job alerts and answer your interested-in-you inbox) under the same grant limits.</dd><dt>Your approval</dt><dd>A proposed referral request waits in skipwait.me until you approve it, with its cost shown first. A grant with the send scope can send directly once you turn on auto-send within its limits.</dd></dl><p>Same rules as people: the same open-request slots and costs, quality checks on every request, approval by default — or auto-send inside a grant's limits once you turn it on, and every call logged in your Activity. Never possible: automating a referrer's decision, bulk or spray requests, buying queue position, or reading anyone else's data.</p><p><a href="/connect-assistant">Connect an assistant</a> · <a href="/developer-console">Build an app</a> · <a href="/assistants">Connected assistants</a> · <a href="/pricing">Pricing</a> · <a href="/privacy">Privacy &amp; trust</a> · <a href="/support">Support</a></p></main>`,
    },
    {
      // The goal /app-states page's h1 and the states its gallery shows.
      route: "/app-states",
      markup: `<main data-skipwait-snapshot="app-states"><h1>See how skipwait.me behaves when things go wrong.</h1><p>A reference gallery of skipwait.me edge states: install on Android and iPhone, push permission, offline, slow connection, not found, something went wrong, payment failed and loading.</p><ul><li>Offline: your drafts are saved on this device. Send them when you're back online.</li><li>Not found: the page may have moved, or the link was mistyped.</li><li>Payment failed: your card was declined by your bank. You haven't been charged, and your plan hasn't changed.</li></ul><p><a href="/offline">Offline screen</a> · <a href="/support">Contact support</a> · <a href="/plans">Plans</a> · <a href="/explore">Explore companies</a></p></main>`,
    },
    {
      // The goal /emails page's h1 and the message templates it lists. No
      // address, person or count appears; each line is the page's own trigger.
      route: "/emails",
      markup: `<main data-skipwait-snapshot="emails"><h1>See every message skipwait.me sends.</h1><p>Every email and in-app message skipwait.me sends, with its trigger and contents: work-email codes, password resets, welcome, referral request updates, payment receipts and report outcomes.</p><ul><li>Work-email code: 6 digits, expires in 10 minutes, works once, 5 attempts.</li><li>Password reset: a 1-hour, single-use link. The reply is neutral whether or not an account exists.</li><li>Referral updates: claimed, accepted, passed, new messages and slot opened.</li><li>Payments: receipts and failed-payment next steps.</li></ul><p>skipwait.me never asks for your password by email. In-app notifications carry no email.</p><p><a href="/">Home</a> · <a href="/privacy">Privacy &amp; trust</a> · <a href="/support">Support</a> · <a href="/sign-in">Sign in</a></p></main>`,
    },
  ].map(snapshot => {
    const route = publicRoute(snapshot.route);
    if (!route) throw new Error(`prerender: ${snapshot.route} is not declared in @shared/publicRoutes`);
    const proofLink = MOBILE_LANDING_V2 && ["/jobs", "/explore"].includes(snapshot.route)
      ? '<nav aria-label="Referral guide"><a href="/how-it-works">How it works</a></nav>' : "";
    return { ...snapshot, markup: snapshot.markup + proofLink, title: route.title, description: route.description };
  });
}

/**
 * QUALITY-public-agent-read (D-528, D-443): the private entry pages get their own
 * plain HTML too — title, canonical, h1, facts and matching JSON-LD — so a fetch
 * without JavaScript reads the page it asked for. The build adds `noindex, follow`
 * and the sitemap leaves them out, so they stay out of the public index.
 * QUALITY-newer-routes-identity (D-1054) adds the four released entry routes that
 * were added after the first set: /company/claim, /circles, /referrer/find-candidates
 * and /referrer/wall-link.
 */
export function entrySnapshots(): PublicSnapshot[] {
  return [
    {
      route: "/sign-in",
      markup: `<main data-skipwait-snapshot="sign-in"><h1>Sign in to find or give a referral.</h1><p>Find a referral: ask verified employees for a referral. Browsing needs no account, and you can use your personal email or Google.</p><p>Give a referral: see referral requests for your company and choose who you refer. Basic referring is free. Sign in with your company email, and a one-time code proves where you work.</p><p><a href="/explore">Explore companies</a> · <a href="${REFER_DOOR_ROUTE}">Verify a work email to review private referrals</a> · <a href="/forgot-password">Forgot password</a> · <a href="/support">Support</a></p></main>`,
    },
    {
      route: "/verify",
      markup: `<main data-skipwait-snapshot="verify"><h1>Refer someone at your company.</h1><p>A one-time code to your work email confirms where you work today. People see a verified badge — never your address.</p><p>Sign in with your work email, pick the company you work at, enter your company email, then enter the six-digit code. The code expires in 10 minutes. Work email only: never a personal address, and never a social login.</p><p><a href="${REFER_DOOR_ROUTE}">Verify a work email</a> · <a href="/suggest-company">Suggest a company</a> · <a href="/support">Support</a> · <a href="/safety">Safety</a></p></main>`,
    },
    {
      route: "/reviewer-sign-in",
      markup: `<main data-skipwait-snapshot="reviewer-sign-in"><h1>Review SkipWait with a demo account.</h1><p>For website and payment review. These accounts hold demo data only, and a session here is an ordinary signed-in session.</p><p>Sign in with the review account email and password you were given.</p><p><a href="/plans">Plans</a> · <a href="/support">Support</a> · <a href="/privacy">Privacy &amp; trust</a></p></main>`,
    },
    {
      route: "/forgot-password",
      markup: `<main data-skipwait-snapshot="forgot-password"><h1>Get back into your account.</h1><p>We email a link that lets you set a new password. It works for 1 hour, once.</p><p>Enter the email you use for skipwait.me. If an account exists for that address, a reset link is on its way; the reply is the same whether or not the account exists.</p><p><a href="/sign-in">Back to sign in</a> · <a href="/reset-password">Reset password</a> · <a href="/support">Support</a></p></main>`,
    },
    {
      route: "/reset-password",
      markup: `<main data-skipwait-snapshot="reset-password"><h1>Set a new password and get back in.</h1><p>A reset link opens this page and works for 1 hour, once. A new password needs at least 10 characters, a number or symbol, and both fields must match.</p><p>After the reset, every device signed in to the account is signed out for safety. Sign in again to continue.</p><p><a href="/forgot-password">Send a new link</a> · <a href="/sign-in">Sign in</a> · <a href="/support">Support</a></p></main>`,
    },
    {
      route: "/offline",
      markup: `<main data-skipwait-snapshot="offline"><h1>You're offline.</h1><p>Your drafts are saved on this device. Send them when you're back online.</p><p>Reconnect, then try again. Nothing is sent while you're offline.</p><p><a href="/">Home</a> · <a href="/support">Support</a> · <a href="/app-states">App states</a> · <a href="/jobs">Browse roles</a></p></main>`,
    },
    // QUALITY-newer-routes-identity (D-1054): the four released entry routes added after QUALITY-public-agent-read.
    // Every sentence below is what the visible page already says; no count, price or claim the page does not show.
    {
      route: "/company/claim",
      markup: `<main data-skipwait-snapshot="company-claim"><h1>Claim your company</h1><p>See how referral requests for your company actually move - and give your employees a warmer way to help people in.</p><h2>What you get</h2><ul><li>Aggregate activity: referral requests answered, usual first-reply time, referrers inside - company totals only, this month.</li><li>Your people, verified: employees join with their work email. You see a count, never their chats.</li><li>A public signal you earn: your responsiveness shows on your company page once 3+ employees and 3+ answered referral requests qualify. Never for sale, never a ranking.</li></ul><h2>What we never show you</h2><p>No seeker names. No resumes. No individual referrer stats. Companies see aggregates - people stay people, not leads.</p><p>We email a verification link to your work email. Claiming is free. There is nothing to buy here.</p><p><a href="/for-companies">For companies</a> · <a href="/privacy">Privacy &amp; trust</a> · <a href="/sign-in">Sign in</a></p></main>`,
    },
    {
      route: "/circles",
      markup: `<main data-skipwait-snapshot="circles"><h1>Get referred by people you already know in your circle.</h1><p>Aggregate only · Members never see who works where or who is job-hunting. Your own employer is never shown to you.</p><p>Anyone signed in can create a circle for alumni, a cohort, friends or a laid-off team, or join one with its invite link. Up to 500 members.</p><ul><li>Members see only aggregate company coverage and how many people are asking — never who works where or who is job-hunting.</li><li>Your own employer is left out of what you see. SkipWait never messages anyone; you copy the invite and send it yourself.</li></ul><p><a href="/explore">Explore companies</a> · <a href="/sign-in">Sign in</a> · <a href="${REFER_DOOR_ROUTE}">Verify your work email</a></p></main>`,
    },
    {
      route: "/referrer/find-candidates",
      markup: `<main data-skipwait-snapshot="referrer-find-candidates"><h1>Find people who want a referral at your company.</h1><p>People who chose to be found by verified employees. Cards show job facts only: no name, photo, email, current employer or resume. Free text can still identify someone. Searching is private; candidates never see who viewed them.</p><p>Verified employees at the company filter by role or title, job function, level, skills, years of experience, location and maximum notice period, then send one interest for a role they can refer for at their company.</p><p>Sending an interest is free and promises nothing; the candidate decides. At most 5 interests a day, one live interest per candidate, and an unanswered interest expires after 7 days.</p><p><a href="${REFER_DOOR_ROUTE}">Verify a work email to review private referrals</a> · <a href="${REFER_DOOR_ROUTE}">Verify your work email</a> · <a href="/privacy">Privacy &amp; trust</a> · <a href="/support">Support</a></p></main>`,
    },
    {
      route: "/referrer/wall-link",
      markup: `<main data-skipwait-snapshot="referrer-wall-link"><h1>Your public referrals link</h1><p>One link listing the roles you refer for at your company. Off by default, and yours to revoke.</p><p>Turn on one public page that lists your open referral posts. Off until you turn it on, and off again the moment you revoke it.</p><p>Shown as a verified employee at your company, or your first name if you choose. No counts, no requests and no seekers appear on it. Your share line is your own words to edit and paste — nothing is posted for you. Revoking breaks the link at once; turning it on again creates a new link.</p><p><a href="${REFER_DOOR_ROUTE}">Verify a work email to review private referrals</a> · <a href="/privacy">Privacy &amp; trust</a> · <a href="/support">Support</a></p></main>`,
    },
    // QUALITY-signed-in-routes-identity (D-1082): the remaining static signed-in routes. Every sentence
    // below is what the visible page already says; no count, price or claim the page does not show.
    {
      route: "/requests",
      markup: `<main data-skipwait-snapshot="requests"><h1>Get your referrals answered.</h1><p>Where each referral stands and what happens next.</p><p>Pending, shortlisted, referred and closed referrals stay in one place.</p></main>`,
    },
    {
      route: "/billing",
      markup: `<main data-skipwait-snapshot="billing"><h1>Manage your plan and referral requests.</h1><p>See your plan, payment history and cancellation options.</p></main>`,
    },
    {
      route: "/settings",
      markup: `<main data-skipwait-snapshot="settings"><h1>Control your account.</h1><p>Choose your region and how we reach you, then control what we keep.</p></main>`,
    },
    {
      route: "/inbox",
      markup: `<main data-skipwait-snapshot="inbox"><h1>Keep your referrals moving.</h1><p>Every referrer is work-email verified. Names stay private until they accept.</p><p>Read and reply to referral conversations and updates.</p></main>`,
    },
    {
      route: "/skippy",
      markup: `<main data-skipwait-snapshot="skippy"><h1>Get your referral request ready.</h1><p>Compare your resume with the job, draft your note and confirm every skill before saving. The final words are always yours.</p></main>`,
    },
    {
      route: "/verified-history",
      markup: `<main data-skipwait-snapshot="verified-history"><h1>Your verified work history.</h1><p>Each company you proved with a work-email code, with the dates of that proof. Private by default.</p></main>`,
    },
    {
      route: "/ask",
      markup: `<main data-skipwait-snapshot="ask"><h1>Get referred.</h1><p>Ask a verified employee for a referral. Your name and resume stay private until one accepts.</p></main>`,
    },
    {
      route: "/start",
      markup: `<main data-skipwait-snapshot="start"><h1>Paste the job link.</h1><p>We match it privately to the company. Your resume comes next.</p></main>`,
    },
    {
      route: "/landed",
      markup: `<main data-skipwait-snapshot="landed"><h1>Close the loop on your new role.</h1><p>Say thanks to the referrer who helped you land it. That wall is visible only to them.</p><p>Gifts or payments for referrals are not allowed on skipwait.me. A real thank-you is enough.</p></main>`,
    },
    {
      route: "/share",
      markup: `<main data-skipwait-snapshot="share"><h1>Help a friend find their next role.</h1><p>Share one personal link. Bring a verified employee at a company: earn extra referral requests once they make their first decision.</p><p>No cash value; cannot be transferred or converted. Employees choose whether to help and are never paid to refer.</p></main>`,
    },
    // GROUP-buyer-ui (D-826): prerendered only while the Group Plan pages are on.
    ...(GROUP_PLAN_PAGES_ENABLED ? [{
      route: "/groups",
      markup: `<main data-skipwait-snapshot="groups"><h1>Buy and manage referral seats for your candidates.</h1><p>Sign in to buy seats for your candidates and manage your group orders.</p></main>`,
    }] : []),
    {
      route: "/post-opportunity",
      markup: `<main data-skipwait-snapshot="post-opportunity"><h1>Verify your work email first.</h1><p>Company opportunities are shared only by verified employees. Your name and work email remain private.</p></main>`,
    },
    {
      route: "/referrer/impact",
      markup: `<main data-skipwait-snapshot="referrer-impact"><h1>Getting referral requests in your DMs? Send them your SkipWait link.</h1><p>Accepted referrals, pending decisions, and private messages - all in one private view.</p><p>Your identity stays hidden unless you accept a request. skipwait.me never pays referrers.</p></main>`,
    },
    {
      route: "/messages",
      markup: `<main data-skipwait-snapshot="messages"><h1>Your chats.</h1><p>Messages open after acceptance. Referral-request conversations stay in My requests.</p></main>`,
    },
    {
      route: "/notifications",
      markup: `<main data-skipwait-snapshot="notifications"><h1>See what needs you.</h1><p>Replies, accepted referral requests and allowance updates land here once you sign in.</p></main>`,
    },
    {
      route: "/onboarding",
      markup: `<main data-skipwait-snapshot="onboarding"><h1>Get ready to ask for a referral.</h1><p>Pick up to 3 roles you are targeting, add your resume (private, shared only with a referrer after they accept your referral request), show your work and say where you can work.</p></main>`,
    },
    {
      route: "/profile",
      markup: `<main data-skipwait-snapshot="profile"><h1>Choose what referrers see.</h1><p>Say what you do best in one line. A referrer reads it before deciding.</p><p>What a referrer sees: your headline, useful notifications only, block and report available.</p></main>`,
    },
    {
      route: "/radar",
      markup: `<main data-skipwait-snapshot="radar"><h1>My radar.</h1><p>Companies you chose, what is new there, and how you can reach them.</p></main>`,
    },
    {
      route: "/warm-paths",
      markup: `<main data-skipwait-snapshot="warm-paths"><h1>See who you already know at companies on SkipWait.</h1><p>Choose a list you already have. It is read in this browser and never uploaded.</p><p>Copy a message for a company and send it yourself on LinkedIn, WhatsApp or email.</p></main>`,
    },
    {
      route: "/work",
      markup: `<main data-skipwait-snapshot="work"><h1>Choose what referrers see.</h1><p>Add one piece you're proud of: a case study, project, article or code. Mark a piece visible on profile to show it here.</p></main>`,
    },
    {
      route: "/wallet",
      markup: `<main data-skipwait-snapshot="wallet"><h1>Your wallet opens Plans.</h1><p>See your referral balance and plan options on <a href="/plans">Plans</a>.</p></main>`,
    },
    {
      route: "/request",
      markup: `<main data-skipwait-snapshot="request"><h1>Get referred.</h1><p>Start a referral request with the job link you shared. We keep only the hand-off fields and take you to <a href="/ask">the request form</a>.</p></main>`,
    },
    {
      route: "/thread",
      markup: `<main data-skipwait-snapshot="thread"><h1>Keep your referrals moving.</h1><p>Every referrer is work-email verified. Names stay private until they accept.</p><p>Read and reply to referral conversations and updates in your <a href="/inbox">Inbox</a>.</p></main>`,
    },
    {
      route: "/invite",
      markup: `<main data-skipwait-snapshot="invite"><h1>Tell us where you want to work.</h1><p>Your interest helps prioritize where to welcome verified referrers next. It does not create a referral request, and nothing is posted publicly.</p></main>`,
    },
    {
      route: "/admin-review",
      markup: `<main data-skipwait-snapshot="admin-review"><h1>Decide what's waiting.</h1><p>Sign in with the designated administrator account. Queue contents are never shown to other accounts.</p></main>`,
    },
    {
      route: "/approve",
      markup: `<main data-skipwait-snapshot="approve"><h1>Decide what your assistant can do</h1><p>Review each referral or paid tool before anything is sent or spent.</p></main>`,
    },
    {
      route: "/assistants",
      markup: `<main data-skipwait-snapshot="assistants"><h1>Let your assistant prepare your next referral</h1><p>Use skipwait.me from ChatGPT, Claude and your own tools. You stay in control of every referral.</p></main>`,
    },
    {
      route: "/agents",
      markup: `<main data-skipwait-snapshot="agents"><h1>Let your agent prepare a better referral</h1><p>Give your own AI assistant limited, expiring access. It may look up companies and prices, draft referrals, and with the send permission ask you to approve each send.</p></main>`,
    },
    {
      route: "/connect-assistant",
      markup: `<main data-skipwait-snapshot="connect-assistant"><h1>Choose what your assistant may do</h1><p>Check the permissions, the account and the return address before connecting.</p></main>`,
    },
    {
      route: "/developer-console",
      markup: `<main data-skipwait-snapshot="developer-console"><h1>Register an app</h1><p>Register your app, manage credentials and webhooks, and submit it for review to go live with a verified badge.</p></main>`,
    },
    {
      route: "/alerts",
      markup: `<main data-skipwait-snapshot="alerts"><h1>See what needs you.</h1><p>Replies, accepted referral requests and allowance updates land here once you sign in.</p><p>When a referrer replies or a new one opens at your alert companies, it lands here.</p></main>`,
    },
    {
      route: "/referral-proof",
      markup: `<main data-skipwait-snapshot="referral-proof"><h1>Share proof of a real referral.</h1><p>Both of you must agree before the link shows anything. Anyone with this link sees the company, role and date only.</p></main>`,
    },
    {
      route: "/share-target",
      markup: `<main data-skipwait-snapshot="share-target"><h1>That share didn't include a job link.</h1><p>Paste this link in the request form.</p></main>`,
    },
    // GROUP-buyer-ui (D-826): prerendered only while the Group Plan pages are on.
    ...(GROUP_PLAN_PAGES_ENABLED ? [{
      route: "/groups/claim",
      markup: `<main data-skipwait-snapshot="groups-claim"><h1>Claim the referral seat bought for you.</h1><p>A Group Plan buyer paid for a SkipWait referral seat for your email. Only you can claim it with your own account.</p><p>Claiming does not let anyone send a referral request for you.</p></main>`,
    }] : []),
    // GROUP-buyer-ui (D-826): prerendered only while the Group Plan pages are on.
    ...(GROUP_PLAN_PAGES_ENABLED ? [{
      route: "/groups/permissions",
      markup: `<main data-skipwait-snapshot="groups-permissions"><h1>Your Group Plan seats and proposals.</h1><p>A buyer can prepare referral proposals for you to review. They never see your documents or send anything until you approve each one.</p></main>`,
    }] : []),
    {
      route: "/drives/new",
      markup: `<main data-skipwait-snapshot="drives-new"><h1>Share the roles your team is hiring for.</h1><p>A public page with 1–10 roles at your own company, open for 30 days. No payment, bonus or guaranteed referral is offered.</p></main>`,
    },
    {
      route: "/employer/billing",
      markup: `<main data-skipwait-snapshot="employer-billing"><h1>Control what you spend.</h1><p>Top-ups pay for talent unlocks and sponsored roles. Your balance never expires.</p><p>Employers never buy referrals. Referrers are never paid.</p></main>`,
    },
    {
      route: "/employer/opportunities",
      markup: `<main data-skipwait-snapshot="employer-opportunities"><h1>Sponsor a role.</h1><p>A featured listing is labeled as paid and sits in its own slot — never above employee posts, and never inside a referral request.</p></main>`,
    },
    {
      route: "/employer/talent",
      markup: `<main data-skipwait-snapshot="employer-talent"><h1>Meet opt-in talent.</h1><p>Browse opt-in talent. Unlocking shows only the fields they chose to share, and they decide whether to respond.</p><p>No name or contact fields are listed; the headline is in this person's own words.</p></main>`,
    },
    // QUALITY-referrer-routes-identity (D-PENDING): the referrer journey's review, home and setup pages.
    // Every sentence below is what the visible page already says; no count, price or claim the page does not show.
    {
      route: "/queue",
      markup: `<main data-skipwait-snapshot="queue"><h1>Help the right person get referred.</h1><p>Read one private referral request. Accept only when you can help through your company’s official process.</p><p>Requests for your company arrive here. Names and resumes stay hidden until you accept; passing is private and always okay.</p><p><a href="${REFER_DOOR_ROUTE}">Verify a work email to review private referrals</a> · <a href="/referrer-home">Referrer home</a> · <a href="/privacy">Privacy &amp; trust</a> · <a href="/support">Support</a></p></main>`,
    },
    {
      route: "/referrer-home",
      // Refs #5089: the snapshot heading uses the React H1's display classes so the snapshot is the LCP
      // and the later React H1 is not a larger repaint on slow 4G.
      markup: `<main data-skipwait-snapshot="referrer-home"><h1 class="text-balance text-g-display text-g-ink">Getting referral requests in your DMs? Send them your SkipWait link.</h1><p>Review referral requests from people looking to join your company, when you are ready.</p><p>Your referral requests waiting for review, your monthly capacity and your private record. Referrers are never paid and never ask you for money.</p><p><a href="/queue">Open referral queue</a> · <a href="/referrer-setup">Referrer setup</a> · <a href="${REFER_DOOR_ROUTE}">Verify a work email to review private referrals</a> · <a href="/support">Support</a></p></main>`,
    },
    {
      route: "/referrer-setup",
      markup: `<main data-skipwait-snapshot="referrer-setup"><h1>Getting referral requests in your DMs? Send them your SkipWait link.</h1><p>Choose the roles you can review and a monthly limit that fits your time.</p><p>Pick the areas and levels you can assess, a monthly request limit and whether to get new-request emails. Change or pause them at any time.</p><p><a href="/referrer-home">Referrer home</a> · <a href="/queue">Open referral queue</a> · <a href="${REFER_DOOR_ROUTE}">Verify your work email</a> · <a href="/support">Support</a></p></main>`,
    },
  ].map(snapshot => {
    const route = publicRoute(snapshot.route);
    if (!route) throw new Error(`prerender: ${snapshot.route} is not declared in @shared/publicRoutes`);
    return { ...snapshot, title: route.title, description: route.description };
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
  // PERF-hero-static-island: the hero island container is part of the shell contract. Without it the landing
  // would silently lose its header and hero, so a template that drops it fails the build instead.
  if (!/<div id="sw-hero-island"[^>]*>\s*<\/div>/.test(template)) throw new Error("prerender: #sw-hero-island placeholder not found in index.html");
  // Bare route shells keep the untouched template (D-443); only the rendered pages add the support contact.
  const contactTemplate = withOrganizationContactPoint(template);
  // D-443 / Refs #2088: the company function fills this shell with live public facts. Its static route
  // graph starts downloading with the HTML; the landing and other pages keep the original template.
  // Refs #2087, #2326: Explore gets its own static graph in explore.html only. Validate both graphs before
  // writing any output; manifest-free fixtures retain their plain-shell contract.
  const manifestFile = path.join(dist, VITE_MANIFEST_PATH);
  const manifest = existsSync(manifestFile) ? parseViteManifest(readFileSync(manifestFile, "utf8")) : null;
  // PERF-prerender-remount-lcp: every prerendered goal page waits for Instrument Sans before its first paint,
  // so the page's own HTML starts those font files instead of leaving them behind the render-blocking CSS.
  const brandFontTemplate = withBrandFontPreloads(contactTemplate, manifest);
  // Refs #2344: the company shell does not download the landing's headline font, which company pages never use.
  const companyTemplate = withoutLandingFontPreloads(template);
  const preloads = manifest ? companyPagePreloads(manifest, companyTemplate) : "";
  const templateAssets = shellAssetFiles(template);
  const routeTemplates = new Map<string, string>();
  if (manifest) {
    for (const [routePath, pageModule] of Object.entries(ROUTE_PAGE_MODULES)) {
      // PERF-phone-budget-2500 (#2239): /explore renders the goal UI (Instrument Sans), never the landing's
      // SW Instrument Sans headline, so the landing font preloads only compete with the page graph.
      routeTemplates.set(routePath, withPagePreloads(companyTemplate, pagePreloadFiles(manifest, pageModule, templateAssets)));
    }
    for (const [routePath, modules] of Object.entries(ROUTE_PAGE_LEVELS)) {
      // Refs #2880: the /jobs snapshot never renders the landing's SW Instrument Sans headline, so its
      // two headline-font preloads only compete with the page graph on a slow phone.
      routeTemplates.set(routePath, withPagePreloads(companyTemplate, routePreloadFiles(manifest, modules, templateAssets)));
    }
  }
  // Refs #2178, #2664: each shell route gets its own bare shell (no landing snapshot) that starts its lazy page levels
  // with the HTML. Built before any write, so a broken graph leaves dist untouched.
  const shellTemplates = new Map<string, string>();
  const routeShells = Object.entries(ROUTE_SHELL_MODULES).map(([routePath, modules]) => {
    const files = manifest ? routePreloadFiles(manifest, modules, templateAssets, { skipManifestPrefixes: ROUTE_SHELL_SKIP_SHARED_CHUNKS[routePath] ?? [], allowInlinedPage: true }) : null;
    // PERF-phone-budget-2500-next: route shells render goal pages (Instrument Sans), never the landing's
    // SW Instrument Sans headline, so the landing font preloads only compete with the entry on a slow phone.
    // The reveal waits for the four Instrument Sans weights, so the shell starts them with the HTML.
    const bare = withBrandFontPreloads(files ? withPagePreloads(companyTemplate, files) : companyTemplate, manifest);
    // Keep the template bare: `write` adds the route data preloads once to every final page, including
    // entry snapshots built from this shell (otherwise the links were emitted twice).
    shellTemplates.set(routePath, bare);
    return { file: outputFileFor(dist, routePath), html: withRouteDataPreloads(bare, routePath) };
  });
  // PERF-tokenised-entry: bare shells for the parameterised token routes whose Pages handlers serve them
  // instead of the landing fallback. Token pages never use the landing's headline fonts, so those preloads
  // are stripped too; no link token, address or private fact is written into a shell.
  const tokenTemplate = withoutLandingFontPreloads(template);
  const tokenTemplateAssets = shellAssetFiles(tokenTemplate);
  const tokenShells = Object.entries(TOKEN_ROUTE_SHELLS).map(([, spec]) => ({
    file: path.join(dist, spec.file),
    html: manifest ? withPagePreloads(tokenTemplate, routePreloadFiles(manifest, spec.modules, tokenTemplateAssets)) : tokenTemplate,
  }));
  writeFileSync(path.join(dist, "app-shell.html"), companyTemplate.replace("</head>", () => `${preloads}</head>`));
  // Refs #3528: the /jobs Pages Function serves the server-rendered list inside this shell, so the
  // /jobs lazy page graph (JobExplorer, JobsResultsPage) starts with the HTML instead of the company graph.
  // Refs #4987: the streamed /jobs page reveals its snapshot after the four Instrument Sans weights load,
  // so jobs-shell.html starts them with the HTML like the /jobs snapshot and the route shells do.
  // PERF-jobs-lighthouse: /jobs paints its first screen from inlined rules before the stylesheet and scripts, so
  // jobs-shell.html carries the critical CSS for that first screen and loads the entry stylesheet just before #root.
  const stylesheetText = (href: string): string => readFileSync(path.join(dist, href), "utf8");
  const jobsShell = withBrandFontPreloads(routeTemplates.get("/jobs") ?? companyTemplate, manifest);
  writeFileSync(path.join(dist, "jobs-shell.html"), withInlinedFirstScreenCss(jobsShell, stylesheetText, "jobs", JOBS_FIRST_SCREEN_MARKUP, JOBS_FIRST_SCREEN_CSS));
  // A nested shell route (e.g. /referrer/impact → referrer/impact.html) needs its directory first.
  for (const shell of routeShells) { mkdirSync(path.dirname(shell.file), { recursive: true }); writeFileSync(shell.file, shell.html); }
  for (const shell of tokenShells) writeFileSync(shell.file, shell.html);

  // Cloudflare Pages serves /terms from terms.html. A terms/index.html would
  // 308 to /terms/ instead, which is a redirect hop on every policy link.
  const write = (routePath: string, html: string, size: number) => {
    html = withRouteDataPreloads(html, routePath);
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
    const rendered = renderToStaticMarkup(<Router ssrPath={routePath}><Component /></Router>);
    const markup = protectEmailAddresses(rendered);
    write(routePath, renderPublicPage(brandFontTemplate, route, markup, { extraJsonLd: extraJsonLd?.(), prependBody: routePath === "/how-it-works" ? breadcrumbsHtml(route) : undefined }), markup.length);
  }

  for (const snapshot of publicSnapshots()) {
    const route = require(snapshot.route);
    const snapshotTemplate = withBrandFontPreloads(withOrganizationContactPoint(routeTemplates.get(snapshot.route) ?? template), manifest);
    const markup = protectEmailAddresses(snapshot.markup) + BOOT_TIMING_SCRIPT;
    write(snapshot.route, renderPublicPage(snapshotTemplate, route, markup, { prependBody: breadcrumbsHtml(route) }), markup.length);
  }

  // QUALITY-public-agent-read: entry pages keep their route shell's preloads (so /sign-in still starts
  // SignIn with the HTML) and stay out of the index with `noindex, follow`. Written after the shells
  // and the public snapshots so /sign-in.html replaces its bare shell.
  for (const snapshot of entrySnapshots()) {
    const route = require(snapshot.route);
    const snapshotTemplate = withBrandFontPreloads(withOrganizationContactPoint(routeTemplates.get(snapshot.route) ?? shellTemplates.get(snapshot.route) ?? template), manifest);
    const markup = protectEmailAddresses(snapshot.markup) + BOOT_TIMING_SCRIPT;
    const html = renderPublicPage(snapshotTemplate, route, markup, { prependBody: breadcrumbsHtml(route) })
      .replace("</head>", '<meta name="robots" content="noindex, follow" /></head>');
    write(snapshot.route, html, markup.length);
  }

  const policyLinks = PUBLIC_PAGES.map(page => ({ route: page.route, title: require(page.route).title }));
  // PERF-landing-perf (D-1233): the landings paint their hero island from its own inlined rules and load the entry
  // stylesheet just before #root, so the first paint no longer waits on the whole stylesheet (mobile Lighthouse
  // counted it as about 0.4 s of render-blocking time). Pages that also serve as the fallback for routes without a
  // shell are safe: the island is removed there, and #root and the app still wait for the stylesheet.
  const landingPage = (html: string): string => withInlinedHeroCss(html, stylesheetText);
  const home = require("/");
  const landing = landingSnapshot(policyLinks) + BOOT_TIMING_SCRIPT;
  // PERF-phone-budget-2500-next: the landing starts its React page graph with the HTML, so the
  // route does not wait for the entry to download and execute before discovering those chunks.
  const homePageInManifest = Boolean(manifest && (Object.hasOwn(manifest, "src/pages/Home.tsx") || Object.values(manifest).some(chunk => chunk.isDynamicEntry && chunk.name === "Home")));
  const homeTemplate = homePageInManifest && manifest ? withPagePreloads(contactTemplate, pagePreloadFiles(manifest, "src/pages/Home.tsx", templateAssets)) : contactTemplate;
  // The landing prints HOME_FAQ (desktop and phone), so the FAQPage markup below describes visible text only.
  write("/", landingPage(renderPublicPage(homeTemplate, home, landing, { extraJsonLd: [faqJsonLd(HOME_FAQ)], island: { markup: landingIsland(), canonical: "/" } })), landing.length);

  // I18N-es-pt-landing (wave B): the Spanish landing twin. FAQPage markup mirrors the visible home FAQ.
  const homeEs = require("/es");
  const landingEs = landingSnapshot(policyLinks, MOBILE_LANDING_V2, "es") + BOOT_TIMING_SCRIPT;
  write("/es", landingPage(renderPublicPage(contactTemplate, homeEs, landingEs, { extraJsonLd: [faqJsonLd(LANDING_ES.homeFaq)], island: { markup: landingIsland("es"), canonical: "/es" } })), landingEs.length);

  // I18N-es-pt-landing (wave C): the Brazilian Portuguese landing twin.
  const homePtBr = require("/pt-br");
  const landingPtBr = landingSnapshot(policyLinks, MOBILE_LANDING_V2, "pt-BR") + BOOT_TIMING_SCRIPT;
  write("/pt-br", landingPage(renderPublicPage(contactTemplate, homePtBr, landingPtBr, { extraJsonLd: [faqJsonLd(LANDING_PT_BR.homeFaq)], island: { markup: landingIsland("pt-BR"), canonical: "/pt-br" } })), landingPtBr.length);
  precompressStatic(dist);
}

const PRECOMPRESS_EXT = new Set([".js", ".mjs", ".css", ".html", ".json", ".svg", ".txt", ".xml", ".webmanifest"]);

/** Warm the brotli/gzip siblings once at build time so the server never compresses on a request's critical path. */
export function precompressStatic(root: string): void {
  const walk = (dir: string): void => {
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== "functions") walk(file);
        continue;
      }
      if (!entry.isFile() || !PRECOMPRESS_EXT.has(path.extname(entry.name).toLowerCase())) continue;
      let raw;
      try { raw = readFileSync(file); } catch { continue; }
      if (raw.length < 1024) continue;
      writeFileSync(`${file}.br`, brotliCompressSync(raw, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 11 } }));
      writeFileSync(`${file}.gz`, gzipSync(raw, { level: 9 }));
    }
  };
  walk(root);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) main().catch(error => { console.error(error); process.exit(1); });
