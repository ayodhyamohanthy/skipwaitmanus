import { CircleSlash, Building2, HandCoins, MessageSquareQuote, MousePointerClick, type LucideIcon } from "lucide-react";
import { MarkList, type Mark } from "@/components/landing/MarkList";
import { Reveal } from "@/components/landing/Reveal";
import { copy } from "@/lib/copy";
import { MeritArt } from "./MeritArt";

const text = copy.refer;

// One picture for each of the product's five points, in their order.
const ICONS: readonly LucideIcon[] = [HandCoins, MousePointerClick, Building2, MessageSquareQuote, CircleSlash];

const FACTS: readonly Mark[] = text.facts.map((fact, index) => ({
  id: `fact-${index + 1}`,
  icon: ICONS[index] ?? CircleSlash,
  label: fact.title,
  line: fact.body,
}));

/**
 * The black band of the referrer's door: merit beside spray as two pictures,
 * then the product's own five points as marks, each with its own words behind it.
 */
export function ReferBand() {
  return (
    <section aria-labelledby="merit-heading" data-testid="refer-band" className="g-inverse bg-g-ink py-14 text-g-ink-inverse gdesk:py-20">
      <div className="sw-width">
        <div className="grid gap-10 glap:grid-cols-5 glap:items-center glap:gap-12">
          <h2 id="merit-heading" className="text-sw-story glap:col-span-2">
            {text.band.heading.map((line) => (
              <span key={line} className="block">
                {line}
              </span>
            ))}
          </h2>
          <Reveal className="glap:col-span-3">
            <MeritArt />
          </Reveal>
        </div>

        <div className="mt-12 border-t border-g-inverse-hairline pt-6 glap:mt-16">
          <MarkList label={text.factsLabel} marks={FACTS} testId="refer-facts" />
        </div>
      </div>
    </section>
  );
}
