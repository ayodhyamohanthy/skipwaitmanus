// GROUP-buyer-ui (§6.10): one plan and optional extra referrals per candidate. The frozen plan
// family supplies labels and included counts; the server quote is the only source of prices.
import { useId } from "react";
import { GoalButton, GoalField, GoalFieldError, GoalFilterChip, GoalNextStep } from "@/components/goal";
import type { PlanFamilyId, ReferralLevel } from "@shared/planFamily";
import {
  LEVEL_LABEL, PLAN_BY_APPLICATION, PLAN_INCLUDED, PLAN_LABEL, planExtras, planOptions,
} from "./groupBuyerCopy";

export type GroupBuyerSelection = {
  readonly plan: PlanFamilyId;
  readonly extras: Readonly<Record<ReferralLevel, number>>;
};

export function GoalGroupPlans({ emails, selections, onPlanChange, onExtraChange, currency, onCurrencyChange, mode, busy, error, offline, onBack, onQuote }: {
  emails: readonly string[];
  selections: Readonly<Record<string, GroupBuyerSelection>>;
  onPlanChange(email: string, plan: PlanFamilyId): void;
  onExtraChange(email: string, level: ReferralLevel, quantity: number): void;
  currency: "INR" | "USD";
  onCurrencyChange(currency: "INR" | "USD"): void;
  mode: "initial" | "addition";
  busy: boolean;
  error: string;
  offline: boolean;
  onBack(): void;
  onQuote(): void;
}) {
  const idPrefix = useId();
  const blockedReason = offline ? "Connect to get a quote." : emails.length === 0 ? "Add at least one candidate email first." : undefined;
  return (
    <div className="mt-6 grid gap-5">
      {mode === "addition" ? <p className="text-g-meta text-g-ink-2">Adding seats to your existing group. Existing seats and their terms do not change.</p> : null}
      <div className="grid gap-2">
        <h2 className="text-g-label text-g-ink">Currency</h2>
        <div className="flex flex-wrap gap-3 g-focus-inside" role="group" aria-label="Quote currency">
          <GoalFilterChip label="INR · India" pressed={currency === "INR"} onPressedChange={() => onCurrencyChange("INR")} />
          <GoalFilterChip label="USD · outside India" pressed={currency === "USD"} onPressedChange={() => onCurrencyChange("USD")} />
        </div>
        <p className="text-g-meta text-g-ink-3">The server quote shows the exact price in the currency you choose.</p>
      </div>
      <div className="grid gap-4">
        {emails.map((email, index) => {
          const selection = selections[email] ?? { plan: "early_to_mid" as const, extras: { early: 0, mid: 0, senior: 0, executive: 0 } };
          const levels = planExtras(selection.plan);
          const planId = `${idPrefix}-plan-${index}`;
          return (
            <section key={email} aria-label={`Plan for ${email}`} className="grid gap-3 border-t border-g-hairline pt-4">
              <p className="break-all text-g-label text-g-ink">{email}</p>
              <GoalField label="Plan" htmlFor={planId} help={PLAN_INCLUDED[selection.plan]}>
                <select
                  id={planId}
                  value={selection.plan}
                  onChange={event => onPlanChange(email, event.target.value as PlanFamilyId)}
                  className="h-(--g-control-h) w-full rounded-g-control border border-g-control-edge bg-g-surface px-3 text-g-body text-g-ink max-gdesk:h-12"
                >
                  {planOptions().map(plan => (
                    <option key={plan} value={plan}>{PLAN_LABEL[plan]}{PLAN_BY_APPLICATION[plan] ? " (by application)" : ""}</option>
                  ))}
                </select>
              </GoalField>
              <fieldset className="grid gap-2">
                <legend className="text-g-label text-g-ink">Extra referrals (optional)</legend>
                <div className="grid gap-2 gdesk:grid-cols-2">
                  {levels.map(level => {
                    const inputId = `${idPrefix}-extra-${index}-${level}`;
                    const quantity = selection.extras[level] ?? 0;
                    return (
                      <div key={level} className="flex items-center justify-between gap-3">
                        <label htmlFor={inputId} className="text-g-meta text-g-ink-2">Extra {LEVEL_LABEL[level]} referrals</label>
                        <input
                          id={inputId}
                          type="number"
                          min={0}
                          max={999}
                          step={1}
                          inputMode="numeric"
                          value={quantity}
                          onChange={event => {
                            const next = Number.parseInt(event.target.value, 10);
                            onExtraChange(email, level, Number.isFinite(next) && next > 0 ? Math.min(999, next) : 0);
                          }}
                          className="h-9 w-20 rounded-g-control border border-g-control-edge bg-g-surface px-2 text-right font-g-mono text-g-body text-g-ink"
                        />
                      </div>
                    );
                  })}
                </div>
              </fieldset>
            </section>
          );
        })}
      </div>
      {error ? <GoalFieldError role="alert">{error}</GoalFieldError> : null}
      <GoalNextStep reason="Choose a plan and any extra referrals for each candidate. The next step shows the server quote and the full renewal terms.">
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <GoalButton variant="primary" busy={busy} busyLabel="Getting quote…" disabledReason={blockedReason} onClick={onQuote}>Get a quote</GoalButton>
          <GoalButton variant="ghost" onClick={onBack}>Back to emails</GoalButton>
        </div>
      </GoalNextStep>
    </div>
  );
}
