import type { ReactNode } from "react";
import { GoalStatus } from "@/components/goal";
import type { Fear } from "@/lib/copy";
import { FearArt } from "./art";
import { FearFrame } from "./FearFrame";

/**
 * The fear that stops most people, set first and larger, with its answer
 * already said: nobody should have to press anything to learn that the fear
 * they came with is partly true. `action` is the one thing to do about it.
 */
export function FearLead({ fear, action }: { fear: Fear; action?: ReactNode }) {
  return (
    <div className="grid gap-4 gdesk:grid-cols-3 gdesk:items-center gdesk:gap-8" data-testid={`fear-${fear.id}`}>
      <FearFrame lead>
        <FearArt id={fear.id} />
      </FearFrame>
      <div className="gdesk:col-span-2">
        <p className="text-sw-step text-g-ink gdesk:text-sw-quote">“{fear.fear}”</p>
        <GoalStatus tone={fear.verdict.tone} label={fear.verdict.label} className="mt-2" />
        <div data-testid={`answer-${fear.id}`}>
          <p className="mt-3 max-w-sw-read text-g-body text-g-ink-2">{fear.line}</p>
          {fear.small?.map((line) => (
            <p key={line} className="mt-1.5 max-w-sw-read text-g-meta font-normal text-g-ink-3">
              {line}
            </p>
          ))}
        </div>
        {action ? <div className="mt-2">{action}</div> : null}
      </div>
    </div>
  );
}
