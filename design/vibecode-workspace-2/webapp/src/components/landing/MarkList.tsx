import { useState } from "react";

import { RuleMark } from "@/components/landing/RuleMark";
import { copy, sideCopy } from "@/lib/copy";
import type { Side } from "@/lib/sides";
import { cn } from "@/lib/utils";

/**
 * The fair rules as five marks. A mark is pressed to read its one line, so the
 * page stays a row of pictures until someone asks for the words.
 */
export function MarkList({ side }: { side: Side }) {
  const rules = sideCopy[side].rules;
  const [activeId, setActiveId] = useState<string>(rules[0].id);
  const active = rules.find((rule) => rule.id === activeId) ?? rules[0];

  return (
    <div className="mt-8 glap:mt-10">
      <div role="group" aria-label={copy.rules.heading} className="grid grid-cols-5 gap-2 gdesk:gap-4">
        {rules.map((rule) => {
          const current = rule.id === active.id;
          return (
            <button key={rule.id} type="button" aria-pressed={current} data-testid={`rule-${rule.id}`} onClick={() => setActiveId(rule.id)} className="group flex flex-col items-start gap-3 rounded-g-tile text-left">
              <span
                className={cn(
                  "flex aspect-square w-full max-w-[76px] items-center justify-center rounded-g-tile border bg-g-surface transition-colors duration-g-hover ease-g-out",
                  current ? "border-g-ink" : "border-g-hairline group-hover:border-g-control-edge",
                )}
              >
                <RuleMark id={rule.id} />
              </span>
              <span className={cn("hidden pr-1 text-g-meta transition-colors duration-g-hover ease-g-out gdesk:block", current ? "text-g-ink" : "text-g-ink-3 group-hover:text-g-ink")}>{rule.title}</span>
              <span className="sr-only gdesk:hidden">{rule.title}</span>
            </button>
          );
        })}
      </div>

      <div aria-live="polite" className="mt-6 border-t border-g-hairline pt-5" data-testid="rule-line">
        <div key={active.id} className="animate-g-settle">
          <p className="text-sw-step text-g-ink">{active.title}</p>
          <p className="mt-1.5 max-w-[58ch] text-g-body text-g-ink-2">{active.line}</p>
        </div>
      </div>
    </div>
  );
}
