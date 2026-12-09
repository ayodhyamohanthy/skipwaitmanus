// MOBILE-landing-choice (D-414): the phone landing. Rebuilt to the owner's approved concept
// (Dec 7 2026): the same header (Menu details + outlined Sign in), hero, globe and story band as
// the desktop landing, stacked by the concept's 900/600/359 breakpoints in index.css, then the
// FAQ and footer. The claim offer stays (OFFER-claim-button-shell). Shown only on phones while
// MOBILE_LANDING_V2 is on (Home.tsx); desktop keeps GoalLandingV9.
import CookieConsent from "@/components/CookieConsent";
import { GoalClaimOfferButton } from "@/components/goal/GoalClaimOfferButton";
import { LandingFooter } from "../how-it-works/LandingProofSections";
import { GlobalLandingTrust } from "./GlobalLandingTrust";
import { LandingHeader, LandingHero } from "./GlobalLandingHero";
import { LandingFaq } from "./LandingFaq";
import { useLandingArrival } from "./useLandingArrival";

export default function GoalMobileLanding() {
  // BUG-2386: the same arrival as the desktop landing. Without it a phone opened /#how-it-goes on the hero.
  useLandingArrival();
  return (
    <div className="sw-landing min-h-screen bg-white font-g-sans text-g-ink" data-testid="goal-mobile-landing">
      <LandingHeader />
      <main id="landing-top">
        <LandingHero />
        <GlobalLandingTrust />
        <div className="sw-width py-4"><GoalClaimOfferButton variant="compact" /></div>
      </main>
      <LandingFaq />
      <LandingFooter />
      <CookieConsent variant="bar" />
    </div>
  );
}
