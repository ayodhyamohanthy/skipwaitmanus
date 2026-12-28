// GO-LIVE-1 /plans purchase slice: the coverage block, the credit packs and
// the 30/90-day passes + Keep warm, all rendered from the live catalog and
// buying through the kit checkout endpoints. Prices and availability come from
// GET /api/plans/catalog; the server charges catalog amounts and refuses
// before any provider call when an item price is not on sale.
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import { ArrowRight, Check, Clock3, Crown, Pause } from "lucide-react";
import { z } from "zod";
import type { PlanCatalogResponse } from "@shared/billingCatalog";
import type { CatalogCurrency } from "@shared/planCatalog";
import { CREDIT_RULE_SHORT } from "@shared/moneyCopy";
import { GoalButton } from "@/components/goal/GoalButton";
import { useAuth } from "@/_core/auth";
import { openChargebeeCheckout } from "@/lib/chargebeeCheckout";
import { plansCatalogKeys } from "./plansCatalogApi";
import { catalogPackCards, catalogPassCards, type PackCardCopy, type PassCardCopy, type PassTerm } from "./planCatalog";
import type { PaidCatalogPlan } from "@shared/planCatalog";

export type Role = "job_seeker" | "referrer";

export type KitCheckout = {
  buying: string | null;
  failure: { key: string; message: string } | null;
  unavailable: ReadonlySet<string>;
  buyPack: (pack: PackCardCopy) => Promise<void>;
  buyPass: (card: PassCardCopy) => Promise<void>;
};

// RECOVERY-pending-local (28 Dec 2026): the pending record lives in localStorage, not sessionStorage. On 28 Dec a
// TEST buyer paid, the webhook never came, and the return screen said "still confirming" forever because the record
// was gone with the tab - so the recovery the screen exists for never ran. A closed tab, a reopened browser or a
// different device can no longer erase the only pointer to a checkout the buyer has already paid for. The record is
// small, carries no money and no secret, and is cleared the moment recovery settles it.
const PENDING_CHECKOUT_KEY = "skipwait.pending-chargebee-checkout";

export type PendingCheckout = { hostedPageId: string; role: Role; kind: "pack" | "plan" };

/**
 * The record as stored, from whichever store has it. localStorage is authoritative; sessionStorage is where every
 * record written before this change lives, so it is read only when localStorage is empty - and the value is moved
 * forward as it is read. Without that, the one cohort this change could fail is the cohort that was mid-checkout when
 * it shipped: their pointer would sit in a store nothing reads any more, and their paid checkout would stay pending.
 */
function readPendingRaw(): string | null {
  try {
    const current = window.localStorage.getItem(PENDING_CHECKOUT_KEY);
    if (current !== null) return current;
  } catch { /* storage optional */ }
  try {
    const legacy = window.sessionStorage.getItem(PENDING_CHECKOUT_KEY);
    if (legacy === null) return null;
    try { window.localStorage.setItem(PENDING_CHECKOUT_KEY, legacy); } catch { /* storage optional */ }
    window.sessionStorage.removeItem(PENDING_CHECKOUT_KEY);
    return legacy;
  } catch { return null; }
}

/** The checkout the pending-return screen reconciles if the webhook is late. */
export function readPendingCheckout(): PendingCheckout | null {
  try {
    const saved = JSON.parse(readPendingRaw() ?? "null");
    if (typeof saved?.hostedPageId !== "string" || saved.hostedPageId.length === 0) return null;
    if (saved.role !== "job_seeker" && saved.role !== "referrer") return null;
    return { hostedPageId: saved.hostedPageId, role: saved.role, kind: saved.kind === "plan" ? "plan" : "pack" };
  } catch {
    return null;
  }
}

export function clearPendingCheckout() {
  try { window.localStorage.removeItem(PENDING_CHECKOUT_KEY); } catch { /* storage optional */ }
  // The legacy location too: an older cached bundle in another tab still reads it, and a stale record there is what
  // would run the pass recovery against a page that was never a pass.
  try { window.sessionStorage.removeItem(PENDING_CHECKOUT_KEY); } catch { /* storage optional */ }
}

/** Buy flow for one pack or pass: sign-in first, then the server decides before any provider call. */
export function useKitCheckout(input: { role: Role; currency: CatalogCurrency; isSignedIn: boolean; getToken: () => Promise<string | null>; openSignIn: () => void }): KitCheckout {
  const queryClient = useQueryClient();
  const [buying, setBuying] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null);
  const [unavailable, setUnavailable] = useState<ReadonlySet<string>>(new Set());

  const billingCountry = input.currency === "INR" ? "IN" : "INTL";

  const start = async (key: string, url: string, body: Record<string, unknown>, kind: "pack" | "plan"): Promise<void> => {
    if (!input.isSignedIn) { input.openSignIn(); return; }
    setBuying(key);
    setFailure(null);
    try {
      const token = await input.getToken();
      const response = await fetch(url, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
      const payload = await response.json().catch(() => ({})) as { error?: string; code?: string; checkoutUrl?: string; hostedPageId?: string };
      if (response.ok && typeof payload.checkoutUrl === "string") {
        // The pending-return screen reconciles this checkout if the webhook is late.
        try { window.localStorage.setItem(PENDING_CHECKOUT_KEY, JSON.stringify({ hostedPageId: payload.hostedPageId ?? "", role: input.role, kind })); } catch { /* storage optional */ }
        // The new record supersedes any legacy one; leaving it behind lets a cached bundle reconcile the wrong page.
        try { window.sessionStorage.removeItem(PENDING_CHECKOUT_KEY); } catch { /* storage optional */ }
        openChargebeeCheckout(payload.checkoutUrl);
        return;
      }
      if (response.status === 409) {
        // Not on sale any more: disable the button and refresh the live catalog.
        setUnavailable(current => new Set(current).add(key));
        void queryClient.invalidateQueries({ queryKey: plansCatalogKeys.catalog });
        setFailure({ key, message: payload.error ?? "That is not on sale yet. Nothing has been charged." });
        return;
      }
      if (response.status === 503) {
        setFailure({ key, message: "Billing is temporarily offline. Nothing is charged. Try again in a moment." });
        return;
      }
      setFailure({ key, message: payload.error ?? "We could not start checkout. Nothing has been charged." });
    } catch {
      setFailure({ key, message: "We could not start checkout. Check your connection and try again. Nothing has been charged." });
    } finally {
      setBuying(null);
    }
  };

  return {
    buying,
    failure,
    unavailable,
    buyPack: pack => start(`pack:${pack.id}`, "/api/chargebee/checkout", { packId: pack.id, billingCountry, role: input.role }, "pack"),
    buyPass: card => start(`plan:${card.id}:${card.interval}`, "/api/chargebee/subscription-checkout", { planId: card.id, interval: card.interval, currency: input.currency, billingCountry, role: input.role }, "plan"),
  };
}

const CARD_GRID = "mt-4 grid gap-4 gdesk:grid-cols-[repeat(auto-fit,minmax(220px,1fr))]";

/** Credit packs for the catalog's currency; prices and availability are the server's answers. */
export function PacksSection({ catalog, checkout }: { catalog: PlanCatalogResponse; checkout: KitCheckout }) {
  const packs = catalogPackCards(catalog);
  if (packs.length === 0) return null;
  return <section className="mt-8 gdesk:mt-12" id="packs" aria-label="Credit packs">
    <p className="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">CREDIT PACKS</p>
    <h2 className="mt-2 text-[24px] font-semibold leading-tight tracking-[-0.02em] text-g-ink gdesk:text-[28px]">Add credits that never expire.</h2>
    <p className="mt-2 max-w-[720px] text-[14px] leading-5 text-g-ink-2">Pay once per pack. Each referral request a verified employee can see uses 1 credit; {CREDIT_RULE_SHORT}.</p>
    <div className={CARD_GRID}>
      {packs.map(pack => {
        const key = `pack:${pack.id}`;
        return <article key={pack.id} data-featured={pack.recommended ? "true" : undefined} className={`flex flex-col rounded-2xl bg-g-surface p-4 gdesk:p-6 ${pack.recommended ? "border-2 border-g-ink" : "border border-g-hairline"}`}>
          {pack.recommended ? <span className="mb-2 inline-flex w-fit items-center gap-1.5 rounded-full bg-g-ink px-2.5 py-0.5 text-g-badge font-semibold text-g-surface"><Crown aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />Best value</span> : null}
          <h3 className="text-[20px] font-semibold leading-tight text-g-ink">{pack.credits} credits</h3>
          <div className="mt-3 flex items-baseline gap-2"><strong className="text-[32px] font-semibold leading-none tracking-[-0.02em] text-g-ink">{pack.price}</strong><span className="text-g-badge text-g-ink-3">one time</span></div>
          <ul className="mt-4 flex-1 space-y-1.5 border-t border-g-hairline pt-4"><li className="flex items-start gap-2 text-g-meta text-g-ink-2"><Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-g-ink" strokeWidth={1.75} />{pack.credits} private referral requests a verified employee can see</li><li className="flex items-start gap-2 text-g-meta text-g-ink-2"><Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-g-ink" strokeWidth={1.75} />Credits never expire</li></ul>
          <div className="mt-auto pt-5"><PackBuy pack={pack} itemKey={key} checkout={checkout} /></div>
        </article>;
      })}
    </div>
  </section>;
}

function PackBuy({ pack, itemKey, checkout }: { pack: PackCardCopy; itemKey: string; checkout: KitCheckout }) {
  const unavailable = checkout.unavailable.has(itemKey);
  const blocked = !pack.available || unavailable;
  const buying = checkout.buying === itemKey;
  const busyElsewhere = checkout.buying !== null && !buying;
  return <div className="grid gap-2">
    <GoalButton
      variant="outline"
      className="w-full"
      busy={buying}
      disabledReason={blocked ? "Not on sale yet." : busyElsewhere ? "Another checkout is already opening." : undefined}
      onClick={() => void checkout.buyPack(pack)}
    >{blocked ? "Not on sale yet" : buying ? "Opening secure checkout…" : pack.firstPack ? "Start with this pack" : "Buy pack"}</GoalButton>
    {checkout.failure?.key === itemKey ? <p role="alert" className="text-g-meta text-destructive">{checkout.failure.message}</p> : null}
  </div>;
}

/** The 30/90-day passes plus Keep warm by the year; Concierge stays by application. */
export function PassesSection({ catalog, activePlan, checkout }: { catalog: PlanCatalogResponse; activePlan: PaidCatalogPlan | null; checkout: KitCheckout }) {
  const [term, setTerm] = useState<PassTerm>("30d");
  const cards = catalogPassCards(catalog, term, activePlan);
  if (cards.length === 0 || !cards.some(card => card.available)) return null;
  return <section className="mt-8 gdesk:mt-12" aria-label="Passes and yearly plans">
    <p className="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">PASSES &amp; YEARLY</p>
    <div className="mt-2 flex flex-col gap-4 min-[900px]:flex-row min-[900px]:items-end min-[900px]:justify-between">
      <div className="min-w-0">
        <h2 className="text-[24px] font-semibold leading-tight tracking-[-0.02em] text-g-ink gdesk:text-[28px]">More help, for exactly as long as you need.</h2>
        <p className="mt-2 max-w-[720px] text-[14px] leading-5 text-g-ink-2">Every pass is paid once and never renews by itself. You can switch or level up anytime; a pass simply ends when its days are over.</p>
      </div>
      <div role="group" aria-label="Pass length" className="inline-flex w-fit shrink-0 items-center rounded-[10px] border border-g-control-edge bg-g-surface p-1">
        {(["30d", "90d"] as const).map(value => <button key={value} type="button" aria-pressed={term === value} onClick={() => setTerm(value)} className={`h-9 rounded-[8px] px-3 text-g-label font-semibold transition-colors max-gdesk:h-10 ${term === value ? "bg-g-ink text-g-surface" : "text-g-ink-2 hover:text-g-ink"}`}>{value === "30d" ? "30 days" : "90 days"}</button>)}
      </div>
    </div>
    <div className={CARD_GRID}>
      {cards.map(card => {
        const key = `plan:${card.id}:${card.interval}`;
        const isActive = activePlan !== null && card.id === activePlan.id;
        const featured = isActive || card.recommended;
        return <article key={`${card.id}-${card.interval}`} data-featured={featured ? "true" : undefined} className={`flex flex-col rounded-2xl bg-g-surface p-4 gdesk:p-6 ${featured ? "border-2 border-g-ink" : "border border-g-hairline"}`}>
          {isActive ? <span className="mb-2 inline-flex w-fit items-center gap-1.5 rounded-full bg-g-ink px-2.5 py-0.5 text-g-badge font-semibold text-g-surface"><Crown aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />Your plan</span> : card.recommended ? <span className="mb-2 inline-flex w-fit items-center rounded-full border border-g-hairline bg-g-surface-sunken px-2.5 py-0.5 text-g-badge font-semibold text-g-ink">Popular</span> : null}
          <h3 className="text-[20px] font-semibold leading-tight text-g-ink">{card.displayName}</h3>
          <p className="mt-1 text-g-meta text-g-ink-2">{card.tagline}</p>
          <div className="mt-3 flex items-baseline gap-2"><strong className="text-[32px] font-semibold leading-none tracking-[-0.02em] text-g-ink">{card.price}</strong><span className="text-g-badge text-g-ink-3">{card.per}</span></div>
          <ul className="mt-4 flex-1 space-y-1.5 border-t border-g-hairline pt-4">{card.features.map(feature => <li key={feature} className="flex items-start gap-2 text-g-meta text-g-ink-2"><Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-g-ink" strokeWidth={1.75} />{feature}</li>)}</ul>
          <div className="mt-auto pt-5">
            {card.byApplication
              ? <GoalButton asChild variant="outline" className="w-full"><Link href="/support">Request application<ArrowRight aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} /></Link></GoalButton>
              : isActive
                ? <p role="status" className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-g-control border border-g-ink bg-g-surface px-4 text-g-label font-semibold text-g-ink"><Check aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />Your current plan</p>
                : !card.buyable
                  ? <p role="status" className="text-g-meta text-g-ink-2">Included in your current plan.</p>
                  : <PassBuy card={card} itemKey={key} checkout={checkout} />}
          </div>
        </article>;
      })}
    </div>
  </section>;
}

function PassBuy({ card, itemKey, checkout }: { card: PassCardCopy; itemKey: string; checkout: KitCheckout }) {
  const unavailable = checkout.unavailable.has(itemKey);
  const blocked = !card.available || unavailable;
  const buying = checkout.buying === itemKey;
  const busyElsewhere = checkout.buying !== null && !buying;
  return <div className="grid gap-2">
    <GoalButton
      variant="outline"
      className="w-full"
      busy={buying}
      disabledReason={blocked ? "Not on sale yet." : busyElsewhere ? "Another checkout is already opening." : undefined}
      onClick={() => void checkout.buyPass(card)}
    >{blocked ? "Not on sale yet" : buying ? "Opening secure checkout…" : `Get ${card.displayName}`}</GoalButton>
    {checkout.failure?.key === itemKey ? <p role="alert" className="text-g-meta text-destructive">{checkout.failure.message}</p> : null}
  </div>;
}

// --- Coverage block -----------------------------------------------------------

const mineAskSchema = z.object({
  requests: z.array(z.looseObject({
    id: z.number(),
    companyDomain: z.string().optional(),
    companyName: z.string().nullish(),
    status: z.string().optional(),
    waitingForCoverage: z.boolean().nullish(),
    queueStatus: z.enum(["available_for_review", "waiting_for_coverage", "held_for_credit"]).nullish(),
  })),
});

type CoverageRow = { key: string; name: string; mark: string; state: "visible" | "waiting" | "held" };

const COVERAGE_COPY: Record<CoverageRow["state"], string> = {
  visible: "A verified employee can see this referral request.",
  waiting: "Waits at no cost until a verified employee is available.",
  held: "On hold until you add a credit.",
};

const rowIcon = (state: CoverageRow["state"]) => state === "visible" ? <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-g-ink" strokeWidth={1.75} /> : state === "held" ? <Pause aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-g-ink-2" strokeWidth={1.75} /> : <Clock3 aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-g-ink-3" strokeWidth={1.75} />;

/** The server's own word on one pending request; null when it said nothing we can read (the row is left out, never guessed). */
function coverageStateOf(ask: { waitingForCoverage?: boolean | null; queueStatus?: "available_for_review" | "waiting_for_coverage" | "held_for_credit" | null }): CoverageRow["state"] | null {
  if (ask.queueStatus === "held_for_credit") return "held";
  if (ask.queueStatus === "available_for_review") return "visible";
  if (ask.queueStatus === "waiting_for_coverage" || ask.waitingForCoverage === true) return "waiting";
  // Not waiting for coverage: the server already made it visible to a verified employee (D-034).
  if (ask.waitingForCoverage === false) return "visible";
  return null;
}

/**
 * Where the seeker's own pending asks stand: visible to a verified employee,
 * waiting at no cost, or held for a credit. Read only from the seeker's own
 * requests (D-174 public-payload, D-176): no directory company is listed and
 * no availability is read. Hidden when the seeker has no pending ask.
 */
export function CoverageBlock({ isSignedIn, getToken }: { isSignedIn: boolean; getToken: () => Promise<string | null> }) {
  const mine = useQuery({
    queryKey: ["plans-coverage", "mine"],
    enabled: isSignedIn,
    staleTime: 30_000,
    queryFn: async () => {
      const token = await getToken();
      const response = await fetch("/api/company-referrals/mine", { credentials: "include", headers: token ? { Authorization: `Bearer ${token}` } : {} });
      if (!response.ok) throw new Error("mine");
      return mineAskSchema.parse(await response.json());
    },
  });

  if (!isSignedIn || !mine.data) return null;

  const rows: CoverageRow[] = [];
  for (const ask of mine.data.requests) {
    if (rows.length >= 5) break;
    if (ask.status && ask.status !== "pending") continue;
    const state = coverageStateOf(ask);
    if (state === null) continue;
    const domain = (ask.companyDomain ?? "").toLowerCase();
    const name = ask.companyName?.trim() || domain;
    rows.push({ key: `ask-${ask.id}`, name, mark: (name.charAt(0) || "?").toUpperCase(), state });
  }
  if (rows.length === 0) return null;

  return <section className="mt-8 gdesk:mt-12" aria-label="Where your referral requests stand">
    <p className="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">COVERAGE</p>
    <h2 className="mt-2 text-[24px] font-semibold leading-tight tracking-[-0.02em] text-g-ink gdesk:text-[28px]">Where your referral requests stand.</h2>
    <ul className="mt-3 grid gap-2">
      {rows.map(row => <li key={row.key} className="flex items-start gap-3 rounded-g-tile border border-g-hairline bg-g-surface p-3">
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-g-surface-sunken text-g-badge font-semibold text-g-ink">{row.mark}</span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-g-label text-g-ink">{row.name}</p>
          <p className="mt-1 flex items-start gap-1.5 text-g-meta text-g-ink-2">{rowIcon(row.state)}<span>{COVERAGE_COPY[row.state]}</span></p>
        </div>
      </li>)}
    </ul>
  </section>;
}
