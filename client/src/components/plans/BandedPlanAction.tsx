// BANDED-ui: the bottom of one plan card on /plans, from the server's offer.
// Off (or no offer wired): the honest not-on-sale state, never a button.
// Unknown (the availability check is still in flight, or it failed): the plan
// and its price are static and known, so the card still offers its action and
// the server keeps the final say when the cart is created. On sale: Buy
// (hosted checkout), Apply for a by-application plan, the cap-full state, or
// the member's own plan. Places left come only from the offer's real count.
import type { ReactNode } from "react";
import { Link } from "wouter";
import { EARLY_BIRD_OFFER_ENABLED } from "@shared/earlyBirdOffer";
import { planFamilyEntry, type PlanFamilyId } from "@shared/planFamily";
import type { BandedSales } from "./bandedSales";
import { planKey } from "./bandedSales";

/** Off state label, unchanged from the read-only page. */
export const CHECKOUT_OFF_LABEL = "Checkout not switched on yet";
export const CAP_FULL_LABEL = "Founding places for this plan are taken";
/** A quiet note while availability is unknown; the action itself never waits on the check. */
export const OFFER_CHECKING_LABEL = "Checking availability…";
export const OFFER_UNKNOWN_NOTE = "We check availability again before you pay.";
const APPLY_EMAIL = "support@skipwait.me";

const buttonBase = "g-hit flex w-full items-center justify-center rounded-[10px] border px-5 text-center text-g-small font-semibold";
// PLANS-claim-band: on a first-visit phone the pinned cookie consent card publishes the space it covers
// (--sw-consent-height). Every card action carries the band as its scroll margin so bringing it into view
// (focus or scrollIntoView) leaves it clear above the card; a stored choice (0px band) keeps today's layout.
const bandScroll = "max-gdesk:scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]";
// Actions are 40px on desktop and 44px on phones (DESIGN.md controls and rule 15); the off-state box keeps its old size.
const actionBase = `${buttonBase} h-10 max-gdesk:h-11`;
export const primaryButton = `${actionBase} border-transparent bg-g-primary text-g-on-primary hover:bg-g-primary-hover active:bg-g-primary-pressed ${bandScroll}`;
export const outlineButton = `${actionBase} border-g-ink bg-g-surface text-g-ink hover:bg-g-surface-hover ${bandScroll}`;
export const inertButton = `${actionBase} cursor-not-allowed border-g-control-edge bg-g-surface text-g-ink-3`;
const statusBox = `${buttonBase} border-g-hairline bg-g-surface text-g-ink-3`;
// Compact cards on phones keep the full label on one line inside a two-column grid.
const compactAction = "max-gdesk:px-1.5 max-gdesk:text-[12px]";

function Note({ children }: { children: ReactNode }) {
  return <p className="mt-2 text-g-badge text-g-ink-3">{children}</p>;
}

function OffState({ primary, compact }: { primary: boolean; compact?: boolean }) {
  return (
    <>
      <p data-g-primary={primary || undefined} aria-disabled="true" className={`${statusBox}${compact ? ` ${compactAction}` : ""}`}>{CHECKOUT_OFF_LABEL}</p>
      <Note>These are the frozen founding prices. Billing is not switched on yet.</Note>
    </>
  );
}

function Status({ children, busy, compact }: { children: ReactNode; busy?: boolean; compact?: boolean }) {
  return <p aria-busy={busy || undefined} className={`${statusBox}${compact ? ` ${compactAction}` : ""}`}>{children}</p>;
}

function PlacesLeft({ planId, count }: { planId: PlanFamilyId; count: number }) {
  return <Note><span data-testid={`places-left-${planId}`} className="font-g-mono text-[13px] text-g-ink-2">{count}</span> founding places left</Note>;
}

/** Featured plan first; the page's one black commit goes to the first plan a visitor can actually buy. */
const PRIMARY_ORDER: readonly PlanFamilyId[] = ["mid_to_senior", "early_to_mid"];

/**
 * Which on-sale action carries the page's single black commit: a plan, the member's extras, or none.
 * While availability is unknown the featured plan carries it, so the page never loses its one commit
 * to a check that has not answered (P0-plans-cart, 22 Dec 2026).
 */
export function bandedPrimaryTarget(sales: BandedSales | undefined): PlanFamilyId | "referrals" | null {
  if (!sales) return null;
  if (sales.offer.status !== "ready") return "mid_to_senior";
  if (!sales.offer.offer.onSale) return null;
  const live = sales.offer.offer;
  if (live.memberPlan !== null) return "referrals";
  return PRIMARY_ORDER.find(id => live.plans.some(plan => plan.planId === id && !plan.byApplication && plan.foundingPlacesLeft > 0)) ?? null;
}

/** The action area of one plan card. `primary` marks the page's one black commit. */
export function BandedPlanAction({ planId, sales, primary, offPrimary, earlyBirdEnabled = EARLY_BIRD_OFFER_ENABLED, compact = false }: { planId: PlanFamilyId; sales?: BandedSales; primary: boolean; offPrimary: boolean; earlyBirdEnabled?: boolean; compact?: boolean }) {
  const entry = planFamilyEntry(planId);
  const actionClass = (base: string) => compact ? `${base} ${compactAction}` : base;
  if (!sales) return <OffState primary={offPrimary} compact={compact} />;
  const { offer } = sales;
  const live = offer.status === "ready" ? offer.offer : null;
  if (live && !live.onSale) return <OffState primary={offPrimary} compact={compact} />;

  const row = live?.plans.find(plan => plan.planId === planId) ?? null;
  if (live && row) {
    if (live.memberPlan === planId) return <><Status compact={compact}>Your plan</Status><Note><Link href="/billing" className="g-hit inline-flex items-center underline decoration-g-control-edge underline-offset-[3px] hover:text-g-ink hover:decoration-g-ink max-gdesk:min-h-11">Manage it from Billing.</Link></Note></>;
    if (row.foundingPlacesLeft === 0) return <><Status compact={compact}>{CAP_FULL_LABEL}</Status><Note>Nothing is on sale for this plan right now.</Note></>;
    if (live.memberPlan !== null) return <><Status compact={compact}>You already have a plan</Status><PlacesLeft planId={planId} count={row.foundingPlacesLeft} /></>;
  } else if (live) {
    return <><Status compact={compact}>Not on sale right now</Status><Note>Nothing is charged.</Note></>;
  }

  // By application is static, so it never waited on the check either.
  if (entry.byApplication || row?.byApplication) {
    const subject = encodeURIComponent(`${entry.label} plan application`);
    return (
      <>
        <a href={`mailto:${APPLY_EMAIL}?subject=${subject}`} className={actionClass(outlineButton)}>Apply</a>
        {row ? <PlacesLeft planId={planId} count={row.foundingPlacesLeft} /> : null}
      </>
    );
  }

  // P0-plans-cart (22 Dec 2026): the check decides what we say, never whether the buyer has a way to the
  // cart. The plan id, price and billing route are static; the server checks on-sale and founding places
  // again when it creates the cart and refuses with its own plain line, so nothing unsellable is sold.
  const key = planKey(planId);
  const opening = sales.buying === key;
  const blocked = sales.buying !== null;
  const failure = sales.failure?.key === key ? sales.failure.message : null;
  return (
    <>
      <button
        type="button"
        data-g-primary={primary && !blocked ? true : undefined}
        aria-disabled={blocked ? "true" : undefined}
        aria-busy={opening ? "true" : undefined}
        onClick={() => { if (!blocked) void sales.buyPlan(planId); }}
        className={actionClass(blocked ? inertButton : primary ? primaryButton : outlineButton)}
      >
        {opening ? "Opening secure checkout…" : earlyBirdEnabled ? `Claim ${entry.label}` : `Buy ${entry.label}`}
      </button>
      {row ? <PlacesLeft planId={planId} count={row.foundingPlacesLeft} /> : null}
      {live ? null : <Note>{offer.status === "loading" ? OFFER_CHECKING_LABEL : OFFER_UNKNOWN_NOTE}</Note>}
      {failure ? <p role="alert" className="mt-2 text-g-small text-g-ink">{failure}</p> : null}
    </>
  );
}
