import { useSyncExternalStore } from "react";
import { useAuth } from "@/_core/auth";
import { MOBILE_LANDING_V2 } from "@shared/landingContent";
import GoalLandingV9 from "./GoalLandingV9";
import GoalMobileLanding from "./goal/home/GoalMobileLanding";
import HomeSignedIn from "./goal/home/HomeSignedIn";

// The goal UI's phone breakpoint: `max-gdesk:` is width < 641px (client/src/index.css --breakpoint-gdesk).
const PHONE_QUERY = "(max-width: 640.98px)";

function subscribePhone(onChange: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => {};
  const query = window.matchMedia(PHONE_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}
const isPhoneNow = () => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(PHONE_QUERY).matches;

/** True on a phone-width viewport; false where there is no window (prerender, tests without matchMedia). */
export function useIsPhone(): boolean {
  return useSyncExternalStore(subscribePhone, isPhoneNow, () => false);
}

/**
 * D-048-K-home (D-332): the Kit landing is deleted, not switched off. The goal page is the
 * only home. A signed-in visitor, and the auth-loading moment, render the goal account
 * router so the public landing never flashes first (D-414 rule 2).
 * MOBILE-landing-choice (D-414): with MOBILE_LANDING_V2 on, a signed-out phone visitor gets the
 * one-screen landing; desktop keeps GoalLandingV9. Off, nothing changes.
 */
export default function Home() {
  return <HomeView mobileLandingEnabled={MOBILE_LANDING_V2} />;
}

/** Home with the switch passed in, so tests can exercise both states. */
export function HomeView({ mobileLandingEnabled }: { mobileLandingEnabled: boolean }) {
  const { isLoaded, isSignedIn } = useAuth();
  const phone = useIsPhone();
  if (isLoaded && !isSignedIn) return mobileLandingEnabled && phone ? <GoalMobileLanding /> : <GoalLandingV9 />;
  return <HomeSignedIn />;
}
