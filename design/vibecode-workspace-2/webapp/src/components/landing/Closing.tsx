import { ArrowUp } from "lucide-react";

import { Button } from "@/components/ui/button";
import { copy, sideCopy } from "@/lib/copy";
import type { Side } from "@/lib/sides";

/** The end of the page points back to the one next step. It never adds a second commit. */
export function Closing({ side }: { side: Side }) {
  return (
    <section className="border-t border-g-hairline">
      <div className="sw-width flex flex-col items-start gap-5 py-12 gdesk:flex-row gdesk:items-center gdesk:justify-between">
        <p className="text-sw-step text-g-ink">{sideCopy[side].closing}</p>
        <Button asChild variant="outline" size="lg">
          <a href="#next-step" data-testid="back-to-step">
            <ArrowUp aria-hidden="true" />
            {copy.step.back}
          </a>
        </Button>
      </div>
    </section>
  );
}
