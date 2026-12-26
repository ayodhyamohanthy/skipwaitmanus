// PERF-phone-budget-2500-next: the shell only needs the claim-offer check on signed-out/seeker surfaces.
// Loading its module (and its plan/subscription schemas) lazily keeps those chunks off every referrer route
// (inbox, queue, referrer-home), where the offer is hidden by D-055.
import { lazy } from "react";
import { DeferredMount } from "@/components/DeferredMount";
import { useLocation } from "wouter";
import { EARLY_BIRD_OFFER_ENABLED } from "@shared/earlyBirdOffer";

const ShellClaimOfferButton = lazy(() => import("./GoalClaimOfferButton").then(module => ({ default: module.ShellClaimOfferButton })));

/** Shell helper that reads route + auth paid-plan status and builds matching desktop and mobile offer buttons. */
export function useShellClaimOfferSlots({
  enabled = EARLY_BIRD_OFFER_ENABLED,
  isLoaded,
  isSignedIn,
  getToken,
  onReferrerSurface,
}: {
  enabled?: boolean;
  isLoaded: boolean;
  isSignedIn: boolean;
  getToken?: () => Promise<string | null>;
  onReferrerSurface: boolean;
}) {
  const [path] = useLocation();
  const onPlansRoute = /^\/plans(?:\/|\?|$)/.test(path);
  if (!enabled || onReferrerSurface || onPlansRoute || !isLoaded) return { desktop: undefined, mobile: undefined };
  const props = { enabled, isLoaded, isSignedIn, getToken, onReferrerSurface };
  return {
    desktop: <DeferredMount ms={1200}><ShellClaimOfferButton {...props} variant="sidebar" /></DeferredMount>,
    mobile: <DeferredMount ms={1200}><ShellClaimOfferButton {...props} variant="compact" /></DeferredMount>,
  };
}
