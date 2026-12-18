// D-057-referrer-continuity.ui: the private aggregate history. Visible to its signed-in owner before
// step-up and during a gap; it never exposes request IDs, seeker names, files, messages or outcomes,
// and an unavailable read is an error, never a zero.
import { GoalButton } from "@/components/goal/GoalButton";
import type { ContinuityState } from "@shared/referrerContinuity";

export type PrivateHistoryStatus = "checking" | "ready" | "error" | "offline";

function HistoryStat({ value, label }: { value: number; label: string }) {
  return (
    <div className="rounded-[10px] border border-g-hairline px-4 py-3">
      <strong className="block font-g-mono text-[24px] font-semibold leading-none tabular-nums">{value}</strong>
      <span className="mt-1 block text-g-meta text-g-ink-2">{label}</span>
    </div>
  );
}

export function PrivateReferrerHistory({ status, state, onRetry, heading = "h3" }: {
  status: PrivateHistoryStatus;
  state?: ContinuityState | null;
  onRetry?: () => void;
  heading?: "h2" | "h3";
}) {
  const Heading = heading;
  return (
    <section aria-labelledby="private-referrer-history-heading" data-testid="private-referrer-history" className="mt-4 rounded-[10px] border border-g-hairline p-4 gdesk:p-5">
      <Heading id="private-referrer-history-heading" className="text-g-label text-g-ink">Your private record</Heading>
      <p className="mt-1 text-g-meta text-g-ink-2">Private to you, and it stays with your account across job changes. It never shows whose requests they were.</p>
      {status === "checking" ? <p role="status" className="mt-3 text-g-meta text-g-ink-2">Checking your private record…</p> : null}
      {status === "offline" ? <p role="status" className="mt-3 text-g-meta text-g-ink-2">You're offline. Reconnect to see your private record. Nothing was changed.</p> : null}
      {status === "error" ? (
        <div role="alert" className="mt-3">
          <p className="text-g-meta text-g-ink-2">We could not load your private record. Nothing was changed.</p>
          {onRetry ? <GoalButton className="mt-2" size="sm" variant="ghost" flush onClick={onRetry}>Try again</GoalButton> : null}
        </div>
      ) : null}
      {status === "ready" && state ? (
        <>
          {state.employment === "gap" ? (
            <p className="mt-3 text-g-meta text-g-ink-2">You're between companies. Your record stays private and stays with you.</p>
          ) : null}
          <div className="mt-3 grid grid-cols-2 gap-2 max-gdesk:grid-cols-1" aria-label="Your referral totals">
            <HistoryStat value={state.history.acceptedCount} label="referrals accepted" />
            <HistoryStat value={state.history.referredCount} label="marked referred" />
          </div>
        </>
      ) : null}
    </section>
  );
}
