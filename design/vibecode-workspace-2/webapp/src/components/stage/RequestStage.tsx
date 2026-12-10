import { useState } from "react";

import { RequestCard, type Outcome } from "@/components/stage/RequestCard";
import { EmployeeZone, SeekerZone } from "@/components/stage/StageZones";
import { copy } from "@/lib/copy";
import type { Side } from "@/lib/sides";

const text = copy.stage;

function Join() {
  return (
    <>
      <span aria-hidden="true" className="sw-join-y mx-auto block h-4 md:hidden" />
      <span aria-hidden="true" className="sw-join-x hidden w-full md:block" />
    </>
  );
}

/**
 * The picture the page opens with: two strangers and the one request between
 * them. It is the product's promise as something to press, not to read: what
 * is hidden from whom, and that the decision is the employee's.
 */
export function RequestStage({ side }: { side: Side }) {
  const [outcome, setOutcome] = useState<Outcome>("waiting");
  const open = outcome === "accepted";

  const caption = side === "referrer" ? text.captions.referrer[outcome] : open ? text.captions.seeker.accepted : text.captions.seeker.waiting;

  return (
    <figure aria-label={text.label} className="sw-dots rounded-g-popover border border-g-hairline p-4 gdesk:p-6" data-testid="request-stage">
      <div className="grid items-center md:grid-cols-[minmax(0,0.75fr)_20px_minmax(0,1.2fr)_20px_minmax(0,0.75fr)] xl:grid-cols-[230px_minmax(24px,1fr)_380px_minmax(24px,1fr)_230px]">
        <SeekerZone you={side === "seeker"} open={open} />
        <Join />
        <RequestCard side={side} outcome={outcome} onOutcome={setOutcome} />
        <Join />
        <EmployeeZone you={side === "referrer"} />
      </div>
      <figcaption aria-live="polite" className="mt-4 text-center text-g-body text-g-ink gdesk:mt-5" data-testid="stage-caption">
        <span key={caption} className="inline-block animate-g-settle">
          {caption}
        </span>
      </figcaption>
    </figure>
  );
}
