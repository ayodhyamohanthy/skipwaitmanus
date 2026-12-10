import type { ReactNode } from "react";

import { copy } from "@/lib/copy";

/**
 * The goal UI's one next step: a bordered block that holds the screen's single
 * black commit. Everything else on the page is a ghost button or a plain link.
 */
export function NextStep({ children }: { children: ReactNode }) {
  return (
    <div id="next-step" className="rounded-g-popover border border-g-ink bg-g-surface p-4 gdesk:p-5" data-testid="next-step">
      <p className="text-g-meta text-g-ink-3">{copy.step.label}</p>
      <div className="mt-3">{children}</div>
    </div>
  );
}
