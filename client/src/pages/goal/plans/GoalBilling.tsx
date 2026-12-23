// Goal /billing (D-048-p3-plans, D-048-money.md §4): the seeker's plan, their
// referral-request balance, honest payment facts and settled receipts, around
// one next step. The released Billing.tsx entry exports this page directly;
// /plans stays on its own frozen path and nothing here enables a price or a
// purchase path (D-042, D-123, D-146). The summary and receipts contracts are
// the live ones in components/plans/billingApi.ts, imported read-only.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "wouter";
import { useAuth } from "@/_core/auth";
import { GoalButton, GoalNextStep, GoalSkeletonRows, useOnlineStatus } from "@/components/goal";
import { failureMessage, parseLedger, parseReceipts, parseSummary, type CreditSummary, type Receipt } from "@/components/plans/billingApi";
import { HistorySection } from "@/components/plans/BillingHistory";
import type { CreditLedgerEntry } from "@shared/creditLedger";
import { kitDate } from "@/components/plans/format";
import { hasActivePaidPlan } from "@/components/plans/planCatalog";
import { usePersistFn } from "@/hooks/usePersistFn";
import { readApiJson } from "@/lib/apiResponse";
import { billingPlanLabel } from "@shared/billingCatalog";
import { CREDIT_PACKS_ON_SALE } from "@shared/planCatalog";
import { GoalCancelDialog } from "./GoalCancelDialog";
import { BalanceSection, PaymentMethodSection, PlanSection, ReceiptsSection } from "./GoalBillingPanels";
import { useGoalPageTitle } from "@/pages/goal/pageTitle";

export const GOAL_PAGE = { goalLine: "Manage your plan and referral requests." } as const;

type CancelStep = "closed" | "confirm" | "done";

const SEE_PLANS = "See plans and prices";
const FRAME = "g-scope mx-auto w-full max-w-[920px] bg-g-canvas px-4 py-6 font-g-sans text-g-ink gdesk:px-8 gdesk:py-8";

function Frame({ status, children }: { status?: string; children: ReactNode }) {
  return (
    <main data-skipwait-screen="billing" data-goal-page="plans" className={FRAME}>
      <header>
        <h1 className="text-balance text-g-display text-g-ink">{GOAL_PAGE.goalLine}</h1>
        {status ? (
          <p className="mt-2 flex items-center gap-2 text-g-meta text-g-ink-2">
            <span aria-hidden="true" className="size-(--g-dot) shrink-0 rounded-full bg-g-ink" />
            <span>{status}</span>
          </p>
        ) : null}
      </header>
      {children}
    </main>
  );
}

export default function GoalBilling() {
  useGoalPageTitle("billing");
  const { isLoaded, isSignedIn, getToken, openSignIn } = useAuth();
  const fetchToken = usePersistFn(getToken);
  const online = useOnlineStatus();
  const [summary, setSummary] = useState<CreditSummary | null>(null);
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  // The caller's own per-request ledger rows; null reads as "not loaded", never as no history.
  const [ledger, setLedger] = useState<CreditLedgerEntry[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const [cancelStep, setCancelStep] = useState<CancelStep>("closed");
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState("");
  // §8: one cancellation in flight at a time. The busy button also goes inert,
  // but a second press in the same tick would otherwise reach the server twice.
  const cancelInFlight = useRef(false);

  useEffect(() => {
    if (!isSignedIn) return;
    let active = true;
    // §8: never leave a previous session's amounts on screen as current while the
    // next load runs, so the panels only render what this load returned.
    setLoading(true); setError(""); setSummary(null); setReceipts([]); setLedger(null);

    void (async () => {
      try {
        const token = await fetchToken();
        const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
        const [summaryResponse, receiptsResponse, ledgerResponse] = await Promise.all([
          fetch("/api/credits/summary?role=job_seeker", { credentials: "include", headers }),
          fetch("/api/billing/receipts?role=job_seeker", { credentials: "include", headers }),
          fetch("/api/credits/ledger?role=job_seeker&limit=25", { credentials: "include", headers }),
        ]);
        const summaryPayload = await readApiJson<Record<string, unknown>>(summaryResponse, "We could not load your plan");
        const receiptsPayload = await readApiJson<Record<string, unknown>>(receiptsResponse, "We could not load your receipts");
        // History rides on its own read: a failure here never fails the plan and balance load.
        const ledgerPayload: unknown = await ledgerResponse.json().catch(() => null);
        if (!active) return;
        const parsedSummary = parseSummary(summaryPayload);
        const parsedReceipts = parseReceipts(receiptsPayload);
        if (!summaryResponse.ok || !parsedSummary) throw new Error("We could not load your plan");
        if (!receiptsResponse.ok || !parsedReceipts) throw new Error("We could not load your receipts");
        setSummary(parsedSummary);
        setReceipts(parsedReceipts);
        setLedger(ledgerResponse.ok ? parseLedger(ledgerPayload) : null);
      } catch (reason) { if (active) setError(failureMessage(reason, "We could not load billing")); }
      finally { if (active) setLoading(false); }
    })();
    return () => { active = false; };
  }, [fetchToken, isSignedIn, reloadKey]);

  const reload = () => setReloadKey(key => key + 1);

  const cancelPlan = async () => {
    if (cancelInFlight.current) return;
    cancelInFlight.current = true;
    setCancelling(true); setCancelError("");
    try {
      const token = await fetchToken();
      const response = await fetch("/api/chargebee/subscription-cancel", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ role: "job_seeker" }) });
      const payload = await readApiJson<{ currentTermEnd?: string; error?: string }>(response, "We could not schedule your cancellation");
      if (!response.ok) throw new Error(payload.error || "We could not schedule your cancellation");
      setSummary(current => current ? { ...current, subscriptionStatus: "non_renewing", subscriptionCurrentTermEnd: payload.currentTermEnd ?? current.subscriptionCurrentTermEnd } : current);
      setCancelStep("done");
    } catch (reason) { setCancelError(failureMessage(reason, "We could not schedule your cancellation")); }
    finally { cancelInFlight.current = false; setCancelling(false); }
  };

  if (!isLoaded) {
    return <Frame><div className="mt-6"><GoalSkeletonRows density="queue" count={3} className="px-0" /></div></Frame>;
  }

  if (!isSignedIn) {
    return (
      <Frame>
        <div className="mt-6">
          <GoalNextStep reason="Sign in to see your plan, payment history and cancellation options.">
            <GoalButton variant="primary" touch="large" onClick={() => openSignIn()}>Sign in</GoalButton>
          </GoalNextStep>
        </div>
      </Frame>
    );
  }

  // D-968: a banded plan on sale is a paid plan too, so it gets its own label, renew date and cancel control.
  const paid = hasActivePaidPlan(summary);
  const renewing = paid && summary?.subscriptionStatus === "active";
  const planLabel = paid && summary ? billingPlanLabel(summary.plan) : "Free plan";
  const termEnd = summary?.subscriptionCurrentTermEnd ? kitDate(summary.subscriptionCurrentTermEnd) : null;
  const status = !paid
    ? "Free plan"
    : `${planLabel} · ${renewing ? "Renews" : "Ends"} ${termEnd ?? (renewing ? "with the plan cycle" : "at the end of this paid cycle")}`;
  // A balance nobody has loaded yet is not zero (§4, §8): only a parsed summary
  // can say the seeker is out, so a pending or failed load never claims it and the
  // single commit stays the plan comparison.
  const outOfRequests = summary !== null && summary.totalAvailable <= 0;
  const nextHref = outOfRequests && CREDIT_PACKS_ON_SALE ? "/premium?role=job_seeker" : "/plans";
  const nextLabel = outOfRequests && CREDIT_PACKS_ON_SALE ? "Get more referral requests" : SEE_PLANS;
  const reason = error
    ? "Nothing changed on your plan or payments. Try again in a moment."
    : !summary
      ? "We are checking your plan and referral requests."
      : outOfRequests
        ? "You have no referral requests left. Add more before you send another request."
        : renewing
          ? `Your plan renews ${termEnd ? `on ${termEnd}` : "at the end of this cycle"}. Compare plans before then.`
          : paid
            ? `Your plan ends ${termEnd ? `on ${termEnd}` : "at the end of this paid cycle"}. Nothing else is charged.`
            : "Your plan is Free. Compare plans before you change anything.";
  const dialogOpen = cancelStep !== "closed";
  // Same gate as the kit page: only a finished, successful load paints amounts.
  const loaded = !loading && !error && summary !== null;

  return (
    <Frame status={summary ? status : undefined}>
      {!online ? <p className="mt-3 text-g-meta text-g-ink-2">You are offline. This page will not update until you are back online.</p> : null}

      <div className="mt-6">
        <GoalNextStep reason={reason}>
          {error ? (
            <GoalButton variant="primary" touch="large" onClick={reload}>Try again</GoalButton>
          ) : (
            <GoalButton variant={dialogOpen ? "ghost" : "primary"} touch="large" asChild><Link href={nextHref}>{nextLabel}</Link></GoalButton>
          )}
        </GoalNextStep>
      </div>

      {loading ? <div className="mt-6"><GoalSkeletonRows density="queue" count={3} className="px-0" /></div> : null}

      {error ? (
        <div role="alert" className="mt-6 border border-g-hairline p-4 gdesk:p-5">
          <p className="text-g-label text-g-ink">{error}</p>
          <p className="mt-1 text-g-meta text-g-ink-2">Your plan and payments are unchanged.</p>
        </div>
      ) : null}

      {loaded && summary ? (
        <>
          <BalanceSection summary={summary} />
          <PlanSection summary={summary} onCancelRenewal={renewing ? () => { setCancelError(""); setCancelStep("confirm"); } : null} />
          <HistorySection entries={ledger} onRetry={reload} />
          <PaymentMethodSection />
          <ReceiptsSection receipts={receipts} />
        </>
      ) : null}

      {loaded && summary && dialogOpen ? (
        <GoalCancelDialog
          planLabel={planLabel}
          termEnd={summary.subscriptionCurrentTermEnd}
          step={cancelStep === "done" ? "done" : "confirm"}
          cancelling={cancelling}
          error={cancelError}
          onConfirm={() => { void cancelPlan(); }}
          onClose={() => setCancelStep("closed")}
        />
      ) : null}
    </Frame>
  );
}
