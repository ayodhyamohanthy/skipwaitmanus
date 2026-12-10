import { ArrowUp } from "lucide-react";

import { FearPicture } from "@/components/fears/pictures";
import { GoalStatus } from "@/components/goal/GoalStatus";
import type { Fear } from "@/lib/copy";
import { cn } from "@/lib/utils";

/**
 * A fear's answer: the picture first, then how true the fear is, then the true
 * thing in a line. A limit we admit, or the product's exact money words, sits
 * smaller underneath.
 */
export function FearAnswer({ fear, className }: { fear: Fear; className?: string }) {
  return (
    <div className={cn("overflow-hidden rounded-g-popover border border-g-hairline bg-g-surface", className)} data-testid={`answer-${fear.id}`}>
      <div className="sw-dots flex min-h-[240px] items-center justify-center px-4 py-8 gdesk:min-h-[340px] gdesk:px-8">
        <div key={fear.id} className="flex w-full animate-g-settle justify-center xl:[zoom:1.15]">
          <FearPicture id={fear.id} />
        </div>
      </div>
      <div className="border-t border-g-hairline p-5 gdesk:p-6">
        <GoalStatus tone={fear.verdict.tone} label={fear.verdict.label} />
        {fear.lines.map((line) => (
          <p key={line} className="mt-2 max-w-[62ch] text-g-body text-g-ink">
            {line}
          </p>
        ))}
        {fear.small?.map((line) => (
          <p key={line} className="mt-2 max-w-[70ch] text-g-meta text-g-ink-3">
            {line}
          </p>
        ))}
        {fear.action ? (
          <a
            href={fear.action.href}
            className="mt-3 inline-flex min-h-11 items-center gap-1.5 text-g-label text-g-ink underline decoration-g-control-edge underline-offset-4 transition-colors duration-g-hover ease-g-out hover:decoration-g-ink"
          >
            {fear.action.label}
            <ArrowUp aria-hidden="true" className="size-4" />
          </a>
        ) : null}
      </div>
    </div>
  );
}
