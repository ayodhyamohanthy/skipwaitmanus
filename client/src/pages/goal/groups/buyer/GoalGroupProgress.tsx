// GROUP-buyer-ui (§6.10): paid, partial, activation and email progress for one group order, with
// a provider recheck and the add-one-seat entry from the original group's page. The buyer sees
// only their own order, allocations and coarse component states; no candidate identity or provider
// reference appears here.
import { GoalButton, GoalFieldError, GoalNextStep } from "@/components/goal";
import {
  ALLOCATION_PROGRESS, ALLOCATION_STATE_LABEL, COMPONENT_KIND_LABEL, COMPONENT_PURPOSE_LABEL,
  COMPONENT_STATE_LABEL, formatMinor, ORDER_STATE_LABEL, PLAN_LABEL,
} from "./groupBuyerCopy";
import type { GroupBuyerOrder, GroupBuyerRecoveryView } from "./groupBuyerApi";

export function GoalGroupProgress({ order, recovery, busy, error, notice, offline, onRefresh, onAddSeat, onStartNew }: {
  order: GroupBuyerOrder;
  recovery: GroupBuyerRecoveryView | null;
  busy: boolean;
  error: string;
  notice: string;
  offline: boolean;
  onRefresh(): void;
  onAddSeat(): void;
  onStartNew(): void;
}) {
  const recoveryAllocations = new Map((recovery?.allocations ?? []).map(allocation => [allocation.id, allocation]));
  const orderState = recovery?.state ?? order.state;
  const canAddSeat = ["paid", "activating", "complete"].includes(orderState);
  const blockedReason = offline ? "Connect to refresh this order." : undefined;
  return (
    <div className="mt-6 grid gap-5">
      <section aria-label="Order progress" className="grid gap-2 border-t border-g-hairline pt-4">
        <h2 className="text-g-heading text-g-ink">Order progress</h2>
        <p role="status" className="text-g-meta text-g-ink-2">
          {ORDER_STATE_LABEL[orderState]} · {formatMinor(recovery?.total ?? order.total, recovery?.currency ?? order.currency)} · {order.paidSeatCount} paid {order.paidSeatCount === 1 ? "seat" : "seats"}
        </p>
        {recovery?.requiresReview || orderState === "requires_review" ? (
          <p role="alert" className="text-g-meta text-g-ink-2">This order needs a review by our team. Nothing else is charged while it is reviewed.</p>
        ) : null}
        {order.kind.kind === "addition" ? <p className="text-g-meta text-g-ink-2">This order added seats to your existing group; the existing seats did not change.</p> : null}
        <ul className="grid gap-3 border-t border-g-hairline pt-3">
          {order.allocations.map(allocation => {
            const state = recoveryAllocations.get(allocation.id)?.state ?? allocation.state;
            return (
              <li key={allocation.id} className="grid gap-1 border-b border-g-hairline pb-3 last:border-b-0 last:pb-0">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-g-label">
                  <span className="min-w-0 break-all text-g-ink">{allocation.email} · {PLAN_LABEL[allocation.plan]}</span>
                  <span className="font-g-mono text-g-ink-2">{formatMinor(allocation.amountShare.total, allocation.currency)}</span>
                </div>
                <p className="text-g-meta text-g-ink-2">{ALLOCATION_STATE_LABEL[state]}. {ALLOCATION_PROGRESS[state]}</p>
              </li>
            );
          })}
        </ul>
      </section>
      {recovery ? (
        <section aria-label="Payment components" className="grid gap-2 border-t border-g-hairline pt-4">
          <h2 className="text-g-label text-g-ink">Payment components</h2>
          <ul className="grid gap-2">
            {recovery.components.map(component => (
              <li key={component.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-g-meta">
                <span className="text-g-ink">{COMPONENT_PURPOSE_LABEL[component.purpose]} · {COMPONENT_KIND_LABEL[component.kind]}</span>
                <span className="text-g-ink-2">
                  {COMPONENT_STATE_LABEL[component.state]}
                  {component.hasInvoice ? " · invoice recorded" : ""}
                  {component.hasSubscription ? " · subscription recorded" : ""}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <p className="text-g-meta text-g-ink-2">Provider status is not loaded yet. Refresh status to check the payment components.</p>
      )}
      {notice ? <p role="status" className="text-g-meta text-g-ink-2">{notice}</p> : null}
      {error ? <GoalFieldError role="alert">{error}</GoalFieldError> : null}
      <GoalNextStep reason={canAddSeat
        ? "Add one seat to this group without changing the existing seats, or refresh the status after the provider confirms."
        : "Refresh the status after the payment provider confirms. You can add one seat once the order is paid."}>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          {canAddSeat ? (
            <>
              <GoalButton variant="primary" onClick={onAddSeat}>Add one seat</GoalButton>
              <GoalButton variant="ghost" busy={busy} busyLabel="Refreshing…" disabledReason={blockedReason} onClick={onRefresh}>Refresh status</GoalButton>
            </>
          ) : (
            <GoalButton variant="primary" busy={busy} busyLabel="Refreshing…" disabledReason={blockedReason} onClick={onRefresh}>Refresh status</GoalButton>
          )}
          <GoalButton variant="ghost" onClick={onStartNew}>Start a new group</GoalButton>
        </div>
      </GoalNextStep>
    </div>
  );
}
