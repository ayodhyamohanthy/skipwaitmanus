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
import { LANDING_REFERRAL_COST, ASK_COST_SENTENCE, CREDIT_RULE, FREE_ASKS_CHIP, REFERRER_MONEY_SENTENCE } from "../shared/moneyCopy";
import { CREDIT_PACKS_ON_SALE, FREE_PLAN } from "../shared/planCatalog";
import { HOME_FAQ, LandingFaq } from "../client/src/pages/goal/home/LandingFaq";
import { GLOBAL_LANDING, GOAL_LANDING_BENEFIT, GOAL_LANDING_H1_NAMES, GOAL_LANDING_H1_PREFIX, HERO_LOGO_SECONDS, GOAL_LANDING_H1_SOURCE_HREF, GOAL_LANDING_H1_SOURCE_TEXT, GOAL_LANDING_H1_SOURCE_WORD, LANDING_COMPANIES, LANDING_COMPANIES_HEADING, LANDING_COMPANIES_NOTE, GOAL_FOOTER_COLS, GOAL_LANDING_BAND_H2, GOAL_LANDING_BAND_LEAD, GOAL_LANDING_COMPARE_COLUMN, GOAL_LANDING_COMPARE_H2, GOAL_LANDING_COMPARE_ROWS, GOAL_LANDING_EMPLOYEE_H2, GOAL_LANDING_EMPLOYEE_LEAD, GOAL_LANDING_EXPLORE_NOTE, GOAL_LANDING_FAIR_H2, GOAL_LANDING_FIGURES_HREF, GOAL_LANDING_FIGURES_TEXT, GOAL_LANDING_FOOTER_BLURB, GOAL_LANDING_H1, GOAL_LANDING_HERO_LEAD, GOAL_LANDING_KICKER, GOAL_LANDING_QUOTE, GOAL_LANDING_QUOTE_LEAD, GOAL_LANDING_QUOTE_REST, GOAL_LANDING_STEPS_H2, GOAL_LANDING_TRUST_H2_PARTS, goalLandingFairRules, goalLandingSteps, goalLandingTrust, LANDING_EMPLOYER_LINK, LANDING_EXPLORE, LANDING_GUIDES, MOBILE_LANDING_V2 } from "../shared/landingContent";
import { publicRoute } from "../shared/publicRoutes";
import { GUIDES } from "../client/src/content/guides";
import { HI_GUIDES } from "../client/src/content/guidesHi";
import { LandingGlobe } from "../client/src/pages/goal/home/LandingGlobe";
import { GlobalLandingTrust } from "../client/src/pages/goal/home/GlobalLandingTrust";
import { LandingMotionToggle, LandingReferrerLink } from "../client/src/pages/goal/home/GlobalLandingHero";
import { LAUNCH_COMPANY_SEED } from "../shared/companyDirectorySeed";
import { breadcrumbsHtml, escapeHtml, faqJsonLd, homeLinks, renderPublicPage } from "./prerenderSeo";
import { BETA_BADGE_LABEL, BETA_NOTICE_LINE, BETA_NOTICE_LINK } from "../client/src/lib/betaNotice";
import GoalMobileLanding from "../client/src/pages/goal/home/GoalMobileLanding";
import { SIGNED_IN_HINT_KEY } from "../client/src/lib/signedInHint";
import { companyPagePreloads } from "./companyPagePreloads";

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
  // MOBILE-landing-choice (D-414 rule 5): prerendered only while MOBILE_LANDING_V2 is on.
  ...(MOBILE_LANDING_V2 ? [{ route: "/how-it-works", load: () => import("../client/src/pages/goal/how-it-works/GoalHowItWorks") }] : []),
  // One component behind every guide; it reads its own path from the router.
  // Derived from the content module so a guide cannot exist without a page.
  ...[...GUIDES, ...HI_GUIDES].map(guide => ({
    route: guide.route,
    load: () => import("../client/src/pages/GuidePage"),
    extraJsonLd: () => [faqJsonLd(guide.faq)],
  })),
];

/**
 * The landing snapshot's inline mirror: copies a query typed (and focus) into the snapshot's form, and the
 * scroll position, into globals the mounted GoalLandingV9 reads. A fixed string with nothing interpolated, kept
 * out of the hero markup template so no escaped copy is ever built into the same literal as script code
 * (CodeQL js/bad-code-sanitization, PR #2047); the generated HTML is unchanged.
 */
export const LANDING_HERO_MIRROR_SCRIPT = `<script>(function(){var i=document.querySelector('[data-skipwait-snapshot="landing"] input[name="q"]');if(!i)return;var sync=function(){window.__swLandingQuery=i.value;};i.addEventListener("input",sync);i.addEventListener("focus",function(){window.__swLandingFocus=true;});i.addEventListener("blur",function(){if(document.activeElement&&document.activeElement!==document.body)window.__swLandingFocus=false;});sync();var sc=function(){window.__swLandingScrollY=window.scrollY||window.pageYOffset||0;};window.addEventListener("scroll",sc,{passive:true});sc();})();</script>`;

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
 * resolve before the bundle runs. The hero form is a real GET form, so the
 * company search also works with JavaScript disabled.
 */
export function landingSnapshot(policyLinks: ReadonlyArray<{ route: string; title: string }>, mobileLandingEnabled = MOBILE_LANDING_V2): string {
  // First paint uses the same current allowances as the mounted goal landing.
  const costCopy = LANDING_REFERRAL_COST;
  const h2Cls = "mt-4 text-[32px] font-semibold leading-[1.05] tracking-[-0.03em] gdesk:text-[44px]";
  const wrapCls = "mx-auto max-w-[1120px] px-5 py-14 gdesk:px-8 gdesk:py-24";
  const kicker = (text: string) =>
    `<p class="flex items-center gap-2 font-g-mono text-[11px] font-medium uppercase tracking-[0.14em] text-g-ink-3"><span aria-hidden="true" class="inline-block size-1.5 rounded-full bg-g-ink"></span>${escapeHtml(text)}</p>`;
  const [noticePre, noticePost] = BETA_NOTICE_LINE.split(BETA_NOTICE_LINK.word);
  const header = `<header class="border-b border-g-hairline"><div class="mx-auto flex h-16 max-w-[1120px] items-center justify-between px-5 gdesk:px-8"><div class="flex items-center gap-2.5"><a href="/" aria-label="skipwait.me home" class="inline-flex items-center"><img src="/brand/lockup.svg" alt="SkipWait.me" class="h-[26px] w-auto" /></a><span class="inline-flex items-center rounded-[3px] border border-g-ink px-1.5 py-px text-[10px] uppercase tracking-[0.14em] text-g-ink" data-testid="beta-badge">${escapeHtml(BETA_BADGE_LABEL)}</span></div><nav class="hidden items-center gap-7 gdesk:flex" aria-label="Landing"><a href="#how" class="text-g-small font-medium text-g-ink-2 hover:text-g-ink">How it goes</a><a href="#rules" class="text-g-small font-medium text-g-ink-2 hover:text-g-ink">Fair rules</a><a href="/sign-in?intent=referrer" class="text-g-small font-medium text-g-ink-2 hover:text-g-ink">Join as a referrer</a><a href="/sign-in" class="text-g-small font-medium text-g-ink hover:underline underline-offset-4">Sign in</a></nav><a href="/sign-in" class="text-g-small font-medium gdesk:hidden">Sign in</a></div></header>`;
  const companyGrid = `<section aria-labelledby="landing-companies-heading" class="mt-10 gdesk:mt-8" data-testid="landing-companies"><h2 id="landing-companies-heading" class="font-g-mono text-[11px] font-medium uppercase tracking-[0.14em] text-g-ink-3">${escapeHtml(LANDING_COMPANIES_HEADING)}</h2><ul class="mt-4 grid grid-cols-2 gap-3 gdesk:grid-cols-8 gdesk:gap-2.5">${LANDING_COMPANIES.map(c => `<li><a href="/explore/${c.slug}" class="flex h-[92px] flex-col items-center justify-center gap-2 rounded-[12px] border border-g-hairline px-2 text-center gdesk:h-[76px] gdesk:gap-1.5 hover:bg-g-surface-hover"><img src="/brand/companies/${c.slug}.svg" alt="" height="28" loading="lazy" decoding="async" class="h-7 w-auto max-w-[96px] object-contain opacity-70 grayscale gdesk:h-6" /><span class="text-g-small font-medium text-g-ink-2">${escapeHtml(c.name)}</span></a></li>`).join("")}</ul><p class="mt-3 text-[13px] text-g-ink-3">${escapeHtml(LANDING_COMPANIES_NOTE)}</p></section>`;
  const heroLogoSlot = `<span aria-hidden="true" data-testid="hero-logo-slot" class="sw-logo-slot">${LANDING_COMPANIES.map((company, index) => `<img src="/brand/companies/${company.slug}.svg" alt="" decoding="async" style="animation-delay:${index * HERO_LOGO_SECONDS}s" />`).join("")}</span>`;
  const [srcPre, srcPost] = GOAL_LANDING_H1_SOURCE_TEXT.split(GOAL_LANDING_H1_SOURCE_WORD);
  const heroSourceNote = `${escapeHtml(srcPre ?? "")}<a href="${GOAL_LANDING_H1_SOURCE_HREF}" target="_blank" rel="noopener noreferrer" class="underline underline-offset-2">${escapeHtml(GOAL_LANDING_H1_SOURCE_WORD)}</a>${escapeHtml(srcPost ?? "")}`;
  const referrerLink = renderToStaticMarkup(<Router ssrPath="/"><LandingReferrerLink className="text-g-small" /></Router>);
  const globe = renderToStaticMarkup(<LandingGlobe />);
  const motionToggle = renderToStaticMarkup(<LandingMotionToggle />);
  const globalTrust = renderToStaticMarkup(<GlobalLandingTrust />);
  const hero = `<section class="border-b border-g-hairline"><div class="mx-auto max-w-[1120px] px-5 pb-16 pt-14 gdesk:px-8 gdesk:pb-14 gdesk:pt-12">${kicker(GOAL_LANDING_KICKER)}<h1 class="mt-4 max-w-[1056px] text-[32px] font-semibold leading-[1.08] tracking-[-0.035em] gdesk:text-[clamp(26px,calc((100vw_-_64px)/22),48px)]">${escapeHtml(GOAL_LANDING_H1_PREFIX)} ${heroLogoSlot}<span class="sr-only">${escapeHtml(GOAL_LANDING_H1_NAMES)}</span></h1><div class="gdesk:grid gdesk:grid-cols-[minmax(0,1fr)_400px] gdesk:items-center gdesk:gap-10"><div><p class="mt-4 max-w-[720px] text-[18px] font-medium leading-[1.4] text-g-ink">${escapeHtml(GOAL_LANDING_BENEFIT)}</p><p class="mt-1 max-w-[720px] text-[12px] leading-[1.45] text-g-ink-3">${heroSourceNote}</p><p class="mt-4 max-w-[720px] text-g-body leading-[1.55] text-g-ink-2">${escapeHtml(GOAL_LANDING_HERO_LEAD)}</p><form action="/explore" method="get" class="mt-8 flex max-w-[560px] flex-col gap-2 rounded-[14px] border border-g-hairline p-1.5 gdesk:flex-row gdesk:items-center" data-testid="goal-next-step"><label class="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-[10px] bg-g-surface-hover px-4"><svg viewBox="0 0 20 20" class="h-4 w-4 shrink-0 text-g-ink-3" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="9" cy="9" r="6" /><path d="m14 14 3.5 3.5" stroke-linecap="round" /></svg><span class="sr-only">Search companies</span><input name="q" type="search" placeholder="Search companies" autocomplete="off" class="w-full min-w-0 bg-transparent text-g-small text-g-ink outline-none placeholder:text-g-ink-3" /></label><button type="submit" data-g-primary="true" class="h-12 w-full shrink-0 rounded-[10px] bg-g-ink px-5 text-g-small font-semibold text-g-ink-inverse hover:bg-g-primary-hover gdesk:h-11 gdesk:w-auto">${escapeHtml(GLOBAL_LANDING.seekerSubmit)}</button></form><div class="mt-3 flex max-w-[560px] items-center justify-between gap-4 text-[13px]"><p class="text-g-ink-3">${escapeHtml(GOAL_LANDING_EXPLORE_NOTE)}</p>${referrerLink}</div>${LANDING_HERO_MIRROR_SCRIPT}<div class="mt-3"><p class="mt-3 text-g-meta text-g-ink-3" data-testid="beta-notice-line">${escapeHtml(noticePre)}<a href="${BETA_NOTICE_LINK.href}" class="underline decoration-g-control-edge underline-offset-[3px]">${escapeHtml(BETA_NOTICE_LINK.word)}</a>${escapeHtml(noticePost)}</p></div></div><div class="hidden gdesk:block">${globe}</div></div>${companyGrid}<div class="mt-3 text-right">${motionToggle}</div></div></section>${globalTrust}`;
  const band = `<section class="bg-g-ink text-g-ink-inverse"><div class="mx-auto grid max-w-[1120px] items-center gap-10 px-5 py-14 gdesk:grid-cols-2 gdesk:px-8 gdesk:py-20"><div><p class="font-g-mono text-[11px] uppercase tracking-[0.14em] opacity-60">What you gain</p><h2 class="${h2Cls}">${escapeHtml(GOAL_LANDING_BAND_H2)}</h2><p class="mt-4 max-w-[440px] text-g-body leading-[1.6] opacity-70">${escapeHtml(GOAL_LANDING_BAND_LEAD)}</p></div><div class="justify-self-center"><img src="/brand/banner-take-d.jpg" alt="A new joiner shaking hands across a table" width="1600" height="1067" loading="lazy" decoding="async" class="w-full max-w-[520px] rounded-[16px] object-cover" data-testid="goal-v9-banner" /></div></div></section>`;
  const compareRows = GOAL_LANDING_COMPARE_ROWS.map(([label, mass, referral]) =>
    `<div class="border-t border-g-hairline py-5"><div class="grid gap-3 gdesk:grid-cols-[140px_1fr_1fr] gdesk:gap-6"><span class="font-g-mono text-[13px] text-g-ink-3">${escapeHtml(label)}</span><p class="text-g-small leading-[1.6] text-g-ink-2"><span class="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3 gdesk:hidden">Mass applying: </span>${escapeHtml(mass)}</p><p class="text-g-small font-semibold leading-[1.6]"><span class="font-g-mono text-[11px] font-medium uppercase tracking-[0.14em] text-g-ink-3 gdesk:hidden">Referral: </span>${escapeHtml(referral)}</p></div></div>`
  ).join("");
  const figuresText = escapeHtml(GOAL_LANDING_FIGURES_TEXT).replace(
    "jobvite.com",
    `<a href="${GOAL_LANDING_FIGURES_HREF}" target="_blank" rel="noopener noreferrer" class="underline underline-offset-2">jobvite.com</a>`,
  );
  const compare = `<section class="border-b border-g-hairline"><div class="${wrapCls}">${kicker("Why not just apply?")}<h2 class="${h2Cls}">${escapeHtml(GOAL_LANDING_COMPARE_H2)}</h2><div class="mt-10"><div class="hidden grid-cols-[140px_1fr_1fr] gap-6 pb-3 gdesk:grid" aria-hidden="true"><span></span><span class="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">Mass applying</span><span class="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">${escapeHtml(GOAL_LANDING_COMPARE_COLUMN)}</span></div>${compareRows}</div><div class="mt-10"><p class="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">The wait, to scale</p><div class="mt-4 space-y-3"><div><div class="h-3 rounded-full bg-g-hairline" style="width:100%"></div><p class="mt-1.5 font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">39-55 days - job boards &amp; career sites</p></div><div><div class="h-3 rounded-full bg-g-ink" style="width:52.7%"></div><p class="mt-1.5 font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink">About 29 days - referred candidates</p></div></div></div><div><p class="mt-8 text-g-small leading-[1.6] text-g-ink-3">${figuresText}</p><p class="mt-4 text-g-body font-semibold">${escapeHtml(GOAL_LANDING_QUOTE)}</p></div></div></section>`;
  const steps = goalLandingSteps(costCopy).map((step, index) =>
    `<li><div class="border-t-2 border-g-ink pt-6"><span class="font-g-mono text-[13px] text-g-ink-3" aria-hidden="true">${String(index + 1).padStart(2, "0")}</span><h3 class="mt-3 text-[17px] font-semibold">${escapeHtml(step.title)}</h3><p class="mt-2 text-g-small leading-[1.6] text-g-ink-2">${escapeHtml(step.body)}</p></div></li>`
  ).join("");
  const stepsSection = `<section id="how" class="border-b border-g-hairline"><div class="${wrapCls}">${kicker("How it goes")}<h2 class="${h2Cls}">${escapeHtml(GOAL_LANDING_STEPS_H2)}</h2><ol class="mt-10 grid gap-8 gdesk:grid-cols-3 gdesk:gap-10">${steps}</ol></div></section>`;
  const quote = `<section class="border-b border-g-hairline"><div class="mx-auto max-w-[760px] px-5 py-16 text-center gdesk:py-28"><blockquote class="text-[26px] font-semibold leading-[1.25] tracking-[-0.02em] gdesk:text-[36px]">&ldquo;${escapeHtml(GOAL_LANDING_QUOTE_LEAD)} <span class="text-g-ink-3">${escapeHtml(GOAL_LANDING_QUOTE_REST)}&rdquo;</span></blockquote><p class="mt-6 font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">The honest deal &mdash; on every page, in every flow</p></div></section>`;
  const trust = goalLandingTrust(costCopy).map(item =>
    `<div class="rounded-[12px] border border-g-hairline p-5">` +
    (item.blue
      ? `<span data-testid="goal-verified-mark" class="flex items-center gap-1.5 text-g-meta text-g-trust text-g-small font-semibold"><svg aria-hidden="true" class="size-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9" /><path d="m8.5 12 2.5 2.5 4.5-4.5" /></svg>${escapeHtml(item.title)}</span>`
      : `<span class="mt-1 block h-1.5 w-1.5 rounded-full bg-g-ink" aria-hidden="true"></span><h3 class="mt-3 text-[15px] font-semibold">${escapeHtml(item.title)}</h3>`) +
    `<p class="mt-1.5 text-g-small leading-[1.6] text-g-ink-2">${escapeHtml(item.body)}</p></div>`
  ).join("");
  const trustSection = `<section class="border-b border-g-hairline"><div class="${wrapCls}">${kicker("Why you can trust it")}<h2 class="${h2Cls}">${escapeHtml(GOAL_LANDING_TRUST_H2_PARTS[0])}<br />${escapeHtml(GOAL_LANDING_TRUST_H2_PARTS[1])}</h2><div class="mt-10 grid gap-4 gdesk:grid-cols-3">${trust}</div></div></section>`;
  const askCardArt = `<div aria-hidden="true" class="rounded-g-sheet border border-g-control-edge p-5"><div class="flex items-center gap-3"><svg viewBox="0 0 24 24" class="size-6" focusable="false"><circle cx="12" cy="8" r="4" fill="#0A0A0A" /><path d="M4 21 a8 6 0 0 1 16 0 Z" fill="#0A0A0A" /></svg><div class="flex-1"><div class="h-2 w-3/4 rounded-full bg-g-ink"></div><div class="mt-2 h-2 w-1/2 rounded-full bg-g-ink-3"></div></div></div><div class="mt-4 flex items-center gap-2"><span class="rounded-[3px] bg-g-ink px-3 py-1 font-g-mono text-[11px] font-medium text-g-on-primary">Accept</span><span class="rounded-[3px] border border-g-control-edge px-3 py-1 font-g-mono text-[11px] font-medium text-g-ink-2">Pass</span></div><p class="mt-3 text-center font-g-mono text-[10px] uppercase tracking-[0.14em] text-g-ink-3">Always free for referrers</p></div>`;
  const employee = `<section class="border-b border-g-hairline"><div class="mx-auto grid max-w-[1120px] items-center gap-10 px-5 py-14 gdesk:grid-cols-2 gdesk:px-8 gdesk:py-24"><div>${kicker("For employees")}<h2 class="${h2Cls}">${escapeHtml(GOAL_LANDING_EMPLOYEE_H2)}</h2><p class="mt-4 max-w-[440px] text-g-body leading-[1.6] text-g-ink-2">${escapeHtml(GOAL_LANDING_EMPLOYEE_LEAD)}</p><a href="/referrer" class="mt-6 inline-flex h-11 items-center gap-2 rounded-full border border-g-ink px-5 text-g-small font-semibold hover:bg-g-surface-hover">Join as a referrer <span aria-hidden="true">&rarr;</span></a></div><div class="justify-self-center">${askCardArt}</div></div></section>`;
  const fairRules = goalLandingFairRules(costCopy).map((rule, index) =>
    `<div class="flex items-baseline gap-6 border-t border-g-hairline py-5"><span class="font-g-mono text-[13px] text-g-ink-3">${String(index + 1).padStart(2, "0")}</span><p class="text-g-body leading-[1.6] text-g-ink-2">${escapeHtml(rule)}</p></div>`
  ).join("");
  const fair = `<section id="rules" class="border-b border-g-hairline"><div class="${wrapCls}">${kicker("Fair rules")}<h2 class="${h2Cls}">${escapeHtml(GOAL_LANDING_FAIR_H2)}</h2><div class="mt-10">${fairRules}</div></div></section>`;
  const faqSection = renderToStaticMarkup(<LandingFaq />);
  const footerCols = GOAL_FOOTER_COLS.map(col =>
    `<nav aria-label="${escapeHtml(col.title)}"><h3 class="font-g-mono text-[11px] uppercase tracking-[0.14em] opacity-60">${escapeHtml(col.title)}</h3><ul class="mt-4 space-y-2.5">${col.links.map(([href, label]) => `<li><a href="${href}" class="text-g-small opacity-70 hover:opacity-100">${escapeHtml(label)}</a></li>`).join("")}</ul></nav>`
  ).join("");
  const footer = `<footer class="bg-g-ink text-g-ink-inverse"><div class="mx-auto grid max-w-[1120px] gap-10 px-5 py-12 gdesk:grid-cols-[1.4fr_1fr_1fr_1fr_1fr] gdesk:px-8 gdesk:py-16"><div><img src="/brand/lockup-dark.svg" alt="SkipWait.me" class="h-[22px] w-auto" /><p class="mt-4 max-w-[260px] text-g-small leading-[1.6] opacity-70">${escapeHtml(GOAL_LANDING_FOOTER_BLURB)}</p></div>${footerCols}</div><div class="border-t border-g-ink-3/30" data-testid="footer-featured-on"><div class="mx-auto flex max-w-[1120px] flex-wrap items-center gap-x-6 gap-y-4 px-5 py-6 gdesk:px-8"><span class="font-g-mono text-[11px] uppercase tracking-[0.14em] opacity-60">Featured on</span><a href="https://startupbase.io/products/skipwait-me?utm_source=startupbase&amp;utm_medium=badge&amp;utm_campaign=launch-badge-light" target="_blank" rel="noopener noreferrer"><img src="https://statics.startupbase.io/site/badges/launched-on-sb.svg" alt="Launched on StartupBase" height="55" style="height:55px;width:auto" /></a><a href="https://startupfa.me/s/skipwaitme?utm_source=skipwait.me" target="_blank" rel="noreferrer noopener"><img alt="SkipWait.me - Featured on Startup Fame" width="171" height="54" src="https://startupfa.me/badge?t=classic&amp;theme=default" /></a></div></div><div class="border-t border-g-ink-3/30"><div class="mx-auto flex max-w-[1120px] items-center justify-between px-5 py-5 text-[13px] opacity-60 gdesk:px-8"><span>skipwait.me</span><span>Made with care, in beta.</span></div></div></footer>`;
  // Crawler-only link graph: routes the goal landing does not render visually
  // (the explore directory, the guides, the employer pitch, the policy index).
  // Screen-reader-only so the first paint matches the live page; the links
  // stay readable to crawlers and assistive tech. Explore summaries stay out
  // (stale money wording pending the D-132 audit); guide summaries are clean.
  const exploreLinks = LANDING_EXPLORE.map(item => `<li><a href="${item.href}">${escapeHtml(item.label)}</a></li>`).join("");
  const guides = LANDING_GUIDES.map(item => `<li><a href="${item.href}">${escapeHtml(item.label)}</a> — ${escapeHtml(item.summary)}</li>`).join("");
  const crawlerLinks = `<nav aria-label="More of skipwait.me" class="sr-only"><h2>Explore skipwait.me</h2><ul>${exploreLinks}</ul><h2>Guides</h2><ul>${guides}</ul><p><a href="${LANDING_EMPLOYER_LINK.href}">${escapeHtml(LANDING_EMPLOYER_LINK.label)}</a> — ${escapeHtml(LANDING_EMPLOYER_LINK.summary)}</p></nav><div class="sr-only">${homeLinks(policyLinks)}</div>`;
  const desktop = `<main data-skipwait-snapshot="landing" class="min-h-screen bg-white font-g-sans text-g-ink">${header}${hero}${band}${compare}${stepsSection}${quote}${trustSection}${employee}${fair}${faqSection}${footer}${crawlerLinks}</main>`;
  if (!mobileLandingEnabled) return `${desktop}${landingEarlyRevealScript()}`;
  // The snapshot holds the desktop and the phone landing at once; only the desktop headline stays an h1, so the page has one.
  const mobile = renderToStaticMarkup(<Router ssrPath="/"><GoalMobileLanding /></Router>).replace(/<h1(\s[^>]*)?>([\s\S]*?)<\/h1>/, "<p$1>$2</p>");
  const mobileBoot = `<script>(function(){var i=document.querySelector('[data-skipwait-snapshot="landing-mobile"] input[name="q"]');if(!i)return;i.addEventListener("input",function(){window.__swLandingQuery=i.value;});i.addEventListener("focus",function(){window.__swLandingFocus=true;});i.addEventListener("blur",function(){if(document.activeElement&&document.activeElement!==document.body)window.__swLandingFocus=false;});})();</script>`;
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
      route: "/premium",
      markup: `<main data-skipwait-snapshot="premium"><h1>Get more referral requests.</h1><p>Extra referral requests are paused. Referral requests already in your account still work.</p><h2>Your next step</h2><p><a href="/request">Back to my referral request</a></p><p>${REFERRER_MONEY_SENTENCE}</p><p><a href="/support">Contact Support</a> · <a href="/refunds">Refund policy</a> · <a href="/terms">Terms</a></p></main>`,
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
  // Manifest-free fixtures retain their plain-shell contract; an existing malformed manifest fails loudly.
  const manifestFile = path.join(dist, ".vite/manifest.json");
  const preloads = existsSync(manifestFile) ? companyPagePreloads(JSON.parse(readFileSync(manifestFile, "utf8")), template) : "";
  writeFileSync(path.join(dist, "app-shell.html"), template.replace("</head>", () => `${preloads}</head>`));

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
    write(snapshot.route, renderPublicPage(template, route, snapshot.markup, { prependBody: breadcrumbsHtml(route) }), snapshot.markup.length);
  }

  const policyLinks = PUBLIC_PAGES.map(page => ({ route: page.route, title: require(page.route).title }));
  const home = require("/");
  const landing = landingSnapshot(policyLinks);
  // The landing prints HOME_FAQ (desktop and phone), so the FAQPage markup below describes visible text only.
  write("/", renderPublicPage(template, home, landing, { extraJsonLd: [faqJsonLd(HOME_FAQ)] }), landing.length);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) main().catch(error => { console.error(error); process.exit(1); });
