import { useLandingContent } from "@/lib/landingLocale";

/**
 * The black story band right under the hero (owner concept, Dec 7 2026): "HOW IT GOES", the two-line
 * heading, the three numbered steps and the "Fair rules. Real trust." block. Landing only; /how-it-works
 * keeps LandingProofSections. Every sentence comes from GLOBAL_LANDING so the prerendered HTML and the
 * mounted page cannot drift. Carries the header's #how-it-goes and #fair-rules anchors.
 */
export function GlobalLandingTrust() {
  const { global: copy } = useLandingContent();
  return (
    <section className="sw-story" id="how-it-goes" aria-labelledby="landing-story-heading" data-testid="global-landing-trust">
      <div className="sw-width">
        <div className="sw-story-main">
          <div>
            <p className="sw-eyebrow">{copy.storyEyebrow}</p>
            <h2 className="sw-story-heading" id="landing-story-heading">
              <span>{copy.storyH2[0]}</span>
              <span>{copy.storyH2[1]}</span>
            </h2>
          </div>
          <ol className="sw-steps">
            {copy.steps.map((step, index) => (
              <li key={step.title}>
                <span className="sw-step-number" aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>
                <h3>{step.title}</h3>
                <p>{step.body}</p>
              </li>
            ))}
          </ol>
        </div>
        <div className="sw-fair-rules" id="fair-rules">
          <h3>{copy.fairH3}</h3>
          <div>{copy.fairParagraphs.map(paragraph => <p key={paragraph}>{paragraph}</p>)}</div>
        </div>
      </div>
    </section>
  );
}
