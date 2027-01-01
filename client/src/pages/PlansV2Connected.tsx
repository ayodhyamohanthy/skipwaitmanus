// D-148: wires the plans page to the seeker's own picked level (flag-gated by the route in App.tsx).
import { useEffect, useRef } from "react";
import { useAuth } from "@/_core/auth";
import { planFamilyEntry, type PlanPriceBook } from "@shared/planFamily";
import { browserPaymentRoute } from "@/lib/paymentRoute";
import { usePlansCatalog } from "@/components/plans/plansCatalogApi";
import { useBandedSales } from "@/components/plans/bandedSales";
import { readClaim, stripClaimFromLocation } from "@/components/plans/claimReturn";
import { trpc } from "@/lib/trpc";
import Plans from "./Plans";
import PlansV2 from "./PlansV2";

function PlansV2ConnectedContent({ paymentCancelled = false }: { paymentCancelled?: boolean }) {
  const { isLoaded, isSignedIn, getToken, openSignIn } = useAuth();
  const utils = trpc.useUtils();
  const level = trpc.profile.level.useQuery(undefined, { enabled: Boolean(isSignedIn), retry: false, staleTime: 60_000 });
  const save = trpc.profile.setLevel.useMutation({ onSuccess: () => utils.profile.level.invalidate() });
  // The price book follows the server's location answer, then the browser guess; there is no manual currency selection.
  const searchParams = typeof window === "undefined" ? null : new URLSearchParams(window.location.search);
  const offerHighlight = searchParams?.get("offer") === "early-bird";
  const catalog = usePlansCatalog(true).data ?? null;
  const book: PlanPriceBook = catalog?.currency ?? browserPaymentRoute();
  // BANDED-ui: buying follows the server's banded offer. D-055: the referrer role is
  // never offered a purchase, so it never reads the offer and keeps the read-only page.
  const isReferrer = searchParams?.get("role") === "referrer";
  // A pending cookie session is not a visitor. Avoid fetching its offer under both query keys.
  const banded = useBandedSales({
    book, isSignedIn: Boolean(isSignedIn), getToken, openSignIn,
    enabled: !isReferrer && (isLoaded || isSignedIn),
  });
  const sales = isReferrer ? undefined : banded;
  // PLANS-claim-signin-return (D-776): a signed-in return with a claim marker resumes that plan's hosted
  // checkout once, stripping the marker before the request so reload, back or a re-render never repeats it.
  const claim = readClaim(typeof window === "undefined" ? "" : window.location.search);
  const claimHandled = useRef(false);
  const readyOffer = banded.offer.status === "ready" ? banded.offer.offer : null;
  const buyPlan = banded.buyPlan;
  useEffect(() => {
    if (claimHandled.current || !isSignedIn) return;
    if (isReferrer) {
      claimHandled.current = true;
      if (claim.present) stripClaimFromLocation();
      return;
    }
    // P0-plans-cart (22 Dec 2026): a claim no longer waits for the availability read. Waiting here left a
    // returning buyer on a page that never opened their checkout whenever the read was slow or failed; the
    // plan id and billing route are static and the server checks on-sale, band and founding places when it
    // creates the cart. A ready offer that already says no still skips the pointless POST.
    claimHandled.current = true;
    if (claim.present) stripClaimFromLocation();
    if (!claim.plan) return;
    if (readyOffer) {
      if (!readyOffer.onSale || readyOffer.memberPlan !== null) return;
      const row = readyOffer.plans.find(plan => plan.planId === claim.plan);
      if (!row || row.byApplication || row.foundingPlacesLeft <= 0) return;
    } else if (planFamilyEntry(claim.plan).byApplication) {
      return;
    }
    void buyPlan(claim.plan);
  }, [isSignedIn, isReferrer, claim.present, claim.plan, readyOffer, buyPlan]);
  if (!isSignedIn) return <PlansV2 book={book} sales={sales} offerHighlight={offerHighlight} earlyBirdEnabled={isReferrer ? false : undefined} paymentCancelled={paymentCancelled} />;
  return <PlansV2 book={book} sales={sales} offerHighlight={offerHighlight} earlyBirdEnabled={isReferrer ? false : undefined} seekerLevel={level.data ?? null} onPickLevel={next => save.mutate({ level: next })} paymentCancelled={paymentCancelled} />;
}

export default function PlansV2Connected() {
  const payment = typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("payment");
  // Existing hosted checkouts must keep their recovery route when the frozen
  // banded display is the default. Do not render a new read-only page over an
  // already-started payment return.
  if (payment === "pending") return <Plans />;
  // PLANS-cancelled-return-notice (D-1357): a cancelled hosted checkout returns to /plans?payment=cancelled
  // (bandedCheckoutRoutes.ts urlsFor); the banded page says so with the same sentence the legacy body uses.
  return <PlansV2ConnectedContent paymentCancelled={payment === "cancelled"} />;
}
