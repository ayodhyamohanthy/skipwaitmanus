// FIRSTVISIT-pricing-consistency (packet §2.13): the caller's own per-request
// ledger rows (GET /api/credits/ledger, shared/creditLedger.ts), the same
// append-only rows the balance is built from. Wording is referral-only
// (D-173, D-180): no string here says "credit", "credits" or the noun "ask".
import { GoalNum } from "@/components/goal";
import type { CreditLedgerEntry, TokenLedgerKind } from "@shared/creditLedger";
import { kitDate } from "./format";

const ROW_LABELS: Record<TokenLedgerKind, string> = {
  purchase: "Added by a payment",
  direct_request: "Used for a referral request",
  admin_adjustment: "Adjusted by support",
  company_coverage_reward: "Reward added",
  personal_referral_reward: "Reward added",
  invite_reward_pending: "Invite reward pending",
  invite_reward_granted: "Invite reward added",
  withdrawal_refund: "Returned after withdrawal",
  promo_grant: "Bonus referrals added",
  promo_spend: "Used for a referral request",
  expiry_refund: "Returned after expiry",
  plan_grant: "From your plan",
  plan_credit_carryover: "Carried over from last cycle",
  plan_credit_expiry: "Plan referrals that expired",
  welcome_grant: "Welcome referrals added",
  credit_spend: "Used for a referral request",
  trial_grant: "Trial referrals added",
};

/** One plain label per ledger kind, never the internal word "credit" (D-180). */
export function ledgerRowLabel(kind: TokenLedgerKind): string {
  return ROW_LABELS[kind];
}

const signed = (credits: number) => `${credits > 0 ? "+" : ""}${credits}`;
const requestId = (entry: CreditLedgerEntry) =>
  entry.reference?.type === "referral_request" && /^\d+$/.test(entry.reference.id) ? entry.reference.id : null;

/** The per-request history: every row the server sent, or its honest empty and failed states. */
export function HistorySection({ entries, onRetry }: { entries: CreditLedgerEntry[] | null; onRetry: () => void }) {
  return (
    <section data-testid="goal-billing-history" className="mt-6 border border-g-hairline p-4 gdesk:p-5">
      <h2 className="text-g-heading text-g-ink">Referral request history</h2>
      {entries === null ? (
        <>
          <p className="mt-3 text-g-meta text-g-ink-2">We could not load your referral request history.</p>
          <button type="button" onClick={onRetry} className="g-hit mt-1 text-g-meta text-g-ink-2 underline underline-offset-[3px] hover:text-g-ink">Try again</button>
        </>
      ) : entries.length === 0 ? (
        <p className="mt-3 text-g-meta text-g-ink-2">No referral request history yet.</p>
      ) : (
        <ul aria-label="Referral request history" className="mt-2">
          {entries.map(entry => (
            <li key={entry.id} className="flex min-h-12 items-center gap-3 border-b border-g-hairline py-3 last:border-b-0">
              <span className="w-24 shrink-0 text-g-meta text-g-ink-3">{kitDate(entry.createdAt) ?? "Recorded"}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-g-label text-g-ink">{ledgerRowLabel(entry.kind)}</span>
                {requestId(entry) ? <span className="block truncate text-g-meta text-g-ink-3">Referral request #{requestId(entry)}</span> : null}
              </span>
              <span className="text-g-label text-g-ink"><GoalNum>{signed(entry.credits)}</GoalNum></span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
