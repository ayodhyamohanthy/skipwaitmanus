import { EMPLOYER_RULES_POINTS } from "@shared/employerRulesCopy";
import { REFER_DOOR } from "@shared/referDoorContent";
import { MeritArt } from "./MeritArt";

/**
 * The product's own five points, word for word (shared/employerRulesCopy.ts),
 * each behind a mark (D-511, docs/TRUST.md 5).
 *
 * Open, not collapsed (owner, 22 Dec 2026): this block exists to answer the fear that referring costs
 * someone their standing at work, and a person arriving anxious will not click five times to find the
 * reassurance. Collapsed, they read as terms and conditions; open, they read as an answer. Five columns
 * on the desk, a list on a phone, and every sentence is in the HTML for people and agents that never
 * run the bundle (D-443).
 *
 * Nothing here is retyped: the source file is the copy authority, so a change
 * to what the product allows cannot leave this page claiming the old rule.
 */
export function ReferDoorBand() {
  return (
    <section aria-labelledby="refer-merit-heading" data-testid="refer-band" className="mt-10 border-t border-g-hairline pt-8">
      <div className="grid gap-8 gdesk:grid-cols-2 gdesk:items-center">
        <h2 id="refer-merit-heading" className="text-g-heading text-g-ink">
          {REFER_DOOR.band.headingLines.map(line => (
            <span key={line} className="block">
              {line}
            </span>
          ))}
        </h2>
        <MeritArt />
      </div>

      <div className="mt-8 border-t border-g-hairline pt-6">
        <h3 className="text-g-label text-g-ink-2">{REFER_DOOR.band.factsLabel}</h3>
        {/* Two columns, not five (owner, 22 Dec 2026): the page's reading column gives five columns about 110px each,
            which turns every point into four-word fragments. Two columns keeps a line length a person can read. */}
        <ul data-testid="refer-facts" className="mt-3 grid gap-5 gdesk:grid-cols-2 gdesk:gap-x-10">
          {EMPLOYER_RULES_POINTS.map(point => (
            <li key={point.title} className="min-w-0">
              <p className="flex items-start gap-2 text-g-label text-g-ink">
                <span aria-hidden="true" className="mt-[0.45em] inline-block size-(--g-dot) shrink-0 rounded-full bg-current" />
                {point.title}
              </p>
              <p className="mt-1 text-g-body text-g-ink-2">{point.body}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
