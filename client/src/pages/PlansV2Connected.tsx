// D-148: wires the plans page to the seeker's own picked level (flag-gated by the route in App.tsx).
import { useAuth } from "@/_core/auth";
import type { PlanPriceBook } from "@shared/planFamily";
import { browserPaymentRoute } from "@/lib/paymentRoute";
import { usePlansCatalog } from "@/components/plans/plansCatalogApi";
import { useBandedSales } from "@/components/plans/bandedSales";
import { trpc } from "@/lib/trpc";
import Plans from "./Plans";
import PlansV2 from "./PlansV2";

function PlansV2ConnectedContent() {
  const { isSignedIn, getToken, openSignIn } = useAuth();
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
  const banded = useBandedSales({ book, isSignedIn: Boolean(isSignedIn), getToken, openSignIn, enabled: !isReferrer });
  const sales = isReferrer ? undefined : banded;
  if (!isSignedIn) return <PlansV2 book={book} sales={sales} offerHighlight={offerHighlight} earlyBirdEnabled={isReferrer ? false : undefined} />;
  return <PlansV2 book={book} sales={sales} offerHighlight={offerHighlight} earlyBirdEnabled={isReferrer ? false : undefined} seekerLevel={level.data ?? null} onPickLevel={next => save.mutate({ level: next })} />;
}

export default function PlansV2Connected() {
  const payment = typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("payment");
  // Existing hosted checkouts must keep their recovery route when the frozen
  // banded display is the default. Do not render a new read-only page over an
  // already-started payment return.
  if (payment === "pending") return <Plans />;
  return <PlansV2ConnectedContent />;
}
