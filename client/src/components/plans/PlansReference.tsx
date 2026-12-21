// Goal lower /plans sections: the fairness band, the referrers-free band and
// straight answers. D-067 removed the Pro/Max compare table with the plans.
import { ArrowRight, Check, Plus, ShieldCheck, Sparkles } from "lucide-react";
import { Link } from "wouter";
import { GoalButton } from "@/components/goal/GoalButton";
import { fairnessRules, planFaqs } from "./planCatalog";

export function FairBand() {
  return <section className="mt-8 rounded-2xl border border-g-hairline bg-g-surface-sunken p-4 gdesk:mt-12 gdesk:p-6" aria-label="Fairness promise">
    <div className="flex items-start gap-3">
      <ShieldCheck aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-g-ink" strokeWidth={1.75} />
      <ul className="grid gap-2 gdesk:grid-cols-2 gdesk:gap-x-8">{fairnessRules.map(rule => <li key={rule} className="flex items-start gap-2 text-g-meta text-g-ink-2"><Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-g-ink" strokeWidth={1.75} />{rule}</li>)}</ul>
    </div>
  </section>;
}

export function PlansReference() {
  return <>
    <section className="mt-8 flex flex-col gap-4 rounded-2xl border border-g-hairline bg-g-surface p-4 gdesk:mt-12 gdesk:flex-row gdesk:items-center gdesk:justify-between gdesk:p-6">
      <div className="flex items-start gap-3">
        <Sparkles aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-g-ink" strokeWidth={1.75} />
        <div className="min-w-0">
          <h2 className="text-g-heading text-g-ink">Referrers: never charged, never paid.</h2>
          <p className="mt-1 text-[14px] leading-5 text-g-ink-2">Open your door, keep your capacity and build a verified impact record. Referrers never pay to review requests.</p>
        </div>
      </div>
      <GoalButton asChild variant="outline" className="shrink-0 max-gdesk:w-full"><Link href="/referrer">Referrer workspace <ArrowRight aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} /></Link></GoalButton>
    </section>

    <section className="mt-8 gdesk:mt-12">
      <p className="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">QUESTIONS</p>
      <h2 className="mt-2 text-[24px] font-semibold leading-tight tracking-[-0.02em] text-g-ink gdesk:text-[28px]">Straight answers</h2>
      <div className="mt-3 border-y border-g-hairline">
        {planFaqs().map(([question, answer]) => <details key={question} className="border-t border-g-hairline first:border-t-0">
          <summary className="g-hit flex min-h-11 cursor-pointer list-none items-center justify-between gap-4 py-3 text-g-label font-semibold text-g-ink [&::-webkit-details-marker]:hidden">{question}<Plus aria-hidden="true" className="size-4 shrink-0 text-g-ink-3" strokeWidth={1.75} /></summary>
          <p className="pb-3 pr-8 text-[14px] leading-5 text-g-ink-2">{answer}</p>
        </details>)}
      </div>
    </section>

    <p className="mt-6 flex flex-wrap gap-x-4 gap-y-1 text-g-meta text-g-ink-2"><Link href="/refunds" className="g-hit inline-flex items-center underline decoration-g-control-edge underline-offset-4 hover:text-g-ink hover:decoration-g-ink">Refund &amp; cancellation policy</Link><Link href="/for-companies" className="g-hit inline-flex items-center underline decoration-g-control-edge underline-offset-4 hover:text-g-ink hover:decoration-g-ink">Hiring? See skipwait.me for companies</Link></p>
  </>;
}
