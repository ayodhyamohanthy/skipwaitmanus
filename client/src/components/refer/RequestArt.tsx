import { useState } from "react";
import { GoalFilterChip } from "@/components/goal/GoalFilterChip";
import { REFER_DOOR } from "@shared/referDoorContent";

type Decision = "accept" | "pass" | null;

const BAR = "block h-1.5 rounded-full";

/**
 * What reaches a referrer, drawn as the request itself (D-511, docs/TRUST.md
 * "Let them press the decision"). No invented person, employer or job appears:
 * a role, three reasons, and a name and resume kept closed until Accept.
 *
 * Pressing Accept or Pass answers "what am I agreeing to?" before any sign-in.
 * The closed sentence is the initial HTML, so the picture reads without the
 * bundle; the two outcomes appear when pressed.
 */
export function RequestArt() {
  const [decision, setDecision] = useState<Decision>(null);
  const accepted = decision === "accept";
  const passed = decision === "pass";

  return (
    <figure
      data-testid="refer-request-art"
      data-decision={decision ?? "none"}
      aria-labelledby="refer-request-art-label"
      className="w-full max-w-md rounded-g-control border border-g-hairline bg-g-surface p-5"
    >
      <figcaption id="refer-request-art-label" className="text-g-meta text-g-ink-3">
        {REFER_DOOR.art.label}
      </figcaption>

      <div aria-hidden="true" className={`mt-5 grid gap-5 ${passed ? "opacity-40" : "opacity-100"}`}>
        <div className="flex items-center gap-3">
          <span className={`${BAR} w-2/5 bg-g-ink-2`} />
        </div>
        <div className="grid gap-2.5">
          {["w-4/5", "w-3/5", "w-2/3"].map(width => (
            <span key={width} className="flex items-center gap-3">
              <span className="size-1.5 shrink-0 rounded-full bg-g-ink-3" />
              <span className={`${BAR} ${width} bg-g-hairline`} />
            </span>
          ))}
        </div>
        <div className="flex items-center gap-3 border-t border-g-hairline pt-4">
          <span className="size-8 shrink-0 rounded-full border border-g-hairline" />
          <span className={`${BAR} w-24 ${accepted ? "bg-g-ink-2" : "bg-g-hairline"}`} />
          <span className={`ml-auto ${BAR} w-6 ${accepted ? "bg-g-ink" : "bg-g-hairline"}`} />
        </div>
      </div>

      <div role="group" aria-label={REFER_DOOR.art.decision} className="mt-5 flex flex-wrap gap-3 g-focus-inside">
        <GoalFilterChip
          label="Accept"
          pressed={accepted}
          onPressedChange={() => setDecision(accepted ? null : "accept")}
        />
        <GoalFilterChip
          label="Pass"
          pressed={passed}
          onPressedChange={() => setDecision(passed ? null : "pass")}
        />
      </div>

      <p aria-live="polite" data-testid="refer-request-outcome" className="mt-4 min-h-6 text-g-meta text-g-ink-2">
        {accepted ? REFER_DOOR.art.accepted : passed ? REFER_DOOR.art.passed : REFER_DOOR.art.closed}
      </p>
    </figure>
  );
}
