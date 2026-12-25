// MOBILE-landing-choice (D-414): the phone landing. Rebuilt to the owner's approved concept
// (Dec 7 2026): the same header (Menu details + outlined Sign in), hero, globe and story band as
// the desktop landing, stacked by the concept's 900/600/359 breakpoints in index.css, then the
// FAQ and footer. The claim offer stays (OFFER-claim-button-shell). Shown only on phones while
// MOBILE_LANDING_V2 is on (Home.tsx); desktop keeps GoalLandingV9.
import CookieConsent from "@/components/CookieConsent";
import { GoalClaimOfferButton } from "@/components/goal/GoalClaimOfferButton";
import { LandingFooter } from "../how-it-works/LandingProofSections";
import { GlobalLandingTrust } from "./GlobalLandingTrust";
import { HomeWallStrip } from "./HomeWallStrip";
import { LandingHeader, LandingHero } from "./GlobalLandingHero";
import { LandingFaq } from "./LandingFaq";
import { useKeepLandingPosition } from "./useKeepLandingPosition";

export default function GoalMobileLanding({ heroIsland = false }: { heroIsland?: boolean } = {}) {
  useKeepLandingPosition();
  return (
    <div className="sw-landing min-h-screen bg-white font-g-sans text-g-ink" data-testid="goal-mobile-landing">
      {heroIsland ? null : <LandingHeader />}
      <main id="main-content" tabIndex={-1} className="outline-none">
      {/* SCORECARD-a11y (21 Dec 2026): the skip link in index.html points at #main-content, which the
          landing did not have, so "Skip to main content" moved the keyboard nowhere. #landing-top stays
          as an anchor for anything that links to the top of the page. */}
      <span id="landing-top" aria-hidden="true" />
        {heroIsland ? null : <LandingHero />}
        <GlobalLandingTrust />
        <HomeWallStrip />
        <div className="sw-width py-4"><GoalClaimOfferButton variant="compact" /></div>
      </main>
      <LandingFaq />
      <LandingFooter />
      {/* CONSENT-visible (owner, 24 Dec 2026): the card, not the slim in-flow bar. The bar was written for a
          one-screen landing (D-414 rule 4: in the flow, so it covers nothing); the page is now 4,364 px tall, so
          "in the flow" meant "below the fold" and a first-time phone visitor never saw the notice or chose.
          The card is the variant that pins to the bottom edge on a phone, and it reserves its own space. */}
      <CookieConsent />
    </div>
  );
}
