import { EMPLOYER_RULES_POINTS } from "@shared/employerRulesCopy";
import { REFER_DOOR } from "@shared/referDoorContent";
import { MeritArt } from "./MeritArt";

/**
 * The product's own five points, word for word (shared/employerRulesCopy.ts),
 * each behind a mark (D-511, docs/TRUST.md 5). The sentence shows when pressed,
 * and every sentence is in the HTML inside a closed <details>, so a person and
 * an agent that never run the bundle still read all five (D-443).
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
        <ul data-testid="refer-facts" className="mt-3 grid gap-2">
          {EMPLOYER_RULES_POINTS.map(point => (
            <li key={point.title}>
              <details className="rounded-g-control border border-g-hairline bg-g-surface px-4 py-3">
                <summary className="g-hit cursor-pointer text-g-label text-g-ink">{point.title}</summary>
                <p className="mt-2 text-g-body text-g-ink-2">{point.body}</p>
              </details>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
