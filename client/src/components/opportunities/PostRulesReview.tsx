// RULES-referrer-posts (D-517): the poster reads each rule beside the seeker's
// answer before deciding, and may decline naming the rule the seeker did not
// follow. Goal tokens and Goal primitives only; no routing or cost change.
import { GoalNum } from "@/components/goal/GoalNum";
import type { OpportunityAskRuleAnswers, OpportunityAskRules } from "@shared/opportunityAskRules";

export const POST_RULES_NOT_FIT_LABEL = "Not a fit for this role";

export function postRulesCountLabel(count: number): string {
  return `${count} ${count === 1 ? "rule" : "rules"} before asking`;
}

export type PostRulesDeclineChoice = { index: number | null; label: string; kind: "rule" | "not_fit" };

/** Decline chips for a rules request: one "Didn't follow: <rule>" per rule, plus "Not a fit for this role". */
export function postRulesDeclineChoices(rules: OpportunityAskRules): PostRulesDeclineChoice[] {
  return [
    ...rules.map((rule, index) => ({ index, kind: "rule" as const, label: `Didn't follow: ${rule.text}` })),
    { index: null, kind: "not_fit" as const, label: POST_RULES_NOT_FIT_LABEL },
  ];
}

/** The seeker's answer to one rule, in the poster's own words. Never invents an answer. */
export function postRulesAnswerText(answer: OpportunityAskRuleAnswers[number] | undefined): string {
  if (!answer) return "Not answered.";
  if (answer.kind === "check") return answer.met ? "Seeker confirmed they meet this." : "Not answered.";
  return `Answer: “${answer.answer}”`;
}

export type PostRulesReviewProps = {
  rules?: OpportunityAskRules | null;
  answers?: OpportunityAskRuleAnswers | null;
  /** False when the post's rules were edited after the request was sent; the stored answers keep the earlier version. */
  rulesStillMatch?: boolean;
};

export function PostRulesReview({ rules, answers, rulesStillMatch = true }: PostRulesReviewProps) {
  const list = rules ?? [];
  const savedAnswers = answers ?? [];
  if (list.length === 0 && savedAnswers.length === 0) return null;
  if (list.length > 0 && rulesStillMatch) {
    return (
      <section data-testid="post-rules-review" aria-labelledby="post-rules-h" className="mt-5 rounded-g-tile border border-g-hairline bg-g-surface-sunken p-3">
        <h3 id="post-rules-h" className="text-g-meta uppercase tracking-[0.12em] text-g-ink-3">{postRulesCountLabel(list.length)}</h3>
        <ol className="mt-2 space-y-3">
          {list.map((rule, index) => (
            <li key={`${rule.kind}-${index}`} className="flex gap-3">
              <span aria-hidden="true" className="text-g-meta text-g-ink-3"><GoalNum>{String(index + 1).padStart(2, "0")}</GoalNum></span>
              <div className="min-w-0 flex-1">
                <p className="text-g-label text-g-ink">{rule.text}</p>
                <p className="mt-1 whitespace-pre-line text-pretty text-g-meta text-g-ink-2">{postRulesAnswerText(savedAnswers[index])}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>
    );
  }
  return (
    <section data-testid="post-rules-review" aria-labelledby="post-rules-h" className="mt-5 rounded-g-tile border border-g-hairline bg-g-surface-sunken p-3">
      <h3 id="post-rules-h" className="text-g-meta uppercase tracking-[0.12em] text-g-ink-3">Rules on this request</h3>
      <p className="mt-1 text-pretty text-g-meta text-g-ink-2">The poster edited the rules after this request was sent. These are the answers the seeker gave, by rule number.</p>
      <ol className="mt-2 space-y-2">
        {savedAnswers.map((answer, index) => (
          <li key={index} className="flex gap-3">
            <span aria-hidden="true" className="text-g-meta text-g-ink-3"><GoalNum>{String(index + 1).padStart(2, "0")}</GoalNum></span>
            <p className="min-w-0 flex-1 whitespace-pre-line text-pretty text-g-meta text-g-ink">{postRulesAnswerText(answer)}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function PostRulesDeclineChoices({ rules, working, onDecline }: { rules?: OpportunityAskRules | null; working: boolean; onDecline(index: number | null): void }) {
  if (!rules || rules.length === 0) return null;
  return (
    <div data-testid="post-rules-decline" className="mt-3">
      <p className="text-g-label text-g-ink">Didn&rsquo;t follow a rule?</p>
      <ul className="mt-1 space-y-1" role="group" aria-label="Decline naming a rule">
        {postRulesDeclineChoices(rules).map(choice => (
          <li key={choice.index === null ? "not-fit" : `rule-${choice.index}`}>
            <button
              type="button"
              disabled={working}
              onClick={() => onDecline(choice.index)}
              className="flex min-h-11 w-full items-center gap-3 rounded-g-tile px-3 text-left text-g-label text-g-ink hover:bg-g-surface-hover"
            >
              <span className="flex-1">{choice.label}</span>
            </button>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-g-meta text-g-ink-3">Or pass with a general reason below. The seeker sees the line you chose, never your name.</p>
    </div>
  );
}
