// The released goal /for-companies page (D-048-p3-for-companies; employer packet).
//
// Rules this page keeps (packet §4):
// - Every price claim is sourced: plans and labels come from
//   components/employer/employerPlans.ts (read-only), never retyped. The
//   removed $199/mo programme (D-133) and the unbuilt Oct 25 company plans
//   are never sold or promised here.
// - Employer wording (§4 rule 1a, D-153/D-173/D-180): no "credit"/"credits"
//   and no noun "ask"/"asks". Employers never buy referrals (D-006, D-040);
//   the only paid placement is a labeled Featured listing.
// - D-040 fairness: no outcome promise. §2.17 (D-323): the page names no
//   employer and shows no brand list; a neutral note explains that public
//   company pages are not an endorsement or partnership.
// - One black commit: the demo request, which opens an email to the team and
//   submits nothing silently (no demo backend exists yet).
import { ArrowRight, Check } from "lucide-react";
import { type FormEvent, useState } from "react";
import { GoalStaticFrame } from "@/components/goal/GoalStaticFrame";
import { GoalButton, GoalField, GoalNextStep } from "@/components/goal";
import { staticSignInHref } from "@/lib/staticSignInHref";
import { EMPLOYER_PLANS, employerPlanPriceLabel } from "@/components/employer/employerPlans";
import { REFERRERS_NEVER_PAID } from "@shared/moneyCopy";
import { useGoalPageTitle } from "@/pages/goal/pageTitle";

export const GOAL_PAGE = { goalLine: "Hire through people who know the work." } as const;

const TEAM_SIZES = ["1–200", "201–2,000", "2,000+"] as const;

/** Prepare the email in the visitor's mail app; this page sends nothing. */
export function goalDemoMailto({ email, company, teamSize }: { email: string; company: string; teamSize: string }) {
  const name = company.trim();
  const subject = `Demo request${name ? ` — ${name}` : ""}`;
  const body = `Hi skipwait.me team,\n\nWe'd like a 20-minute demo for ${name || "our company"} (team size ${teamSize}).\n\nContact: ${email.trim()}\n\nThanks!`;
  return `mailto:hello@skipwait.me?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

// Claims the product backs today (carried from the kit page's reviewed copy).
const BENEFITS = [
  { title: "Referrals from people who know the work", text: "Employees choose who to refer. You get context, not cold applications." },
  { title: "Private by default", text: "Candidate names and resumes stay hidden until a verified employee accepts." },
  { title: "Your team stays in control", text: "Passing is private and always okay. Nobody is ranked or pressured." },
] as const;

const FAIR = [
  REFERRERS_NEVER_PAID,
  "Employers never buy referrals or a ranking of candidates.",
  "The only paid placement is a labeled Featured listing.",
  "Employees can decline without pressure.",
] as const;

const INPUT = "h-(--g-control-h) max-gdesk:h-12 w-full border border-g-hairline bg-g-surface px-3 text-g-small text-g-ink";

// Second pass (live first-paint leg at 375x667 and 360x640): the remaining lifts collapse the taller phone's
// spacing by the published consent band (--sw-consent-height) too — the column's top gap, the heading and body
// line-heights toward their readable minimum, the form/field gaps and labels, and the column's top spacing.
// Every class is range-gated to 360-640px phones so a 320px phone keeps today's layout (commit below the fold,
// never under the card) and desktop is untouched; each expression resolves to today's value at a 0px band, so a
// stored consent choice leaves the layout exactly as it was.
const COL_MT_BAND = "[@media(min-width:360px)_and_(max-width:640px)]:mt-[calc(-1*min(2rem,var(--sw-consent-height,0px)))]";
const COL_GAP_BAND = "[@media(min-width:360px)_and_(max-width:640px)]:gap-[max(0px,calc(1.5rem-var(--sw-consent-height,0px)))]";
const H1_MT_BAND = "[@media(min-width:360px)_and_(max-width:640px)]:mt-[max(0px,calc(0.25rem-var(--sw-consent-height,0px)))]";
const H1_LEAD_BAND = "[@media(min-width:360px)_and_(max-width:640px)]:leading-[max(1.25rem,calc(1.75rem-var(--sw-consent-height,0px)))]";
const HERO_P_MT_BAND = "[@media(min-width:360px)_and_(max-width:640px)]:mt-[max(0px,calc(0.5rem-var(--sw-consent-height,0px)))]";
const HERO_P_LEAD_BAND = "[@media(min-width:360px)_and_(max-width:640px)]:leading-[max(1rem,calc(1.25rem-var(--sw-consent-height,0px)))]";
const NEXT_H2_LEAD_BAND = "[@media(min-width:360px)_and_(max-width:640px)]:[&>section>h2]:leading-[max(1.25rem,calc(1.75rem-var(--sw-consent-height,0px)))]";
const NEXT_REASON_LEAD_BAND = "[@media(min-width:360px)_and_(max-width:640px)]:[&>section>p:first-of-type]:leading-[max(1rem,calc(1.25rem-var(--sw-consent-height,0px)))]";
const FIELD_GAP_BAND = "[@media(min-width:360px)_and_(max-width:640px)]:[&_[data-testid=goal-field]]:gap-[max(0px,calc(0.5rem-var(--sw-consent-height,0px)))]";
const LABEL_LEAD_BAND = "[@media(min-width:360px)_and_(max-width:640px)]:[&_[data-testid=goal-field]>label]:leading-[max(1rem,calc(1.25rem-var(--sw-consent-height,0px)))]";
const FORM_MT_BAND = "[@media(min-width:360px)_and_(max-width:640px)]:mt-[max(0px,calc(1rem-var(--sw-consent-height,0px)))]";
const FORM_GAP_BAND = "[@media(min-width:360px)_and_(max-width:640px)]:gap-[max(0px,calc(0.75rem-var(--sw-consent-height,0px)))]";

function CompanyPagesNote() {
  return (
    <section aria-labelledby="goal-for-companies-company-pages" className="border border-g-hairline bg-g-surface p-5">
      <h2 id="goal-for-companies-company-pages" className="text-g-label text-g-ink">Company pages</h2>
      <p className="mt-2 max-w-xl text-g-meta text-g-ink-2">SkipWait has public pages for companies, built from public information such as careers pages and job listings. A page does not mean the company works with SkipWait, and it is not an endorsement: employees verify with their own work email, choose whether to refer, and can always decline.</p>
    </section>
  );
}

function Plans() {
  return (
    <section aria-labelledby="goal-for-companies-plans" className="grid gap-3">
      <h2 id="goal-for-companies-plans" className="text-g-label text-g-ink">Employer plans</h2>
      <div className="grid gap-3 gdesk:grid-cols-2">
        {EMPLOYER_PLANS.map(plan => (
          <article key={plan.id} className="border border-g-hairline bg-g-surface p-5">
            <h3 className="text-g-label text-g-ink">{plan.name}</h3>
            <p className="mt-1 font-g-mono text-g-heading text-g-ink">{employerPlanPriceLabel(plan.price)}</p>
            <p className="mt-2 text-g-meta text-g-ink-2">{plan.detail}</p>
          </article>
        ))}
      </div>
      <p className="text-g-meta text-g-ink-3">Every plan starts with a conversation; there is no self-serve checkout yet.</p>
    </section>
  );
}

/**
 * EMPLOYER-self-serve-door: this page used to offer one way in, a demo request
 * that opens the visitor's mail app. An employer ready to post today had no
 * self-serve door at all, although /employer has existed and been live. This is
 * a quiet link, not a second black commit: the demo request stays the page's
 * single primary action (goal page contract).
 */
function SelfServeDoor() {
  return (
    <section aria-labelledby="goal-for-companies-self-serve" className="border border-g-hairline bg-g-surface p-5">
      <h2 id="goal-for-companies-self-serve" className="text-g-label text-g-ink">Ready to post a role?</h2>
      <p className="mt-2 max-w-xl text-g-meta text-g-ink-2">
        <a href="/employer" className="font-medium text-g-ink underline decoration-g-control-edge underline-offset-[3px]">Open an employer account</a>{" "}
        and post an urgent role. Sponsoring it afterwards is optional and always labeled as a paid placement.
      </p>
    </section>
  );
}

function DemoRequest() {
  const [email, setEmail] = useState("");
  const [company, setCompany] = useState("");
  const [teamSize, setTeamSize] = useState<string>(TEAM_SIZES[0]);
  const claimOn = import.meta.env.VITE_COMPANY_CLAIM === "true";
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    window.open(goalDemoMailto({ email, company, teamSize }), "_self");
  };
  return (
    <div className={`max-gdesk:scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))] max-gdesk:[&>section]:pt-[max(0px,calc(1rem-var(--sw-consent-height,0px)))] max-gdesk:[&>section>p:first-of-type]:mt-[max(0px,calc(0.5rem-var(--sw-consent-height,0px)))] ${NEXT_H2_LEAD_BAND} ${NEXT_REASON_LEAD_BAND} ${FIELD_GAP_BAND} ${LABEL_LEAD_BAND}`}>
      <GoalNextStep reason="Book a 20-minute demo. This opens your email app addressed to our team; nothing is sent until you send it.">
        <form id="demo" onSubmit={submit} aria-label="Book a demo" className={`mt-4 grid gap-3 ${FORM_MT_BAND} ${FORM_GAP_BAND}`}>
          <GoalField label="Work email" htmlFor="goal-for-companies-email">
            <input id="goal-for-companies-email" type="email" required value={email} onChange={event => setEmail(event.target.value)} placeholder="you@company.com" className={INPUT} />
          </GoalField>
          <GoalField label="Company" htmlFor="goal-for-companies-company">
            <input id="goal-for-companies-company" required value={company} onChange={event => setCompany(event.target.value)} placeholder="Company name" className={INPUT} />
          </GoalField>
          <GoalField label="Team size" htmlFor="goal-for-companies-size">
            <select id="goal-for-companies-size" value={teamSize} onChange={event => setTeamSize(event.target.value)} className={INPUT}>
              {TEAM_SIZES.map(size => <option key={size} value={size}>{size}</option>)}
            </select>
          </GoalField>
          <GoalButton type="submit" variant="primary" touch="large" className="w-full gdesk:w-auto max-gdesk:scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]">Request a demo <ArrowRight className="size-4" strokeWidth={1.75} /></GoalButton>
        </form>
        {claimOn ? (
          <p className="mt-3 text-g-meta text-g-ink-2">
            Already work there? <a href="/company/claim" className="font-medium text-g-ink underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink">Claim your company page</a>
          </p>
        ) : null}
      </GoalNextStep>
    </div>
  );
}

export default function GoalForCompanies() {
  useGoalPageTitle("forCompanies");
  return (
    <div data-goal-page="for-companies">
      <GoalStaticFrame signInHref={staticSignInHref("/for-companies")}>
        {/* EMPLOYER-for-companies-consent-band: on a first-visit phone the pinned consent card sat over the page's
            one commit ("Request a demo") at 390x844 on first paint (33 of 48 px) and after
            scrollIntoView({block:"nearest"}) at 375x667, 360x640 and 320x568 (all 48 px). The hero's and the
            next-step block's phone spacing collapses by the published band (--sw-consent-height) to lift the commit
            clear on first load, and the column pays the band as its phone bottom reserve; a stored choice (0px band)
            leaves today's spacing exactly. */}
        <div className={`grid gap-6 max-gdesk:pb-[var(--sw-consent-height,0px)] ${COL_MT_BAND} ${COL_GAP_BAND}`}>
          <section className="border border-g-hairline bg-g-surface p-5 gdesk:p-6 max-gdesk:pt-[max(0px,calc(1.25rem-var(--sw-consent-height,0px)))] max-gdesk:pb-[max(0px,calc(1.25rem-var(--sw-consent-height,0px)))]">
            <p className="text-g-meta text-g-ink-3">For employers</p>
            <h1 className={`mt-1 text-g-heading text-g-ink ${H1_MT_BAND} ${H1_LEAD_BAND}`}>{GOAL_PAGE.goalLine}</h1>
            <p className={`mt-2 max-w-xl text-g-meta text-g-ink-2 ${HERO_P_MT_BAND} ${HERO_P_LEAD_BAND}`}>Employees verify with their own work email and choose who to refer. You get referrals with context, and your team stays in control.</p>
          </section>
          <DemoRequest />
          <SelfServeDoor />
          <CompanyPagesNote />
          <section aria-labelledby="goal-for-companies-benefits" className="grid gap-3">
            <h2 id="goal-for-companies-benefits" className="text-g-label text-g-ink">What you get</h2>
            <div className="grid gap-3 gdesk:grid-cols-3">
              {BENEFITS.map(item => (
                <article key={item.title} className="border border-g-hairline bg-g-surface p-5">
                  <h3 className="text-g-label text-g-ink">{item.title}</h3>
                  <p className="mt-2 text-g-meta text-g-ink-2">{item.text}</p>
                </article>
              ))}
            </div>
          </section>
          <section aria-label="Fair hiring commitments" className="border border-g-hairline bg-g-surface p-5">
            <ul className="grid gap-2">
              {FAIR.map(text => (
                <li key={text} className="flex items-start gap-2 text-g-small text-g-ink"><Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-g-ink-2" strokeWidth={1.75} />{text}</li>
              ))}
            </ul>
          </section>
          <Plans />
        </div>
      </GoalStaticFrame>
    </div>
  );
}
