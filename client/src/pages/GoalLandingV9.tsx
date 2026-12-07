// V9 "Uber style" landing, M3 hybrid (owner pick 17:51:26 "M3", verified
// author=user phonemsg-01M5F6HGTM5DCRVFW73SKFSKKV; direction 17:32:58
// phonemsg-01M5F5FQC3B8YB2HAP1B403RNX "Do uber style" + 17:37:45
// phonemsg-01M5F5RFTJPQ5Y9MG95ASK4JZY real banner, not the enlarged logo).
// Per designer m3-sheet: pure white Uber hero with the company search bar,
// then a BLACK band carrying the warm walking-in photo (Pexels 7651982,
// self-hosted /brand/banner-take-e.jpg). Behind GOAL_UI_LANDING_V9, OFF
// everywhere; live landing untouched until main relays the owner's "ship".
import { useEffect, useRef, useState } from "react";
import CookieConsent from "@/components/CookieConsent";
import type { FormEvent, ReactNode } from "react";
import { Link, useLocation } from "wouter";
import { GoalBrandMark } from "@/components/goal/GoalBrandMark";
import { LandingClaimOfferPill } from "@/components/goal/GoalClaimOfferButton";
import { GoalLanguageConsent } from "@/components/goal/GoalLanguageConsent";
import { BetaBadge, BetaNoticeLine } from "@/components/BetaNotice";
import { Kicker, Reveal } from "./GoalLanding";
import { LandingFooter, LandingProofSections } from "./goal/how-it-works/LandingProofSections";
import { HeroLogoSlot } from "./goal/home/HeroLogoSlot";
import { LandingGlobe } from "@/pages/goal/home/LandingGlobe";
import { GlobalLandingTrust } from "@/pages/goal/home/GlobalLandingTrust";
import { LandingMotionToggle, LandingReferrerLink } from "@/pages/goal/home/GlobalLandingHero";
import { CompanyLogoGrid } from "./goal/home/CompanyLogoGrid";
import { LandingGlobe } from "./goal/home/LandingGlobe";
import { GlobalLandingTrust } from "./goal/home/GlobalLandingTrust";
import { LandingMotionToggle, LandingReferrerLink } from "./goal/home/GlobalLandingHero";
import { GLOBAL_LANDING, GOAL_LANDING_BAND_H2, GOAL_LANDING_BAND_LEAD, GOAL_LANDING_BENEFIT, GOAL_LANDING_H1_NAMES, GOAL_LANDING_H1_PREFIX, GOAL_LANDING_H1_SOURCE_HREF, GOAL_LANDING_H1_SOURCE_TEXT, GOAL_LANDING_H1_SOURCE_WORD, GOAL_LANDING_HERO_LEAD, GOAL_LANDING_KICKER } from "@shared/landingContent";

// Benefit-led copy (owner 17:59:41 phonemsg-01M5F70MEJM3WQEYVW9JZJKP6N; designer m3do sheets relayed by
// main 18:02): the V9 steps and trust arrays now live with the proof sections
// (goal/how-it-works/LandingProofSections.tsx, MOBILE-landing-choice).

// Single swappable band photo: "d" (handshake, default per main 17:54) or
// "e" (walking-in). Final owner pick pending; swap = this one constant.
const V9_BAND_PHOTO = "d";
const BAND_ALT: Record<string, string> = {
  d: "A new joiner shaking hands across a table",
  e: "Two colleagues walking into a bright office together",
};
// BUG-2077: the photo sits below the fold, and in the desktop half of the prerendered snapshot that every route is served
// with, so it loads lazily: phones and deep-linked pages no longer download it ahead of the app. Its size keeps the
// space reserved, so nothing moves when it arrives.
const BAND_SIZE: Record<string, { width: number; height: number }> = {
  d: { width: 1600, height: 1067 },
  e: { width: 1600, height: 1200 },
};

function SearchCTA() {
  const [, setLocation] = useLocation();
  // A visitor can type into the prerendered snapshot's identical form while
  // the bundle is still loading; mounting must not eat that input. The
  // snapshot's inline script mirrors the value and focus into these globals.
  const boot = () => (typeof window === "undefined" ? {} : window) as { __swLandingQuery?: string; __swLandingFocus?: boolean };
  const [q, setQ] = useState(() => boot().__swLandingQuery ?? "");
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (boot().__swLandingFocus) {
      inputRef.current?.focus();
      boot().__swLandingFocus = false;
    }
  }, []);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const term = q.trim();
    setLocation(term ? `/explore?q=${encodeURIComponent(term)}` : "/explore");
  };
  // BUG-1989: the same real GET form, search field and marked black commit as the prerendered snapshot, so
  // the page keeps one identifiable next step after mount for people, screen readers and agents.
  return (
    <form action="/explore" method="get" onSubmit={submit} className="mt-8 flex max-w-[560px] flex-col gap-2 rounded-[14px] border border-g-hairline p-1.5 gdesk:flex-row gdesk:items-center" data-testid="goal-next-step">
      <label className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-[10px] bg-g-surface-hover px-4">
        <svg viewBox="0 0 20 20" className="h-4 w-4 shrink-0 text-g-ink-3" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="9" cy="9" r="6" /><path d="m14 14 3.5 3.5" strokeLinecap="round" /></svg>
        <span className="sr-only">Search companies</span>
        <input ref={inputRef} type="search" name="q" autoComplete="off" value={q} onChange={(event) => setQ(event.target.value)} placeholder="Search companies" className="w-full min-w-0 bg-transparent text-g-small text-g-ink outline-none placeholder:text-g-ink-3" />
      </label>
      <button type="submit" data-g-primary="true" className="h-12 w-full shrink-0 rounded-[10px] bg-g-ink px-5 text-g-small font-semibold text-g-ink-inverse hover:bg-g-primary-hover gdesk:h-11 gdesk:w-auto">{GLOBAL_LANDING.seekerSubmit}</button>
    </form>
  );
}

export default function GoalLandingV9() {
  // A visitor can scroll the prerendered snapshot while the bundle loads;
  // mounting must not snap them back to the top (same continuity as the
  // search input below). The snapshot's inline script tracks the position.
  useEffect(() => {
    const w = (typeof window === "undefined" ? {} : window) as { __swLandingScrollY?: number };
    if (w.__swLandingScrollY) {
      window.scrollTo(0, w.__swLandingScrollY);
      w.__swLandingScrollY = 0;
    }
  }, []);
  return (
    <div className="min-h-screen bg-white font-g-sans text-g-ink">
      <GoalLanguageConsent />
      <header className="border-b border-g-hairline">
        <div className="mx-auto flex h-16 max-w-[1120px] items-center justify-between px-5 gdesk:px-8">
          <div className="flex items-center gap-2.5">
            <Link href="/" aria-label="skipwait.me home" className="inline-flex items-center"><GoalBrandMark /></Link>
            <BetaBadge tone="goal" />
          </div>
          <nav className="hidden items-center gap-7 gdesk:flex" aria-label="Landing">
            <a href="#how" className="text-g-small font-medium text-g-ink-2 hover:text-g-ink">How it goes</a>
            <a href="#rules" className="text-g-small font-medium text-g-ink-2 hover:text-g-ink">Fair rules</a>
            <Link href="/sign-in?intent=referrer" className="text-g-small font-medium text-g-ink-2 hover:text-g-ink">Join as a referrer</Link>
            <Link href="/sign-in" className="text-g-small font-medium text-g-ink hover:underline underline-offset-4">Sign in</Link>
          </nav>
          <Link href="/sign-in" className="text-g-small font-medium gdesk:hidden">Sign in</Link>
        </div>
      </header>

      {/* Stark white hero, left-aligned (Uber style). No colour here. */}
      <section className="border-b border-g-hairline">
        <div className="mx-auto max-w-[1120px] px-5 pb-16 pt-14 gdesk:px-8 gdesk:pb-14 gdesk:pt-12">
          <Kicker>{GOAL_LANDING_KICKER}</Kicker>
          <h1 className="mt-4 max-w-[1056px] text-[32px] font-semibold leading-[1.08] tracking-[-0.035em] gdesk:text-[clamp(26px,calc((100vw_-_64px)/22),48px)]">{GOAL_LANDING_H1_PREFIX} <HeroLogoSlot /><span className="sr-only">{GOAL_LANDING_H1_NAMES}</span></h1>
          <div className="gdesk:grid gdesk:grid-cols-[minmax(0,1fr)_400px] gdesk:items-center gdesk:gap-10">
            <div>
          <p className="mt-4 max-w-[720px] text-[18px] font-medium leading-[1.4] text-g-ink">{GOAL_LANDING_BENEFIT}</p>
          <p className="mt-1 max-w-[720px] text-[12px] leading-[1.45] text-g-ink-3">{GOAL_LANDING_H1_SOURCE_TEXT.split(GOAL_LANDING_H1_SOURCE_WORD)[0]}<a href={GOAL_LANDING_H1_SOURCE_HREF} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">{GOAL_LANDING_H1_SOURCE_WORD}</a>{GOAL_LANDING_H1_SOURCE_TEXT.split(GOAL_LANDING_H1_SOURCE_WORD)[1]}</p>
          <p className="mt-4 max-w-[720px] text-g-body leading-[1.55] text-g-ink-2">{GOAL_LANDING_HERO_LEAD}</p>
          <SearchCTA />
          <div className="mt-3 flex max-w-[560px] items-center justify-between gap-4 text-[13px]"><p className="text-g-ink-3">Explore before signing in.</p><LandingReferrerLink className="text-g-small" /></div>
          <div className="mt-3"><BetaNoticeLine tone="goal" /></div>
            </div>
            <div className="hidden gdesk:block"><LandingGlobe /></div>
          </div>
          <CompanyLogoGrid />
          <div className="mt-3 text-right"><LandingMotionToggle /></div>
        </div>
      </section>

      <GlobalLandingTrust />

      {/* M3: BLACK idea band carrying the warm walking-in photo (only photo
          on the page; no warm gradient anywhere). */}
      <section className="bg-g-ink text-g-ink-inverse">
        <div className="mx-auto grid max-w-[1120px] items-center gap-10 px-5 py-14 gdesk:grid-cols-2 gdesk:px-8 gdesk:py-20">
          <Reveal>
            <p className="font-g-mono text-[11px] uppercase tracking-[0.14em] opacity-60">What you gain</p>
            <h2 className="mt-4 text-[32px] font-semibold leading-[1.05] tracking-[-0.03em] gdesk:text-[44px]">{GOAL_LANDING_BAND_H2}</h2>
            <p className="mt-4 max-w-[440px] text-g-body leading-[1.6] opacity-70">{GOAL_LANDING_BAND_LEAD}</p>
          </Reveal>
          <Reveal className="justify-self-center">
            <img src={`/brand/banner-take-${V9_BAND_PHOTO}.jpg`} alt={BAND_ALT[V9_BAND_PHOTO]} width={BAND_SIZE[V9_BAND_PHOTO].width} height={BAND_SIZE[V9_BAND_PHOTO].height} loading="lazy" decoding="async" className="w-full max-w-[520px] rounded-[16px] object-cover" data-testid="goal-v9-banner" />
          </Reveal>
        </div>
      </section>

      <LandingProofSections />

      <LandingFooter />
      <CookieConsent />
      <LandingClaimOfferPill />

    </div>
  );
}
