// Goal credits bar ("NO SUBSCRIPTION NEEDED") and usage panel ("YOUR USAGE THIS
// CYCLE"), filled only from the signed-in account's own credit summary: the
// ledger block (shared/creditLedger.ts) and the open-ask slots. A part the
// server did not send is left out, never filled with a guess.
import { ArrowRight, Check, Coins, Gauge } from "lucide-react";
import { Link } from "wouter";
import { GoalButton } from "@/components/goal/GoalButton";
import { kitDate } from "./format";
import { CREDIT_PACKS_ON_SALE } from "@shared/planCatalog";
import { CREDIT_RULE_SHORT } from "@shared/moneyCopy";
import { hasActivePaidPlan, type CreditSummary } from "./planCatalog";

function creditCount(count: number): string {
  return `${count} credit${count === 1 ? "" : "s"}`;
}

/** Heading aside: the goal "credits · ADD CREDITS" pill with the real balance once signed in, the price of a credit before. */
export function CreditCta({ summary, creditPrice, href }: { summary: CreditSummary | null; creditPrice: string | null; href: string }) {
  // Packs are off sale: show the real balance, no purchase link.
  if (!CREDIT_PACKS_ON_SALE) return summary ? <div className="flex shrink-0 max-gdesk:w-full"><span className="inline-flex min-h-11 items-center gap-2 rounded-full border border-g-hairline bg-g-surface px-4 text-g-label text-g-ink"><Coins aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} /><span>{creditCount(summary.totalAvailable)}</span></span></div> : null;
  return <div className="flex shrink-0 max-gdesk:w-full"><Link href={href} className="g-hit inline-flex min-h-11 items-center gap-2 rounded-full border border-g-ink bg-g-surface px-4 text-g-label text-g-ink transition-colors hover:bg-g-surface-hover"><Coins aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} /><span>{summary ? creditCount(summary.totalAvailable) : creditPrice ? `${creditPrice} a credit` : "Credits"}</span><span className="rounded-full bg-g-ink px-2 py-0.5 text-g-badge font-semibold text-g-surface">Add credits</span></Link></div>;
}

export function CreditsSection({ summary, creditPrice, creditsHref }: { summary: CreditSummary | null; creditPrice: string | null; creditsHref: string }) {
  if (!CREDIT_PACKS_ON_SALE) return null;
  // D-063: no badge calls a referral request free; each ask a verified employee can see uses a credit (CREDIT_RULE).
  const costs = [["1 credit", "Each ask a verified employee can see"], [creditPrice ?? "Packs", "Each credit you buy"], ["Never", "Bought credits expire"]] as const;
  return <section className="mt-8 gdesk:mt-12" id="credits">
    <p className="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">NO SUBSCRIPTION NEEDED</p>
    <div className="mt-3 flex flex-col gap-4 rounded-2xl border border-g-hairline bg-g-surface p-4 gdesk:flex-row gdesk:items-center gdesk:gap-6 gdesk:p-6">
      <div className="flex min-w-0 items-center gap-3">
        <Coins aria-hidden="true" className="size-6 shrink-0 text-g-ink" strokeWidth={1.75} />
        <div className="min-w-0">{summary ? <><p className="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">YOUR BALANCE</p><p className="mt-0.5 text-[24px] font-semibold leading-tight text-g-ink">{summary.totalAvailable} <span className="text-g-meta font-medium text-g-ink-2">credit{summary.totalAvailable === 1 ? "" : "s"}</span></p></> : <><p className="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">PAY AS YOU GO</p><p className="mt-0.5 text-[24px] font-semibold leading-tight text-g-ink">{creditPrice ?? "Packs"} <span className="text-g-meta font-medium text-g-ink-2">{creditPrice ? "a credit" : "of credits"}</span></p></>}</div>
      </div>
      <ul className="grid min-w-0 flex-1 gap-1.5 gdesk:gap-2" aria-label="Credit costs">{costs.map(([badge, label]) => <li key={label} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-g-meta text-g-ink-2"><span className="inline-flex shrink-0 items-center rounded-full border border-g-hairline bg-g-surface-sunken px-2 py-0.5 text-g-badge font-semibold text-g-ink">{badge}</span>{label}</li>)}</ul>
      <GoalButton asChild variant="outline" className="shrink-0 max-gdesk:w-full"><Link href={creditsHref}>Add credits<ArrowRight aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} /></Link></GoalButton>
    </div>
    <p className="mt-3 flex items-start gap-2 text-g-meta text-g-ink-2"><Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-g-ink" strokeWidth={1.75} /><span>Each referral request uses 1 credit; {CREDIT_RULE_SHORT}. Credits you buy <b>never expire</b> and never affect referral access or queue position.</span></p>
  </section>;
}

type UsageStat = { label: string; value: string; hint: string; pct: number };

const percent = (part: number, whole: number) => (whole > 0 ? Math.min(100, Math.round((Math.max(0, part) / whole) * 100)) : 0);

/** The three usage cards, each only when the summary carries its source. */
export function usageStats(summary: CreditSummary): UsageStat[] {
  const stats: UsageStat[] = [];
  const { slots, ledger } = summary;
  if (slots) stats.push({ label: "Open referral slots used", value: slots.cap === null ? `${slots.open} open` : `${slots.open} of ${slots.cap}`, hint: "A slot frees when a request is answered or passed.", pct: slots.cap === null ? 0 : percent(slots.open, slots.cap) });
  if (ledger) {
    // Used this cycle out of everything held this cycle (what is left plus what was spent).
    const held = ledger.cycle.used + ledger.balance;
    const paid = hasActivePaidPlan(summary) && ledger.creditsPerMonth > 0;
    stats.push({ label: "Credits used", value: held > 0 ? `${ledger.cycle.used} of ${held}` : "0", hint: paid ? `Your plan adds ${ledger.creditsPerMonth} each cycle. Purchased credits never expire.` : ledger.welcome.granted ? "Includes your free welcome credits. Purchased credits never expire." : "Purchased credits never expire.", pct: percent(ledger.cycle.used, held) });
    const expiring = ledger.planCreditsExpiringSoon;
    const on = expiring ? kitDate(expiring.expiresAt) : null;
    stats.push({ label: "Plan credits expiring", value: String(expiring?.credits ?? 0), hint: expiring && on ? `They roll off on ${on}; plan credits are spent before purchased ones.` : "Shown 7 days before included credits roll off.", pct: expiring ? percent(expiring.credits, ledger.planCreditsRemaining) : 0 });
  }
  return stats;
}

export function UsagePanel({ summary }: { summary: CreditSummary }) {
  const stats = usageStats(summary);
  if (stats.length === 0) return null;
  return <section className="mt-8 gdesk:mt-12" aria-label="Your usage this cycle">
    <p className="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">YOUR USAGE THIS CYCLE</p>
    <div className="mt-3 grid gap-4 gdesk:grid-cols-3">
      {stats.map(stat => <article key={stat.label} className="flex flex-col rounded-2xl border border-g-hairline bg-g-surface p-4 gdesk:p-5">
        <Gauge aria-hidden="true" className="size-5 shrink-0 text-g-ink" strokeWidth={1.75} />
        <h3 className="mt-2 text-[24px] font-semibold leading-tight text-g-ink">{stat.value}</h3>
        <p className="mt-1 text-g-meta text-g-ink-2"><b className="font-semibold text-g-ink">{stat.label}.</b> {stat.hint}</p>
        <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-g-surface-sunken" role="meter" aria-valuenow={stat.pct} aria-valuemin={0} aria-valuemax={100} aria-label={stat.label}><span className="block h-full rounded-full bg-g-ink" style={{ width: `${stat.pct}%` }} /></div>
      </article>)}
    </div>
  </section>;
}
