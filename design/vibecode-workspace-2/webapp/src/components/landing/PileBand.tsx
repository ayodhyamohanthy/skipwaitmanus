import { PileArt } from "@/components/landing/PileArt";
import { Reveal } from "@/components/landing/Reveal";
import { sideCopy } from "@/lib/copy";
import type { Side } from "@/lib/sides";

/**
 * The black band: why any of this matters. For an employee it holds the belief
 * the owner wants answered, "only refer people you know", with the true thing
 * said about it: a rule at some companies, a habit at the rest. It is never
 * called a myth, because where it is a rule it is real, and the answer is to pass.
 */
export function PileBand({ side }: { side: Side }) {
  const text = sideCopy[side].band;

  return (
    <section aria-labelledby="band-heading" className="g-inverse bg-g-ink text-g-ink-inverse">
      <div className="sw-width grid gap-10 py-16 glap:grid-cols-12 glap:items-center glap:gap-12 glap:py-24">
        <Reveal className="glap:col-span-6">
          {text.quote ? <p className="mb-4 text-sw-step text-g-inverse-muted">{text.quote}</p> : null}
          <h2 id="band-heading" className="max-w-[15ch] text-sw-story">
            {text.heading}
          </h2>
          <p className="mt-5 max-w-[44ch] text-g-body text-g-inverse-muted">{text.body}</p>
        </Reveal>
        <Reveal className="glap:col-span-6" delayMs={80}>
          <PileArt />
        </Reveal>
      </div>
    </section>
  );
}
