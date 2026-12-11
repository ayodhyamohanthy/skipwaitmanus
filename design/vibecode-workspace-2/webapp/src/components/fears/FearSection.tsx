import { ArrowRight } from "lucide-react";
import { Fragment, useState } from "react";
import { Link } from "react-router-dom";
import { Reveal } from "@/components/landing/Reveal";
import { copy, fearSets, type FearId } from "@/lib/copy";
import type { Side } from "@/lib/sides";
import { FearAnswer } from "./FearAnswer";
import { FearCard } from "./FearCard";
import { FearLead } from "./FearLead";
import { FearLimits } from "./FearLimits";
import { FearSides } from "./FearSides";

/** The one thing an employee can do about the fear that stops most of them: answer the policy question, before any work email. */
function PolicyLink() {
  return (
    <Link
      to={{ pathname: "/refer", hash: "#policy" }}
      data-testid="fear-policy-link"
      className="inline-flex min-h-11 items-center gap-2 rounded-g-keycap text-g-label font-medium text-g-ink underline-offset-4 hover:underline"
    >
      {copy.fears.policyAction}
      <ArrowRight aria-hidden="true" className="size-4" strokeWidth={1.75} />
    </Link>
  );
}

/**
 * The fears, under the black band on both pages, in the landing's own hand:
 * drawn frames and a few words. Each fear is in the person's own words with
 * an honest verdict beside it (some are true, and the page says so), and the
 * drawing is the answer. A line appears only when a card is pressed, in a row
 * that opens right under it. `side` is whose fears the page starts on; the
 * other side's are one press away.
 */
export function FearSection({ side: startSide }: { side: Side }) {
  const [side, setSide] = useState<Side>(startSide);
  const [openId, setOpenId] = useState<FearId | null>(null);
  const set = fearSets[side];

  const choose = (next: Side) => {
    setSide(next);
    setOpenId(null);
  };

  return (
    <section id="fears" aria-labelledby="fears-heading" data-testid="fears" data-side={side} className="scroll-mt-6 py-14 gdesk:py-20">
      <div className="sw-width">
        <Reveal className="flex flex-col gap-5 gdesk:flex-row gdesk:items-end gdesk:justify-between">
          <h2 id="fears-heading" className="text-sw-story text-g-ink">
            {copy.fears.heading.map((line) => (
              <span key={line} className="block">
                {line}
              </span>
            ))}
          </h2>
          <FearSides side={side} onChange={choose} />
        </Reveal>

        {/* Keyed on the side, so the other side's fears settle in as one piece. */}
        <div key={side} className="animate-g-settle">
          <div className="mt-8 gdesk:mt-12">
            <FearLead fear={set.lead} action={side === "referrer" ? <PolicyLink /> : undefined} />
          </div>

          {/* Dense rows: an open answer takes the whole row under its card, and the cards after it fill in beside the card. */}
          <div className="mt-8 grid grid-flow-row-dense grid-cols-2 gap-x-3 gap-y-8 gdesk:mt-12 gdesk:grid-cols-3 gdesk:gap-x-8 gdesk:gap-y-10">
            {set.fears.map((fear) => (
              <Fragment key={fear.id}>
                <FearCard fear={fear} open={openId === fear.id} onToggle={() => setOpenId((current) => (current === fear.id ? null : fear.id))} />
                {openId === fear.id ? <FearAnswer fear={fear} /> : null}
              </Fragment>
            ))}
          </div>

          <FearLimits limits={set.limits} />
        </div>
      </div>
    </section>
  );
}
