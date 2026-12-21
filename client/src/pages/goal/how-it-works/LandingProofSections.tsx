// MOBILE-landing-choice (D-414 rule 5): the landing's proof sections and footer, moved here unchanged
// from GoalLandingV9 so the desktop landing and /how-it-works render the same words, figures and
// sources from one place. Moving them changed no markup, class or copy.
import { Link } from "wouter";
import { useLandingContent } from "@/lib/landingLocale";
import { GoalVerifiedMark } from "@/components/goal/GoalVerifiedMark";
import { LandingFaq } from "../home/LandingFaq";
import { AskCardArt, COST_COPY, FAIR_RULES, FOOTER_COLS, Kicker, Reveal } from "../../GoalLanding";
import { GOAL_LANDING_COMPARE_COLUMN, GOAL_LANDING_COMPARE_H2, GOAL_LANDING_COMPARE_ROWS, GOAL_LANDING_EMPLOYEE_H2, GOAL_LANDING_EMPLOYEE_LEAD, GOAL_LANDING_FAIR_H2, GOAL_LANDING_FIGURES_HREF, GOAL_LANDING_FOOTER_BLURB, GOAL_LANDING_QUOTE, GOAL_LANDING_QUOTE_LEAD, GOAL_LANDING_QUOTE_REST, GOAL_LANDING_STEPS_H2, GOAL_LANDING_TRUST_H2_PARTS, goalLandingSteps, goalLandingTrust } from "@shared/landingContent";

const V9_STEPS = goalLandingSteps(COST_COPY);
const V9_TRUST = goalLandingTrust(COST_COPY);

/** Mass applying vs a referral (with the Jobvite figures and source), how it goes, the honest deal, trust, employees, fair rules. */
export function LandingProofSections() {
  return (
    <>
      {/* Mass applying vs a referral - designer final copy list (main
          18:24, owner shipped C1 phonemsg-01M5F815M7QD4MZRPGH858XGPG).
          Figures from the linked Jobvite page (verified verbatim there). */}
      <section className="border-b border-g-hairline">
        <div className="mx-auto max-w-[1120px] px-5 py-14 gdesk:px-8 gdesk:py-24">
          <Reveal>
            <Kicker>Why not just apply?</Kicker>
            <h2 className="mt-4 text-[32px] font-semibold leading-[1.05] tracking-[-0.03em] gdesk:text-[44px]">{GOAL_LANDING_COMPARE_H2}</h2>
          </Reveal>
          <div className="mt-10">
            <div className="hidden grid-cols-[140px_1fr_1fr] gap-6 pb-3 gdesk:grid" aria-hidden="true">
              <span />
              <span className="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">Mass applying</span>
              <span className="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">{GOAL_LANDING_COMPARE_COLUMN}</span>
            </div>
            {GOAL_LANDING_COMPARE_ROWS.map(([label, mass, referral]) => (
              <Reveal key={label} className="border-t border-g-hairline py-5">
                <div className="grid gap-3 gdesk:grid-cols-[140px_1fr_1fr] gdesk:gap-6">
                  <span className="font-g-mono text-[13px] text-g-ink-3">{label}</span>
                  <p className="text-g-small leading-[1.6] text-g-ink-2"><span className="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3 gdesk:hidden">Mass applying: </span>{mass}</p>
                  <p className="text-g-small font-semibold leading-[1.6]"><span className="font-g-mono text-[11px] font-medium uppercase tracking-[0.14em] text-g-ink-3 gdesk:hidden">Referral: </span>{referral}</p>
                </div>
              </Reveal>
            ))}
          </div>
          <Reveal className="mt-10">
            <p className="font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">The wait, to scale</p>
            <div className="mt-4 space-y-3">
              <div>
                <div className="h-3 rounded-full bg-g-hairline" style={{ width: "100%" }} />
                <p className="mt-1.5 font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">39-55 days - job boards &amp; career sites</p>
              </div>
              <div>
                <div className="h-3 rounded-full bg-g-ink" style={{ width: "52.7%" }} />
                <p className="mt-1.5 font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink">About 29 days - referred candidates</p>
              </div>
            </div>
          </Reveal>
          <Reveal>
            <p className="mt-8 text-g-small leading-[1.6] text-g-ink-3">Figures: Jobvite, &ldquo;4 Reasons to Invest in Employee Referrals&rdquo; - <a href={GOAL_LANDING_FIGURES_HREF} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">jobvite.com</a> - Employer-side averages, not a promise for any one person.</p>
            <p className="mt-4 text-g-body font-semibold">{GOAL_LANDING_QUOTE}</p>
          </Reveal>
        </div>
      </section>

      <section id="how" className="border-b border-g-hairline">
        <div className="mx-auto max-w-[1120px] px-5 py-14 gdesk:px-8 gdesk:py-24">
          <Reveal>
            <Kicker>How it goes</Kicker>
            <h2 className="mt-4 text-[32px] font-semibold leading-[1.05] tracking-[-0.03em] gdesk:text-[44px]">{GOAL_LANDING_STEPS_H2}</h2>
          </Reveal>
          <ol className="mt-10 grid gap-8 gdesk:grid-cols-3 gdesk:gap-10">
            {V9_STEPS.map((step, i) => (
              <li key={step.title}>
                <Reveal className="border-t-2 border-g-ink pt-6">
                  <span className="font-g-mono text-[13px] text-g-ink-3" aria-hidden="true">{String(i + 1).padStart(2, "0")}</span>
                  <h3 className="mt-3 text-[17px] font-semibold">{step.title}</h3>
                  <p className="mt-2 text-g-small leading-[1.6] text-g-ink-2">{step.body}</p>
                </Reveal>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="border-b border-g-hairline">
        <div className="mx-auto max-w-[760px] px-5 py-16 text-center gdesk:py-28">
          <Reveal>
            <blockquote className="text-[26px] font-semibold leading-[1.25] tracking-[-0.02em] gdesk:text-[36px]">
              &ldquo;{GOAL_LANDING_QUOTE_LEAD}{" "}<span className="text-g-ink-3">{GOAL_LANDING_QUOTE_REST}&rdquo;</span>
            </blockquote>
            <p className="mt-6 font-g-mono text-[11px] uppercase tracking-[0.14em] text-g-ink-3">The honest deal &mdash; on every page, in every flow</p>
          </Reveal>
        </div>
      </section>

      <section className="border-b border-g-hairline">
        <div className="mx-auto max-w-[1120px] px-5 py-14 gdesk:px-8 gdesk:py-24">
          <Reveal>
            <Kicker>Why you can trust it</Kicker>
            <h2 className="mt-4 text-[32px] font-semibold leading-[1.05] tracking-[-0.03em] gdesk:text-[44px]">{GOAL_LANDING_TRUST_H2_PARTS[0]}<br />{GOAL_LANDING_TRUST_H2_PARTS[1]}</h2>
          </Reveal>
          <div className="mt-10 grid gap-4 gdesk:grid-cols-3">
            {V9_TRUST.map((item) => (
              <Reveal key={item.title} className="rounded-[12px] border border-g-hairline p-5">
                {item.blue
                  ? <GoalVerifiedMark as="span" className="text-g-small font-semibold">{item.title}</GoalVerifiedMark>
                  : <><span className="mt-1 block h-1.5 w-1.5 rounded-full bg-g-ink" aria-hidden="true" /><h3 className="mt-3 text-[15px] font-semibold">{item.title}</h3></>}
                <p className="mt-1.5 text-g-small leading-[1.6] text-g-ink-2">{item.body}</p>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      <section className="border-b border-g-hairline">
        <div className="mx-auto grid max-w-[1120px] items-center gap-10 px-5 py-14 gdesk:grid-cols-2 gdesk:px-8 gdesk:py-24">
          <Reveal>
            <Kicker>For employees</Kicker>
            <h2 className="mt-4 text-[32px] font-semibold leading-[1.05] tracking-[-0.03em] gdesk:text-[44px]">{GOAL_LANDING_EMPLOYEE_H2}</h2>
            <p className="mt-4 max-w-[440px] text-g-body leading-[1.6] text-g-ink-2">{GOAL_LANDING_EMPLOYEE_LEAD}</p>
            <Link href="/referrer" className="mt-6 inline-flex h-11 items-center gap-2 rounded-full border border-g-ink px-5 text-g-small font-semibold hover:bg-g-surface-hover">Join as a referrer <span aria-hidden="true">&rarr;</span></Link>
          </Reveal>
          <Reveal className="justify-self-center"><AskCardArt /></Reveal>
        </div>
      </section>

      <section id="rules" className="border-b border-g-hairline">
        <div className="mx-auto max-w-[1120px] px-5 py-14 gdesk:px-8 gdesk:py-24">
          <Reveal>
            <Kicker>Fair rules</Kicker>
            <h2 className="mt-4 text-[32px] font-semibold leading-[1.05] tracking-[-0.03em] gdesk:text-[44px]">{GOAL_LANDING_FAIR_H2}</h2>
          </Reveal>
          <div className="mt-10">
            {FAIR_RULES.map((rule, i) => (
              <Reveal key={rule} className="flex items-baseline gap-6 border-t border-g-hairline py-5">
                <span className="font-g-mono text-[13px] text-g-ink-3">{String(i + 1).padStart(2, "0")}</span>
                <p className="text-g-body leading-[1.6] text-g-ink-2">{rule}</p>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      <LandingFaq />
    </>
  );
}

/** The black landing footer (Uber style; light lockup asset). Locale landings resolve blurb and columns through the landing locale context. */
export function LandingFooter() {
  const content = useLandingContent();
  return (
    <footer className="bg-g-ink text-g-ink-inverse">
      <div className="mx-auto grid max-w-[1120px] gap-10 px-5 py-12 gdesk:grid-cols-[1.4fr_1fr_1fr_1fr_1fr] gdesk:px-8 gdesk:py-16">
        <div>
          <img src="/brand/lockup-dark.svg" alt="SkipWait.me" className="h-[22px] w-auto" />
          <p className="mt-4 max-w-[260px] text-g-small leading-[1.6] opacity-70">{content.footerBlurb}</p>
        </div>
        {content.footerCols.map((col) => (
          <nav key={col.title} aria-label={col.title}>
            <h3 className="font-g-mono text-[11px] uppercase tracking-[0.14em] opacity-60">{col.title}</h3>
            <ul className="mt-4 space-y-2.5">
              {col.links.map(([href, label]) => (
                <li key={label}><Link href={href} className="text-g-small opacity-70 hover:opacity-100">{label}</Link></li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
      <div className="border-t border-g-ink-3/30" data-testid="footer-featured-on">
        <div className="mx-auto flex max-w-[1120px] flex-wrap items-center gap-x-6 gap-y-4 px-5 py-6 gdesk:px-8">
          <span className="font-g-mono text-[11px] uppercase tracking-[0.14em] opacity-60">{content.global.featuredOnLabel}</span>
          <a href="https://startupbase.io/products/skipwait-me?utm_source=startupbase&utm_medium=badge&utm_campaign=launch-badge-light" target="_blank" rel="noopener noreferrer">
            <img src="/brand/featured/startupbase-launched.svg" alt="Launched on StartupBase" height={55} style={{ height: 55, width: "auto" }} loading="lazy" decoding="async" />
          </a>
          <a href="https://startupfa.me/s/skipwaitme?utm_source=skipwait.me" target="_blank" rel="noreferrer noopener">
            <img alt="SkipWait.me - Featured on Startup Fame" width={171} height={54} src="/brand/featured/startupfame-featured.svg" loading="lazy" decoding="async" />
          </a>
        </div>
      </div>
      <div className="border-t border-g-ink-3/30">
        <div className="mx-auto flex max-w-[1120px] flex-wrap items-center justify-between gap-3 px-5 py-5 text-[13px] gdesk:px-8">
          <span className="opacity-60">skipwait.me</span>
          <nav aria-label="Languages" className="flex flex-wrap items-center gap-3 text-g-ink-inverse/70">
            <a href="/" hrefLang="en" lang="en" className="hover:text-g-ink-inverse">English</a>
            <a href="/es" hrefLang="es" lang="es" className="hover:text-g-ink-inverse">Español</a>
            <a href="/pt-br" hrefLang="pt-BR" lang="pt-BR" className="hover:text-g-ink-inverse">Português (Brasil)</a>
          </nav>
          <span className="opacity-60">{content.global.madeWithCare}</span>
        </div>
      </div>
    </footer>
  );
}
