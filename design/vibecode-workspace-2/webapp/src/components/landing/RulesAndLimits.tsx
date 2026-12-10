import { Limits } from "@/components/landing/Limits";
import { MarkList } from "@/components/landing/MarkList";
import { Reveal } from "@/components/landing/Reveal";
import { copy } from "@/lib/copy";
import type { Side } from "@/lib/sides";

/** Side by side: what never changes, and what cannot be promised. */
export function RulesAndLimits({ side }: { side: Side }) {
  return (
    <section id="rules" className="sw-width grid gap-16 py-16 glap:grid-cols-12 glap:gap-12 glap:py-24">
      <Reveal className="glap:col-span-7">
        <h2 className="text-sw-story text-g-ink">{copy.rules.heading}</h2>
        <MarkList side={side} />
      </Reveal>
      <Reveal className="glap:col-span-5" delayMs={80}>
        <h2 className="text-sw-story text-g-ink">{copy.limits.heading}</h2>
        <Limits side={side} />
      </Reveal>
    </section>
  );
}
