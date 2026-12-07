// MOBILE-landing-choice (D-414, packet docs/plans/MOBILE-app-flow.md): the phone landing is one
// screen. One goal line, then "What brings you here?" with the two roles side by side in thumb
// reach: the seeker card holds the search inline and the page's one black commit; the referrer card
// opens the work-email sign-in with the role carried (login rule D-030: referrer surfaces offer only
// the work-email code, via referrerSignInHref). The long proof sections live on /how-it-works.
// Shown only on phones while MOBILE_LANDING_V2 is on (Home.tsx); desktop keeps GoalLandingV9.
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { Link, useLocation } from "wouter";
import CookieConsent from "@/components/CookieConsent";
import { GoalButton, GoalSearchInput } from "@/components/goal";
import { GoalBrandMark } from "@/components/goal/GoalBrandMark";
import { GoalClaimOfferButton } from "@/components/goal/GoalClaimOfferButton";
import { GOAL_NEXT_STEP_HEADING_ID } from "@/components/goal/GoalNextStep";
import { LandingGlobe } from "./LandingGlobe";
import { LandingMotionToggle } from "./GlobalLandingHero";
import { referrerSignInHref } from "@/lib/referrerSignIn";
import { GOAL_LANDING_H1_NAMES, GOAL_LANDING_H1_PREFIX, MOBILE_LANDING, mobileLandingFreeNote } from "@shared/landingContent";
import { FREE_ASKS_PER_MONTH } from "@shared/moneyCopy";
import { HeroLogoSlot } from "./HeroLogoSlot";
import { CompanyLogoGrid } from "./CompanyLogoGrid";
import { LandingFaq } from "./LandingFaq";

export default function GoalMobileLanding() {
  const [, setLocation] = useLocation();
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
  return (
    <div className="g-scope flex min-h-[100dvh] flex-col bg-white font-g-sans text-g-ink" data-testid="goal-mobile-landing">
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-g-hairline px-4 max-[360px]:h-11">
        <Link href="/" aria-label="skipwait.me home" className="inline-flex items-center"><GoalBrandMark /></Link>
        <Link href="/sign-in" className="text-g-small font-medium">Sign in</Link>
      </header>

      <main className="flex flex-1 flex-col gap-3 px-4 pb-3 pt-3.5 max-[360px]:gap-2 max-[360px]:pb-2 max-[360px]:pt-3">
        <h1 className="text-[26px] font-semibold leading-[1.05] tracking-[-0.03em] max-[360px]:text-[23px]">{GOAL_LANDING_H1_PREFIX} <HeroLogoSlot /><span className="sr-only">{GOAL_LANDING_H1_NAMES}</span></h1>
        <p className="text-g-small leading-[1.45] text-g-ink-2 max-[360px]:text-g-meta">{MOBILE_LANDING.lead}</p>
        <p className="text-g-label font-semibold text-g-ink">{MOBILE_LANDING.question}</p>

        <section aria-labelledby={GOAL_NEXT_STEP_HEADING_ID} className="rounded-g-popover border-2 border-g-ink p-3 max-[360px]:p-2">
          <h2 id={GOAL_NEXT_STEP_HEADING_ID} className="text-[17px] font-semibold">{MOBILE_LANDING.seekerTitle}</h2>
          <form action="/explore" method="get" onSubmit={submit} className="mt-2 flex flex-col gap-1.5" role="search">
            <div className="min-w-0 max-[360px]:[&_input]:pl-9 max-[360px]:[&_input]:pr-2 max-[360px]:[&_svg]:left-2 max-[360px]:[&_svg]:size-4"><GoalSearchInput inputRef={inputRef} name="q" label={MOBILE_LANDING.seekerPlaceholder} value={q} onChange={setQ} placeholder={MOBILE_LANDING.seekerPlaceholder} /></div>
            <GoalButton type="submit" variant="primary" touch="large" className="w-full">{MOBILE_LANDING.seekerSubmit}</GoalButton>
          </form>
          <p className="mt-1 text-g-meta text-g-ink-2">{mobileLandingFreeNote(FREE_ASKS_PER_MONTH)}</p>
        </section>

        <Link href={referrerSignInHref()} className="block rounded-g-popover border border-g-hairline p-3 hover:bg-g-surface-hover max-[360px]:p-2.5" data-testid="mobile-landing-referrer">
          <span className="block text-[17px] font-semibold">{MOBILE_LANDING.referrerTitle} <span aria-hidden="true">&rarr;</span></span>
          <span className="mt-0.5 block text-g-small leading-[1.45] text-g-ink-2 max-[360px]:text-g-meta">{MOBILE_LANDING.referrerBody}</span>
        </Link>

        <CompanyLogoGrid compact />

        <LandingGlobe className="max-w-[300px] sw-globe-defer" />
        <div className="-mt-1 text-right"><LandingMotionToggle /></div>

        <div className="mt-auto flex flex-wrap items-center justify-between gap-3">
          <GoalClaimOfferButton variant="compact" />
          <p className="text-g-meta text-g-ink-3">{MOBILE_LANDING.smallPrint}</p>
          <Link href="/how-it-works" className="shrink-0 text-g-meta font-medium text-g-ink underline underline-offset-2">{MOBILE_LANDING.howLink}</Link>
        </div>
      </main>
      <LandingFaq />
      <CookieConsent variant="bar" />
    </div>
  );
}
