import { lazy, Suspense, useSyncExternalStore } from "react";
import { useAuth } from "@/_core/auth";
import { MOBILE_LANDING_V2 } from "@shared/landingContent";
import { landingShownBeforeMount } from "@/lib/signedInHint";
import { heroIslandPresent } from "@/lib/heroIsland";
import GoalLandingV9 from "./GoalLandingV9";
import GoalMobileLanding from "./goal/home/GoalMobileLanding";

// PERF-phone-budget-2500-next: the signed-in router (and its referrer-access read) is not part of the
// signed-out landing's first paint; loading it on demand keeps it out of the landing's preload graph.
const HomeSignedIn = lazy(() => import("./goal/home/HomeSignedIn"));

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
 * BUG-1989: on a device with no signed-in mark the prerendered landing is already on screen before
 * the app mounts; while sign-in state loads, Home keeps that landing instead of swapping it for the
 * account router's loading frame. A signed-in result still goes straight to the account router.
 */
export default function Home() {
  return <HomeView mobileLandingEnabled={MOBILE_LANDING_V2} />;
}

/** Home with the switch passed in, so tests can exercise both states. */
export function HomeView({ mobileLandingEnabled }: { mobileLandingEnabled: boolean }) {
  const { isLoaded, isSignedIn } = useAuth();
  const phone = useIsPhone();
  const landingVisible = isLoaded ? !isSignedIn : landingShownBeforeMount();
  // D-715: the landing event is fired when consent is granted (cookieConsent.ts), not on this mount:
  // the mount happens while the banner is up, and a pre-consent event is dropped by design. Keeping a
  // call here would double-count every visitor who arrives with consent already stored.
  // PERF-hero-static-island: the prerendered island already painted the header and the hero, so the landing
  // renders only what sits below them. The island is removed for a signed-in device and on any other route,
  // and then this is false and the landing renders whole, exactly as before.
  const heroIsland = heroIslandPresent();
  if (landingVisible) return mobileLandingEnabled && phone ? <GoalMobileLanding heroIsland={heroIsland} /> : <GoalLandingV9 heroIsland={heroIsland} />;
  return <Suspense fallback={null}><HomeSignedIn /></Suspense>;
}
