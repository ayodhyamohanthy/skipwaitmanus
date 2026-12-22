import { EMPLOYER_RULES_POINTS } from "@shared/employerRulesCopy";
import { REFER_DOOR } from "@shared/referDoorContent";

/**
 * REFER-fears-signin (D-511, docs/TRUST.md 5): beside the work-email field and
 * before the code is sent, the two true lines and the five employer-rules points
 * as marks (shared/employerRulesCopy.ts, word for word). Native <details> keeps
 * every sentence in the HTML for people and agents that never run the bundle
 * (D-443). It adds no step and no field; sign-in stays the work-email account
 * (work-email code first, with the D-494 password fallback).
 *
 * `ReferrerFearsLines` and `ReferrerFearsMarks` are exported for the compact
 * phone form, where the commit button must stay on the first screen: the two
 * lines sit directly under the field and the five marks follow the button, in
 * the same email step. Nothing here is retyped: the source files are the copy
 * authority.
 */
export function ReferrerFearsLines({ className = "mt-3" }: { className?: string }) {
  return (
    <div data-testid="referrer-fears-lines" className={className}>
      <p className="text-g-meta leading-[1.6] text-g-ink">{REFER_DOOR.fears.employerSees}</p>
      <p className="mt-1 text-g-meta leading-[1.6] text-g-ink">{REFER_DOOR.fears.seekersNeverSee}</p>
    </div>
  );
}

export function ReferrerFearsMarks({ className = "mt-3" }: { className?: string }) {
  return (
    <ul data-testid="referrer-fears-points" aria-label="The five things SkipWait does and does not do" className={`grid gap-1.5 ${className}`}>
      {EMPLOYER_RULES_POINTS.map(point => (
        <li key={point.title}>
          <details className="rounded-g-control border border-g-hairline bg-g-surface px-3 py-2">
            <summary className="g-hit cursor-pointer text-g-meta font-semibold text-g-ink">{point.title}</summary>
            <p className="mt-1.5 text-g-meta leading-[1.6] text-g-ink-2">{point.body}</p>
          </details>
        </li>
      ))}
    </ul>
  );
}

export function ReferrerFears({ className = "mt-4 border-t border-g-hairline pt-4" }: { className?: string }) {
  return (
    <section data-testid="referrer-fears" aria-label="What SkipWait does with your work email" className={className}>
      <ReferrerFearsLines className="" />
      <ReferrerFearsMarks />
    </section>
  );
}
