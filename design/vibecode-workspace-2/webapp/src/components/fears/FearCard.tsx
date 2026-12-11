import { Plus } from "lucide-react";
import { GoalStatus } from "@/components/goal";
import type { Fear } from "@/lib/copy";
import { cn } from "@/lib/utils";
import { FearArt } from "./art";
import { FearFrame } from "./FearFrame";

/**
 * One fear: the drawing that answers it, the fear in the person's own words,
 * and how true it is as a dot and two or three words. That is all the page
 * says until the card is pressed; then the line behind it opens. The whole
 * card is the button's target, so the drawing can be pressed too.
 */
export function FearCard({ fear, open, onToggle }: { fear: Fear; open: boolean; onToggle: () => void }) {
  return (
    <div className="group relative" data-testid={`fear-${fear.id}`} data-open={open ? "true" : "false"}>
      <FearFrame open={open}>
        <FearArt id={fear.id} />
      </FearFrame>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? `answer-${fear.id}` : undefined}
        onClick={onToggle}
        className="g-focus-inner mt-3 flex w-full items-start gap-2 text-left after:absolute after:inset-0 after:rounded-g-popover focus-visible:after:shadow-g-focus"
      >
        <span className="min-w-0 flex-1">
          <span className="block text-g-body font-medium text-g-ink gdesk:text-sw-step">“{fear.fear}”</span>
          <GoalStatus as="span" tone={fear.verdict.tone} label={fear.verdict.label} className="mt-1.5 items-start text-left [&>span:first-child]:mt-1.5" />
        </span>
        <Plus aria-hidden="true" className={cn("mt-1 size-4 shrink-0 transition-transform duration-g-menu ease-g-out", open ? "rotate-45 text-g-ink" : "text-g-ink-3")} strokeWidth={1.75} />
      </button>
    </div>
  );
}
