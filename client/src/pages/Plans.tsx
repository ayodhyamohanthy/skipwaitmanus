import { useEffect, useState } from "react";
import { Link } from "wouter";
import { ArrowRight } from "lucide-react";
import { useAuth } from "@/_core/auth";
import { ASK_COST_SENTENCE, CREDIT_RULE, PAID_PLANS_SENTENCE, REFERRER_MONEY_SENTENCE } from "@shared/moneyCopy";
import { REFERRERS_NEVER_PAY } from "@shared/referrerPurchases";
import { FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD } from "@shared/planFamily";
import type { CatalogCurrency } from "@shared/planCatalog";
import { GoalButton } from "@/components/goal/GoalButton";
import { alternatePaymentRoute, browserPaymentRoute, paymentRouteDetails, type PaymentRoute } from "@/lib/paymentRoute";
import { readApiJson } from "@/lib/apiResponse";
import { applySeo } from "@/lib/seo";
import { failureMessage, parseSummary, type CreditSummary } from "@/components/plans/billingApi";
import { CreditCta, CreditsSection, UsagePanel } from "@/components/plans/PlansCredits";
import { FairBand, PlansReference } from "@/components/plans/PlansReference";
import { PlanCards } from "@/components/plans/PlanCards";
import { PendingCheckoutReturn } from "@/components/plans/PendingCheckoutReturn";
import { CoverageBlock, PacksSection, PassesSection, useKitCheckout } from "@/components/plans/PlansKitSections";
import { PlansCatalogOfflineError, usePlansCatalog } from "@/components/plans/plansCatalogApi";
import { UpgradeMoments, upgradeMoments } from "@/components/plans/UpgradeMoments";
import { activePaidPlan, creditFrom } from "@/components/plans/planCatalog";

// /plans: Free, the account's own plan when it holds one, credits, usage and the
// fairness promise. D-067 removed the Pro/Max plans, their checkout and the gift
// flow; the D-046 passes are sold here in their own slice, so this screen opens
// no plan checkout at all (credits are bought on /premium). A trusted referrer
// account is never shown a purchase (D-055): referring is never charged.

const authHeaders = (token: string | null | undefined): Record<string, string> => (token ? { Authorization: `Bearer ${token}` } : {});
const PAGE = "mx-auto w-full max-w-[1120px] px-4 pb-12 pt-6 gdesk:px-8 gdesk:pt-10";

export default function Plans() {
  const params = new URLSearchParams(typeof window !== "undefined" ? window.location.search : "");
  const isReferrer = params.get("role") === "referrer";
  const payment = params.get("payment");
  const { isLoaded, isSignedIn, getToken, openSignIn } = useAuth();
  const [route, setRoute] = useState<PaymentRoute>(() => params.get("currency") === "INR" ? "INR" : params.get("currency") === "USD" ? "USD" : browserPaymentRoute());
  const [summary, setSummary] = useState<CreditSummary | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [cancelError, setCancelError] = useState("");

  // Live prices, packs and passes; referrers never see a purchase (D-055).
  const catalogQuery = usePlansCatalog(!isReferrer);
  const catalog = catalogQuery.data ?? null;
  // One currency per view: the server's region answer (catalog) wins over the browser guess once loaded.
  const currency: CatalogCurrency = catalog?.currency ?? (route as CatalogCurrency);
  const routeDetails = paymentRouteDetails(currency);
  const creditPrice = creditFrom(catalog);
  const packsOnSale = catalog !== null && catalog.packs.some(pack => pack.available);
  const creditsHref = packsOnSale ? "/plans#packs" : `/premium?role=${isReferrer ? "referrer" : "job_seeker"}`;
  const activePlan = activePaidPlan(summary);
  const checkout = useKitCheckout({ role: isReferrer ? "referrer" : "job_seeker", currency, isSignedIn, getToken, openSignIn });

  useEffect(() => {
    applySeo({ title: "Plans and pricing", description: PAID_PLANS_SENTENCE, path: "/plans" });
  }, []);

  useEffect(() => {
    if (!isLoaded || !isSignedIn) return;
    let active = true;
    void (async () => {
      try {
        const response = await fetch(`/api/credits/summary?role=${isReferrer ? "referrer" : "job_seeker"}`, { credentials: "include", headers: authHeaders(await getToken()) });
        const payload = await readApiJson<Record<string, unknown>>(response, "We could not refresh your plan details");
        const parsed = parseSummary(payload);
        if (active && response.ok && parsed) setSummary(parsed);
      } catch {
        // The page still compares the free allowance if the account summary retries.
      }
    })();
    return () => { active = false; };
  }, [getToken, isLoaded, isSignedIn, isReferrer]);


  // QA review (#359 finding 1): until a pass is proven fixed-term on the provider
  // side, an active subscription keeps its cancel-renewal control.
  const scheduleCancellation = async () => {
    if (!isSignedIn || summary?.subscriptionStatus !== "active") return;
    setCancelError("");
    setCancelling(true);
    try {
      const response = await fetch("/api/chargebee/subscription-cancel", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", ...authHeaders(await getToken()) },
        body: JSON.stringify({ role: isReferrer ? "referrer" : "job_seeker" }),
      });
      const payload = await readApiJson<{ currentTermEnd?: string; error?: string }>(response, "We could not schedule your cancellation");
      if (!response.ok) throw new Error(payload.error || "We could not schedule your cancellation");
      setSummary(current => current ? { ...current, subscriptionStatus: "non_renewing", subscriptionCurrentTermEnd: payload.currentTermEnd ?? current.subscriptionCurrentTermEnd } : current);
    } catch (reason) {
      setCancelError(failureMessage(reason, "We could not schedule your cancellation"));
    } finally {
      setCancelling(false);
    }
  };

  if (payment === "pending") {
    return <main data-skipwait-screen="plans" className="g-scope min-h-screen bg-g-canvas font-g-sans text-g-ink"><div className={PAGE}><PendingCheckoutReturn role={isReferrer ? "referrer" : "job_seeker"} getToken={getToken} /></div></main>;
  }

  return <main data-skipwait-screen="plans" className="g-scope min-h-screen bg-g-canvas font-g-sans text-g-ink">
    <div className={PAGE}>
      <header className="flex flex-col gap-4 min-[900px]:flex-row min-[900px]:items-start min-[900px]:justify-between">
        <div className="min-w-0">
          <p className="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">PLANS · <Link href="/billing" className="g-hit font-semibold text-g-ink underline decoration-g-control-edge underline-offset-4 hover:decoration-g-ink">Manage plan</Link></p>
          <h1 className="mt-2 text-[28px] font-semibold leading-[1.05] tracking-[-0.03em] text-g-ink gdesk:mt-3 gdesk:text-[44px]">Choose how much help you need.</h1>
          <p className="mt-3 max-w-[720px] text-g-body text-g-ink-2">Everyone starts free — {FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD ? "a verified card is required" : "no card needed"}. {ASK_COST_SENTENCE} {isReferrer ? `${REFERRERS_NEVER_PAY} Reviewing requests is free, and skipwait.me never pays a referrer.` : REFERRER_MONEY_SENTENCE} Queue position never changes.</p>
        </div>
        {isReferrer ? null : <CreditCta summary={summary} creditPrice={creditPrice} href={creditsHref} />}
      </header>

      {payment === "cancelled" ? <p role="status" className="mt-4 inline-flex rounded-g-control border border-g-hairline bg-g-surface-sunken px-3 py-2 text-g-label font-semibold text-g-ink">Checkout was cancelled. Nothing was charged.</p> : null}

      {isReferrer
        ? <section className="mt-6 rounded-2xl border border-g-hairline bg-g-surface p-4 gdesk:mt-8 gdesk:p-6" aria-label="Referrers never pay">
          <p className="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">REFERRING</p>
          <h2 className="mt-2 text-g-heading text-g-ink">{REFERRERS_NEVER_PAY}</h2>
          <p className="mt-2 max-w-[720px] text-[15px] leading-6 text-g-ink-2">Reviewing requests, accepting one and building your verified track record cost you nothing — there is no plan to buy and no credit to spend. Referrers keep the same queue and the same rules whatever a seeker has paid for.</p>
          <GoalButton asChild variant="outline" className="mt-4 max-gdesk:w-full"><Link href="/referrer">Referrer workspace<ArrowRight aria-hidden="true" className="size-4" strokeWidth={1.75} /></Link></GoalButton>
        </section>
        : <>
          <PlanCards
            currency={currency}
            creditPrice={creditPrice}
            activePlan={activePlan}
            endsAt={summary?.subscriptionCurrentTermEnd ?? null}
            renewing={summary?.subscriptionStatus === "active"}
            cancelRenewal={{ confirming: confirmingCancel, cancelling, onAsk: () => setConfirmingCancel(true), onConfirm: () => { void scheduleCancellation(); setConfirmingCancel(false); }, onKeep: () => setConfirmingCancel(false) }}
          />
          {isSignedIn ? <CoverageBlock isSignedIn={isSignedIn} getToken={getToken} /> : null}
          {catalog ? <PacksSection catalog={catalog} checkout={checkout} /> : null}
          {catalog ? <PassesSection catalog={catalog} activePlan={activePlan} checkout={checkout} /> : null}
          {catalogQuery.isError ? <div role="alert" className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-g-hairline bg-g-surface px-4 py-3">
            <p className="min-w-0 text-g-label font-semibold text-g-ink">{catalogQuery.error instanceof PlansCatalogOfflineError ? catalogQuery.error.message : "We could not load live prices. Check your connection and try again."}</p>
            <button type="button" className="g-hit inline-flex min-h-10 shrink-0 items-center rounded-g-control border border-g-ink bg-g-surface px-4 text-g-label font-semibold text-g-ink transition-colors hover:bg-g-surface-hover" onClick={() => void catalogQuery.refetch()}>Try again</button>
          </div> : null}
          <p className="mt-4 text-g-meta text-g-ink-2">Every account starts on the free tier, and tracking every request is free. {CREDIT_RULE}</p>
          <p className="mt-2 text-g-meta text-g-ink-2">{routeDetails.gateway} · {routeDetails.gatewayDescriptor}. {catalog ? null : <button type="button" onClick={() => setRoute(current => alternatePaymentRoute(current))} className="g-hit font-semibold text-g-ink underline decoration-g-control-edge underline-offset-4 hover:decoration-g-ink">Different billing country? {routeDetails.alternateLabel}</button>}</p>
          {cancelError ? <p role="alert" className="mt-3 text-g-label font-semibold text-destructive">{cancelError}</p> : null}

          <CreditsSection summary={summary} creditPrice={creditPrice} creditsHref={creditsHref} />
          {summary ? <UsagePanel summary={summary} /> : null}
          {summary ? <UpgradeMoments moments={upgradeMoments(summary, new Date(), creditsHref)} /> : null}
        </>}
      <FairBand />
      <PlansReference />
    </div>
  </main>;
}
