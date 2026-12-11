import { ArrowRight } from "lucide-react";
import { FairRuleMarks } from "@/components/landing/FairRuleMarks";
import { STEP_KINDS, StepArt } from "@/components/landing/StepArt";
import { useLandingContent } from "@/lib/landingLocale";

/**
 * The black story band right under the hero (owner concept, Dec 7 2026), told in pictures since
 * LANDING-link-first (D-508 (4), owner, Dec 10 2026: "i want next to 0 text and visual"): the two-line
 * heading, three drawn steps with one short caption each, then the fair rules as five marks, each
 * opening one line. Landing only; /how-it-works keeps LandingProofSections. Every word comes from
 * GLOBAL_LANDING so the prerendered HTML and the mounted page cannot drift. Carries the header's
 * #how-it-goes and #fair-rules anchors.
 */
export function GlobalLandingTrust() {
  const { global: copy } = useLandingContent();
  return (
    <section className="sw-story" id="how-it-goes" aria-labelledby="landing-story-heading" data-testid="global-landing-trust">
      <div className="sw-width">
        <div className="sw-story-main">
          <h2 className="sw-story-heading" id="landing-story-heading">
            <span>{copy.storyH2[0]}</span>
            <span>{copy.storyH2[1]}</span>
          </h2>
          <ol className="sw-steps">
            {STEP_KINDS.map((kind, index) => (
              <li key={kind}>
                <StepArt kind={kind} />
                <p className="sw-step-caption">{copy.storySteps[index]}</p>
                {/* One step leads to the next. */}
                {index < STEP_KINDS.length - 1 ? <ArrowRight className="sw-step-arrow" width={16} height={16} strokeWidth={1.75} aria-hidden="true" focusable="false" /> : null}
              </li>
            ))}
          </ol>
        </div>
        <div className="sw-fair-rules" id="fair-rules">
          <FairRuleMarks />
        </div>
      </div>
    </section>
  );
}
