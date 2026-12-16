import { ArrowRight, Lock } from "lucide-react";
import { useState } from "react";
import { GoalStatus, type GoalStatusTone } from "@/components/goal";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { copy } from "@/lib/copy";
import { skipwaitLinks } from "@/lib/skipwait";

const text = copy.refer;
type Answer = keyof typeof text.policy.choices;

const ANSWERS: readonly Answer[] = ["yes", "unsure", "no"];
const TONES: Record<Answer, GoalStatusTone> = { yes: "done", unsure: "pending", no: "ended" };
const isAnswer = (value: string): value is Answer => (ANSWERS as readonly string[]).includes(value);

/**
 * The fear, asked out loud before the work email is: does your company let you
 * do this? Some do not, so the page never says it is fine. "No" gets told to
 * pass and is not offered the way in; that honesty is the trust.
 */
export function PolicyCheck() {
  const [answer, setAnswer] = useState<Answer | "">("");

  return (
    <div data-testid="policy-check" data-answer={answer || "none"}>
      <p id="policy-question" className="max-w-md text-g-body text-g-ink">
        {text.policy.question}
      </p>
      <ToggleGroup
        type="single"
        variant="outline"
        value={answer}
        onValueChange={(next) => setAnswer(isAnswer(next) ? next : "")}
        aria-labelledby="policy-question"
        className="mt-4 justify-start gap-2"
      >
        {ANSWERS.map((choice) => (
          <ToggleGroupItem key={choice} value={choice} data-testid={`policy-${choice}`} className="min-w-20 text-g-ink">
            {text.policy.choices[choice]}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>

      <div aria-live="polite" className="mt-4 min-h-6">
        {answer ? <GoalStatus key={answer} tone={TONES[answer]} label={text.policy.answers[answer]} className="animate-g-settle" /> : null}
      </div>

      {answer === "no" ? null : (
        <div className="mt-5">
          <Button asChild variant="default" size="lg" data-g-primary="true" data-testid="refer-commit">
            <a href={skipwaitLinks.referrerSignIn} target="_blank" rel="noopener">
              {text.commit}
              <ArrowRight aria-hidden="true" />
              <span className="sr-only">{copy.nav.newTab}</span>
            </a>
          </Button>
          <p className="mt-4 flex max-w-md items-start gap-2 text-g-meta font-normal text-g-ink-3">
            <Lock aria-hidden="true" className="mt-0.5 size-4 shrink-0" strokeWidth={1.75} />
            {text.emailNote}
          </p>
        </div>
      )}
    </div>
  );
}
