// /plans plan grid on the shared catalog: Free always, plus the account's own
// catalog plan while it is active. D-067 removed Pro/Max and the gift flow; the
// D-046 pass cards arrive here in their own slice, not before.
import { ArrowRight, Check, Crown } from "lucide-react";
import { Link } from "wouter";
import type { CatalogCurrency, PaidCatalogPlan } from "@shared/planCatalog";
import { GoalButton } from "@/components/goal/GoalButton";
import { planCards, type PlanId } from "./planCatalog";
import { kitDate } from "./format";

export type CancelRenewalState = {
  confirming: boolean;
  cancelling: boolean;
  onAsk: () => void;
  onConfirm: () => void;
  onKeep: () => void;
};

type PlanCardsProps = {
  currency: CatalogCurrency;
  creditPrice?: string | null;
  activePlan: PaidCatalogPlan | null;
  endsAt: string | null;
  renewing: boolean;
  cancelRenewal: CancelRenewalState;
};

// GO-LIVE-1b ruling 6, QA review (#359 finding 1): the cancel-renewal control
// only goes away once the subscription is confirmed fixed-term (non_renewing).
// While it still reads active - the billing_cycles=1 evidence is not proven yet -
// the card shows when it ends AND keeps the cancel control.
function CurrentPlanAction({ renewing, endsAt, cancelRenewal }: { renewing: boolean; endsAt: string | null; cancelRenewal: CancelRenewalState }) {
  const ends = endsAt ? kitDate(endsAt) : null;
  return <div className="mt-auto grid gap-2 pt-5">
    <p role="status" className="inline-flex min-h-11 items-center justify-center gap-2 rounded-g-control border border-g-ink bg-g-surface px-4 text-g-label font-semibold text-g-ink"><Check aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />{renewing ? "Your plan is active" : "Renewal is off"}</p>
    {!renewing
      ? <p className="text-center text-g-meta text-g-ink-2">Ends {ends ?? "at the end of this paid cycle"} — your allowance stays until then.</p>
      : <>
        {ends ? <p className="text-center text-g-meta text-g-ink-2">Ends {ends} — your allowance stays until then.</p> : null}
        {cancelRenewal.confirming
          ? <div className="rounded-g-tile border border-g-hairline bg-g-surface-sunken p-3 text-center">
            <p className="text-g-meta text-g-ink-2">Cancel at the end of this paid cycle? Your allowance stays until then.</p>
            <div className="mt-3 flex flex-wrap justify-center gap-2">
              <GoalButton size="sm" variant="outline" busy={cancelRenewal.cancelling} onClick={cancelRenewal.onConfirm}>{cancelRenewal.cancelling ? "Scheduling…" : "Yes, cancel renewal"}</GoalButton>
              <GoalButton size="sm" variant="ghost" onClick={cancelRenewal.onKeep}>Keep plan</GoalButton>
            </div>
          </div>
          : <GoalButton variant="ghost" className="justify-self-center" onClick={cancelRenewal.onAsk}>Cancel renewal</GoalButton>}
      </>}
  </div>;
}

export function PlanCards({ currency, creditPrice = null, activePlan, endsAt, renewing, cancelRenewal }: PlanCardsProps) {
  return <section className="mt-6 grid gap-4 gdesk:mt-8 gdesk:grid-cols-3" aria-label="Individual plans">
    {planCards(currency, activePlan, creditPrice).map(card => {
      const isActive = activePlan !== null && card.id === activePlan.id;
      const featured = isActive || (activePlan === null && card.id === "free");
      return <article key={card.id} data-featured={featured ? "true" : undefined} className={`flex flex-col rounded-2xl bg-g-surface p-4 gdesk:p-6 ${featured ? "border-2 border-g-ink" : "border border-g-hairline"}`}>
        {isActive ? <span className="mb-2 inline-flex w-fit items-center gap-1.5 rounded-full bg-g-ink px-2.5 py-0.5 text-g-badge font-semibold text-g-surface"><Crown aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />Your plan</span> : null}
        <h2 className="text-[22px] font-semibold leading-tight tracking-[-0.01em] text-g-ink">{card.name}</h2>
        <p className="mt-1 text-g-meta text-g-ink-2">{card.tagline}</p>
        {card.price !== null ? <div data-plan-price className="mt-4 flex items-baseline gap-2"><strong className="text-[36px] font-semibold leading-none tracking-[-0.02em] text-g-ink">{card.price}</strong><span className="text-g-badge text-g-ink-3">{card.per}</span></div> : null}
        <ul className="mt-4 flex-1 space-y-1.5 border-t border-g-hairline pt-4">{card.features.map(feature => <li key={feature} className="flex items-start gap-2 text-g-meta text-g-ink-2"><Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-g-ink" strokeWidth={1.75} />{feature}</li>)}</ul>
        {isActive
          ? <CurrentPlanAction renewing={renewing} endsAt={endsAt} cancelRenewal={cancelRenewal} />
          : <div className="mt-auto pt-5">
            {card.id === "free"
              ? <GoalButton asChild variant="outline" className="max-gdesk:w-full"><Link href="/ask">{card.cta}<ArrowRight aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} /></Link></GoalButton>
              : <GoalButton asChild variant="outline" className="w-full"><Link href="/billing">Manage plan<ArrowRight aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} /></Link></GoalButton>}
          </div>}
      </article>;
    })}
  </section>;
}

export type { PlanId };
