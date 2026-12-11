import type { SyntheticEvent } from "react";
import { BadgeCheck, HeartHandshake, Hourglass, Lock, Plus, Scale, type LucideIcon } from "lucide-react";
import type { LandingRuleId } from "@shared/landingContent";
import { useLandingContent } from "@/lib/landingLocale";

const ICONS: Record<LandingRuleId, LucideIcon> = { verified: BadgeCheck, private: Lock, unpaid: HeartHandshake, wait: Hourglass, noPromise: Scale };

/**
 * LANDING-link-first (D-508 (4)): the fair rules as five marks on the black band. Each is a picture
 * and two or three words; pressing one opens the single line behind it, so the page stays quiet until
 * someone wants the detail.
 *
 * Each mark is a native <details>: it opens in the prerendered page before the bundle loads, with a
 * keyboard, and its line is in the HTML for people and agents who never press it (D-443). One line is
 * open at a time: the shared `name` does that natively, and the handler covers browsers without it.
 */
export function FairRuleMarks() {
  const { global: copy } = useLandingContent();
  const onToggle = (event: SyntheticEvent<HTMLDetailsElement>) => {
    const opened = event.currentTarget;
    if (!opened.open) return;
    opened.parentElement?.querySelectorAll<HTMLDetailsElement>("details[open]").forEach(other => {
      if (other !== opened) other.open = false;
    });
  };
  return (
    <div className="sw-marks" role="group" aria-label={copy.rulesLabel} data-testid="landing-fair-rules">
      {copy.rules.map(rule => {
        const Icon = ICONS[rule.id];
        return (
          <details key={rule.id} name="landing-fair-rules" className="sw-mark" data-testid={`landing-fair-rule-${rule.id}`} onToggle={onToggle}>
            <summary>
              <Icon className="sw-mark-icon" width={20} height={20} strokeWidth={1.5} aria-hidden="true" focusable="false" />
              <span>{rule.label}</span>
              <Plus className="sw-mark-plus" width={14} height={14} strokeWidth={1.75} aria-hidden="true" focusable="false" />
            </summary>
            <p className="sw-mark-line">{rule.line}</p>
          </details>
        );
      })}
    </div>
  );
}
