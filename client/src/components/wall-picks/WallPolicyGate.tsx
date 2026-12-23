// WALL-refer-from-careers: the /refer employer-policy step (D-508) shown before
// the first tick (D-568 (4)). Same question, choices and guidance words; "No"
// means no ticking and is told to pass. Goal chips only, never a black commit.
import { useId } from "react";
import { GoalFilterChip } from "@/components/goal";
import { REFER_DOOR, REFER_DOOR_ANSWER_ORDER, type ReferDoorAnswer } from "@shared/referDoorContent";

export function WallPolicyGate({
  answer,
  onAnswer,
  companyName,
}: {
  answer: ReferDoorAnswer | null;
  onAnswer(answer: ReferDoorAnswer): void;
  companyName: string;
}) {
  const questionId = useId();
  return (
    <div data-testid="wall-policy-gate" data-answer={answer ?? "none"} className="mt-4 rounded-g-tile border border-g-hairline bg-g-surface-sunken p-4">
      <p id={questionId} className="text-g-label font-semibold text-g-ink">
        {REFER_DOOR.policy.question}
      </p>
      <p className="mt-1 text-g-meta text-g-ink-2">Answer this before you tick a role for {companyName}.</p>
      <div role="group" aria-labelledby={questionId} className="mt-3 flex flex-wrap gap-3 g-focus-inside">
        {REFER_DOOR_ANSWER_ORDER.map(choice => (
          <GoalFilterChip key={choice} label={REFER_DOOR.policy.choices[choice]} pressed={answer === choice} onPressedChange={() => onAnswer(choice)} />
        ))}
      </div>
      {answer ? (
        <p role="status" data-testid={`wall-policy-answer-${answer}`} className="mt-3 text-g-meta text-g-ink">
          {REFER_DOOR.policy.answers[answer]}
        </p>
      ) : null}
      {answer === "no" ? (
        <p data-testid="wall-policy-pass" className="mt-2 text-g-meta text-g-ink-2">
          {REFER_DOOR.passInstead}
        </p>
      ) : null}
    </div>
  );
}
