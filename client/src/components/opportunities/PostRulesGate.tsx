// RULES-ask (D-517): the seeker reads a post's rules before the request is sent.
// Every check needs a tick and every ask needs an answer; the cost line stays on
// the same step, before anything can be spent. The parent owns answers and send.
import { useId, type ReactNode } from "react";
import type { OpportunityAskRule, OpportunityAskRuleAnswers, OpportunityAskRules } from "@shared/opportunityAskRules";

export type PostRuleAnswerDraft = { met: boolean; answer: string };
export type PostRuleAnswersDraft = PostRuleAnswerDraft[];

export function postRulesCountLabel(count: number): string {
  return `${count} ${count === 1 ? "rule" : "rules"} before you ask`;
}

export function emptyPostRuleAnswers(rules: readonly OpportunityAskRule[]): PostRuleAnswersDraft {
  return rules.map(rule => ({ met: false, answer: rule.kind === "check" ? "" : "" }));
}

export function isPostRulesComplete(rules: readonly OpportunityAskRule[], answers: readonly PostRuleAnswerDraft[]): boolean {
  return rules.length > 0 && rules.every((rule, index) => {
    const answer = answers[index];
    if (!answer) return false;
    return rule.kind === "check" ? answer.met === true : answer.answer.trim().length > 0 && answer.answer.trim().length <= 280;
  });
}

export function serializePostRuleAnswers(rules: readonly OpportunityAskRule[], answers: readonly PostRuleAnswerDraft[]): OpportunityAskRuleAnswers | null {
  if (!isPostRulesComplete(rules, answers)) return null;
  return rules.map((rule, index) => rule.kind === "check"
    ? { kind: "check" as const, met: true as const }
    : { kind: "ask" as const, answer: answers[index].answer.trim() });
}

export type PostRulesGateProps = {
  rules: OpportunityAskRules;
  answers: PostRuleAnswersDraft;
  onChange(index: number, answer: PostRuleAnswerDraft): void;
  onRequest(): void;
  requestLabel?: string;
  disabledReason?: string;
  costLine?: ReactNode;
  reportHref?: string;
  /** The composer keeps its own single Send button, so the embedded step hides this button. */
  showRequest?: boolean;
};

export function PostRulesGate(props: PostRulesGateProps) {
  const headingId = useId();
  const complete = isPostRulesComplete(props.rules, props.answers);
  if (props.rules.length === 0) return null;
  const disabled = !complete || Boolean(props.disabledReason);
  return (
    <section data-testid="post-rules-gate" aria-labelledby={headingId} className="grid gap-3 rounded-g-control border border-g-hairline bg-g-surface-sunken p-4">
      <div className="grid gap-1">
        <h3 id={headingId} className="text-g-label text-g-ink">{postRulesCountLabel(props.rules.length)}</h3>
        <p className="text-pretty text-g-meta text-g-ink-2">The referrer wrote these rules. Answer each one before you request.</p>
      </div>
      <ol className="grid gap-3">
        {props.rules.map((rule, index) => {
          const answer = props.answers[index] ?? { met: false, answer: "" };
          return (
            <li key={`${rule.kind}-${index}`} className="grid gap-1.5">
              {rule.kind === "check" ? (
                <label className="flex items-start gap-2 text-g-body text-g-ink">
                  <input
                    type="checkbox"
                    checked={answer.met}
                    className="mt-1 size-4 shrink-0"
                    onChange={event => props.onChange(index, { ...answer, met: event.target.checked })}
                  />
                  <span>{rule.text}</span>
                </label>
              ) : (
                <label className="grid gap-1.5 text-g-body text-g-ink">
                  <span>{rule.text}</span>
                  <textarea
                    value={answer.answer}
                    maxLength={280}
                    rows={2}
                    placeholder="Your answer (up to 280 characters)"
                    className="w-full rounded-g-control border border-g-control-edge bg-g-surface px-3 py-2 text-g-body text-g-ink"
                    onChange={event => props.onChange(index, { ...answer, answer: event.target.value })}
                  />
                </label>
              )}
            </li>
          );
        })}
      </ol>
      {props.costLine ? <div className="text-g-meta text-g-ink-2">{props.costLine}</div> : null}
      <div className="flex flex-wrap items-center gap-3">
        {props.showRequest === false ? null : (
          <button
            type="button"
            disabled={disabled}
            title={!complete ? "Answer every rule first" : props.disabledReason}
            className="min-h-11 rounded-g-control bg-g-ink px-4 text-g-label text-g-surface disabled:cursor-not-allowed disabled:opacity-50"
            onClick={props.onRequest}
          >
            {props.requestLabel ?? "Request a referral"}
          </button>
        )}
        <a href={props.reportHref ?? "/report"} className="text-g-meta text-g-ink-2 underline underline-offset-[3px]">Report rules</a>
      </div>
      {!complete ? <p className="text-g-meta text-g-ink-3">Answer every rule to continue.</p> : null}
      {props.disabledReason && complete ? <p role="status" className="text-g-meta text-g-ink-2">{props.disabledReason}</p> : null}
    </section>
  );
}
