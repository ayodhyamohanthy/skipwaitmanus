// Plans v2 ("Choose your referrers.") - FROZEN banded model (owner freeze
// Oct 25, phonemsg-01M5SNVZEY1P8K169J48T2HGTJ; replacement push
// phonemsg-01M5SNY88BXE470FEN4Z0K7KWF). Prices always display from
// shared/planFamily.ts. Buying (BANDED-ui, D-367) follows only the server's
// banded offer passed in as `sales`: with no offer, or an offer that is not on
// sale, every card keeps the read-only "not switched on" state.
import { useEffect, useId, useRef, useState } from "react";
import { Check, Gift } from "lucide-react";
import { Link } from "wouter";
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

const CARD_COPY: Record<PlanFamilyId, { tagline: string; primary: boolean }> = {
  early_to_mid: {
    tagline: "Start your search with early and mid-career referrers.",
    primary: false,
  },
  mid_to_senior: {
    tagline: "Reach mid and senior professionals who can refer you.",
    primary: true,
  },
  senior_to_executive: {
    tagline: "Senior and executive referrers, by application.",
    primary: false,
  },
};

function IncludedList({ planId, book }: { planId: PlanFamilyId; book: PlanPriceBook }) {
  void book;
  const items = includedReferralList(planId);
  return (
    <dl className="mt-4 space-y-1.5 border-t border-g-hairline pt-4 text-g-small">
      {items.map(item => (
        <div key={item.level} className="flex justify-between">
          <dt className="text-g-ink-2">{LEVEL_DISPLAY_NAME[item.level]} referrals</dt>
          <dd className="font-g-mono text-[13px]" data-testid={`included-${planId}-${item.level}`}>{item.count} / month</dd>
        </div>
      ))}
    </dl>
  );
}

function BandRow({ planId }: { planId: PlanFamilyId }) {
  const names = BAND_LEVELS[planId].map(level => LEVEL_DISPLAY_NAME[level]).join(" + ");
  return (
    <div className="mt-4 border-t border-g-hairline pt-4" data-testid={`band-${planId}`}>
      <p className="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">Referrers you can reach</p>
      <p className="mt-1 text-g-small">{names}</p>
    </div>
  );
}

function FreePlanCard({ book }: { book: PlanPriceBook }) {
  return (
    <section aria-label="Free" className="flex flex-col rounded-2xl border border-g-hairline bg-g-surface p-4 max-gdesk:order-1 gdesk:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex w-fit rounded-full border border-g-hairline bg-g-surface-sunken px-2.5 py-0.5 text-g-badge font-medium text-g-ink-2">Always free to start</span>
      </div>
      <p className="mt-3 font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">Free</p>
      <h2 className="mt-2 text-[22px] font-semibold leading-tight tracking-[-0.01em] max-gdesk:text-[19px]">
        Start with {FREE_REFERRALS_PER_MONTH} free referrals every month.
      </h2>
      <p className="mt-1 text-g-small text-g-ink-2">
        {money(0, book)} / month · {FREE_ALLOWANCE_REQUIRES_VERIFIED_CARD ? "verified card required" : "no card needed"}
      </p>
      <p className="mt-3 rounded-g-control bg-g-surface-sunken px-2.5 py-1.5 text-g-badge font-medium text-g-ink">
        {FREE_REFERRALS_PER_MONTH} referral requests every month at any level
      </p>
      <ul className="mt-4 space-y-1.5 border-t border-g-hairline pt-4">
        <li className="flex items-start gap-2 text-g-small text-g-ink-2"><Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-g-ink" strokeWidth={1.75} />Every seniority level unlocked with no card charge while requests wait</li>
        <li className="flex items-start gap-2 text-g-small text-g-ink-2"><Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-g-ink" strokeWidth={1.75} />Your name and resume stay hidden until a verified employee accepts</li>
        <li className="flex items-start gap-2 text-g-small text-g-ink-2"><Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-g-ink" strokeWidth={1.75} />Bring your own referrer invite links work free</li>
      </ul>
      <div className="mt-auto pt-5 max-gdesk:pt-4">
        <Link href="/explore" className={outlineButton}>Start with {FREE_REFERRALS_PER_MONTH} free</Link>
      </div>
    </section>
  );
}

// BUG-1760 (D-414 rules 1 and 5): on phones one plan shows at a time and its price and action sit right under its
// name; the details follow. Desktop keeps all four cards side by side (Free + 3 bands, D-477).
function PlanCard({ planId, book, sales, phoneHidden, earlyBirdEnabled }: { planId: PlanFamilyId; book: PlanPriceBook; sales?: BandedSales; phoneHidden: boolean; earlyBirdEnabled: boolean }) {
  const entry = PLAN_FAMILY.find(p => p.id === planId)!;
  const copy = CARD_COPY[planId];
  const fee = planFeeMinor(planId, book);
  const isPopular = planId === "mid_to_senior";
  return (
    <section
      aria-label={entry.label}
      data-phone-hidden={phoneHidden || undefined}
      data-featured={isPopular ? "true" : undefined}
      className={`flex flex-col rounded-2xl bg-g-surface p-4 gdesk:p-6 ${isPopular ? "border-2 border-g-ink" : "border border-g-hairline"}${phoneHidden ? " max-gdesk:hidden" : ""}`}
    >
      {earlyBirdEnabled ? (
        <div className="flex flex-wrap items-center justify-between gap-2 max-gdesk:mb-2">
          <span className={`inline-flex w-fit rounded-full px-2.5 py-0.5 text-g-badge font-semibold ${isPopular ? "bg-g-ink text-g-surface" : "border border-g-hairline bg-g-surface-sunken text-g-ink-2"}`}>
            {entry.byApplication ? `${EARLY_BIRD_OFFER_COPY.cardBadge} · By application` : EARLY_BIRD_OFFER_COPY.cardBadge}
          </span>
        </div>
      ) : null}
      {/* On a phone the plan picker right above already names the plan. */}
      <p className="mt-3 font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3 max-gdesk:sr-only">{entry.label}</p>
      <h2 className="mt-2 text-[22px] font-semibold leading-tight tracking-[-0.01em] max-gdesk:order-2 max-gdesk:mt-4 max-gdesk:text-[19px]">{copy.tagline}</h2>
      <p className="mt-1 text-g-small text-g-ink-2">
        Founding price {money(fee, book)} / month{entry.byApplication ? " - by application" : ""}
      </p>
      <div className="max-gdesk:order-2"><IncludedList planId={planId} book={book} /></div>
      <div className="max-gdesk:order-2"><BandRow planId={planId} /></div>
      <ul className="mt-4 space-y-1.5 border-t border-g-hairline pt-4 max-gdesk:order-2">
        <li className="flex items-start gap-2 text-g-small text-g-ink-2"><Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-g-ink" strokeWidth={1.75} />Founding member {entry.foundingCap} spots - price locked while your membership stays active</li>
        <li className="flex items-start gap-2 text-g-small text-g-ink-2"><Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-g-ink" strokeWidth={1.75} />Extra referrals only inside your band - buying never unlocks another level</li>
        <li className="flex items-start gap-2 text-g-small text-g-ink-2"><Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-g-ink" strokeWidth={1.75} />Cost shown before every referral - included first, then your free allowance, then bought</li>
      </ul>
      <div className="mt-auto pt-5 max-gdesk:order-1 max-gdesk:pt-4">
        <BandedPlanAction planId={planId} sales={sales} primary={bandedPrimaryTarget(sales) === planId} offPrimary={copy.primary} earlyBirdEnabled={earlyBirdEnabled} />
      </div>
    </section>
  );
}

function TopUpTable({ book }: { book: PlanPriceBook }) {
  const maxDiscount = VOLUME_DISCOUNTS[VOLUME_DISCOUNTS.length - 1];
  return (
    <section aria-label="Extra referrals" className="mt-12">
      <p className="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">Extra referrals</p>
      <p className="mt-2 max-w-[640px] text-g-small text-g-ink-3">
        One price per level, the same in every plan. Buy only within your band. Volume saves up to {maxDiscount.savePct}% at {maxDiscount.minQuantity}+ referrals.
      </p>
      <div className="mt-4 grid grid-cols-2 gap-3 min-[1024px]:grid-cols-4 min-[1024px]:gap-4">
        {(Object.keys(TOPUP_PRICE) as ReferralLevel[]).map(level => (
          <div key={level} className="rounded-2xl border border-g-hairline bg-g-surface p-4">
            <p className="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">{LEVEL_DISPLAY_NAME[level]}</p>
            <p className="mt-2 text-[18px] font-semibold" data-testid={`topup-${level}`}>{money(topUpMinor(level, book), book)}</p>
            <p className="mt-1 text-g-badge text-g-ink-3">per referral</p>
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
      <p className="text-g-small font-semibold text-g-ink">We couldn’t check whether these plans are on sale.</p>
      <p className="mt-1 text-g-small text-g-ink-2">{sales.offer.message}</p>
      <button type="button" onClick={sales.offer.retry} className="g-hit mt-3 inline-flex items-center rounded-[10px] border border-g-ink bg-g-surface px-4 text-g-small font-semibold text-g-ink hover:bg-g-surface-hover">Try again</button>
    </div>
  );
}

export default function PlansV2({ book = "INR", onBookChange, sales, offerHighlight = false, earlyBirdEnabled = EARLY_BIRD_OFFER_ENABLED }: { book?: PlanPriceBook; onBookChange?: (book: PlanPriceBook) => void; seekerLevel?: number | null; onPickLevel?: (level: number | null) => void; sales?: BandedSales; offerHighlight?: boolean; earlyBirdEnabled?: boolean }) {
  const [localBook, setLocalBook] = useState<PlanPriceBook>(book);
  useEffect(() => { setLocalBook(book); }, [book]);
  const activeBook = onBookChange ? book : localBook;
  const pickBook = (next: PlanPriceBook) => {
    setLocalBook(next);
    onBookChange?.(next);
  };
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
  const howId = useId();
  const [howOpen, setHowOpen] = useState(false);
  // The plan a phone shows first: the one the page already makes the black commit, else the recommended card.
  const target = bandedPrimaryTarget(sales);
  const recommended = PLAN_FAMILY.find(plan => plan.id === target)?.id ?? PLAN_FAMILY.find(plan => CARD_COPY[plan.id].primary)?.id ?? PLAN_FAMILY[0].id;
  const [picked, setPicked] = useState<PlanFamilyId | null>(null);
  const shown = picked ?? recommended;
  const planIntroduction = `Every account starts with ${FREE_ALLOWANCE_EVERY_MONTH}. Plans add monthly referrals inside a band of referrer levels.`;
  return (
    <div className="mx-auto max-w-[1200px] px-5 py-2 gdesk:px-8 gdesk:py-12">
      {earlyBirdEnabled ? (
        <div className={`inline-flex flex-wrap items-center gap-2 rounded-full border border-g-hairline bg-g-surface px-3 py-1 text-g-badge font-medium text-g-ink-2${offerHighlight ? " max-gdesk:hidden" : ""}`}>
          <span className="rounded-g-control bg-g-ink px-1.5 py-0.5 font-g-mono text-[10px] font-semibold uppercase tracking-[0.06em] text-g-surface">Beta</span>
          <span>Early bird pricing — lock in founding rates while your membership stays active</span>
        </div>
      ) : null}
      {earlyBirdEnabled && offerHighlight ? (
        <section aria-label="Beta early bird offer" className="mt-4 rounded-2xl border border-g-ink bg-g-surface-sunken px-4 gdesk:px-5">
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
      <div className="mt-4 flex flex-col gap-4 min-[1024px]:flex-row min-[1024px]:items-end min-[1024px]:justify-between">
        <div>
          <h1 className="text-[28px] font-semibold leading-[1.05] tracking-[-0.03em] gdesk:text-[44px]">Choose your referrers.</h1>
          <p className="mt-3 max-w-[640px] text-g-body text-g-ink-2 max-gdesk:hidden">{planIntroduction}</p>
          {/* Phone explanations stay behind the existing disclosure so price and action fit above navigation. */}
          <button type="button" aria-expanded={howOpen} aria-controls={howId} onClick={() => setHowOpen(open => !open)} className="g-hit inline-flex font-semibold text-g-ink underline decoration-g-control-edge underline-offset-[3px] gdesk:hidden">How plans work</button>
        </div>
        <div role="tablist" aria-label="Currency" className="inline-flex w-fit shrink-0 items-center rounded-[10px] border border-g-control-edge bg-g-surface p-1">
          <button
            type="button"
            role="tab"
            aria-selected={activeBook === "INR"}
            onClick={() => pickBook("INR")}
            className={`h-9 rounded-[8px] px-3 text-g-small font-semibold transition-colors max-gdesk:h-10 ${activeBook === "INR" ? "bg-g-ink text-g-surface" : "text-g-ink-2 hover:text-g-ink"}`}
          >
            ₹ INR (India price)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeBook === "USD"}
            onClick={() => pickBook("USD")}
            className={`h-9 rounded-[8px] px-3 text-g-small font-semibold transition-colors max-gdesk:h-10 ${activeBook === "USD" ? "bg-g-ink text-g-surface" : "text-g-ink-2 hover:text-g-ink"}`}
          >
            $ USD (Global)
          </button>
        </div>
      </div>
      <div id={howId} data-testid="how-plans-work" className={howOpen ? "" : "max-gdesk:hidden"}>
        <p className="mt-2 text-g-small text-g-ink-2 gdesk:hidden">{planIntroduction}</p>
        <p className="mt-2 text-g-small text-g-ink-3">
          {activeBook === "INR"
            ? "Founding-member prices for India - set by your profile location, confirmed against your card's billing country at checkout."
            : "Founding-member global prices - set by your profile location, confirmed against your card's billing country at checkout."}
        </p>
        <p className="mt-2 max-w-[640px] text-g-small text-g-ink-3">Plan names say which referrers you can reach, not how senior you are.</p>
        <p className="mt-1 max-w-[640px] text-g-small text-g-ink-3">Reach sets who you can ask. It never changes your place in a queue.</p>
        <p className="mt-1 max-w-[640px] text-g-small text-g-ink-3">Bands overlap at Mid and Senior on purpose. The free allowance spans every level, Executive included.</p>
        <p className="mt-1 max-w-[640px] text-g-small text-g-ink-3">Counts are referral requests that reach a verified employee; they never promise or guarantee an accepted, submitted or completed referral.</p>
      </div>
      <OfferError sales={sales} />
      <fieldset className="mt-4 gdesk:hidden">
        <legend className="sr-only">Show plan</legend>
        <div className="grid grid-cols-3 rounded-[10px] border border-g-control-edge p-1">
          {PLAN_FAMILY.map(plan => (
            <label key={plan.id} className="relative">
              <input type="radio" name="plan-on-phone" value={plan.id} checked={shown === plan.id} onChange={() => setPicked(plan.id)} className="peer sr-only" />
              <span className="flex min-h-11 cursor-pointer items-center justify-center rounded-[8px] px-1 text-center text-g-badge font-semibold leading-tight text-g-ink-2 peer-checked:bg-g-ink peer-checked:text-g-surface peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2">{plan.label}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="mt-8 grid gap-4 max-gdesk:mt-3 gdesk:grid-cols-2 min-[1024px]:grid-cols-4">
        <FreePlanCard book={activeBook} />
        {PLAN_FAMILY.map(plan => <PlanCard key={plan.id} planId={plan.id} book={activeBook} sales={sales} phoneHidden={plan.id !== shown} earlyBirdEnabled={earlyBirdEnabled} />)}
      </div>
      <TopUpTable book={activeBook} />
      <BandedExtraReferrals sales={sales} primary={bandedPrimaryTarget(sales) === "referrals"} />
      <section aria-label="Founding-member terms" className="mt-12">
        <p className="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">Founding-member terms</p>
        <ul className="mt-3 max-w-[640px] space-y-1.5">
          <li className="text-g-small text-g-ink-2">Limited memberships per plan, counted as issued - a cancelled membership does not reopen its spot.</li>
          <li className="text-g-small text-g-ink-2">Your founding price stays while your membership stays continuously active{FOUNDING_TERMS.basePriceLock === "continuously_active" ? "" : " for the stated hold"}.</li>
          <li className="text-g-small text-g-ink-2">If payment lapses, the lock ends.</li>
        </ul>
      </section>
    </div>
  );
}
