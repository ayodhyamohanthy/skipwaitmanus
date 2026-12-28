// GROUP-buyer-ui (§6.10): paste the candidate emails, see every invalid and duplicate entry before
// continuing, and explicitly review them. The parser is pure and never looks up an account.
import { GoalButton, GoalField, GoalFieldError, GoalNextStep, GoalNum } from "@/components/goal";
import type { RecipientListResult } from "@shared/groupPlanRecipients";
import { GROUP_RECIPIENT_LIMIT } from "@shared/groupPlanRecipients";

export function GoalGroupRecipients({ recipientInput, onRecipientInputChange, parsed, diagnosticsReviewed, onDiagnosticsReviewedChange, busy, error, offline, onContinue }: {
  recipientInput: string;
  onRecipientInputChange(value: string): void;
  parsed: RecipientListResult;
  diagnosticsReviewed: boolean;
  onDiagnosticsReviewedChange(value: boolean): void;
  busy: boolean;
  error: string;
  offline: boolean;
  onContinue(): void;
}) {
  const needsReview = parsed.invalid.length > 0 || parsed.duplicates.length > 0;
  const blockedReason = offline
    ? "Connect to continue with your group order."
    : parsed.overLimit
      ? `You can buy seats for up to ${GROUP_RECIPIENT_LIMIT} candidates at a time.`
      : parsed.valid.length === 0
        ? "Paste at least one candidate email to continue."
        : needsReview && !diagnosticsReviewed
          ? "Review the invalid and duplicate entries before continuing."
          : undefined;
  return (
    <div className="mt-6 grid gap-5">
      <GoalField
        label="Candidate emails"
        htmlFor="group-recipient-emails"
        help="Paste one email per line, or separate them with commas. We never create an account from this list."
      >
        <textarea
          id="group-recipient-emails"
          value={recipientInput}
          onChange={event => onRecipientInputChange(event.target.value)}
          rows={7}
          spellCheck={false}
          autoComplete="off"
          placeholder="asha@example.com&#10;ravi@example.com"
          className="w-full rounded-g-control border border-g-control-edge bg-g-surface px-3 py-2 font-g-mono text-g-body text-g-ink placeholder:text-g-ink-3"
        />
      </GoalField>
      <section aria-label="Recipient preview" className="grid gap-2 border-t border-g-hairline pt-4">
        <p role="status" className="text-g-meta text-g-ink-2">
          <GoalNum>{parsed.valid.length}</GoalNum> {parsed.valid.length === 1 ? "valid email" : "valid emails"}
          {parsed.invalid.length > 0 ? <> · <GoalNum>{parsed.invalid.length}</GoalNum> invalid</> : null}
          {parsed.duplicates.length > 0 ? <> · <GoalNum>{parsed.duplicates.length}</GoalNum> {parsed.duplicates.length === 1 ? "duplicate" : "duplicates"}</> : null}
        </p>
        {parsed.overLimit ? <GoalFieldError role="alert">You can buy seats for up to {GROUP_RECIPIENT_LIMIT} candidates at a time. Remove {parsed.valid.length - GROUP_RECIPIENT_LIMIT} to continue.</GoalFieldError> : null}
        {parsed.invalid.length > 0 ? (
          <div className="grid gap-1">
            <h2 className="text-g-label text-g-ink">Invalid entries</h2>
            <ul className="grid gap-1 text-g-meta text-g-ink-2">
              {parsed.invalid.map(entry => (
                <li key={`invalid-${entry.entry}`}>Entry {entry.entry}: {entry.reason === "too_long" ? "this address is too long" : "not an email address"} — {entry.value}</li>
              ))}
            </ul>
          </div>
        ) : null}
        {parsed.duplicates.length > 0 ? (
          <div className="grid gap-1">
            <h2 className="text-g-label text-g-ink">Duplicate entries</h2>
            <ul className="grid gap-1 text-g-meta text-g-ink-2">
              {parsed.duplicates.map(entry => (
                <li key={`duplicate-${entry.entry}`}>Entry {entry.entry} repeats entry {entry.firstEntry}: {entry.value}</li>
              ))}
            </ul>
          </div>
        ) : null}
        {needsReview ? (
          <label className="mt-1 flex items-start gap-2 text-g-meta text-g-ink-2">
            <input
              type="checkbox"
              checked={diagnosticsReviewed}
              onChange={event => onDiagnosticsReviewedChange(event.target.checked)}
              className="mt-0.5 size-4 shrink-0 accent-g-ink"
            />
            <span>I reviewed the invalid and duplicate entries. Only the valid emails will be quoted.</span>
          </label>
        ) : null}
      </section>
      {error ? <GoalFieldError role="alert">{error}</GoalFieldError> : null}
      <GoalNextStep reason="Paste the candidate emails, review any invalid or duplicate entries, then choose a plan for each candidate.">
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <GoalButton variant="primary" busy={busy} busyLabel="Checking…" disabledReason={blockedReason} onClick={onContinue}>Continue to plans</GoalButton>
        </div>
      </GoalNextStep>
    </div>
  );
}
