import { GLOBAL_LANDING } from "@shared/landingContent";

/**
 * The short trust explanation right under the hero (LANDING-global-trust): three steps and the checks behind them.
 * Landing only: /how-it-works keeps LandingProofSections. Every sentence comes from GLOBAL_LANDING so the
 * prerendered HTML and the mounted page cannot drift.
 */
export function GlobalLandingTrust() {
  return (
    <section aria-labelledby="global-trust-heading" data-testid="global-landing-trust" className="bg-g-ink text-g-ink-inverse">
      <div className="mx-auto max-w-[1120px] px-5 py-12 gdesk:px-8 gdesk:py-16">
        <p className="font-g-mono text-[11px] uppercase tracking-[0.14em] opacity-60">How it goes</p>
        <div className="mt-4 grid gap-10 gdesk:grid-cols-[1fr_1.4fr] gdesk:gap-16">
          <h2 id="global-trust-heading" className="text-[32px] font-semibold leading-[1.05] tracking-[-0.03em] gdesk:text-[44px]">{GLOBAL_LANDING.trustH2[0]}<br />{GLOBAL_LANDING.trustH2[1]}</h2>
          <ol className="grid gap-6 gdesk:grid-cols-3 gdesk:gap-8">
            {GLOBAL_LANDING.steps.map((step, index) => (
              <li key={step.title} className="border-t border-white/30 pt-4">
                <span className="font-g-mono text-[12px] opacity-60" aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>
                <h3 className="mt-2 text-[17px] font-semibold">{step.title}</h3>
                <p className="mt-1.5 text-g-small leading-[1.6] opacity-75">{step.body}</p>
              </li>
            ))}
          </ol>
        </div>
        <ul className="mt-10 grid gap-x-8 gap-y-6 border-t border-white/20 pt-8 gdesk:grid-cols-4">
          {GLOBAL_LANDING.checks.map(check => (
            <li key={check.title}>
              <h3 className="text-[15px] font-semibold">{check.title}</h3>
              <p className="mt-1.5 text-g-small leading-[1.6] opacity-75">{check.body}</p>
            </li>
          ))}
        </ul>
        <p className="mt-8 text-g-body font-semibold">{GLOBAL_LANDING.closing}</p>
      </div>
    </section>
  );
}
