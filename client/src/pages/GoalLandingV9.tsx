// The global landing, rebuilt element by element to the owner's approved concept (Dec 7 2026,
// "The design is not exactly developed I need exact design" phonemsg-01M97J2Q9XFY5KK7KECC1V6PGC):
// concept header (plain BETA tag, How it goes / Fair rules / Give a referral, outlined Sign in),
// two-line h1 with the rotating wordmark slot, single outlined search bar, decorative globe with
// the six baked-in cards, hero footer with the qualifier line and motion control, then the black
// story band. LandingFaq and LandingFooter close the page. Header/hero/story render through the
// shared pieces in goal/home, which the prerendered snapshot also renders, so they cannot drift.
import { LandingClaimOfferPill } from "@/components/goal/GoalClaimOfferButton";
import { GoalLanguageConsent } from "@/components/goal/GoalLanguageConsent";
import { LandingFooter } from "./goal/how-it-works/LandingProofSections";
import { GlobalLandingTrust } from "./goal/home/GlobalLandingTrust";
import { LandingAfterAsk } from "./goal/home/LandingAfterAsk";
import { HomeWallStrip } from "./goal/home/HomeWallStrip";
import { LandingHeader, LandingHero } from "./goal/home/GlobalLandingHero";
import { LandingFaq } from "./goal/home/LandingFaq";
import { useKeepLandingPosition } from "./goal/home/useKeepLandingPosition";

export default function GoalLandingV9({ heroIsland = false }: { heroIsland?: boolean } = {}) {
  // A visitor can scroll the prerendered snapshot while the bundle loads, or arrive at /#how-it-goes;
  // mounting must not snap them back to the top (same continuity as the search input below).
  useKeepLandingPosition();
  return (
    <div className="sw-landing min-h-screen bg-white font-g-sans text-g-ink">
      <GoalLanguageConsent />
      {/* PERF-hero-static-island: when the prerendered hero island is on the page it owns the header and the
          hero, and React renders only what sits below them. Rendering the hero here as well would replace the
          element that already painted (a second LCP candidate) and duplicate the h1 and the search field. */}
      {heroIsland ? null : <LandingHeader />}
      <main id="main-content" tabIndex={-1} className="outline-none">
      {/* SCORECARD-a11y (21 Dec 2026): the skip link in index.html points at #main-content, which the
          landing did not have, so "Skip to main content" moved the keyboard nowhere. #landing-top stays
          as an anchor for anything that links to the top of the page. */}
      <span id="landing-top" aria-hidden="true" />
        {heroIsland ? null : <LandingHero />}
        <GlobalLandingTrust />
        <LandingAfterAsk />
        <HomeWallStrip />
      </main>
      <LandingFaq />
      <LandingFooter />
      <LandingClaimOfferPill />
    </div>
  );
}
