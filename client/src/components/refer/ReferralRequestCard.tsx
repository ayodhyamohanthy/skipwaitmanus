import { GoalButton } from "@/components/goal/GoalButton";
import { REFER_DOOR } from "@shared/referDoorContent";
import { referDoorArrivalMeta, type ReferDoorArrival } from "@shared/referDoorArrival";
import { referDoorSignInReturnTo, referrerSignInHref } from "@/lib/referrerSignIn";

/**
 * REFER-door-arrival (owner, 22 Dec 2026): the request a referrer was emailed about, shown as its shape.
 *
 * What it shows: the role, the place, the employment and when it was posted - every one of them a fact the
 * link carried, so the door still fetches nothing before the person chooses.
 *
 * What it does not show: the candidate's note, name or resume. Those open from the server after the work
 * email is verified, which is the same moment the seeker's identity opens (docs/TRUST.md, D-153). The
 * closed slot says that out loud rather than leaving an empty space, so the promise is demonstrated
 * instead of asserted.
 *
 * Accept and Pass are outlined, never the page's black commit: neither can do anything until the work
 * email is confirmed, and both take the person to that step rather than pretending to act.
 *
 * REFER-arrival-card-no-signin (D-1131, D-3500000): while the door's answer is No, the card renders
 * no sign-in control at all — both anchors are unmounted, not hidden — because No must leave no
 * second invitation to sign in anywhere on the page. Every other answer keeps both links unchanged.
 */
export function ReferralRequestCard({ arrival, hideActions = false }: { arrival: ReferDoorArrival; hideActions?: boolean }) {
  const meta = referDoorArrivalMeta(arrival);
  // REFER-door-arrival-return (D-1269): the email's request id survives the door into sign-in.
  const nextStep = referrerSignInHref(typeof window === "undefined" ? "/referrer-setup" : referDoorSignInReturnTo(window.location.search));
  return (
    <section
      data-testid="refer-request-card"
      aria-label="The referral request you were asked about"
      className="rounded-g-card border border-g-hairline bg-g-surface-2 p-6"
    >
      <h2 className="text-balance text-g-title text-g-ink">{arrival.role ?? REFER_DOOR.arrival.roleFallback}</h2>
      {meta.length ? <p className="mt-1 text-g-meta text-g-ink-3">{meta.join(" \u00b7 ")}</p> : null}
      <p className="mt-4 rounded-g-control border border-dashed border-g-control-edge px-3 py-2 text-g-meta text-g-ink-2">
        <span aria-hidden="true" className="mr-2 inline-block size-(--g-dot) rounded-full bg-current align-middle" />
        {REFER_DOOR.arrival.closedSlot}
      </p>
      {hideActions ? null : (
        <div className="mt-4 flex flex-wrap gap-2">
          <GoalButton variant="outline" asChild>
            <a href={nextStep}>{REFER_DOOR.arrival.accept}</a>
          </GoalButton>
          <GoalButton variant="outline" asChild>
            <a href={nextStep}>{REFER_DOOR.arrival.pass}</a>
          </GoalButton>
        </div>
      )}
      <p className="mt-3 text-g-meta text-g-ink-3">{REFER_DOOR.arrival.actionsNote}</p>
    </section>
  );
}
