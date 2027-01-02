// Plans v2 ("Choose your referrers.") - FROZEN banded model (owner freeze
// Oct 25, phonemsg-01M5SNVZEY1P8K169J48T2HGTJ; replacement push
// phonemsg-01M5SNY88BXE470FEN4Z0K7KWF). Prices always display from
// shared/planFamily.ts. Buying (BANDED-ui, D-367) follows only the server's
// banded offer passed in as `sales`: with no offer, or an offer that is not on
// sale, every card keeps the read-only "not switched on" state.
import { useEffect, useId, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Gift } from "lucide-react";
import { Link } from "wouter";
import { z } from "zod";
import { useAuth } from "@/_core/auth";
import { CardValidationAction, isFreeCardLocked } from "@/components/SeekerCreditsCard";
import { creditSummarySchema } from "@/components/plans/billingApi";
import { EARLY_BIRD_OFFER_COPY, EARLY_BIRD_OFFER_ENABLED } from "@shared/earlyBirdOffer";
import {
  BAND_LEVELS,
  FOUNDING_TERMS,
  FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD,
  FREE_REFERRALS_PER_MONTH,
  LEVEL_DISPLAY_NAME,
  PLAN_FAMILY,
  TOPUP_PRICE,
  VOLUME_DISCOUNTS,
  includedReferralList,
  planFeeMinor,
  topUpMinor,
  type PlanFamilyId,
  type PlanPriceBook,
  type ReferralLevel,
} from "@shared/planFamily";
import { money } from "@/components/plans/format";
import { FREE_ALLOWANCE_EVERY_MONTH } from "@shared/moneyCopy";
import type { BandedSales } from "@/components/plans/bandedSales";
import { BandedPlanAction, bandedPrimaryTarget, outlineButton } from "@/components/plans/BandedPlanAction";
import { BandedExtraReferrals } from "@/components/plans/BandedExtraReferrals";
import { useConsentBand } from "./goal/useConsentBand";

// PLANS-claim-band: on a first-visit phone the pinned cookie consent card publishes the space it covers
// as --sw-consent-height (197px at 390x664). These phone-only classes pay the band: the page's top
// spacing collapses by it, the bottom reserve gives the page the scroll room the card needs (the
// actions carry their own scroll margin in BandedPlanAction), and on short phones the page's primary
// card leads the grid while the notice is open so its commit is clear on first paint. A stored choice
// (0px band) leaves today's spacing and order exactly; 390x844 keeps its order (the commit clears there).
const CONSENT_BAND_PT = "max-gdesk:pt-[max(0px,calc(0.5rem-var(--sw-consent-height,0px)))]";
const CONSENT_BAND_PB = "max-gdesk:pb-[calc(0.5rem+var(--sw-consent-height,0px))]";
const CONSENT_BAND_MT = "max-gdesk:mt-[max(0px,calc(0.75rem-var(--sw-consent-height,0px)))]";
const CONSENT_BAND_LEAD = "max-gdesk:[@media(max-height:832px)]:order-first";

function IncludedList({ planId, book }: { planId: PlanFamilyId; book: PlanPriceBook }) {
  void book;
  const items = includedReferralList(planId);
  return (
    <dl className="mt-1.5 flex flex-wrap gap-x-2 gap-y-0.5 border-t border-g-hairline pt-1.5 text-g-badge text-g-ink-2">
      {items.map(item => (
        <div key={item.level} className="inline-flex gap-1">
          <dt>{LEVEL_DISPLAY_NAME[item.level]}</dt>
          <dd className="font-g-mono text-g-ink" data-testid={`included-${planId}-${item.level}`}>{item.count} / month</dd>
        </div>
      ))}
    </dl>
  );
}

function BandRow({ planId }: { planId: PlanFamilyId }) {
  const names = BAND_LEVELS[planId].map(level => LEVEL_DISPLAY_NAME[level]).join(" + ");
  return (
    <div className="mt-1.5 border-t border-g-hairline pt-1.5" data-testid={`band-${planId}`}>
      <p className="text-g-badge text-g-ink-2">Reach: <span className="font-medium text-g-ink">{names}</span></p>
    </div>
  );
}

function FreePlanLink() {
  return <Link href="/explore" className={`${outlineButton} max-gdesk:px-1.5 max-gdesk:text-[12px]`}>Start with {FREE_REFERRALS_PER_MONTH} free</Link>;
}

const freeCardSummary = z.object({
  summary: creditSummarySchema.pick({ plan: true, freeCreditsLocked: true, cardValidated: true }),
});
const freeCheckError = "We couldn’t check your free referrals.";

// D-1126: only mount the account check when the card requirement is on.
function FreePlanAction({ sales }: { sales?: BandedSales }) {
  const { isLoaded, isSignedIn, userId } = useAuth();
  const isReferrer = new URLSearchParams(window.location.search).get("role") === "referrer";
  const offer = sales?.offer;
  const isMember = offer?.status === "ready" && offer.offer.onSale && offer.offer.memberPlan !== null;
  if (!isLoaded || !isSignedIn || !userId || isReferrer || isMember) return <FreePlanLink />;
  return <FreePlanCheck userId={userId} />;
}

function FreePlanCheck({ userId }: { userId: string }) {
  const { getToken } = useAuth();
  const check = useQuery({
    queryKey: ["free-card-validation", "job_seeker", userId],
    retry: false,
    refetchOnMount: "always", // A return from the hosted page must not reuse a cached lock.
    networkMode: "always",
    queryFn: async ({ signal }) => {
      const token = await getToken();
      const response = await fetch("/api/credits/summary?role=job_seeker", {
        credentials: "include", headers: token ? { Authorization: `Bearer ${token}` } : {}, signal,
      });
      if (!response.ok) throw new Error(freeCheckError);
      const { summary } = freeCardSummary.parse(await response.json());
      return isFreeCardLocked(summary);
    },
  });
  if (check.isPending || check.isFetching) return <p role="status" className="text-g-badge text-g-ink-2">Checking your free referrals…</p>;
  if (check.isError) return (
    <>
      <p role="alert" data-testid="goal-field-error" className="flex items-start gap-2 text-g-meta text-destructive">{freeCheckError}</p>
      <button type="button" className="mt-2 min-h-11 w-full rounded-g-control border border-g-hairline px-3 text-g-label focus-visible:shadow-g-focus" onClick={() => void check.refetch()}>Try again</button>
    </>
  );
  return check.data ? <CardValidationAction key={userId} variant="outline" getToken={getToken} /> : <FreePlanLink />;
}

function FreePlanCard({ book, sales }: { book: PlanPriceBook; sales?: BandedSales }) {
  return (
    <section aria-label="Free" className="flex flex-col rounded-2xl border border-g-hairline bg-g-surface p-2.5 gdesk:p-5">
      <h2 className="text-[16px] font-semibold leading-tight tracking-[-0.01em] gdesk:text-[19px]">Free</h2>
      <p className="mt-1 text-g-badge text-g-ink-2 gdesk:text-g-small">
        <span className="font-g-mono text-[15px] font-semibold text-g-ink">{money(0, book)}</span> / month · {FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD ? "verified card required" : "no card needed"}
      </p>
      <p className="mt-1.5 border-t border-g-hairline pt-1.5 text-g-badge text-g-ink-2">
        {FREE_REFERRALS_PER_MONTH} free referrals every month.
      </p>
      <div className="mt-auto pt-2">
        {FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD ? <FreePlanAction sales={sales} /> : <FreePlanLink />}
      </div>
    </section>
  );
}

// Every plan price sits in one compact grid on phones (2 columns) and desktop (4 columns, D-477).
function PlanCard({ planId, book, sales, earlyBirdEnabled, lead }: { planId: PlanFamilyId; book: PlanPriceBook; sales?: BandedSales; earlyBirdEnabled: boolean; lead: boolean }) {
  const entry = PLAN_FAMILY.find(p => p.id === planId)!;
  const fee = planFeeMinor(planId, book);
  const isPopular = planId === "mid_to_senior";
  return (
    <section
      aria-label={entry.label}
      data-featured={isPopular ? "true" : undefined}
      className={`flex flex-col rounded-2xl bg-g-surface p-2.5 gdesk:p-5 ${isPopular ? "border-2 border-g-ink" : "border border-g-hairline"}${lead ? ` ${CONSENT_BAND_LEAD}` : ""}`}
    >
      <h2 className="text-[16px] font-semibold leading-tight tracking-[-0.01em] gdesk:text-[19px]">{entry.label}</h2>
      <p className="mt-1 text-g-small text-g-ink-2">
        <span className="font-g-mono text-[15px] font-semibold text-g-ink">{money(fee, book)}</span> <span className="text-g-badge">/ month{entry.byApplication ? " · by application" : ""}</span>
      </p>
      <IncludedList planId={planId} book={book} />
      <BandRow planId={planId} />
      <div className="mt-auto pt-2">
        <BandedPlanAction planId={planId} sales={sales} primary={bandedPrimaryTarget(sales) === planId} offPrimary={isPopular} earlyBirdEnabled={earlyBirdEnabled} compact />
      </div>
    </section>
  );
}

function TopUpTable({ book }: { book: PlanPriceBook }) {
  return (
    <section aria-label="Extra referrals" className="mt-4">
      <p className="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">Extra referrals</p>
      <p className="mt-1 text-g-badge text-g-ink-3">Same price in every plan, inside your band.</p>
      <div className="mt-2 grid grid-cols-4 gap-2 min-[1024px]:grid-cols-4 min-[1024px]:gap-4">
        {(Object.keys(TOPUP_PRICE) as ReferralLevel[]).map(level => (
          <div key={level} className="rounded-xl border border-g-hairline bg-g-surface p-2 gdesk:rounded-2xl gdesk:p-4">
            <p className="font-g-mono text-[10px] uppercase tracking-[0.1em] text-g-ink-3 gdesk:text-[11px] gdesk:tracking-[0.14em]">{LEVEL_DISPLAY_NAME[level]}</p>
            <p className="mt-1 text-[16px] font-semibold gdesk:mt-2 gdesk:text-[18px]" data-testid={`topup-${level}`}>{money(topUpMinor(level, book), book)}</p>
            <p className="text-[10px] text-g-ink-3 gdesk:mt-1 gdesk:text-g-badge">per referral</p>
          </div>
        ))}
      </div>
    </section>
  );
}

function OfferError({ sales }: { sales?: BandedSales }) {
  if (sales?.offer.status !== "error") return null;
  return (
    <div role="alert" className="mt-6 rounded-2xl border border-g-hairline bg-g-surface p-4">
      <p className="text-g-small font-semibold text-g-ink">We couldn’t check availability just now.</p>
      <p className="mt-1 text-g-small text-g-ink-2">{sales.offer.message}</p>
      <p className="mt-1 text-g-small text-g-ink-2">You can still claim a plan; we check availability again before you pay.</p>
      <button type="button" onClick={sales.offer.retry} className="g-hit mt-3 inline-flex items-center rounded-[10px] border border-g-ink bg-g-surface px-4 text-g-small font-semibold text-g-ink hover:bg-g-surface-hover">Try again</button>
    </div>
  );
}

export default function PlansV2({ book = "INR", sales, offerHighlight = false, earlyBirdEnabled = EARLY_BIRD_OFFER_ENABLED, paymentCancelled = false }: { book?: PlanPriceBook; seekerLevel?: number | null; onPickLevel?: (level: number | null) => void; sales?: BandedSales; offerHighlight?: boolean; earlyBirdEnabled?: boolean; paymentCancelled?: boolean }) {
  const cmpRef = useRef<HTMLDivElement>(null);
  const [cmpCanScrollRight, setCmpCanScrollRight] = useState(false);
  useEffect(() => {
    const el = cmpRef.current;
    if (!el) return;
    const update = () => setCmpCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
    update();
    el.addEventListener("scroll", update, { passive: true });
    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(update);
      ro.observe(el);
      return () => { el.removeEventListener("scroll", update); ro.disconnect(); };
    }
    window.addEventListener("resize", update);
    return () => { el.removeEventListener("scroll", update); window.removeEventListener("resize", update); };
  }, []);
  void cmpCanScrollRight;
  const consentBanded = useConsentBand();
  const primaryTarget = bandedPrimaryTarget(sales);
  // While the notice is open on a short phone the page's primary plan card leads the grid; the
  // off-state / unavailable offer carries its commit on the featured Mid to Senior card.
  const leadPlanId = consentBanded ? (primaryTarget === null ? "mid_to_senior" : primaryTarget) : null;
  const howId = useId();
  const [howOpen, setHowOpen] = useState(false);
  const maxDiscount = VOLUME_DISCOUNTS[VOLUME_DISCOUNTS.length - 1];
  const planIntroduction = `Every account starts with ${FREE_ALLOWANCE_EVERY_MONTH}. Plans add monthly referrals inside a band of referrer levels.`;
  return (
    <div className={`mx-auto max-w-[1200px] px-5 py-2 gdesk:px-8 gdesk:py-12 ${CONSENT_BAND_PT} ${CONSENT_BAND_PB}`}>
      {earlyBirdEnabled && !offerHighlight ? (
        <div className="inline-flex flex-wrap items-center gap-2 rounded-full border border-g-hairline bg-g-surface px-3 py-1 text-g-badge font-medium text-g-ink-2">
          <span className="rounded-g-control bg-g-ink px-1.5 py-0.5 font-g-mono text-[10px] font-semibold uppercase tracking-[0.06em] text-g-surface">Beta</span>
          <span>Early bird pricing</span>
        </div>
      ) : null}
      {earlyBirdEnabled && offerHighlight ? (
        <section aria-label="Beta early bird offer" className="mt-2 rounded-2xl border border-g-ink bg-g-surface-sunken px-4 gdesk:px-5">
          <details>
            <summary className="g-hit flex min-h-11 cursor-pointer items-center gap-2 py-2 text-g-label font-semibold text-g-ink">
              <Gift aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
              <span>{EARLY_BIRD_OFFER_COPY.heading}</span><span className="text-g-meta font-normal">— terms</span>
            </summary>
            <p className="mt-1 text-g-small text-g-ink-2">{EARLY_BIRD_OFFER_COPY.rateLock}</p>
            <p className="mt-1 pb-4 text-g-meta text-g-ink-3">{EARLY_BIRD_OFFER_COPY.summary}</p>
          </details>
        </section>
      ) : null}
      <div className={`mt-3 ${CONSENT_BAND_MT}`}>
        <h1 className="text-[28px] font-semibold leading-[1.05] tracking-[-0.03em] gdesk:text-[44px]">Choose your referrers.</h1>
        <button type="button" aria-expanded={howOpen} aria-controls={howId} onClick={() => setHowOpen(open => !open)} className="g-hit mt-1 inline-flex font-semibold text-g-ink underline decoration-g-control-edge underline-offset-[3px]">How plans work</button>
      </div>
      {paymentCancelled ? (
        <p role="status" data-testid="plans-cancelled-return" className="mt-4 inline-flex rounded-g-control border border-g-hairline bg-g-surface-sunken px-3 py-2 text-g-label font-semibold text-g-ink">Checkout was cancelled. Nothing was charged.</p>
      ) : null}
      <div id={howId} data-testid="how-plans-work" className={howOpen ? "" : "hidden max-gdesk:hidden"}>
        <p className="mt-2 text-g-small text-g-ink-2">{planIntroduction}</p>
        <p className="mt-2 text-g-small text-g-ink-3">
          {book === "INR"
            ? "Founding-member prices for India - set by your internet connection's country, confirmed against your card's billing country at checkout."
            : "Founding-member global prices - set by your internet connection's country, confirmed against your card's billing country at checkout."}
        </p>
        <p className="mt-2 max-w-[640px] text-g-small text-g-ink-3">Plan names say which referrers you can reach, not how senior you are.</p>
        <p className="mt-1 max-w-[640px] text-g-small text-g-ink-3">Reach sets who you can ask. It never changes your place in a queue.</p>
        <p className="mt-1 max-w-[640px] text-g-small text-g-ink-3">Bands overlap at Mid and Senior on purpose. The free allowance spans every level, Executive included.</p>
        <p className="mt-1 max-w-[640px] text-g-small text-g-ink-3">Counts are referral requests that reach a verified employee; they never promise or guarantee an accepted, submitted or completed referral.</p>
        <p className="mt-1 max-w-[640px] text-g-small text-g-ink-3">Your name and resume stay hidden until a verified employee accepts.</p>
        <p className="mt-1 max-w-[640px] text-g-small text-g-ink-3">Cost is shown before every referral: included first, then your free allowance, then bought.</p>
        <p className="mt-1 max-w-[640px] text-g-small text-g-ink-3">Extra referrals cost the same in every plan, inside your band; volume saves up to {maxDiscount.savePct}% at {maxDiscount.minQuantity}+ referrals.</p>
        <p className="mt-1 max-w-[640px] text-g-small text-g-ink-3">Senior to Executive is by application: we set it up with you; no checkout here.</p>
        <section aria-label="Founding-member terms" className="mt-4 border-t border-g-hairline pt-4">
          <p className="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">Founding-member terms</p>
          <ul className="mt-2 max-w-[640px] space-y-1.5">
            <li className="text-g-small text-g-ink-2">Limited memberships per plan, counted as issued - a cancelled membership does not reopen its spot.</li>
            <li className="text-g-small text-g-ink-2">Your founding price stays while your membership stays continuously active{FOUNDING_TERMS.basePriceLock === "continuously_active" ? "" : " for the stated hold"}.</li>
            <li className="text-g-small text-g-ink-2">If payment lapses, the lock ends.</li>
          </ul>
        </section>
      </div>
      <OfferError sales={sales} />
      <div className={`mt-3 grid grid-cols-2 gap-2 gdesk:mt-6 min-[1024px]:grid-cols-4 ${CONSENT_BAND_MT}`}>
        <FreePlanCard book={book} sales={sales} />
        {PLAN_FAMILY.map(plan => <PlanCard key={plan.id} planId={plan.id} book={book} sales={sales} earlyBirdEnabled={earlyBirdEnabled} lead={leadPlanId === plan.id} />)}
      </div>
      <TopUpTable book={book} />
      <BandedExtraReferrals sales={sales} primary={primaryTarget === "referrals"} />
    </div>
  );
}
