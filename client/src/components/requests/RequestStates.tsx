// Shared loading and recovery states for the released /landed journey.
// Keep the existing announcements, reassurance and callbacks on goal primitives.
import { GoalButton } from "@/components/goal/GoalButton";
import { GoalErrorState, GoalSkeletonRows } from "@/components/goal/GoalStates";

export function RequestsLoading({ slow }: { slow: boolean }) {
  return (
    <div role="status" aria-busy="true" aria-live="polite" data-skipwait-loading="true" className="border border-g-hairline bg-g-surface px-4 py-6 gdesk:px-5">
      <p className="text-g-label text-g-ink">Loading your requests…</p>
      <p className="mt-1 text-g-meta text-g-ink-2">Routing checks usually take a second.</p>
      {/* REQUEST-states-polish: the slow reassurance sits above the skeleton rows so at 320px it is
          visible above the sticky bottom bar at scrollY 0 instead of below the fold. */}
      {slow ? <p data-skipwait-loading-slow="true" className="mt-4 text-g-meta text-g-ink-2">This is taking longer than expected. You can keep waiting or come back in a moment — nothing was lost.</p> : null}
      <div aria-hidden="true" className="mt-4">
        <GoalSkeletonRows density="company" count={3} className="px-0" />
      </div>
    </div>
  );
}

type AlertPanelProps = { title: string; detail: string; reassurance: string; retryLabel: string; onRetry: () => void; dismissLabel: string; onDismiss: () => void; className?: string };

export function RequestsAlert({ title, detail, reassurance, retryLabel, onRetry, dismissLabel, onDismiss, className = "" }: AlertPanelProps) {
  // REQUEST-states-polish: a 503 (or any failure whose message is the title) repeated the title as the
  // detail; show the detail only when it adds something.
  const body = detail.trim() && detail.trim() !== title.trim() ? detail : undefined;
  return (
    <div data-skipwait-error="true" className={`border border-g-hairline bg-g-surface ${className}`}>
      <GoalErrorState title={title} body={body} retry={{ label: retryLabel, onClick: onRetry }} />
      <div className="px-4 pb-6 gdesk:px-5">
        <p className="text-g-meta text-g-ink-2">{reassurance}</p>
        <GoalButton type="button" variant="outline" className="mt-4" onClick={onDismiss}>{dismissLabel}</GoalButton>
      </div>
    </div>
  );
}
