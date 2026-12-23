// GROUP-buyer-ui (§6.10): the server quote, the full cost and the approved renewal terms. Every
// amount comes from the quote's fingerprint input; the buyer confirms the exact quote before payment.
import { GoalButton, GoalFieldError, GoalNextStep } from "@/components/goal";
import type { GroupPlanQuote } from "@shared/groupPlan";
import { formatMinor, formatQuoteExpiry, LEVEL_LABEL, PLAN_LABEL, RENEWAL_TERMS } from "./groupBuyerCopy";

export function GoalGroupQuote({ quote, expired, busy, error, offline, onBack, onRequote, onConfirm }: {
  quote: GroupPlanQuote;
  expired: boolean;
  busy: boolean;
  error: string;
  offline: boolean;
  onBack(): void;
  onRequote(): void;
  onConfirm(): void;
}) {
  const input = quote.fingerprintInput;
  const currency = input.currency;
  const byEmail = new Map<string, typeof input.lines>();
  for (const line of input.lines) {
    const current = byEmail.get(line.email) ?? [];
    byEmail.set(line.email, [...current, line]);
  }
  const blockedReason = offline
    ? "Connect to confirm this quote."
    : expired
      ? "This quote expired. Get a fresh quote."
      : undefined;
  return (
    <div className="mt-6 grid gap-5">
      <section aria-label="Quote summary" className="grid gap-2 border-t border-g-hairline pt-4">
        <h2 className="text-g-heading text-g-ink">Your quote</h2>
        <p role="status" className="text-g-meta text-g-ink-2">
          {expired ? "This quote expired. Get a fresh quote before paying." : `Quote valid until ${formatQuoteExpiry(input.expiresAt)}.`}
        </p>
        <div className="grid gap-4">
          {Array.from(byEmail.entries()).map(([email, lines]) => (
            <section key={email} aria-label={`Quote for ${email}`} className="grid gap-1 border-t border-g-hairline pt-3">
              <p className="break-all text-g-label text-g-ink">{email}</p>
              <ul className="grid gap-1 text-g-meta text-g-ink-2">
                {lines.map((line, index) => {
                  const label = line.price.kind === "banded_plan"
                    ? `${PLAN_LABEL[line.price.plan]} · monthly`
                    : `Extra ${LEVEL_LABEL[line.price.level]} referrals`;
                  return (
                    <li key={`${email}-${index}`} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                      <span>{label}{line.quantity > 1 ? ` × ${line.quantity}` : ""}</span>
                      <span className="font-g-mono text-g-ink">
                        {formatMinor(line.total, currency)}
                        {line.discount > 0 ? <span className="ml-2 text-g-ink-3">was {formatMinor(line.subtotal, currency)}</span> : null}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
        <dl className="mt-2 grid gap-1 border-t border-g-hairline pt-3 text-g-label">
          <div className="flex items-baseline justify-between gap-4">
            <dt className="text-g-ink-2">Subtotal</dt>
            <dd className="font-g-mono text-g-ink">{formatMinor(input.subtotal, currency)}</dd>
          </div>
          {input.discount > 0 ? (
            <div className="flex items-baseline justify-between gap-4">
              <dt className="text-g-ink-2">Discount</dt>
              <dd className="font-g-mono text-g-ink">−{formatMinor(input.discount, currency)}</dd>
            </div>
          ) : null}
          <div className="flex items-baseline justify-between gap-4 text-g-heading">
            <dt className="text-g-ink">Total today</dt>
            <dd className="font-g-mono text-g-ink">{formatMinor(input.total, currency)}</dd>
          </div>
        </dl>
      </section>
      <section aria-label="Renewal and refund terms" className="grid gap-2 border-t border-g-hairline pt-4">
        <h2 className="text-g-label text-g-ink">Renewal and refund terms</h2>
        <ul className="grid list-disc gap-1 pl-5 text-g-meta text-g-ink-2">
          {RENEWAL_TERMS.map(term => <li key={term}>{term}</li>)}
        </ul>
      </section>
      {error ? <GoalFieldError role="alert">{error}</GoalFieldError> : null}
      <GoalNextStep reason="Review the total and the renewal terms. Confirming locks this quote; you then continue to the payment provider.">
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <GoalButton variant="primary" busy={busy} busyLabel="Confirming…" disabledReason={blockedReason} onClick={onConfirm}>Confirm and continue to payment</GoalButton>
          <GoalButton variant="ghost" onClick={onRequote}>Get a fresh quote</GoalButton>
          <GoalButton variant="ghost" onClick={onBack}>Back to plans</GoalButton>
        </div>
      </GoalNextStep>
    </div>
  );
}
