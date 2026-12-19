// GROUP-recovery (§6.7, D-413): the admin Group Plan recovery review queue.
// Admin-only durable items (parked allocations and activation emails in review). An
// administrator can retry bounded recovery or acknowledge a row with an immutable audit
// note; this panel never edits balances, refunds money or renders the page's black commit.
import { useEffect, useState } from "react";
import { useAuth } from "@/_core/auth";
import { compactDate } from "@/components/admin/paymentReviewCopy";
import { GoalButton } from "@/components/goal/GoalButton";
import { GoalEmptyState, GoalErrorState, GoalSkeletonRows } from "@/components/goal/GoalStates";
import { GoalStatus } from "@/components/goal/GoalStatus";
import { readApiJson } from "@/lib/apiResponse";

export const GROUP_PLAN_REVIEW_QUEUE_URL = "/api/admin/group-plans/review?limit=50";
export const GROUP_PLAN_REVIEW_FALLBACK_ERROR = "We could not load the Group Plan review queue";
export const GROUP_PLAN_REVIEW_ACTION_FALLBACK = "We could not record this Group Plan decision.";

export type GroupPlanReviewItem = {
  readonly kind: "allocation" | "activation_email";
  readonly id: string;
  readonly allocationId: string | null;
  readonly orderId: string | null;
  readonly site: string | null;
  readonly environment: "test" | "live" | null;
  readonly state: string;
  readonly reason: string | null;
  readonly updatedAt: string;
};

type Decision = "retry" | "acknowledge";

function itemLabel(item: GroupPlanReviewItem): string {
  return item.kind === "activation_email"
    ? `Activation email #${item.id}`
    : `Allocation ${item.allocationId ? item.allocationId.slice(0, 8) : item.id.slice(0, 8)}`;
}

function itemDetail(item: GroupPlanReviewItem): string {
  const parts = [item.kind === "activation_email" ? "Activation email" : "Allocation", item.state];
  if (item.reason) parts.push(item.reason);
  if (item.site) parts.push(item.environment ? `${item.site} · ${item.environment}` : item.site);
  parts.push(compactDate(item.updatedAt));
  return parts.join(" · ");
}

export default function GroupPlanReview() {
  const { isSignedIn, getToken } = useAuth();
  const [items, setItems] = useState<GroupPlanReviewItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  // GROUP-api mounts the recovery routes; while they are unmounted the panel stays hidden (no dead panel).
  const [available, setAvailable] = useState(true);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");

  const load = async () => {
    if (!isSignedIn) return;
    setLoading(true);
    setError("");
    try {
      const token = await getToken();
      const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
      const response = await fetch(GROUP_PLAN_REVIEW_QUEUE_URL, { headers, credentials: "include" });
      if (response.status === 404) { setAvailable(false); setItems([]); return; }
      const payload = await readApiJson<{ items?: GroupPlanReviewItem[]; error?: string }>(response, GROUP_PLAN_REVIEW_FALLBACK_ERROR);
      if (!response.ok) throw new Error(payload.error || GROUP_PLAN_REVIEW_FALLBACK_ERROR);
      setItems(Array.isArray(payload.items) ? payload.items : []);
      setLoaded(true);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : GROUP_PLAN_REVIEW_FALLBACK_ERROR);
    } finally {
      setLoading(false);
    }
  };

  const decide = async (item: GroupPlanReviewItem, decision: Decision) => {
    const allocationId = item.allocationId;
    if (!allocationId) return;
    setBusyId(item.id);
    setActionError("");
    setNotice("");
    try {
      const token = await getToken();
      const response = await fetch(`/api/admin/group-plans/review/${encodeURIComponent(allocationId)}`, {
        method: "POST",
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          "Content-Type": "application/json",
        },
        credentials: "include",
        body: JSON.stringify({ decision }),
      });
      const payload = await readApiJson<{ ok?: boolean; error?: string }>(response, GROUP_PLAN_REVIEW_ACTION_FALLBACK);
      if (!response.ok) throw new Error(payload.error || GROUP_PLAN_REVIEW_ACTION_FALLBACK);
      setNotice(decision === "retry" ? "Recovery retry recorded." : "Marked as acknowledged.");
      await load();
    } catch (decisionError) {
      setActionError(decisionError instanceof Error ? decisionError.message : GROUP_PLAN_REVIEW_ACTION_FALLBACK);
    } finally {
      setBusyId(null);
    }
  };

  useEffect(() => { void load(); }, [isSignedIn]);

  if (!isSignedIn || !available) return null;

  const status = error
    ? { status: "withdrawn" as const, label: "Queue not loaded" }
    : loading || !loaded
      ? { status: "queue_review" as const, label: "Checking the queue" }
      : items.length
        ? { status: "waiting" as const, label: `${items.length} under review` }
        : { status: "accepted" as const, label: "Queue clear" };

  return (
    <section aria-label="Group Plan recovery review" className="mt-6 border border-g-hairline bg-g-surface">
      <div className="flex items-center justify-between gap-3 border-b border-g-hairline p-4">
        <h2 className="text-g-label text-g-ink">Group Plan recovery</h2>
        <GoalStatus status={status.status} label={status.label} />
      </div>
      {error ? (
        <GoalErrorState className="p-4" title={error} retry={{ label: "Reload Group Plan review", onClick: () => { void load(); } }} />
      ) : null}
      {loading && !loaded ? <GoalSkeletonRows density="queue" count={2} className="p-4" /> : null}
      {loaded && !loading && !error && items.length === 0 ? (
        <GoalEmptyState title="No Group Plan items need review." body="Parked allocations and activation emails appear here." />
      ) : null}
      {!error && items.length > 0 ? (
        <ul>
          {items.map(item => (
            <li key={`${item.kind}-${item.id}`} className="flex flex-wrap items-center justify-between gap-3 border-b border-g-hairline p-4 last:border-b-0">
              <span className="min-w-0">
                <span className="block truncate text-g-label text-g-ink">{itemLabel(item)}</span>
                <span className="block text-g-meta text-g-ink-3">{itemDetail(item)}</span>
              </span>
              <span className="flex flex-wrap gap-2">
                <GoalButton variant="outline" size="sm" busy={busyId === item.id} busyLabel="Retrying…" disabledReason={busyId !== null && busyId !== item.id ? "Another Group Plan item is saving." : undefined} onClick={() => { void decide(item, "retry"); }}>Retry recovery</GoalButton>
                <GoalButton variant="ghost" size="sm" disabledReason={busyId !== null ? "Wait for the current action to finish." : undefined} onClick={() => { void decide(item, "acknowledge"); }}>Acknowledge</GoalButton>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {notice ? <p role="status" className="p-4 text-g-meta text-g-ink-2">{notice}</p> : null}
      {actionError ? <p role="alert" className="p-4 text-g-meta text-g-ink-2">{actionError}</p> : null}
    </section>
  );
}
