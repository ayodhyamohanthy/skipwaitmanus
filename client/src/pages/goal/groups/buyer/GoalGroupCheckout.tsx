// GROUP-buyer-ui (§6.10): the confirmed order and the provider payment page(s). The buyer pays on
// the provider page; this screen never collects card details and never claims payment before the
// provider confirms it.
import { GoalButton, GoalFieldError, GoalNextStep } from "@/components/goal";
import { ALLOCATION_STATE_LABEL, formatMinor, PLAN_LABEL } from "./groupBuyerCopy";
import type { GroupBuyerCheckout, GroupBuyerOrder } from "./groupBuyerApi";

const PAGE_STATE_LABEL: Readonly<Record<string, string>> = {
  pending_payment: "Waiting for payment",
  created: "Checkout created",
  requested: "Payment requested",
  succeeded: "Paid",
  cancelled: "Cancelled",
  acknowledged: "Acknowledged",
};

export function GoalGroupCheckout({ order, checkout, busy, error, offline, onCheckout, onRecover, onViewProgress, onStartNew }: {
  order: GroupBuyerOrder;
  checkout: GroupBuyerCheckout | null;
  busy: boolean;
  error: string;
  offline: boolean;
  onCheckout(): void;
  onRecover(): void;
  onViewProgress(): void;
  onStartNew(): void;
}) {
  const pages = checkout?.pages ?? [];
  const firstUrl = pages.find(page => page.checkoutUrl !== null)?.checkoutUrl ?? checkout?.checkoutUrl ?? null;
  const blockedReason = offline ? "Connect to continue to the payment provider." : undefined;
  return (
    <div className="mt-6 grid gap-5">
      <section aria-label="Confirmed order" className="grid gap-2 border-t border-g-hairline pt-4">
        <h2 className="text-g-heading text-g-ink">Confirmed order</h2>
        <p className="text-g-meta text-g-ink-2">Order {order.id.slice(0, 8)} · {order.allocations.length} {order.allocations.length === 1 ? "seat" : "seats"} · {formatMinor(order.total, order.currency)}</p>
        <ul className="grid gap-2 border-t border-g-hairline pt-3">
          {order.allocations.map(allocation => (
            <li key={allocation.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-g-meta">
              <span className="min-w-0 break-all text-g-ink">{allocation.email} · {PLAN_LABEL[allocation.plan]}</span>
              <span className="font-g-mono text-g-ink-2">{formatMinor(allocation.amountShare.total, allocation.currency)} · {ALLOCATION_STATE_LABEL[allocation.state]}</span>
            </li>
          ))}
        </ul>
      </section>
      {checkout ? (
        <section aria-label="Payment pages" className="grid gap-2 border-t border-g-hairline pt-4">
          <h2 className="text-g-label text-g-ink">Payment {pages.length === 1 ? "page" : "pages"}</h2>
          {checkout.replayed ? <p className="text-g-meta text-g-ink-2">This is the same checkout you already started; nothing was charged twice.</p> : null}
          {pages.length > 0 ? (
            <ul className="grid gap-2">
              {pages.map((page, index) => (
                <li key={page.componentId} className="flex flex-wrap items-center justify-between gap-3 border-t border-g-hairline pt-2 text-g-meta">
                  <span className="text-g-ink">Payment page {index + 1} · {PAGE_STATE_LABEL[page.state] ?? page.state}</span>
                  {page.checkoutUrl ? (
                    <GoalButton variant="outline" size="sm" asChild>
                      <a href={page.checkoutUrl} target="_blank" rel="noopener noreferrer">Open payment page</a>
                    </GoalButton>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-g-meta text-g-ink-2">The provider did not return a payment page. Recover this checkout before starting another; nothing was charged twice.</p>
          )}
        </section>
      ) : null}
      {error ? <GoalFieldError role="alert">{error}</GoalFieldError> : null}
      <GoalNextStep reason={checkout
        ? "Complete the payment on the provider page. We update this order when the provider confirms it."
        : "The order is confirmed. Continue to the payment provider to pay; nothing is charged until you complete the provider page."}>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          {checkout ? (
            firstUrl ? (
              <GoalButton variant="primary" asChild>
                <a href={firstUrl} target="_blank" rel="noopener noreferrer">Open payment page</a>
              </GoalButton>
            ) : (
              <GoalButton variant="primary" busy={busy} busyLabel="Recovering…" disabledReason={blockedReason} onClick={onRecover}>Recover checkout</GoalButton>
            )
          ) : (
            <GoalButton variant="primary" busy={busy} busyLabel="Starting payment…" disabledReason={blockedReason} onClick={onCheckout}>Continue to payment</GoalButton>
          )}
          {checkout ? <GoalButton variant="ghost" busy={busy} busyLabel="Recovering…" disabledReason={blockedReason} onClick={onRecover}>Recover checkout</GoalButton> : null}
          <GoalButton variant="ghost" onClick={onViewProgress}>View order progress</GoalButton>
          <GoalButton variant="ghost" onClick={onStartNew}>Start a new group</GoalButton>
        </div>
      </GoalNextStep>
    </div>
  );
}
