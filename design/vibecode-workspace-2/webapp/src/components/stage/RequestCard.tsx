import { FileText, Lock, LockOpen, RotateCcw } from "lucide-react";

import { GoalStatus, type GoalStatusTone } from "@/components/goal/GoalStatus";
import { Button } from "@/components/ui/button";
import { copy } from "@/lib/copy";
import type { Side } from "@/lib/sides";

const text = copy.stage;

export type Outcome = "waiting" | "accepted" | "passed";

const STATUS_TONE: Record<Outcome, GoalStatusTone> = {
  waiting: "quiet",
  accepted: "done",
  passed: "ink",
};

/**
 * The request itself, as it reaches an employee: a role, a note, a locked
 * resume. An employee presses Accept or Pass on it; a job seeker flips it
 * between what is seen before a yes and after one.
 */
export function RequestCard({ side, outcome, onOutcome }: { side: Side; outcome: Outcome; onOutcome: (next: Outcome) => void }) {
  const open = outcome === "accepted";

  return (
    <div className="rounded-g-tile border border-g-control-edge bg-g-surface" data-testid="request-card" data-outcome={outcome}>
      <div className="flex items-center justify-between gap-3 border-b border-g-hairline px-4 py-3">
        <p className="text-g-meta text-g-ink-3">{text.request}</p>
        <GoalStatus tone={STATUS_TONE[outcome]} label={text.status[outcome]} />
      </div>

      <div className="px-4 py-4">
        <p className="text-sw-step text-g-ink">{text.role}</p>
        <p className="text-g-meta text-g-ink-3">{text.roleAt[side]}</p>

        <p className="mt-4 text-g-meta text-g-ink-3">{text.note[side]}</p>
        <div aria-hidden="true" className="mt-2 space-y-1.5">
          <span className="sw-line w-full" />
          <span className="sw-line w-4/5" />
          <span className="sw-line w-3/5" />
        </div>

        <div className="mt-4 flex items-center gap-2">
          <FileText aria-hidden="true" className="size-4 shrink-0 text-g-ink-3" />
          <span className="text-g-meta text-g-ink-3">{text.resume}</span>
          <span className="ml-auto inline-flex items-center gap-1.5 text-g-meta text-g-ink">
            {open ? <LockOpen aria-hidden="true" className="size-3.5" /> : <Lock aria-hidden="true" className="size-3.5" />}
            {open ? text.open : text.locked}
          </span>
        </div>
      </div>

      <div className="border-t border-g-hairline px-4 py-3">
        {side === "referrer" ? (
          outcome === "waiting" ? (
            <div role="group" aria-label={text.decision} className="flex gap-2">
              <Button type="button" variant="outline" size="sm" className="flex-1" onClick={() => onOutcome("accepted")}>
                {text.accept}
              </Button>
              <Button type="button" variant="outline" size="sm" className="flex-1" onClick={() => onOutcome("passed")}>
                {text.pass}
              </Button>
            </div>
          ) : (
            <Button type="button" variant="link" size="sm" className="h-11 gdesk:h-9" onClick={() => onOutcome("waiting")}>
              <RotateCcw aria-hidden="true" />
              {text.reset}
            </Button>
          )
        ) : (
          <div role="group" aria-label={text.when} className="flex gap-2">
            <Button type="button" variant="chip" size="sm" className="flex-1" aria-pressed={!open} onClick={() => onOutcome("waiting")}>
              {text.before}
            </Button>
            <Button type="button" variant="chip" size="sm" className="flex-1" aria-pressed={open} onClick={() => onOutcome("accepted")}>
              {text.after}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
