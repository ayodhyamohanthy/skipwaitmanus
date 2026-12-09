// The global landing, rebuilt element by element to the owner's approved concept (Dec 7 2026,
// "The design is not exactly developed I need exact design" phonemsg-01M97J2Q9XFY5KK7KECC1V6PGC):
// concept header (plain BETA tag, How it goes / Fair rules / Give a referral, outlined Sign in),
// two-line h1 with the rotating wordmark slot, single outlined search bar, decorative globe with
// the six baked-in cards, hero footer with the qualifier line and motion control, then the black
// story band. LandingFaq and LandingFooter close the page. Header/hero/story render through the
// shared pieces in goal/home, which the prerendered snapshot also renders, so they cannot drift.
import { useEffect } from "react";
import CookieConsent from "@/components/CookieConsent";
import { LandingClaimOfferPill } from "@/components/goal/GoalClaimOfferButton";
import { GoalLanguageConsent } from "@/components/goal/GoalLanguageConsent";
import { LandingFooter } from "./goal/how-it-works/LandingProofSections";
import { GlobalLandingTrust } from "./goal/home/GlobalLandingTrust";
import { LandingHeader, LandingHero } from "./goal/home/GlobalLandingHero";
import { LandingFaq } from "./goal/home/LandingFaq";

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
    <div className="sw-landing min-h-screen bg-white font-g-sans text-g-ink">
      <GoalLanguageConsent />
      <LandingHeader />
      <main id="landing-top">
        <LandingHero />
        <GlobalLandingTrust />
      </main>
      <LandingFaq />
      <LandingFooter />
      <CookieConsent />
      <LandingClaimOfferPill />
    </div>
  );
}
