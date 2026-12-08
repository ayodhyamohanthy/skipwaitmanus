// The global landing, rebuilt element by element to the owner's approved concept (Dec 7 2026,
// "The design is not exactly developed I need exact design" phonemsg-01M97J2Q9XFY5KK7KECC1V6PGC):
// concept header (plain BETA tag, How it goes / Fair rules / Give a referral, outlined Sign in),
// two-line h1 with the rotating wordmark slot, single outlined search bar, decorative globe with
// the six baked-in cards, hero footer with the qualifier line and motion control, then the black
// story band. GlobalLandingFaq and LandingFooter close the page. Header/hero/story render through the
// shared pieces in goal/home, which the prerendered snapshot also renders, so they cannot drift.
import { useEffect } from "react";
import CookieConsent from "@/components/CookieConsent";
import { GoalClaimOfferButton, LandingClaimOfferPill } from "@/components/goal/GoalClaimOfferButton";
import { GoalLanguageConsent } from "@/components/goal/GoalLanguageConsent";
import { LandingFooter } from "./goal/how-it-works/LandingProofSections";
import { GlobalLandingFaq, GlobalLandingTrust } from "./goal/home/GlobalLandingTrust";
import { LandingHeader, LandingHero } from "./goal/home/GlobalLandingHero";

export default function GoalLandingV9({ phoneLanding = false }: { phoneLanding?: boolean } = {}) {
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
    <div className="sw-landing min-h-screen bg-white font-g-sans text-g-ink" data-testid={phoneLanding ? "goal-mobile-landing" : undefined}>
      {!phoneLanding && <GoalLanguageConsent />}
      <LandingHeader />
      <main id="landing-top">
        <LandingHero />
        <GlobalLandingTrust />
        {phoneLanding && <div className="sw-width py-4"><GoalClaimOfferButton variant="compact" /></div>}
      </main>
      <GlobalLandingFaq />
      <LandingFooter />
      <CookieConsent variant={phoneLanding ? "bar" : "card"} />
      {!phoneLanding && <LandingClaimOfferPill />}
    </div>
  );
}
