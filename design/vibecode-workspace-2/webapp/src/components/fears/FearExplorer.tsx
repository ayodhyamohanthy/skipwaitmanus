import { ArrowRight, ChevronDown } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";

import { FearAnswer } from "@/components/fears/FearAnswer";
import { GoalStatus } from "@/components/goal/GoalStatus";
import { Reveal } from "@/components/landing/Reveal";
import { copy, sideCopy, type FearId } from "@/lib/copy";
import { otherSide, SIDE_PATH, type Side } from "@/lib/sides";
import { cn } from "@/lib/utils";

/**
 * The heart of the page: each fear in the person's own words, with an honest
 * verdict beside it. Some are true, and the page says so. Pressing a fear
 * shows the picture that answers it: beside the list on a wide screen, under
 * the fear on a phone.
 */
export function FearExplorer({ side }: { side: Side }) {
  const text = sideCopy[side];
  const fears = text.fears;
  const [activeId, setActiveId] = useState<FearId>(fears[0].id);
  const active = fears.find((fear) => fear.id === activeId) ?? fears[0];

  // On a phone the answer opens under its fear, and the answer above it closes.
  // That can carry the pressed fear off the top of the screen, so bring it back.
  const pressed = useRef<boolean>(false);
  useEffect(() => {
    if (!pressed.current) return;
    pressed.current = false;
    if (window.matchMedia("(min-width: 1024px)").matches) return;
    const row = document.querySelector(`[data-fear-row="${activeId}"]`);
    if (row instanceof HTMLElement && row.getBoundingClientRect().top < 72) row.scrollIntoView({ block: "start" });
  }, [activeId]);

  return (
    <section id="fears" aria-labelledby="fears-heading" className="border-t border-g-hairline">
      <div className="sw-width py-16 glap:py-24">
        <Reveal className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3">
          <h2 id="fears-heading" className="max-w-[16ch] text-sw-story text-g-ink">
            {copy.fears.heading}
          </h2>
          <Link
            to={`${SIDE_PATH[otherSide(side)]}#fears`}
            data-testid="other-fears"
            className="inline-flex min-h-11 items-center gap-1.5 text-g-label text-g-ink underline decoration-g-control-edge underline-offset-4 transition-colors duration-g-hover ease-g-out hover:decoration-g-ink"
          >
            {text.otherFears}
            <ArrowRight aria-hidden="true" className="size-4" />
          </Link>
        </Reveal>

        <div className="mt-8 grid gap-10 glap:mt-12 lg:grid-cols-12 lg:gap-12">
          <div className="lg:col-span-5">
            <p className="text-g-meta text-g-ink-3">{copy.fears.hint}</p>
            <ul aria-label={copy.fears.listLabel} className="mt-2 border-t border-g-hairline">
              {fears.map((fear) => {
                const current = fear.id === active.id;
                return (
                  <li key={fear.id} data-fear-row={fear.id} className="border-b border-g-hairline">
                    <button
                      type="button"
                      aria-expanded={current}
                      data-testid={`fear-${fear.id}`}
                      onClick={() => {
                        pressed.current = true;
                        setActiveId(fear.id);
                      }}
                      className={cn(
                        "group relative flex w-full items-start gap-4 py-4 pl-4 pr-2 text-left transition-colors duration-g-hover ease-g-out hover:bg-g-surface-hover",
                        current ? "bg-g-surface-sunken" : "",
                      )}
                    >
                      <span aria-hidden="true" className={cn("absolute inset-y-0 left-0 w-0.5 bg-g-ink transition-opacity duration-g-menu ease-g-out", current ? "opacity-100" : "opacity-0")} />
                      <span className="min-w-0 flex-1">
                        <span className={cn("block text-sw-step transition-colors duration-g-hover ease-g-out", current ? "text-g-ink" : "text-g-ink-2 group-hover:text-g-ink")}>“{fear.fear}”</span>
                        <GoalStatus tone={fear.verdict.tone} label={fear.verdict.label} className="mt-1.5" />
                      </span>
                      <ChevronDown aria-hidden="true" className={cn("mt-1.5 size-4 shrink-0 text-g-ink-3 transition-transform duration-g-drawer ease-sw-settle lg:-rotate-90", current ? "rotate-180 text-g-ink lg:-rotate-90" : "")} />
                    </button>
                    {current ? <FearAnswer fear={fear} className="mb-5 mt-1 animate-g-settle lg:hidden" /> : null}
                  </li>
                );
              })}
            </ul>
          </div>

          <div className="hidden lg:col-span-7 lg:block">
            <div aria-live="polite" className="sticky top-24">
              <FearAnswer fear={active} />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
