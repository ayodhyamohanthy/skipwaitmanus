// D-057-referrer-continuity.ui: the account settings continuity block. It shows the personal-login
// status and the private aggregate record; the page's chosen next step (AccountSection) holds the
// one black commit, so this panel carries no primary action.
import { GoalButton } from "@/components/goal/GoalButton";
import type { ReferrerContinuityStatus } from "@/hooks/useReferrerContinuity";
import { PrivateReferrerHistory } from "./PrivateReferrerHistory";

function StatusDot() {
  return <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-g-ink" />;
}

export function ReferrerContinuityPanel({ status }: { status: ReferrerContinuityStatus }) {
  if (status.status === "disabled" || status.status === "signed-out") return null;
  return (
    <section aria-labelledby="referrer-continuity-panel-heading" data-testid="referrer-continuity-panel" className="mt-8 border-t border-g-hairline pt-6">
      <h3 id="referrer-continuity-panel-heading" className="text-g-heading text-g-ink">Your referral record</h3>
      <p className="mt-2 text-g-meta text-g-ink-2">A personal login keeps this record with you if you change jobs or take a break. It never gives company access on its own.</p>
      {status.status === "checking" ? <p role="status" className="mt-3 text-g-meta text-g-ink-2">Checking your personal login and record…</p> : null}
      {status.status === "offline" ? <p role="status" className="mt-3 text-g-meta text-g-ink-2">You're offline. Reconnect to see your personal login and record. Nothing was changed.</p> : null}
      {status.status === "error" ? (
        <div role="alert" className="mt-3">
          <p className="text-g-meta text-g-ink-2">We could not load your personal login or record. Nothing was changed.</p>
          <GoalButton className="mt-2" size="sm" variant="ghost" flush onClick={status.retry}>{status.retrying ? "Trying again…" : "Try again"}</GoalButton>
        </div>
      ) : null}
      {status.status === "ready" ? (
        <>
          <p className="mt-3 flex items-center gap-2 text-g-label text-g-ink"><StatusDot />{status.state.personalLogin === "linked" ? "Personal login · Added" : "Personal login · Not added yet"}</p>
          {status.state.personalLogin === "absent" ? <p className="mt-1 text-g-meta text-g-ink-2">Add one from your next step above to keep your record if you change jobs.</p> : null}
          <PrivateReferrerHistory status="ready" state={status.state} />
        </>
      ) : null}
    </section>
  );
}
