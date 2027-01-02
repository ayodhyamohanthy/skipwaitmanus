// D-057-referrer-continuity.find, moved (owner, 1 Jan 2027): the personal-login offer is a prompt on the referrer's own
// landing surface, not a card inserted into the app shell on Find.
//
// It used to mount inside GoalAppShell on discovery entry, lazily behind a Suspense with a null fallback. On the build
// production serves that meant a card appearing above the list after the page had painted, and e2e/mobile-app-shell-
// release.e2e.ts caught the consequence at three phone widths: returning to Find no longer restored the scroll position,
// because content inserted above the list moves everything below it. Reserving space was the obvious fix and the wrong
// one - the card only exists for a person whose continuity state has loaded and who is eligible, so a reserved slot is a
// gap for everyone else, and collapsing it is the same shift in the other direction.
//
// So the offer moves to where a person would use it and is presented as a sheet, the shape FirstSessionReferrerPrompt
// already uses for the same reason. Two prompts, one rule: FirstSessionReferrerPrompt owns "/", this one owns
// "/referrer-home". They never render on the same path, so they cannot stack, and neither suppresses the other's
// dismissal.
import { Suspense } from "react";
import { useLocation } from "wouter";
import { useAuth } from "@/_core/auth";
import { QuietBoundary } from "@/components/app-states/QuietBoundary";
import { lazyWithReload } from "@/lib/lazyWithReload";

// The chunk stays lazy and keeps the same boundary name the old DiscoveryFrame mount used: a stale chunk on someone's
// own landing page must cost the offer, not the page (BUG-stale-chunk, owner, 22 Dec 2026).
const ReferrerFindNudge = lazyWithReload(() => import("@/components/continuity/ReferrerFindNudge").then(module => ({ default: module.ReferrerFindNudge })));

/** The one surface this mounts on: the referrer's landing page, where their record lives. */
export const FIND_LOGIN_PROMPT_SURFACE = "/referrer-home";

/**
 * A non-modal sheet: bottom-anchored above the tab bar, no scrim, so the page underneath stays usable while it is up.
 * The offer is a personal login, not an emergency, and a modal on someone's own home would trade a layout jump for a
 * blockade. Fixed positioning means nothing is inserted into the page flow, which is the property that matters.
 */
export function FindLoginPrompt() {
  const { isLoaded, isSignedIn } = useAuth();
  const [path] = useLocation();
  if (!isLoaded || !isSignedIn || path !== FIND_LOGIN_PROMPT_SURFACE) return null;
  // The nudge decides everything else: eligibility from the continuity state, the session-local dismissal, and the real
  // PersonalLoginSheet behind its button.
  return (
    <div data-testid="find-login-prompt" role="region" aria-label="Keep your referral record"
      className="pointer-events-none fixed inset-x-0 bottom-14 z-40 px-3">
      <div className="pointer-events-auto mx-auto max-w-md rounded-[12px] border border-g-hairline bg-white shadow-lg">
        <QuietBoundary name="referrer-find-nudge">
          <Suspense fallback={null}>
            <ReferrerFindNudge />
          </Suspense>
        </QuietBoundary>
      </div>
    </div>
  );
}

export default FindLoginPrompt;
