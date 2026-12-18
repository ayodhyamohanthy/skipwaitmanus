import { ClipboardList } from "lucide-react";
import { GoalButton } from "@/components/goal/GoalButton";
import { buildPortalKit, type PortalKitSource } from "@shared/portalKit";

export type PortalKitProps = {
  /** The access-gated packet the conversation already holds; null hides the kit. */
  packet: PortalKitSource | null;
  /** The thread's composer is open to this referrer, so "ask them in the messages below" is true. */
  canMessage: boolean;
  /** The packet's own copy-and-announce path, so one status region speaks for every copy. */
  onCopy: (value: string, done: string, event: string) => void;
};

/**
 * REFER-portal-kit (D-556): the packet as one block for the employer's own referral form or a referral
 * email, plus an honest line when the form's email field cannot be filled from this request. Nothing is
 * submitted for the referrer; they submit it themselves, then mark it Referred so it is tracked here.
 */
export function PortalKit({ packet, canMessage, onCopy }: PortalKitProps) {
  const kit = buildPortalKit(packet);
  if (!kit) return null;
  return (
    <div className="mt-2" data-clarity-mask="true">
      {kit.fieldCount > 1 ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <GoalButton variant="outline" size="sm" leadingIcon={ClipboardList} onClick={() => onCopy(kit.copyAll, "All details copied.", "journey_portal_kit_copied")}>Copy all details</GoalButton>
          <p className="text-g-meta text-g-ink-2">One block, ready to paste into a referral email or a form with one box.</p>
        </div>
      ) : null}
      {kit.emailShared ? null : (
        <p className="mt-2 text-pretty text-g-meta text-g-ink-2">
          {canMessage
            ? "Most referral forms also ask for their email. It isn’t in this request, so ask them for it in the messages below."
            : "Most referral forms also ask for their email. It isn’t in this request."}
        </p>
      )}
    </div>
  );
}
