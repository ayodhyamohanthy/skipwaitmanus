import { GLOBAL_LANDING, LANDING_FAQ_HEADING } from "@shared/landingContent";

/**
 * The black story band right under the hero (owner concept, Dec 7 2026): "HOW IT GOES", the two-line
 * heading, the three numbered steps and the "Fair rules. Real trust." block. Landing only; /how-it-works
 * keeps LandingProofSections. Every sentence comes from GLOBAL_LANDING so the prerendered HTML and the
 * mounted page cannot drift. Carries the header's #how-it-goes and #fair-rules anchors.
 */
export function GlobalLandingTrust() {
  return (
    <section className="sw-story" id="how-it-goes" aria-labelledby="landing-story-heading" data-testid="global-landing-trust">
      <div className="sw-width">
        <div className="sw-story-main">
          <div>
            <p className="sw-eyebrow">{GLOBAL_LANDING.storyEyebrow}</p>
            <h2 className="sw-story-heading" id="landing-story-heading">
              <span>{GLOBAL_LANDING.storyH2[0]}</span>
              <span>{GLOBAL_LANDING.storyH2[1]}</span>
            </h2>
          </div>
          <ol className="sw-steps">
            {GLOBAL_LANDING.steps.map((step, index) => (
              <li key={step.title}>
                <span className="sw-step-number" aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>
                <h3>{step.title}</h3>
                <p>{step.body}</p>
              </li>
            ))}
          </ol>
        </div>
        <div className="sw-fair-rules" id="fair-rules">
          <h3>{GLOBAL_LANDING.fairH3}</h3>
          <div>{GLOBAL_LANDING.fairParagraphs.map(paragraph => <p key={paragraph}>{paragraph}</p>)}</div>
        </div>
      </div>
    </section>
  );
}

/** Full landing qualifications, readable and expandable in the initial HTML without JavaScript. */
export function GlobalLandingFaq() {
  return (
    <section aria-label="Common questions" className="border-b border-g-hairline">
      <div className="mx-auto max-w-[1120px] px-5 py-12 gdesk:px-8 gdesk:py-24">
        <p className="flex items-center gap-2 font-g-mono text-[11px] font-medium uppercase tracking-[0.14em] text-g-ink-3">
          <span aria-hidden="true" className="inline-block size-1.5 rounded-full bg-g-ink" />Questions
        </p>
        <h2 className="mt-4 text-[26px] font-semibold leading-[1.05] tracking-[-0.03em] gdesk:text-[44px]">{LANDING_FAQ_HEADING}</h2>
        <div className="mt-8 gdesk:mt-10">
          {GLOBAL_LANDING.faq.map(item => (
            <details key={item.question} className="border-t border-g-hairline py-5">
              <summary className="cursor-pointer text-[17px] font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-g-ink gdesk:text-[20px]">{item.question}</summary>
              <p className="mt-2 text-g-body leading-[1.6] text-g-ink-2">{item.answer}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}
