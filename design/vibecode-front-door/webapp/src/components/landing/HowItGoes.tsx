import { ArrowRight, BadgeCheck, HeartHandshake, Hourglass, Lock, Scale, type LucideIcon } from "lucide-react";
import { copy } from "@/lib/copy";
import { Reveal } from "./Reveal";
import { StepArt, type StepKind } from "./StepArt";

const text = copy.story;

const STEPS: ReadonlyArray<{ kind: StepKind; caption: string }> = [
  { kind: "paste", caption: text.steps[0] },
  { kind: "reasons", caption: text.steps[1] },
  { kind: "decide", caption: text.steps[2] },
];

const RULES: ReadonlyArray<{ icon: LucideIcon; label: string }> = [
  { icon: BadgeCheck, label: text.rules.verified },
  { icon: Lock, label: text.rules.private },
  { icon: HeartHandshake, label: text.rules.unpaid },
  { icon: Hourglass, label: text.rules.wait },
  { icon: Scale, label: text.rules.noPromise },
];

/**
 * The black band under the hero (the owner's concept), told in pictures: three
 * steps drawn as pieces of the product, then the fair rules as five marks. It
 * carries the header's two anchors.
 */
export function HowItGoes() {
  return (
    <section id="how-it-goes" aria-labelledby="story-heading" data-testid="how-it-goes" className="g-inverse scroll-mt-6 bg-g-ink py-14 text-g-ink-inverse gdesk:py-20">
      <div className="sw-width">
        <div className="grid gap-10 glap:grid-cols-5 glap:items-center glap:gap-12">
          <h2 id="story-heading" className="text-sw-story glap:col-span-2">
            {text.heading.map((line) => (
              <span key={line} className="block">
                {line}
              </span>
            ))}
          </h2>

          <ol className="grid gap-8 gdesk:grid-cols-3 gdesk:gap-8 glap:col-span-3">
            {STEPS.map((step, index) => (
              <li key={step.kind} className="relative">
                <Reveal delayMs={index * 90}>
                  <StepArt kind={step.kind} />
                  <p className="mt-4 text-sw-step">{step.caption}</p>
                </Reveal>
                {/* One step leads to the next. */}
                {index < STEPS.length - 1 ? (
                  <ArrowRight aria-hidden="true" className="absolute -right-6 top-16 hidden size-4 text-g-inverse-muted gdesk:block" strokeWidth={1.75} />
                ) : null}
              </li>
            ))}
          </ol>
        </div>

        <ul
          id="fair-rules"
          aria-label={text.rulesLabel}
          data-testid="fair-rules"
          className="mt-12 grid scroll-mt-6 grid-cols-2 gap-x-6 gap-y-5 border-t border-g-inverse-hairline pt-8 gdesk:grid-cols-3 glap:mt-16 glap:grid-cols-5"
        >
          {RULES.map(({ icon: Icon, label }) => (
            <li key={label} className="flex items-center gap-2.5 text-g-label font-normal text-g-inverse-muted">
              <Icon aria-hidden="true" className="size-5 shrink-0 text-g-ink-inverse" strokeWidth={1.5} />
              {label}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
